// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title TripEscrow
/// @notice Holds a rider's stablecoin payment for ONE trip until the trip's outcome is settled by rules, not by a company.
///
/// WARNING: REFERENCE IMPLEMENTATION. NOT AUDITED. DO NOT DEPLOY WITH REAL FUNDS before an independent audit
/// and the legal review required by docs/SAFETY_REQUIREMENTS.md (SAF-099, SAF-105).
///
/// Design constraints from the project (docs/DEFI_PAYMENTS.md):
///  - No owner, no admin, no upgrade, no pause, no fee, no oracle. Nobody can move anybody's funds except by the rules below.
///  - The arbiter PANEL (3 EVM addresses) is chosen off chain by the deterministic sortition in src/disputes/panel.js,
///    agreed by both parties in the signed fare, and committed here at lock time. The contract only checks signatures.
///  - Money moves only to the rider or the driver of that escrow. Nothing else can be a recipient.
///
/// Lifecycle (who can do what, and why each move cannot be abused):
///   lock      rider locks the exact amount. Proof of funds, atomically.
///   start     the RIDER signs "I boarded" (EIP-712) and anyone submits it. A driver cannot fake a start.
///   cancel    rider takes everything back, but only if the trip was NOT started by `startBy`. Driver no-show costs the rider nothing.
///   release   rider pays the driver (any time). refund: driver gives it back (any time).
///   claim     driver collects after `claimableAt`, but ONLY if the rider signed the start and nobody disputed.
///   dispute   either party freezes the funds before `claimableAt`, then resolve (2 of 3 panel signatures) or settleTimeout (50/50 after 30 days).
interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

