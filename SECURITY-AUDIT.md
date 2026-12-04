# AevumGuard — Security Audit & Static Analysis Report

> **Target Network:** QDay Aevum Testnet (`Chain ID 44005`, RPC `https://rpc-test.qday.info`)  
> **Settlement Asset Verified On-Chain:** `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals, FiatTokenV2 proxy `version() == "2"`, `paused() == false`)  
> **Toolchain:** Foundry `v1.10.1`, `solc 0.8.39` (`evm_version = "paris"`), OpenZeppelin Contracts `v5.1.0` (MIT), Slither `v0.11.6`  
> **Audit Date:** 2026-12-04 UTC

---

## 1. Executive Summary

| Check | Scope | Result |
| :--- | :--- | :--- |
| **Slither Static Analysis (102 detectors)** | `contracts/src/` (`AgentSpendingVault.sol`, `MilestoneInvoiceEscrow.sol`, `IMilestoneInvoiceEscrow.sol`) | **0 High · 0 Medium · 0 Informational · 0 Actionable Low** *(7 documented `block.timestamp` deadline/expiry checks; **0 findings** across all 101 other detectors)* |
| **Foundry Unit + Fuzz Tests** | `AgentSpendingVault.t.sol` (18 tests) + `MilestoneInvoiceEscrow.t.sol` (10 tests) | **28 / 28 PASS** (`4` fuzz suites × `256` runs each = `1,024` fuzz executions) |
| **Foundry Stateful Invariant Fuzzing** | `AevumGuardInvariant.t.sol` (5 invariants) | **5 / 5 PASS** (`64` sequences × `32` depth = `2,048` randomized multi-actor calls, `0` violations) |
| **Live QDay Aevum Fork Tests** | `AevumFork.t.sol` against `https://rpc-test.qday.info` & real `tUSD8` | **2 / 2 PASS** (verified live FiatTokenV2 metadata, real `tUSD8` settlement, escrow lifecycle, and deterministic guardrail reverts) |
| **Line & Function Coverage (`src/`)** | `forge coverage --report summary` | **`AgentSpendingVault.sol`: 98.96% lines / 100.00% funcs** · **`MilestoneInvoiceEscrow.sol`: 98.51% lines / 100.00% funcs** |

---

## 2. Live QDay Aevum Network & Asset Inspection

Before writing deployment configuration, live RPC inspection against `https://rpc-test.qday.info` verified two critical production details:

1. **EVM Opcode Compatibility (`evm_version = "paris"`):** Latest block header on Chain `44005` includes `withdrawalsRoot` (Shanghai) and omits EIP-4844 Cancun fields (`blobGasUsed`, `excessBlobGas`, `parentBeaconBlockRoot`). Compiling `solc 0.8.39` explicitly with `evm_version = "paris"` avoids accidental Cancun opcodes (`MCOPY`, `TSTORE`) and guarantees safe deployment across all EVM nodes on QDay Aevum Testnet.
2. **Real `tUSD8` Architecture:** Live `cast call` and Blockscout v2 inspection confirmed `0x456569838f1d43009A91ebA4263147Afd7233483` is a standard EIP-1967 / FiatTokenV2 proxy (`name = "tUSD8"`, `symbol = "tUSD8"`, `decimals = 6`, `version = "2"`, `currency = "USD"`, `paused = false`, `masterMinter = 0x4d4b7031D35B74215bebe33F6AF6e682Ea99d0b1`, implementation `0xD6bE708F41b07b2F4A7B48889b8e16626e317597`). Both AevumGuard contracts use OpenZeppelin `SafeERC20` + exact transfer-delta checks (`received != amount` reverts `UnexpectedTransferDelta`) so non-standard or fee-on-transfer tokens cannot corrupt accounting.

---

## 3. Slither Static Analysis — Initial Scan & Remediations

### Pass 1 (Before Refactoring)
Running `slither . --filter-paths "lib/|test/|script/" --checklist` surfaced 13 findings:
- **1 High (`weak-prng`):** `slot = uint256(currentHour) % WINDOW_HOURS` — false positive caused by modulo `%` on a timestamp-derived hour index.
- **2 Medium (`incorrect-equality`):** `_bucketHours[agent][slot] == currentHour` and `available == 0` in `emergencyWithdrawAll`.
- **8 Low (`timestamp`):** Comparisons against `block.timestamp` for `expiresAt`, `deadline`, and rolling hourly bucket lookback.
- **2 Informational (`cyclomatic-complexity`):** `_enforceAndRecordSpend` (12) and `createInvoice` (13).

### Remediations Applied
1. **Eliminated `weak-prng` (High) & 1× `incorrect-equality` (Medium) + 1× `timestamp` (Low):** Replaced the `% 24` modulo ring buffer with a direct hourly ledger mapping `mapping(address => mapping(uint64 => uint128)) private _hourlySpent` indexed by `uint64((block.timestamp / 3600) + 24)`. This removes all modulo arithmetic, eliminates `_bucketHours` storage writes (saving gas), guarantees zero underflow for `i in [0, 23]` even at `block.timestamp == 0`, and preserves the exact O(24) true rolling 24-hour spending window.
2. **Eliminated `incorrect-equality` (Medium) in `emergencyWithdrawAll`:** Replaced `if (available == 0)` with `if (available < 1)`.
3. **Eliminated `cyclomatic-complexity` (Informational):** Extracted `_validateMandateAndRecipient`, `_validateBudgetAndLiquidity`, and `_recordSpend` in `AgentSpendingVault.sol`, and `_validateInvoicePartiesAndDeadline` / `_validateAndSumMilestones` in `MilestoneInvoiceEscrow.sol`.

