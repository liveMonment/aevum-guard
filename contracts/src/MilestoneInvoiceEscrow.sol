// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IMilestoneInvoiceEscrow} from "./interfaces/IMilestoneInvoiceEscrow.sol";

/// @title MilestoneInvoiceEscrow
/// @notice Deterministic tUSD8 milestone invoice escrow for QDay Aevum Testnet (Chain ID 44005).
/// @dev Supports direct funding by a human payer or autonomous funding via AgentSpendingVault,
///      per-milestone payer approval release, permissionless deadline timeout refund back to
///      the payer, and neutral arbiter dispute splitting with strict value conservation.
///      Built with OpenZeppelin Contracts v5.1.0 (MIT License).
contract MilestoneInvoiceEscrow is IMilestoneInvoiceEscrow, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Maximum number of milestones per invoice to keep gas strictly bounded.
    uint256 public constant MAX_MILESTONES = 16;

    struct Invoice {
        address payer;
        address payee;
        address arbiter;
        uint256 totalAmount;
        uint256 releasedAmount;
        uint256 refundedAmount;
        uint64 deadline;
        bytes32 invoiceHash;
        InvoiceStatus status;
        Milestone[] milestones;
    }

    /// @notice Settlement ERC-20 token (tUSD8 on QDay Aevum Testnet).
    IERC20 private immutable _token;

    /// @notice Total number of invoices created (1-indexed IDs).
    uint256 public invoiceCount;

    /// @notice Sum of currently locked, unreleased token balances across all active invoices.
    uint256 public totalEscrowed;

    /// @notice Invoice storage keyed by 1-indexed invoiceId.
    mapping(uint256 => Invoice) private _invoices;

    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------
    error ZeroAddress();
    error ZeroAmount();
    error SameParty(address party);
    error ArbiterConflict(address arbiter);
    error InvalidDeadline(uint64 deadline, uint256 currentTimestamp);
    error EmptyMilestones();
    error TooManyMilestones(uint256 count, uint256 maxAllowed);
    error MilestoneArrayMismatch(uint256 amountsLen, uint256 hashesLen);
    error TotalAmountExceedsUint128(uint256 totalAmount);
    error InvoiceNotFound(uint256 invoiceId);
    error UnauthorizedCaller(address caller);
    error InvalidStatus(InvoiceStatus expected, InvoiceStatus actual);
    error InvalidMilestoneIndex(uint256 index, uint256 length);
    error MilestoneAlreadyReleased(uint256 invoiceId, uint256 milestoneIndex);
    error DeadlineAlreadyPassed(uint64 deadline, uint256 currentTimestamp);
    error DeadlineNotReached(uint64 deadline, uint256 currentTimestamp);
    error NoArbiterConfigured(uint256 invoiceId);
    error InvalidDisputeSplit(uint256 requestedPayeeShare, uint256 remaining);
    error UnexpectedTransferDelta(uint256 expected, uint256 actual);

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------
    event InvoiceCreated(
        uint256 indexed invoiceId,
        address indexed payer,
        address indexed payee,
        address arbiter,
        uint256 totalAmount,
        uint64 deadline,
        bytes32 invoiceHash,
        uint256 milestoneCount
    );
    event InvoiceCancelled(uint256 indexed invoiceId, address indexed cancelledBy);
    event InvoiceFunded(uint256 indexed invoiceId, address indexed payer, uint256 totalAmount);
    event MilestoneReleased(
        uint256 indexed invoiceId,
        uint256 indexed milestoneIndex,
        address indexed payee,
        uint256 amount,
        bool invoiceCompleted
    );
    event TimeoutRefundClaimed(
        uint256 indexed invoiceId,
        address indexed payer,
        address indexed triggeredBy,
        uint256 refundedAmount
    );
    event DisputeOpened(uint256 indexed invoiceId, address indexed openedBy, bytes32 reasonHash);
    event DisputeResolved(
        uint256 indexed invoiceId,
        address indexed arbiter,
        uint256 payeeShare,
        uint256 payerShare,
        bytes32 resolutionHash
    );

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    /// @param token_ Address of the settlement ERC-20 token (tUSD8 on QDay Aevum Testnet).
    constructor(address token_) {
        if (token_ == address(0)) revert ZeroAddress();
        _token = IERC20(token_);
    }

    // -------------------------------------------------------------------------
    // External Views
    // -------------------------------------------------------------------------

    /// @inheritdoc IMilestoneInvoiceEscrow
    function token() external view override returns (address) {
        return address(_token);
    }

    /// @inheritdoc IMilestoneInvoiceEscrow
    function getInvoice(uint256 invoiceId) external view override returns (InvoiceView memory) {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        return InvoiceView({
            id: invoiceId,
            payer: inv.payer,
            payee: inv.payee,
            arbiter: inv.arbiter,
            totalAmount: inv.totalAmount,
            releasedAmount: inv.releasedAmount,
            refundedAmount: inv.refundedAmount,
            deadline: inv.deadline,
            invoiceHash: inv.invoiceHash,
            status: inv.status,
            milestoneCount: inv.milestones.length
        });
    }

    /// @notice Return all milestone definitions and release flags for an invoice.
    function getMilestones(uint256 invoiceId) external view returns (Milestone[] memory) {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        return inv.milestones;
    }

    /// @notice Return the remaining locked balance on an active invoice (0 if not Funded/Disputed).
    function getRemainingBalance(uint256 invoiceId) external view returns (uint256) {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        if (inv.status != InvoiceStatus.Funded && inv.status != InvoiceStatus.Disputed) {
            return 0;
        }
        return inv.totalAmount - inv.releasedAmount - inv.refundedAmount;
    }

    // -------------------------------------------------------------------------
    // Invoice Lifecycle
    // -------------------------------------------------------------------------

    /// @notice Create a new draft milestone invoice.
    /// @dev Callable by either `payer` (buyer-initiated) or `payee` (vendor-issued).
    ///      When using AgentSpendingVault, set `payer` to the vault address and let the vendor
    ///      (or vault owner directly on-chain) draft the invoice; the AI agent then calls
    ///      `AgentSpendingVault.fundEscrowInvoice()` subject to on-chain guardrails.
    /// @param payer Address responsible for funding and approving milestone releases.
    /// @param payee Address receiving released milestone funds.
    /// @param arbiter Optional neutral dispute arbiter (`address(0)` disables disputes).
    /// @param deadline Unix timestamp after which unreleased funds may be refunded to `payer`.
    /// @param invoiceHash Keccak-256 hash of off-chain invoice document & payee confirmation details.
    /// @param milestoneAmounts Per-milestone settlement token amounts (non-zero).
    /// @param deliverableHashes Per-milestone deliverable description/artifact hashes.
    /// @return invoiceId Newly minted 1-indexed invoice identifier.
    function createInvoice(
        address payer,
        address payee,
        address arbiter,
        uint64 deadline,
        bytes32 invoiceHash,
        uint128[] calldata milestoneAmounts,
        bytes32[] calldata deliverableHashes
    ) external override returns (uint256 invoiceId) {
        _validateInvoicePartiesAndDeadline(payer, payee, arbiter, deadline);
        uint256 sum = _validateAndSumMilestones(milestoneAmounts, deliverableHashes);

        invoiceId = ++invoiceCount;
        Invoice storage inv = _invoices[invoiceId];
        inv.payer = payer;
        inv.payee = payee;
        inv.arbiter = arbiter;
        inv.totalAmount = sum;
        inv.deadline = deadline;
        inv.invoiceHash = invoiceHash;
        inv.status = InvoiceStatus.Draft;

        uint256 count = milestoneAmounts.length;
        for (uint256 i = 0; i < count; ++i) {
            inv.milestones.push(
                Milestone({
                    amount: milestoneAmounts[i],
                    deliverableHash: deliverableHashes[i],
                    released: false
                })
            );
        }

        emit InvoiceCreated(invoiceId, payer, payee, arbiter, sum, deadline, invoiceHash, count);
    }

    /// @notice Cancel an unfunded draft invoice.
    function cancelDraft(uint256 invoiceId) external override {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        if (inv.status != InvoiceStatus.Draft) {
            revert InvalidStatus(InvoiceStatus.Draft, inv.status);
        }
        if (msg.sender != inv.payer && msg.sender != inv.payee) {
            revert UnauthorizedCaller(msg.sender);
        }

        inv.status = InvoiceStatus.Cancelled;
        emit InvoiceCancelled(invoiceId, msg.sender);
    }

    /// @inheritdoc IMilestoneInvoiceEscrow
    function fundInvoice(uint256 invoiceId) external override nonReentrant {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        if (inv.status != InvoiceStatus.Draft) {
            revert InvalidStatus(InvoiceStatus.Draft, inv.status);
        }
        if (msg.sender != inv.payer) revert UnauthorizedCaller(msg.sender);
        if (block.timestamp >= inv.deadline) {
            revert DeadlineAlreadyPassed(inv.deadline, block.timestamp);
        }

        uint256 amount = inv.totalAmount;
        uint256 balanceBefore = _token.balanceOf(address(this));

        // Effects before interaction
        inv.status = InvoiceStatus.Funded;
        totalEscrowed += amount;

        emit InvoiceFunded(invoiceId, msg.sender, amount);

        // Pull tokens strictly from msg.sender (who is verified to be inv.payer)
        _token.safeTransferFrom(msg.sender, address(this), amount);

        uint256 balanceAfter = _token.balanceOf(address(this));
        uint256 received = balanceAfter - balanceBefore;
        if (received != amount) revert UnexpectedTransferDelta(amount, received);
    }

    /// @inheritdoc IMilestoneInvoiceEscrow
    function releaseMilestone(uint256 invoiceId, uint256 milestoneIndex) external override nonReentrant {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        if (inv.status != InvoiceStatus.Funded) {
            revert InvalidStatus(InvoiceStatus.Funded, inv.status);
        }
        if (msg.sender != inv.payer) revert UnauthorizedCaller(msg.sender);

        uint256 len = inv.milestones.length;
        if (milestoneIndex >= len) revert InvalidMilestoneIndex(milestoneIndex, len);

        Milestone storage ms = inv.milestones[milestoneIndex];
        if (ms.released) revert MilestoneAlreadyReleased(invoiceId, milestoneIndex);

        uint256 amount = ms.amount;
        ms.released = true;
        inv.releasedAmount += amount;
        totalEscrowed -= amount;

        bool completed = inv.releasedAmount == inv.totalAmount;
        if (completed) {
            inv.status = InvoiceStatus.Completed;
        }

        emit MilestoneReleased(invoiceId, milestoneIndex, inv.payee, amount, completed);
        _token.safeTransfer(inv.payee, amount);
    }

    /// @inheritdoc IMilestoneInvoiceEscrow
    /// @dev Permissionless trigger once `deadline` has passed so expired funds can never be stranded;
    ///      100% of remaining unreleased funds always return strictly to `inv.payer`.
    function claimTimeoutRefund(uint256 invoiceId) external override nonReentrant {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        if (inv.status != InvoiceStatus.Funded) {
            revert InvalidStatus(InvoiceStatus.Funded, inv.status);
        }
        if (block.timestamp < inv.deadline) {
            revert DeadlineNotReached(inv.deadline, block.timestamp);
        }

        uint256 remaining = inv.totalAmount - inv.releasedAmount - inv.refundedAmount;
        inv.refundedAmount += remaining;
        inv.status = InvoiceStatus.Refunded;
        totalEscrowed -= remaining;

        emit TimeoutRefundClaimed(invoiceId, inv.payer, msg.sender, remaining);
        if (remaining > 0) {
            _token.safeTransfer(inv.payer, remaining);
        }
    }

    /// @inheritdoc IMilestoneInvoiceEscrow
    function openDispute(uint256 invoiceId, bytes32 reasonHash) external override {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        if (inv.status != InvoiceStatus.Funded) {
            revert InvalidStatus(InvoiceStatus.Funded, inv.status);
        }
        if (inv.arbiter == address(0)) revert NoArbiterConfigured(invoiceId);
        if (msg.sender != inv.payer && msg.sender != inv.payee) {
            revert UnauthorizedCaller(msg.sender);
        }

        inv.status = InvoiceStatus.Disputed;
        emit DisputeOpened(invoiceId, msg.sender, reasonHash);
    }

    /// @notice Split the remaining escrowed balance strictly between payee and payer.
    /// @dev Arbiter can never direct funds to themselves or any third party;
    ///      `payeeShare + payerShare == remaining` holds unconditionally.
    /// @param invoiceId Disputed invoice identifier.
    /// @param payeeShare Portion of remaining balance awarded to `payee`.
    /// @param resolutionHash Keccak-256 hash of arbiter's off-chain ruling memo.
    function resolveDispute(
        uint256 invoiceId,
        uint256 payeeShare,
        bytes32 resolutionHash
    ) external nonReentrant {
        Invoice storage inv = _getExistingInvoice(invoiceId);
        if (inv.status != InvoiceStatus.Disputed) {
            revert InvalidStatus(InvoiceStatus.Disputed, inv.status);
        }
        if (msg.sender != inv.arbiter) revert UnauthorizedCaller(msg.sender);

        uint256 remaining = inv.totalAmount - inv.releasedAmount - inv.refundedAmount;
        if (payeeShare > remaining) revert InvalidDisputeSplit(payeeShare, remaining);

        uint256 payerShare = remaining - payeeShare;

        inv.releasedAmount += payeeShare;
        inv.refundedAmount += payerShare;
        totalEscrowed -= remaining;
        inv.status = payeeShare > 0 ? InvoiceStatus.Completed : InvoiceStatus.Refunded;

        emit DisputeResolved(invoiceId, msg.sender, payeeShare, payerShare, resolutionHash);

        if (payeeShare > 0) {
            _token.safeTransfer(inv.payee, payeeShare);
        }
        if (payerShare > 0) {
            _token.safeTransfer(inv.payer, payerShare);
        }
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _validateInvoicePartiesAndDeadline(
        address payer,
        address payee,
        address arbiter,
        uint64 deadline
    ) internal view {
        if (payer == address(0) || payee == address(0)) revert ZeroAddress();
        if (payer == payee) revert SameParty(payer);
        if (arbiter != address(0) && (arbiter == payer || arbiter == payee)) {
            revert ArbiterConflict(arbiter);
        }
        if (msg.sender != payer && msg.sender != payee) revert UnauthorizedCaller(msg.sender);
        if (deadline <= block.timestamp) revert InvalidDeadline(deadline, block.timestamp);
    }

    function _validateAndSumMilestones(
        uint128[] calldata milestoneAmounts,
        bytes32[] calldata deliverableHashes
    ) internal pure returns (uint256 sum) {
        uint256 count = milestoneAmounts.length;
        if (count == 0) revert EmptyMilestones();
        if (count > MAX_MILESTONES) revert TooManyMilestones(count, MAX_MILESTONES);
        if (count != deliverableHashes.length) {
            revert MilestoneArrayMismatch(count, deliverableHashes.length);
        }

        for (uint256 i = 0; i < count; ++i) {
            uint128 mAmt = milestoneAmounts[i];
            if (mAmt == 0) revert ZeroAmount();
            sum += mAmt;
        }
        if (sum > type(uint128).max) revert TotalAmountExceedsUint128(sum);
    }

    function _getExistingInvoice(uint256 invoiceId) internal view returns (Invoice storage inv) {
        if (invoiceId == 0 || invoiceId > invoiceCount) revert InvoiceNotFound(invoiceId);
        inv = _invoices[invoiceId];
    }
}