contract TripEscrow {
    enum Status { None, Locked, Started, Released, Refunded, Disputed, Resolved }

    struct Escrow {
        address rider;
        address driver;
        address token;
        uint96 amount;
        uint64 startBy; // the rider may cancel after this if the trip was never started
        uint64 claimableAt; // the driver may claim after this, but only if started and not disputed
        uint64 disputedAt;
        Status status;
        address[3] panel;
    }

    mapping(bytes32 => Escrow) private _escrows;

    uint64 public constant RULING_TIMEOUT = 30 days;
    uint256 public constant THRESHOLD = 2; // of the 3 panel members

    bytes32 private constant RULING_TYPEHASH = keccak256("Ruling(bytes32 id,uint256 riderAmount,uint256 driverAmount)");
    bytes32 private constant START_TYPEHASH = keccak256("Start(bytes32 id)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private immutable _DOMAIN_SEPARATOR;
    uint256 private immutable _CHAIN_ID;

    uint256 private _entered = 1;

    event Locked(bytes32 indexed id, address indexed rider, address indexed driver, address token, uint256 amount, uint64 startBy, uint64 claimableAt, address[3] panel);
    event Started(bytes32 indexed id);
    event Cancelled(bytes32 indexed id, uint256 amount);
    event Released(bytes32 indexed id, uint256 amount);
    event Refunded(bytes32 indexed id, uint256 amount);
    event Claimed(bytes32 indexed id, uint256 amount);
    event Disputed(bytes32 indexed id, address by);
    event Resolved(bytes32 indexed id, uint256 riderAmount, uint256 driverAmount);

    error BadStatus();
    error NotAllowed();
    error BadArgument();
    error TransferFailed();
    error BadSignatures();

    constructor() {
        _CHAIN_ID = block.chainid;
        _DOMAIN_SEPARATOR = keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("Viajecito TripEscrow"), keccak256("1"), block.chainid, address(this))
        );
    }

    modifier nonReentrant() {
        if (_entered != 1) revert NotAllowed();
        _entered = 2;
        _;
        _entered = 1;
    }

    /// @notice The escrow id is derived from the payer too, so nobody can squat another rider's trip id.
    function escrowId(address rider, bytes32 tripId) public pure returns (bytes32) {
        return keccak256(abi.encode(rider, tripId));
    }

    function getEscrow(bytes32 id) external view returns (Escrow memory) {
        return _escrows[id];
    }

    function domainSeparator() external view returns (bytes32) {
        return _DOMAIN_SEPARATOR;
    }

    function startDigest(bytes32 id) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked("\x19\x01", _DOMAIN_SEPARATOR, keccak256(abi.encode(START_TYPEHASH, id)))
        );
    }

    function rulingDigest(bytes32 id, uint256 riderAmount, uint256 driverAmount) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked("\x19\x01", _DOMAIN_SEPARATOR, keccak256(abi.encode(RULING_TYPEHASH, id, riderAmount, driverAmount)))
        );
    }

    /// @notice Rider locks `amount` of `token` for `driver`. Caller must have approved this contract.
    function lock(
        bytes32 tripId,
        address driver,
        address token,
        uint256 amount,
        address[3] calldata panel,
        uint64 startBy,
        uint64 claimableAt
    ) external nonReentrant returns (bytes32 id) {
        id = escrowId(msg.sender, tripId);
        Escrow storage e = _escrows[id];
        if (e.status != Status.None) revert BadStatus();
        if (driver == address(0) || driver == msg.sender) revert BadArgument();
        if (amount == 0 || amount > type(uint96).max) revert BadArgument();
        if (startBy <= block.timestamp || claimableAt <= startBy) revert BadArgument();
        if (token.code.length == 0) revert BadArgument();
        for (uint256 i = 0; i < 3; i++) {
            if (panel[i] == address(0) || panel[i] == msg.sender || panel[i] == driver) revert BadArgument();
            for (uint256 j = i + 1; j < 3; j++) if (panel[i] == panel[j]) revert BadArgument();
        }

        e.rider = msg.sender;
        e.driver = driver;
        e.token = token;
        e.amount = uint96(amount);
        e.startBy = startBy;
        e.claimableAt = claimableAt;
        e.status = Status.Locked;
        e.panel = panel;

        // Pull the tokens and require that EXACTLY `amount` arrived (rejects fee-on-transfer and rebasing tokens).
        uint256 before = IERC20(token).balanceOf(address(this));
        _safeTransferFrom(token, msg.sender, address(this), amount);
        if (IERC20(token).balanceOf(address(this)) - before != amount) revert TransferFailed();

        emit Locked(id, msg.sender, driver, token, amount, startBy, claimableAt, panel);
    }

    /// @notice The rider confirmed boarding off chain by signing `Start(id)`; anyone may submit it (normally the driver).
    ///         Only after this can the driver ever `claim`, and the rider can no longer `cancel`.
    function start(bytes32 id, bytes calldata riderSignature) external {
        Escrow storage e = _escrows[id];
        if (e.status != Status.Locked || block.timestamp > e.startBy) revert BadStatus();
        address signer = _recover(startDigest(id), riderSignature);
        if (signer == address(0) || signer != e.rider) revert BadSignatures();
        e.status = Status.Started;
        emit Started(id);
    }

    /// @notice The trip never started by `startBy` (driver no-show or abandoned): the rider takes everything back.
    function cancel(bytes32 id) external nonReentrant {
        Escrow storage e = _escrows[id];
        if (msg.sender != e.rider) revert NotAllowed();
        if (e.status != Status.Locked || block.timestamp <= e.startBy) revert BadStatus();
        e.status = Status.Refunded;
        _safeTransfer(e.token, e.rider, e.amount);
        emit Cancelled(id, e.amount);
    }

    /// @notice The rider confirms the trip went well: the driver is paid. Only ever pays the driver.
    function release(bytes32 id) external nonReentrant {
        Escrow storage e = _escrows[id];
        if (msg.sender != e.rider) revert NotAllowed();
        if (e.status != Status.Locked && e.status != Status.Started && e.status != Status.Disputed) revert BadStatus();
        e.status = Status.Released;
        _safeTransfer(e.token, e.driver, e.amount);
        emit Released(id, e.amount);
    }

    /// @notice The driver cancels or concedes: the rider gets everything back. Only ever pays the rider.
    function refund(bytes32 id) external nonReentrant {
        Escrow storage e = _escrows[id];
        if (msg.sender != e.driver) revert NotAllowed();
        if (e.status != Status.Locked && e.status != Status.Started && e.status != Status.Disputed) revert BadStatus();
        e.status = Status.Refunded;
        _safeTransfer(e.token, e.rider, e.amount);
        emit Refunded(id, e.amount);
    }

    /// @notice After the dispute window, if the rider signed the start and nobody disputed, the driver collects.
    function claim(bytes32 id) external nonReentrant {
        Escrow storage e = _escrows[id];
        if (msg.sender != e.driver) revert NotAllowed();
        if (e.status != Status.Started || block.timestamp < e.claimableAt) revert BadStatus();
        e.status = Status.Released;
        _safeTransfer(e.token, e.driver, e.amount);
        emit Claimed(id, e.amount);
    }

    /// @notice Either party freezes the funds (only before the dispute window closes) and asks the panel to decide.
    function dispute(bytes32 id) external {
        Escrow storage e = _escrows[id];
        if (msg.sender != e.rider && msg.sender != e.driver) revert NotAllowed();
        if ((e.status != Status.Locked && e.status != Status.Started) || block.timestamp >= e.claimableAt) revert BadStatus();
        e.status = Status.Disputed;
        e.disputedAt = uint64(block.timestamp);
        emit Disputed(id, msg.sender);
    }

    /// @notice Pay out according to a ruling signed (EIP-712) by at least 2 distinct members of the committed panel.
    function resolve(bytes32 id, uint256 riderAmount, uint256 driverAmount, bytes[] calldata signatures) external nonReentrant {
        Escrow storage e = _escrows[id];
        if (e.status != Status.Disputed) revert BadStatus();
        if (riderAmount + driverAmount != e.amount) revert BadArgument();

        bytes32 digest = rulingDigest(id, riderAmount, driverAmount);
        address[3] memory seen;
        uint256 valid;
        for (uint256 i = 0; i < signatures.length && i < 3; i++) {
            address signer = _recover(digest, signatures[i]);
            if (signer == address(0)) continue;
            bool isPanel = signer == e.panel[0] || signer == e.panel[1] || signer == e.panel[2];
            bool dup;
            for (uint256 j = 0; j < valid; j++) if (seen[j] == signer) dup = true;
            if (isPanel && !dup) {
                seen[valid] = signer;
                valid++;
            }
        }
        if (valid < THRESHOLD) revert BadSignatures();

        e.status = Status.Resolved;
        if (riderAmount > 0) _safeTransfer(e.token, e.rider, riderAmount);
        if (driverAmount > 0) _safeTransfer(e.token, e.driver, driverAmount);
        emit Resolved(id, riderAmount, driverAmount);
    }

    /// @notice If the panel never rules within 30 days, anyone can trigger a neutral 50/50 split so funds are never stuck.
    function settleTimeout(bytes32 id) external nonReentrant {
        Escrow storage e = _escrows[id];
        if (e.status != Status.Disputed || block.timestamp < uint256(e.disputedAt) + RULING_TIMEOUT) revert BadStatus();
        uint256 driverAmount = uint256(e.amount) / 2;
        uint256 riderAmount = uint256(e.amount) - driverAmount;
        e.status = Status.Resolved;
        _safeTransfer(e.token, e.rider, riderAmount);
        if (driverAmount > 0) _safeTransfer(e.token, e.driver, driverAmount);
        emit Resolved(id, riderAmount, driverAmount);
    }

    // ---- internals ------------------------------------------------------------------------------------------

    /// @dev ECDSA recovery that rejects malleable (high-s) and malformed signatures. Returns address(0) on failure.
    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        if (v != 27 && v != 28) return address(0);
        return ecrecover(digest, v, r, s);
    }

    /// @dev Works with tokens that return nothing (USDT-style) and with tokens that return a bool.
    function _safeTransfer(address token, address to, uint256 amount) private {
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) private {
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