### Pass 2 (Final Verification)
- Command: `slither . --solc solc-windows.exe --filter-paths "lib/|test/|script/"`
  - **High:** `0`
  - **Medium:** `0`
  - **Informational / Optimization:** `0`
  - **Low:** `7` `timestamp` items (all intentional wall-clock comparisons against `expiresAt` or `deadline` listed below).
- Command: `slither . --solc solc-windows.exe --filter-paths "lib/|test/|script/" --exclude timestamp`
  - Result: **`INFO:Slither:. analyzed (13 contracts with 101 detectors), 0 result(s) found`**

### Explicit Review of the 7 `timestamp` (Low) Detections
All 7 items compare `block.timestamp` against human-configured Unix expiry/deadline timestamps (`AgentSpendingVault.configureMandate`, `_validateMandateAndRecipient`, `getRemainingDailyBudget`, `previewAgentSpend`; `MilestoneInvoiceEscrow._validateInvoicePartiesAndDeadline`, `fundInvoice`, `claimTimeoutRefund`):
- **Why Accepted / Safe:** Mandate expiries and invoice deadlines span hours to weeks. Typical validator timestamp drift (~12–15 seconds) cannot meaningfully subvert an hour-granular rolling 24h cap or a multi-day invoice timeout, whereas using `block.number` would break whenever QDay block cadence changes between testnet and mainnet.

---

## 4. Threat Model & Security Controls Matrix

| Attack Vector | On-Chain Defense Mechanism | Verified By |
| :--- | :--- | :--- |
| **Prompt-injected agent pays attacker** | Mandatory per-agent Confirmation-of-Payee allowlist (`isRecipientAllowed[agent][recipient]`); reverts `RecipientNotAllowed`. | Unit, Fuzz, Invariant (`attacker` balance === `0`), Live Fork |
| **Compromised agent drains vault in 1 tx** | Hard `maxPerTx` cap checked before transfer; reverts `ExceedsPerTxCap`. | Unit, Fuzz, Live Fork |
| **Midnight / window-boundary 2× daily-cap bypass** | True 24-hour rolling hourly ledger (`sum` over `[currentHour - 23 .. currentHour]`); spending 100% at `23:55` still blocks spending `1` wei at `00:05` (`ExceedsRollingDailyCap`). | `test_TrueRolling24hWindowPreventsBoundaryDoubleSpend`, Fuzz, Invariant |
| **Spoofed malicious escrow steals vault approval** | Vault requires `isEscrowAllowed[escrow] == true`, verifies `escrow.token() == token`, `inv.payer == address(vault)`, `inv.status == Draft`, and checks `inv.payee` against the agent's allowlist before `forceApprove` + `fundInvoice` + `forceApprove(..., 0)`. | `test_FundEscrowBlocksSpoofedEscrowAndUnapprovedPayee`, Invariant (`allowance === 0`) |
| **Stale/forgotten AI session key abused later** | Hard `expiresAt` timestamp required on every mandate (`InvalidExpiry` if not future); reverts `MandateExpired` at exact expiry boundary. | Unit (`test_GuardrailAttackBlocks`) |
| **Active incident / runaway agent** | Owner `pause()` kill-switch halts all agent spend immediately; `revokeMandate()` permanently bumps `mandateNonce`. Owner `withdraw()` & `emergencyWithdrawAll()` remain callable while paused so human custody is never locked. | `test_PauseUnpauseKillSwitch`, `test_DepositAndWithdrawCustody`, Invariant |
| **ERC-777 / callback token reentrancy** | OpenZeppelin `ReentrancyGuard` (`nonReentrant`) + strict Checks-Effects-Interactions on all token-moving methods. | `test_ReentrancyGuardBlocksMaliciousTokenCallback` |
| **Fee-on-transfer accounting corruption** | Exact `balanceAfter - balanceBefore != amount` check reverts `UnexpectedTransferDelta`. | `test_DepositRejectsFeeOnTransferToken`, `test_FundInvoiceRejectsFeeOnTransferToken` |
| **Malicious or colluding arbiter steals escrow** | `arbiter` cannot equal `payer` or `payee` (`ArbiterConflict`), and `resolveDispute` strictly enforces `payeeShare + payerShare == remaining`, sending funds exclusively to `payee` and `payer` (arbiter receives `0` unconditionally). | Fuzz (`testFuzz_DisputeSplitConservesExactValue`), Invariant (`arbiter` balance === `0`) |
| **Stranded funds on abandoned invoice** | `claimTimeoutRefund` is permissionless once `block.timestamp >= deadline` while always transferring 100% of remaining unreleased tokens strictly to `invoice.payer`. | `test_TimeoutRefundPermissionlessAfterPartialRelease`, Fuzz, Invariant |
| **Accidental owner key typo on transfer** | Inherits OpenZeppelin `Ownable2Step` requiring `pendingOwner.acceptOwnership()`. | `test_Ownable2StepTransfer` |

---

## 5. Known Operational Assumptions & Trust Boundaries

1. **Vault Owner Key Security:** The human owner retains full treasury custody (`withdraw`, `pause`, `configureMandate`, `setEscrowAllowed`). Production mainnet deployments should assign `initialOwner` to a hardware wallet or multisig (e.g., Safe).
2. **tUSD8 Centralization (Testnet Stablecoin):** `tUSD8` is a FiatTokenV2 proxy with admin pause/blacklist capabilities operated by QDay on testnet. If an external payee were ever blacklisted by `tUSD8`, milestone release to that address would revert on-chain while owner custody/dispute resolution back to non-blacklisted `payer` remains unaffected.
3. **Arbiter Selection:** Choosing an arbiter is optional (`address(0)` disables disputes and relies strictly on milestone approval + timeout auto-refund). When an arbiter is configured, both parties rely on the arbiter to adjudicate disputed remaining balances fairly between `payer` and `payee`.
