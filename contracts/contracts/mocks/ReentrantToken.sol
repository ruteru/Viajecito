// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IEscrow {
    function release(bytes32 id) external;
    function refund(bytes32 id) external;
}

/// A hostile token that tries to re-enter the escrow while it is being paid out.
contract ReentrantToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    address public escrow;
    bytes32 public target;
    bool public attackRelease;
    bool public reentered;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function arm(address _escrow, bytes32 _target, bool _attackRelease) external {
        escrow = _escrow;
        target = _target;
        attackRelease = _attackRelease;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        if (escrow != address(0) && !reentered) {
            reentered = true;
            // try to call back into the escrow in the middle of a payout; the escrow must refuse
            try IEscrow(escrow).refund(target) {} catch {}
            try IEscrow(escrow).release(target) {} catch {}
        }
        return true;
    }
}
