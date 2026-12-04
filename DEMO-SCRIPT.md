# AevumGuard — 3.5-Minute Live Demo Day Speaker Script

> **Target Event:** QDay Aevum Builder Challenge #1 — Demo Day (**Dec 15, 2026 · 06:00 UTC / 14:00 UTC+8**)  
> **Target Duration:** **3 minutes 30 seconds** *(leaves 1.5 minutes inside the 3–5 min slot for judge Q&A)*  
> **Pre-Flight Setup (5 min before call):**
> - Open AevumGuard web app in full screen (Tab 1: `Mandate & Vault` visible, live Chain `44005` block telemetry green in header).
> - Have MetaMask / browser wallet connected to QDay Aevum Testnet (`Chain ID 44005`) with funded `tQDAY` + `tUSD8` AND deployed `AgentSpendingVault` + `MilestoneInvoiceEscrow` pre-bound — **or** keep **Interactive Sim Mode** one click away as an instant zero-latency backup if RPC lags during screen share.
> - Open `https://explorer-test.qday.info` in a second browser tab ready to show verified transactions.

---

## Timed Walkthrough (`0:00` – `3:30`)

### `[0:00 – 0:30]` The Hook & Problem (30 sec)
- **Screen:** `Mandate & Vault` header & KPI cards (point to live `QDay Aevum · 44005` block number and real `tUSD8` supply ticker).
- **Say:**
  > "Hi judges — I'm presenting **AevumGuard**, a non-custodial `tUSD8` spending vault and milestone invoice escrow built natively for QDay Aevum's agentic payment layer.  
  > Today, if a business wants an AI agent to pay cloud invoices or contractors in stablecoins, handing it a raw wallet means one prompt injection or loop drains the entire treasury. AevumGuard solves this with deterministic, on-chain spending guardrails — no off-chain trust required."

### `[0:30 – 1:10]` Scoped AI Mandate & Confirmation of Payee (40 sec)
- **Screen:** `Mandate & Vault` tab -> point to Vault Balance (`4,750 tUSD8`), Rolling 24h Gauge (`250 / 500 tUSD8`), Per-Tx Cap (`250 tUSD8`), and the Confirmation-of-Payee Allowlist panel.
- **Action:** Point to the allowlisted vendors (*QDay Cloud Compute Labs*, *Veritas Security Auditors*) vs the blocked rogue wallet, and show the `AI Agent Mandate Builder`.
- **Say:**
  > "The human treasury owner holds `Ownable2Step` custody of `tUSD8` inside `AgentSpendingVault.sol`. Here we grant our AI agent a strictly scoped mandate: `250 tUSD8` per transaction, a **true rolling 24-hour limit** of `500 tUSD8` using a 24-bucket hourly ledger — not a naive midnight-reset cap — an expiry timestamp, and mandatory **Confirmation-of-Payee** allowlisting."

### `[1:10 – 2:10]` Live Guardrail Attack Simulator (60 sec — The Showstopper!)
- **Screen:** Switch to **`Guardrail Attack Simulator`** tab.
- **Action 1:** Click **`Run`** on **"1. Prompt-Injection Rogue Payee"** (`120 tUSD8` to unverified wallet).
  - *Point to the red EVM Execution Trace showing step 5 failing with exact custom error `RecipientNotAllowed` and 4-byte selector.*
- **Action 2:** Click **`Run`** on **"3. Midnight 2x Rolling-Cap Bypass"** (warps `+10m` past `00:00 UTC` and attempts overspend).
  - *Point to step 7 failing with `ExceedsRollingDailyCap`.*
- **Action 3:** Click **`Kill-Switch`** in the top bar (turns red `PAUSED`) -> click **`Run`** on **"4. Spend Under Active Kill-Switch"** -> reverts `VaultPaused()`. Then toggle **Resume** and click **"5. Legitimate Verified Vendor Payment"** -> settles green!
- **Say:**
  > "Watch what happens when our AI agent gets prompt-injected. First, it tries to wire `120 tUSD8` to a phishing wallet — **blocked deterministically** with `RecipientNotAllowed`. Next, it waits past midnight UTC to attempt a classic 2× boundary bypass — **blocked** by our rolling 24-hour ledger with `ExceedsRollingDailyCap`. And if our security team hits the global **Kill-Switch**, even a tiny verified payment reverts `VaultPaused()`, while the human owner can still withdraw 100% of vault `tUSD8` at any time."

