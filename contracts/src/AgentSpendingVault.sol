// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IMilestoneInvoiceEscrow} from "./interfaces/IMilestoneInvoiceEscrow.sol";

/// @title AgentSpendingVault
/// @notice Non-custodial tUSD8 treasury vault where a human owner grants strictly scoped,
///         time-bounded spending mandates to AI agents on QDay Aevum Testnet (Chain ID 44005).
/// @dev Enforces per-transaction caps, a true rolling 24-hour budget cap using a 24-slot hourly
///      ring buffer (preventing midnight/window-boundary double-spend attacks), per-agent
///      Confirmation-of-Payee recipient allowlists, mandate expiry, and instant owner kill-switches.
///      Built with OpenZeppelin Contracts v5.1.0 (MIT License).
contract AgentSpendingVault is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Number of hourly buckets in the rolling 24-hour spending window.
    uint256 public constant WINDOW_HOURS = 24;

    /// @notice Seconds per hourly ring-buffer bucket.
    uint256 public constant BUCKET_SECONDS = 3600;

    /// @notice Configuration of an AI agent's on-chain spending mandate.
    struct Mandate {
        bool active;
        bool enforceAllowlist;
        uint128 maxPerTx;
        uint128 dailyLimit;
        uint64 expiresAt;
        uint64 updatedAt;
        uint32 mandateNonce;
        uint256 totalSpent;
    }

    /// @notice Aggregate read-only summary for dashboards and monitoring.
    struct VaultSummary {
        address vaultOwner;
        address asset;
        bool isPaused;
        uint256 balance;
        uint256 totalSpentAllTime;
        uint256 activeMandateCount;
    }

    /// @notice The ERC-20 settlement stablecoin held by this vault (e.g., QDay Aevum tUSD8).
    IERC20 public immutable token;

    /// @notice Global emergency kill-switch halting all agent-initiated spending.
    bool public paused;

    /// @notice Cumulative amount spent across all agents for audit telemetry.
    uint256 public totalSpentAllTime;

    /// @notice Number of currently active agent mandates.
    uint256 public activeMandateCount;

    /// @notice Trusted MilestoneInvoiceEscrow contracts permitted for agent escrow funding.
    mapping(address => bool) public isEscrowAllowed;

    /// @notice Per-agent Confirmation-of-Payee allowlist: agent => recipient => allowed.
    mapping(address => mapping(address => bool)) public isRecipientAllowed;

    /// @notice Per-agent mandate records.
    mapping(address => Mandate) private _mandates;

    /// @notice Rolling 24h hourly spend ledger: agent => 1-indexed hourIndex => spent amount.
    mapping(address => mapping(uint64 => uint128)) private _hourlySpent;

    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------
    error ZeroAddress();
    error ZeroAmount();
    error InvalidAgent(address agent);
    error InvalidMandateLimits(uint128 maxPerTx, uint128 dailyLimit);
    error InvalidExpiry(uint64 expiresAt, uint256 currentTimestamp);
    error VaultPaused();
    error VaultNotPaused();
    error MandateNotActive(address agent);
    error MandateExpired(address agent, uint64 expiresAt, uint256 currentTimestamp);
    error ExceedsPerTxCap(uint256 requested, uint128 maxPerTx);
    error ExceedsRollingDailyCap(uint256 requested, uint256 remaining24h);
    error RecipientNotAllowed(address agent, address recipient);
    error EscrowNotAllowed(address escrow);
    error EscrowTokenMismatch(address expectedToken, address actualToken);
    error EscrowPayerMismatch(address expectedPayer, address actualPayer);
    error EscrowInvoiceNotDraft(uint256 invoiceId, IMilestoneInvoiceEscrow.InvoiceStatus status);
    error InsufficientVaultBalance(uint256 requested, uint256 available);
    error CannotRescueVaultToken();
    error UnexpectedTransferDelta(uint256 expected, uint256 actual);
    error ArrayLengthMismatch(uint256 recipientsLen, uint256 flagsLen);

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------
    event Deposited(address indexed sender, uint256 amount);
    event OwnerWithdrawn(address indexed to, uint256 amount);
    event EmergencyPaused(address indexed owner, uint256 timestamp);
    event EmergencyUnpaused(address indexed owner, uint256 timestamp);
    event TokenRescued(address indexed otherToken, address indexed to, uint256 amount);
    event EscrowAllowlistUpdated(address indexed escrow, bool allowed);
    event MandateConfigured(
        address indexed agent,
        uint128 maxPerTx,
        uint128 dailyLimit,
        uint64 expiresAt,
        bool enforceAllowlist,
        uint32 mandateNonce
    );
    event MandateRevoked(address indexed agent, uint32 newNonce);
    event RecipientAllowlistUpdated(address indexed agent, address indexed recipient, bool allowed);
    event AgentPaymentExecuted(
        address indexed agent,
        address indexed recipient,
        uint256 amount,
        bytes32 indexed memoHash,
        uint256 rollingSpent24h
    );
    event AgentEscrowFunded(
        address indexed agent,
        address indexed escrow,
        uint256 indexed invoiceId,
        address payee,
        uint256 amount,
        uint256 rollingSpent24h
    );
    event OwnerEscrowInvoiceCreated(address indexed escrow, uint256 indexed invoiceId, address indexed payee);
    event OwnerEscrowDraftCancelled(address indexed escrow, uint256 indexed invoiceId);
    event OwnerEscrowMilestoneReleased(address indexed escrow, uint256 indexed invoiceId, uint256 milestoneIndex);
    event OwnerEscrowDisputeOpened(address indexed escrow, uint256 indexed invoiceId, bytes32 reasonHash);
    event OwnerEscrowRefundClaimed(address indexed escrow, uint256 indexed invoiceId);

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    /// @param token_ Address of the settlement ERC-20 token (tUSD8 on QDay Aevum Testnet).
    /// @param initialOwner_ Human treasury owner with custody and policy control.
    constructor(address token_, address initialOwner_) Ownable(initialOwner_) {
        if (token_ == address(0) || initialOwner_ == address(0)) revert ZeroAddress();
        token = IERC20(token_);
    }

    // -------------------------------------------------------------------------
    // Treasury Custody (Deposit & Owner Withdrawals)
    // -------------------------------------------------------------------------

    /// @notice Deposit settlement tokens into the vault.
    /// @param amount Amount of settlement tokens (6 decimals for tUSD8) to deposit.
    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();

        uint256 balanceBefore = token.balanceOf(address(this));
        emit Deposited(msg.sender, amount);

        token.safeTransferFrom(msg.sender, address(this), amount);

        uint256 balanceAfter = token.balanceOf(address(this));
        uint256 received = balanceAfter - balanceBefore;
        if (received != amount) revert UnexpectedTransferDelta(amount, received);
    }

    /// @notice Withdraw settlement tokens to an owner-specified address.
    /// @dev Intentionally remains callable even while `paused == true` so the human owner
    ///      never loses custody during an incident response.
    /// @param to Recipient address.
    /// @param amount Amount of tokens to withdraw.
    function withdraw(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();

        uint256 available = token.balanceOf(address(this));
        if (amount > available) revert InsufficientVaultBalance(amount, available);

        emit OwnerWithdrawn(to, amount);
        token.safeTransfer(to, amount);
    }

    /// @notice Withdraw the entire vault settlement balance to an owner-specified address.
    /// @param to Recipient address.
    function emergencyWithdrawAll(address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();

        uint256 available = token.balanceOf(address(this));
        if (available < 1) revert ZeroAmount();

        emit OwnerWithdrawn(to, available);
        token.safeTransfer(to, available);
    }

    /// @notice Rescue unrelated ERC-20 tokens mistakenly sent to this vault.
    /// @param otherToken Foreign ERC-20 contract (must not be the vault settlement token).
    /// @param to Destination address.
    /// @param amount Amount to rescue.
    function rescueERC20(address otherToken, address to, uint256 amount) external onlyOwner nonReentrant {
        if (otherToken == address(0) || to == address(0)) revert ZeroAddress();
        if (otherToken == address(token)) revert CannotRescueVaultToken();
        if (amount == 0) revert ZeroAmount();

        emit TokenRescued(otherToken, to, amount);
        IERC20(otherToken).safeTransfer(to, amount);
    }

    // -------------------------------------------------------------------------
    // Kill-Switch & Policy Administration (Owner Only)
    // -------------------------------------------------------------------------

    /// @notice Immediately halt all agent-initiated spending across the vault.
    function pause() external onlyOwner {
        if (paused) revert VaultPaused();
        paused = true;
        emit EmergencyPaused(msg.sender, block.timestamp);
    }

    /// @notice Resume agent-initiated spending after an incident is cleared.
    function unpause() external onlyOwner {
        if (!paused) revert VaultNotPaused();
        paused = false;
        emit EmergencyUnpaused(msg.sender, block.timestamp);
    }

    /// @notice Authorize or de-authorize a MilestoneInvoiceEscrow contract for agent funding.
    /// @param escrow Address of the escrow contract.
    /// @param allowed True to trust this escrow contract, false to revoke trust.
    function setEscrowAllowed(address escrow, bool allowed) external onlyOwner {
        if (escrow == address(0)) revert ZeroAddress();
        isEscrowAllowed[escrow] = allowed;
        emit EscrowAllowlistUpdated(escrow, allowed);
    }

    /// @notice Grant or update a scoped spending mandate for an AI agent.
    /// @dev Preserves historical 24h rolling spend buckets so lowering or updating a mandate
    ///      cannot reset recent spend accounting.
    /// @param agent Address of the AI agent signer.
    /// @param maxPerTx Maximum token amount per single transaction.
    /// @param dailyLimit Maximum rolling 24-hour cumulative token spend.
    /// @param expiresAt Unix timestamp after which the mandate automatically expires.
    /// @param enforceAllowlist Whether recipients must be explicitly allowlisted for this agent.
    function configureMandate(
        address agent,
        uint128 maxPerTx,
        uint128 dailyLimit,
        uint64 expiresAt,
        bool enforceAllowlist
    ) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        if (agent == address(this) || agent == owner()) revert InvalidAgent(agent);
        if (maxPerTx == 0 || dailyLimit == 0 || maxPerTx > dailyLimit) {
            revert InvalidMandateLimits(maxPerTx, dailyLimit);
        }
        if (expiresAt <= block.timestamp) {
            revert InvalidExpiry(expiresAt, block.timestamp);
        }

        Mandate storage m = _mandates[agent];
        if (!m.active) {
            activeMandateCount += 1;
        }

        uint32 nextNonce = m.mandateNonce + 1;
        m.active = true;
        m.enforceAllowlist = enforceAllowlist;
        m.maxPerTx = maxPerTx;
        m.dailyLimit = dailyLimit;
        m.expiresAt = expiresAt;
        m.updatedAt = uint64(block.timestamp);
        m.mandateNonce = nextNonce;

        emit MandateConfigured(agent, maxPerTx, dailyLimit, expiresAt, enforceAllowlist, nextNonce);
    }

    /// @notice Instantly revoke an AI agent's spending mandate.
    /// @param agent Address of the AI agent to revoke.
    function revokeMandate(address agent) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        Mandate storage m = _mandates[agent];
        if (!m.active) revert MandateNotActive(agent);

        m.active = false;
        m.updatedAt = uint64(block.timestamp);
        m.mandateNonce += 1;
        activeMandateCount -= 1;

        emit MandateRevoked(agent, m.mandateNonce);
    }

    /// @notice Add or remove a verified recipient on an agent's Confirmation-of-Payee allowlist.
    /// @param agent Agent address.
    /// @param recipient Payee address.
    /// @param allowed Whether payments/escrows to this recipient are permitted.
    function setAgentRecipient(address agent, address recipient, bool allowed) external onlyOwner {
        if (agent == address(0) || recipient == address(0)) revert ZeroAddress();
        isRecipientAllowed[agent][recipient] = allowed;
        emit RecipientAllowlistUpdated(agent, recipient, allowed);
    }

    /// @notice Batch-update an agent's recipient allowlist.
    /// @param agent Agent address.
    /// @param recipients Array of payee addresses.
    /// @param allowedFlags Parallel array of allowlist flags.
    function setAgentRecipients(
        address agent,
        address[] calldata recipients,
        bool[] calldata allowedFlags
    ) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        uint256 len = recipients.length;
        if (len != allowedFlags.length) revert ArrayLengthMismatch(len, allowedFlags.length);

        for (uint256 i = 0; i < len; ++i) {
            address recipient = recipients[i];
            if (recipient == address(0)) revert ZeroAddress();
            isRecipientAllowed[agent][recipient] = allowedFlags[i];
            emit RecipientAllowlistUpdated(agent, recipient, allowedFlags[i]);
        }
    }

    // -------------------------------------------------------------------------
    // Agent Autonomous Spending (Guardrail-Enforced)
    // -------------------------------------------------------------------------

    /// @notice Execute a direct tUSD8 transfer within the calling agent's spending mandate.
    /// @param recipient Verified destination address.
    /// @param amount Amount of settlement tokens to send.
    /// @param memoHash Keccak-256 hash of off-chain invoice/receipt metadata.
    function executePayment(
        address recipient,
        uint256 amount,
        bytes32 memoHash
    ) external nonReentrant {
        uint256 newRollingSpent = _enforceAndRecordSpend(msg.sender, recipient, amount);

        emit AgentPaymentExecuted(msg.sender, recipient, amount, memoHash, newRollingSpent);
        token.safeTransfer(recipient, amount);
    }

    /// @notice Autonomously fund a draft invoice on an allowlisted MilestoneInvoiceEscrow.
    /// @dev Reads invoice terms on-chain from the trusted escrow to enforce Confirmation-of-Payee
    ///      (`payee` allowlist check), `payer == address(this)`, token match, per-tx cap, and
    ///      rolling 24-hour cap, then clears allowance back to zero after funding.
    /// @param escrow Trusted MilestoneInvoiceEscrow contract.
    /// @param invoiceId Identifier of the draft invoice to fund.
    function fundEscrowInvoice(
        IMilestoneInvoiceEscrow escrow,
        uint256 invoiceId
    ) external nonReentrant {
        address escrowAddr = address(escrow);
        if (escrowAddr == address(0)) revert ZeroAddress();
        if (!isEscrowAllowed[escrowAddr]) revert EscrowNotAllowed(escrowAddr);

        address escrowToken = escrow.token();
        if (escrowToken != address(token)) revert EscrowTokenMismatch(address(token), escrowToken);

        IMilestoneInvoiceEscrow.InvoiceView memory inv = escrow.getInvoice(invoiceId);
        if (inv.payer != address(this)) revert EscrowPayerMismatch(address(this), inv.payer);
        if (inv.status != IMilestoneInvoiceEscrow.InvoiceStatus.Draft) {
            revert EscrowInvoiceNotDraft(invoiceId, inv.status);
        }

        // Enforce ALL agent guardrails against the invoice's actual payee and total amount.
        uint256 newRollingSpent = _enforceAndRecordSpend(msg.sender, inv.payee, inv.totalAmount);

        emit AgentEscrowFunded(msg.sender, escrowAddr, invoiceId, inv.payee, inv.totalAmount, newRollingSpent);

        token.forceApprove(escrowAddr, inv.totalAmount);
        escrow.fundInvoice(invoiceId);
        token.forceApprove(escrowAddr, 0);
    }

    // -------------------------------------------------------------------------
    // Owner Escrow Lifecycle Controls (When Vault Is Invoice Payer)
    // -------------------------------------------------------------------------

    /// @notice Originate a draft milestone invoice where this vault is the payer.
    function createEscrowInvoice(
        IMilestoneInvoiceEscrow escrow,
        address payee,
        address arbiter,
        uint64 deadline,
        bytes32 invoiceHash,
        uint128[] calldata milestoneAmounts,
        bytes32[] calldata deliverableHashes
    ) external onlyOwner nonReentrant returns (uint256 invoiceId) {
        address escrowAddr = address(escrow);
        if (escrowAddr == address(0)) revert ZeroAddress();
        if (!isEscrowAllowed[escrowAddr]) revert EscrowNotAllowed(escrowAddr);

        invoiceId = escrow.createInvoice(
            address(this),
            payee,
            arbiter,
            deadline,
            invoiceHash,
            milestoneAmounts,
            deliverableHashes
        );
        emit OwnerEscrowInvoiceCreated(escrowAddr, invoiceId, payee);
    }

    /// @notice Cancel an unfunded draft invoice where this vault is the payer.
    function cancelEscrowDraft(
        IMilestoneInvoiceEscrow escrow,
        uint256 invoiceId
    ) external onlyOwner nonReentrant {
        address escrowAddr = address(escrow);
        if (escrowAddr == address(0)) revert ZeroAddress();
        if (!isEscrowAllowed[escrowAddr]) revert EscrowNotAllowed(escrowAddr);

        emit OwnerEscrowDraftCancelled(escrowAddr, invoiceId);
        escrow.cancelDraft(invoiceId);
    }

    /// @notice Approve and release a completed milestone for an invoice funded by this vault.
    function releaseEscrowMilestone(
        IMilestoneInvoiceEscrow escrow,
        uint256 invoiceId,
        uint256 milestoneIndex
    ) external onlyOwner nonReentrant {
        address escrowAddr = address(escrow);
        if (escrowAddr == address(0)) revert ZeroAddress();
        if (!isEscrowAllowed[escrowAddr]) revert EscrowNotAllowed(escrowAddr);

        emit OwnerEscrowMilestoneReleased(escrowAddr, invoiceId, milestoneIndex);
        escrow.releaseMilestone(invoiceId, milestoneIndex);
    }

    /// @notice Open a dispute on a funded invoice where this vault is the payer.
    function openEscrowDispute(
        IMilestoneInvoiceEscrow escrow,
        uint256 invoiceId,
        bytes32 reasonHash
    ) external onlyOwner nonReentrant {
        address escrowAddr = address(escrow);
        if (escrowAddr == address(0)) revert ZeroAddress();
        if (!isEscrowAllowed[escrowAddr]) revert EscrowNotAllowed(escrowAddr);

        emit OwnerEscrowDisputeOpened(escrowAddr, invoiceId, reasonHash);
        escrow.openDispute(invoiceId, reasonHash);
    }

    /// @notice Claim an expired invoice timeout refund back into this vault.
    function claimEscrowRefund(
        IMilestoneInvoiceEscrow escrow,
        uint256 invoiceId
    ) external onlyOwner nonReentrant {
        address escrowAddr = address(escrow);
        if (escrowAddr == address(0)) revert ZeroAddress();
        if (!isEscrowAllowed[escrowAddr]) revert EscrowNotAllowed(escrowAddr);

        emit OwnerEscrowRefundClaimed(escrowAddr, invoiceId);
        escrow.claimTimeoutRefund(invoiceId);
    }

    // -------------------------------------------------------------------------
    // Read-Only Inspection & Guardrail Pre-Flight Helpers
    // -------------------------------------------------------------------------

    /// @notice Return the full mandate struct for an agent.
    function getMandate(address agent) external view returns (Mandate memory) {
        return _mandates[agent];
    }

    /// @notice Compute an agent's cumulative spend over the trailing 24 hourly buckets.
    function getRollingSpent24h(address agent) public view returns (uint256 spent) {
        uint64 currentHour = _currentHourIndex();
        mapping(uint64 => uint128) storage agentHours = _hourlySpent[agent];

        for (uint64 i = 0; i < WINDOW_HOURS; ++i) {
            spent += agentHours[currentHour - i];
        }
    }

    /// @notice Return remaining rolling 24h budget for an agent (0 if inactive/expired/over cap).
    function getRemainingDailyBudget(address agent) external view returns (uint256) {
        Mandate storage m = _mandates[agent];
        if (!m.active || block.timestamp >= m.expiresAt) return 0;

        uint256 spent = getRollingSpent24h(agent);
        if (spent >= m.dailyLimit) return 0;
        return uint256(m.dailyLimit) - spent;
    }

    /// @notice Read-only pre-flight guardrail evaluator for dashboards and simulators.
    function previewAgentSpend(
        address agent,
        address recipient,
        uint256 amount
    )
        external
        view
        returns (
            bool allowed,
            string memory reason,
            uint256 rollingSpent24h,
            uint256 remaining24h,
            uint256 vaultBalance
        )
    {
        rollingSpent24h = getRollingSpent24h(agent);
        vaultBalance = token.balanceOf(address(this));
        Mandate storage m = _mandates[agent];

        if (m.dailyLimit > rollingSpent24h) {
            remaining24h = uint256(m.dailyLimit) - rollingSpent24h;
        }

        if (paused) return (false, "VaultPaused", rollingSpent24h, remaining24h, vaultBalance);
        if (!m.active) return (false, "MandateNotActive", rollingSpent24h, remaining24h, vaultBalance);
        if (block.timestamp >= m.expiresAt) return (false, "MandateExpired", rollingSpent24h, remaining24h, vaultBalance);
        if (recipient == address(0)) return (false, "ZeroAddress", rollingSpent24h, remaining24h, vaultBalance);
        if (amount == 0) return (false, "ZeroAmount", rollingSpent24h, remaining24h, vaultBalance);
        if (m.enforceAllowlist && !isRecipientAllowed[agent][recipient]) {
            return (false, "RecipientNotAllowed", rollingSpent24h, remaining24h, vaultBalance);
        }
        if (amount > m.maxPerTx) return (false, "ExceedsPerTxCap", rollingSpent24h, remaining24h, vaultBalance);
        if (amount > remaining24h) return (false, "ExceedsRollingDailyCap", rollingSpent24h, remaining24h, vaultBalance);
        if (amount > vaultBalance) return (false, "InsufficientVaultBalance", rollingSpent24h, remaining24h, vaultBalance);

        return (true, "OK", rollingSpent24h, remaining24h, vaultBalance);
    }

    /// @notice Return high-level vault metrics in a single RPC call.
    function getVaultSummary() external view returns (VaultSummary memory) {
        return VaultSummary({
            vaultOwner: owner(),
            asset: address(token),
            isPaused: paused,
            balance: token.balanceOf(address(this)),
            totalSpentAllTime: totalSpentAllTime,
            activeMandateCount: activeMandateCount
        });
    }

    // -------------------------------------------------------------------------
    // Internal Guardrail Engine
    // -------------------------------------------------------------------------

    function _enforceAndRecordSpend(
        address agent,
        address recipient,
        uint256 amount
    ) internal returns (uint256 newRollingSpent) {
        Mandate storage m = _validateMandateAndRecipient(agent, recipient, amount);
        uint256 rollingSpent = _validateBudgetAndLiquidity(agent, m, amount);
        newRollingSpent = _recordSpend(agent, m, amount, rollingSpent);
    }

    function _validateMandateAndRecipient(
        address agent,
        address recipient,
        uint256 amount
    ) internal view returns (Mandate storage m) {
        if (paused) revert VaultPaused();

        m = _mandates[agent];
        if (!m.active) revert MandateNotActive(agent);
        if (block.timestamp >= m.expiresAt) revert MandateExpired(agent, m.expiresAt, block.timestamp);
        if (recipient == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (m.enforceAllowlist && !isRecipientAllowed[agent][recipient]) {
            revert RecipientNotAllowed(agent, recipient);
        }
    }

    function _validateBudgetAndLiquidity(
        address agent,
        Mandate storage m,
        uint256 amount
    ) internal view returns (uint256 rollingSpent) {
        if (amount > m.maxPerTx) revert ExceedsPerTxCap(amount, m.maxPerTx);

        rollingSpent = getRollingSpent24h(agent);
        uint256 remaining24h = m.dailyLimit > rollingSpent ? uint256(m.dailyLimit) - rollingSpent : 0;
        if (amount > remaining24h) revert ExceedsRollingDailyCap(amount, remaining24h);

        uint256 available = token.balanceOf(address(this));
        if (amount > available) revert InsufficientVaultBalance(amount, available);
    }

    function _recordSpend(
        address agent,
        Mandate storage m,
        uint256 amount,
        uint256 rollingSpent
    ) internal returns (uint256 newRollingSpent) {
        // Safe downcast: amount <= m.maxPerTx <= m.dailyLimit <= type(uint128).max,
        // and rollingSpent + amount <= m.dailyLimit <= type(uint128).max.
        uint64 currentHour = _currentHourIndex();
        // forge-lint: disable-next-line(unsafe-typecast)
        _hourlySpent[agent][currentHour] += uint128(amount);

        m.totalSpent += amount;
        totalSpentAllTime += amount;
        newRollingSpent = rollingSpent + amount;
    }

    /// @dev Offset by `WINDOW_HOURS` so `currentHour - i` never underflows for `i in [0, 23]`
    ///      even when `block.timestamp < 86400` in fresh local test environments.
    function _currentHourIndex() internal view returns (uint64) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64((block.timestamp / BUCKET_SECONDS) + WINDOW_HOURS);
    }
}
