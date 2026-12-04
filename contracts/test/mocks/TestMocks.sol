// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IMilestoneInvoiceEscrow} from "../../src/interfaces/IMilestoneInvoiceEscrow.sol";

/// @notice Standard 6-decimal mock tUSD8 stablecoin for offline unit/fuzz/invariant tests.
contract MockTUSD8 is ERC20 {
    constructor() ERC20("tUSD8", "tUSD8") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Fee-on-transfer ERC-20 mock to prove vault & escrow reject unexpected transfer deltas.
contract MockFeeOnTransferToken is ERC20 {
    uint256 public constant FEE_BPS = 100; // 1% fee burned on transfer

    constructor() ERC20("FeeToken", "FEE") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = (value * FEE_BPS) / 10_000;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

/// @notice Reentrant ERC-20 mock that attempts to re-enter AgentSpendingVault on transfer.
contract MockReentrantToken is ERC20 {
    address public attackTarget;
    bytes public attackCalldata;
    bool public armed;
    bool public reentrancyBlocked;

    constructor() ERC20("ReentToken", "REENT") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function armAttack(address target, bytes calldata data) external {
        attackTarget = target;
        attackCalldata = data;
        armed = true;
        reentrancyBlocked = false;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (armed && from == attackTarget) {
            armed = false;
            (bool ok,) = attackTarget.call(attackCalldata);
            if (!ok) {
                reentrancyBlocked = true;
            }
        }
    }
}

/// @notice Malicious spoofed escrow contract returning fake invoice data to test vault defenses.
contract MockSpoofedEscrow is IMilestoneInvoiceEscrow {
    address public override token;
    InvoiceView private _fakeInvoice;

    constructor(address token_, InvoiceView memory fakeInvoice_) {
        token = token_;
        _fakeInvoice = fakeInvoice_;
    }

    function setFakeInvoice(InvoiceView memory fakeInvoice_) external {
        _fakeInvoice = fakeInvoice_;
    }

    function getInvoice(uint256) external view override returns (InvoiceView memory) {
        return _fakeInvoice;
    }

    function createInvoice(
        address,
        address,
        address,
        uint64,
        bytes32,
        uint128[] calldata,
        bytes32[] calldata
    ) external pure override returns (uint256) {
        return 1;
    }

    function cancelDraft(uint256) external override {}
    function fundInvoice(uint256) external override {}
    function releaseMilestone(uint256, uint256) external override {}
    function openDispute(uint256, bytes32) external override {}
    function claimTimeoutRefund(uint256) external override {}
}
