// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Test token with 6 decimals (like USDC). `returnsBool = false` behaves like USDT (no return value).
/// `feeBps` skims a fee on transfers to test that the escrow rejects fee-on-transfer tokens.
contract MockERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    bool public immutable returnsBool;
    uint256 public immutable feeBps;

    constructor(bool _returnsBool, uint256 _feeBps) {
        returnsBool = _returnsBool;
        feeBps = _feeBps;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external {
        _move(msg.sender, to, amount);
        _ret();
    }

    function transferFrom(address from, address to, uint256 amount) external {
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        _move(from, to, amount);
        _ret();
    }

    function _move(address from, address to, uint256 amount) internal {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        uint256 fee = (amount * feeBps) / 10_000;
        balanceOf[to] += amount - fee;
    }

    function _ret() internal view {
        if (returnsBool) {
            assembly {
                mstore(0x00, 1)
                return(0x00, 0x20)
            }
        }
    }
}