### `[2:10 – 3:00]` Autonomous Escrow Funding, Milestone Release & Neutral Dispute Split (50 sec)
- **Screen:** Switch to **`Milestone Escrow`** tab.
- **Action 1:** On **Invoice #3 (Unverified Payee)**, click **`Test Agent Fund (Expect CoP Revert!)`** -> show that even through `MilestoneInvoiceEscrow`, the vault inspects the invoice's real `payee` on-chain and blocks funding!
- **Action 2:** On **Invoice #2 (Allowlisted QDay Cloud Compute Labs, `180 tUSD8`)**, click **`AI Agent Fund Escrow`** -> flips `Draft` -> `Funded`, updates rolling 24h meter, and resets ERC-20 allowance back to `0`.
- **Action 3:** On **Invoice #1**, click **`Approve & Release`** on M2 — OR click **`Open Dispute`** and drag the **Neutral Arbiter Split Slider** (`60% Payee / 40% Vault Refund`) -> click **`Execute Arbiter Split`**. Click an **`Explorer`** deep link to `explorer-test.qday.info`.
- **Say:**
  > "For vendor work, AevumGuard pairs the vault with `MilestoneInvoiceEscrow.sol`. Notice Invoice #3 targets an unverified payee: the vault reads `getInvoice()` on-chain and rejects funding. Invoice #2 is verified, so the AI agent autonomously funds all milestones within its cap and zeroes allowance immediately. From there, the human owner releases milestones, claims a permissionless timeout refund if deadlines pass, or invokes a neutral arbiter who splits remaining funds strictly between payee and vault with zero extraction."

### `[3:00 – 3:30]` Security Rigor & Closing (30 sec)
- **Screen:** Switch to **`Audit & Receipts`** tab showing the 4 proof cards + live audit log.
- **Say:**
  > "Under the hood, we inspected Chain `44005` block headers and `tUSD8`'s live FiatTokenV2 proxy, targeted `evm_version = paris` on `solc 0.8.39`, and verified the contracts with **29 passing unit, fuzz, and 2,048-call stateful invariant tests**, **>98.5% line / 100% function coverage**, **2 live QDay fork tests against real `tUSD8`**, and **zero High or Medium Slither findings**. Thank you — happy to take any questions!"

---

## Rapid Judge Q&A Cheat Sheet
- **Q: Why `evm_version = "paris"` on `solc 0.8.39`?**  
  *A:* Live RPC block inspection on Chain `44005` showed Shanghai `withdrawalsRoot` without Cancun EIP-4844 blob fields; targeting `paris` prevents `INVALID OPCODE` deployment issues across all EVM nodes.
- **Q: What stops a rogue agent from calling `fundEscrowInvoice` against a fake escrow contract it deployed?**  
  *A:* `AgentSpendingVault` maintains an owner-controlled `isEscrowAllowed` registry AND independently verifies `escrow.token() == token`, `inv.payer == address(vault)`, `inv.status == Draft`, and `isRecipientAllowed[agent][inv.payee]` before approving exact `totalAmount` and immediately resetting allowance to `0`.
- **Q: Can an owner's funds get stuck if they hit the emergency kill-switch?**  
  *A:* Never — `withdraw()` and `emergencyWithdrawAll()` intentionally remain callable while `paused == true`, and `claimTimeoutRefund()` on the escrow is permissionless after deadline while always returning 100% of remaining funds strictly to `payer`.
- **Q: How does this integrate with QDay's Phase 1.5 Agent Wallets & x402 roadmap?**  
  *A:* AevumGuard is ready on Aevum Testnet today for any EOA or ERC-4337 smart account signer, and its scoped mandate + `executePayment(recipient, amount, memoHash)` primitive directly serves as the treasury-backed settlement engine behind x402 HTTP 402 facilitators.
