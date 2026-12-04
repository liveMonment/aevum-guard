// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

/// @title IMilestoneInvoiceEscrow
/// @notice Interface for MilestoneInvoiceEscrow consumed by AgentSpendingVault
///         to enforce Confirmation-of-Payee and spending guardrails before funding.
interface IMilestoneInvoiceEscrow {
    enum InvoiceStatus {
        Draft,
        Funded,
        Completed,
        Disputed,
        Refunded,
        Cancelled
    }

    struct Milestone {
        uint128 amount;
        bytes32 deliverableHash;
        bool released;
    }

    struct InvoiceView {
        uint256 id;
        address payer;
        address payee;
        address arbiter;
        uint256 totalAmount;
        uint256 releasedAmount;
        uint256 refundedAmount;
        uint64 deadline;
        bytes32 invoiceHash;
        InvoiceStatus status;
        uint256 milestoneCount;
    }

    function token() external view returns (address);

    function getInvoice(uint256 invoiceId) external view returns (InvoiceView memory);

    function createInvoice(
        address payer,
        address payee,
        address arbiter,
        uint64 deadline,
        bytes32 invoiceHash,
        uint128[] calldata milestoneAmounts,
        bytes32[] calldata deliverableHashes
    ) external returns (uint256 invoiceId);

    function cancelDraft(uint256 invoiceId) external;

    function fundInvoice(uint256 invoiceId) external;

    function releaseMilestone(uint256 invoiceId, uint256 milestoneIndex) external;

    function openDispute(uint256 invoiceId, bytes32 reasonHash) external;

    function claimTimeoutRefund(uint256 invoiceId) external;
}
