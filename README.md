# AevumGuard — Programmable `tUSD8` Invoice Escrow & Scoped AI-Agent Spending Vault

> **Built for QDay Aevum Builder Challenge #1** · **Tracks:** Native AI Assistants · Invoice Payments · Confirmation of Payee  
> **Live Demo Console:** [https://aevum-guard-ten.vercel.app](https://aevum-guard-ten.vercel.app) · **Source Repo:** [https://github.com/liveMonment/aevum-guard](https://github.com/liveMonment/aevum-guard)  
> **Network:** QDay Aevum Testnet (`Chain ID 44005` / `0xABE5`) · **Settlement Asset:** `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`, 6-dec FiatTokenV2 proxy) · **Owner Reference:** `0xd29dd4659b19fbf1db15bfa1d61f825c43eeefb6` · **License:** MIT

AevumGuard delivers one complete, hardened, end-to-end stablecoin payment workflow for the agentic economy: **a human treasury owner retains non-custodial ownership of `tUSD8` while granting mathematically bounded spending mandates to AI agents**, paired with **deterministic multi-milestone `tUSD8` invoice escrow** featuring Confirmation-of-Payee enforcement, permissionless deadline auto-refunds, and zero-extraction neutral dispute resolution.

---

## 1. The Problem We Solve

Giving an autonomous AI agent a raw EOA private key funded with stablecoins creates catastrophic blast radius:
- **Prompt injection or hallucination** can redirect a legitimate vendor payment to an attacker wallet.
- **Unbounded transaction loops** can drain an entire treasury in seconds.
- **Naive fixed-UTC-day spending limits** suffer from the **midnight boundary double-spend attack** (spending 100% at `23:55 UTC` and another 100% at `00:05 UTC` = `2×` the intended daily cap in 10 minutes).
- **Direct wire transfers to service vendors** lack deliverable milestones, timeout refund guarantees, or fair dispute splits.

**AevumGuard enforces every control deterministically on-chain on QDay Aevum Testnet (`44005`)** — never trusting off-chain prompts or middleware.

---

## 2. System Architecture

```mermaid
flowchart LR
    Owner["Human Treasury Owner\n(Ownable2Step Custody)"]
    Agent["AI Operations Agent\n(Scoped Signer)"]
    Vault["AgentSpendingVault.sol\n- Per-Tx Cap\n- True Rolling 24h Hourly Ledger\n- Confirmation-of-Payee Allowlist\n- Mandate Expiry + Nonce\n- Global Kill-Switch Pause"]
    Escrow["MilestoneInvoiceEscrow.sol\n- Multi-Milestone tUSD8 Lock (<=16)\n- Payer Milestone Release\n- Permissionless Timeout Auto-Refund\n- Neutral Arbiter Split (0 Fee)"]
    TUSD8["QDay Aevum tUSD8\n0x4565...3483\n(6-dec FiatTokenV2)"]
    Payee["Verified Vendor / Payee\n(Allowlisted)"]
    Arbiter["Neutral Arbiter\n(Optional Dispute Split)"]

    Owner -- "deposit / withdraw / pause / configureMandate / setAgentRecipient" --> Vault
    Agent -- "executePayment (direct)" --> Vault
    Agent -- "fundEscrowInvoice (checks escrow + payee + caps)" --> Vault
    Vault -- "SafeERC20 transfer (within guardrails)" --> Payee
    Vault -- "forceApprove -> fundInvoice -> approve(0)" --> Escrow
    Owner -- "releaseEscrowMilestone / openEscrowDispute / claimEscrowRefund" --> Vault
    Escrow -- "Milestone release / Payee dispute share" --> Payee
    Escrow -- "Timeout refund / Payer dispute share" --> Vault
    Arbiter -- "resolveDispute (payeeShare + payerShare == remaining)" --> Escrow
    Vault -. "settles" .-> TUSD8
    Escrow -. "settles" .-> TUSD8
```

---

## 3. Core Smart Contracts (`contracts/src/`)

| Contract | Purpose | Key Safety & Innovation Highlights |
| :--- | :--- | :--- |
| **[`AgentSpendingVault.sol`](./contracts/src/AgentSpendingVault.sol)** | Non-custodial `tUSD8` treasury & AI-agent guardrail engine | `Ownable2Step`, `ReentrancyGuard`, `SafeERC20`, exact transfer-delta checks (`UnexpectedTransferDelta`), **true rolling 24h hourly spend ledger** (zero midnight-boundary double-spend), per-tx cap, Confirmation-of-Payee allowlist, mandatory expiry timestamp, trusted-escrow allowlist + zero dangling allowance after `fundEscrowInvoice()`, and emergency `pause()` that **never locks owner withdrawals**. |
| **[`MilestoneInvoiceEscrow.sol`](./contracts/src/MilestoneInvoiceEscrow.sol)** | Deterministic `tUSD8` multi-milestone invoice escrow | Up to `16` deliverables per invoice, supports both human payers and `AgentSpendingVault` payers, out-of-order milestone approvals, **permissionless post-deadline auto-refund strictly back to `payer`**, and optional neutral arbiter dispute splitting with **strict 100% value conservation** (`arbiter` can never receive funds or conflict with `payer`/`payee`). |
| **[`IMilestoneInvoiceEscrow.sol`](./contracts/src/interfaces/IMilestoneInvoiceEscrow.sol)** | Typed cross-contract interface | Allows `AgentSpendingVault` to inspect `escrow.token()` and `escrow.getInvoice(id)` on-chain to verify `payer == vault` and `payee` allowlist status before approving `tUSD8`. |

---

## 4. QDay Aevum Testnet (`Chain ID 44005`) Integration Details

Live on-chain verification against `https://rpc-test.qday.info`:

| Parameter | Verified Value |
| :--- | :--- |
| **Network Name** | QDay Aevum Testnet |
| **Chain ID** | `44005` (`0xABE5`) |
| **JSON-RPC URL** | `https://rpc-test.qday.info` (`wss://rpc-test.qday.info`) |
| **Block Explorer** | `https://explorer-test.qday.info` |
| **Native Gas Token** | `tQDAY` (18 decimals, free faucet at `https://qday.io/build`) |
| **Test Stablecoin (`tUSD8`)** | `0x456569838f1d43009A91ebA4263147Afd7233483` (`decimals = 6`, `version = "2"`, FiatTokenV2 proxy) |
| **Compiler Target** | `solc 0.8.39` with **`evm_version = "paris"`** *(verified live Chain `44005` block headers include Shanghai `withdrawalsRoot` and omit Cancun EIP-4844 blob fields — targeting `paris` prevents unsupported-opcode deployment reverts)* |

---

## 5. Verification, Testing & Static Analysis Summary

Full details in **[`SECURITY-AUDIT.md`](./SECURITY-AUDIT.md)**:

- **Foundry Unit + Fuzz Tests:** **28 / 28 PASS** (`4` fuzz suites × `256` runs = `1,024` fuzz cases)
- **Foundry Stateful Invariant Suite:** **5 / 5 PASS** (`64` sequences × `32` depth = `2,048` randomized multi-actor calls; verifies 100% token conservation, `0` attacker/arbiter leakage, rolling 24h ceiling, escrow solvency, zero paused spend, and zero dangling allowance)
- **Live QDay Aevum Testnet Fork Tests:** **2 / 2 PASS** against `https://rpc-test.qday.info` interacting with the **real deployed `tUSD8` contract**
- **Test Coverage (`contracts/src/`):**
  - `AgentSpendingVault.sol`: **98.96% lines · 100.00% functions**
  - `MilestoneInvoiceEscrow.sol`: **98.51% lines · 100.00% functions**
- **Slither (`v0.11.6`, 102 detectors):** **0 High · 0 Medium · 0 Informational · 0 Actionable Low** (`0` findings across all `101` non-timestamp detectors; `7` documented wall-clock `block.timestamp` deadline/expiry checks)

---

## 6. Interactive Web Dashboard & Visual Walkthrough

AevumGuard ships with a dual-mode Next.js 15 + `viem` dark-fintech console (`web/`) that works **immediately in Interactive Simulation Mode** (using real compiled ABI selectors + live QDay Chain `44005` RPC telemetry) AND connects 1-click via EIP-3085 to **Live QDay Aevum Testnet (`44005`)**:

### Mandate Builder & Non-Custodial `tUSD8` Vault
![AevumGuard Executive Dashboard](./docs/screenshots/01-dashboard.png)

### Guardrail Attack Simulator (Deterministic ABI Custom Error Reverts)
![AevumGuard Guardrail Attack Simulator](./docs/screenshots/02-guardrail-revert.png)

### Milestone Invoice Escrow & Neutral Arbiter Dispute Split
![AevumGuard Milestone Invoice Escrow](./docs/screenshots/03-escrow-milestones.png)

---

## 7. Quick Start — Contracts & Frontend

### 7.1 Smart Contracts (Foundry)

```bash
cd contracts

# 1. Run full offline unit, fuzz, and stateful invariant suites
forge test --no-match-contract AevumForkTest -vv

# 2. Run coverage report
forge coverage --no-match-contract AevumForkTest --report summary

# 3. Run live fork test against QDay Aevum Testnet (Chain 44005) & real tUSD8
forge test --match-contract AevumForkTest --fork-url https://rpc-test.qday.info -vv

# 4. Run Slither static analysis
slither . --filter-paths "lib/|test/|script/" --exclude timestamp
```

### 7.2 Deploy to QDay Aevum Testnet (`Chain ID 44005`)

1. Claim free `tQDAY` gas (5 `tQDAY` / 24h) and `tUSD8` test stablecoins from the official QDay Aevum Faucet at **[https://faucet.qday.info/en](https://faucet.qday.info/en)** (also linked from [https://qday.io/build](https://qday.io/build)).
2. Copy `contracts/.env.example` to `contracts/.env`, set your **testnet-only** `PRIVATE_KEY`, and optionally set `VAULT_OWNER=0xd29dd4659b19fbf1db15bfa1d61f825c43eeefb6`.
3. Broadcast and verify on Blockscout (`explorer-test.qday.info`):

```bash
cd contracts
forge script script/DeployAevumGuard.s.sol:DeployAevumGuard \
  --rpc-url https://rpc-test.qday.info \
  --broadcast \
  --verify \
  --verifier blockscout \
  --verifier-url https://explorer-test.qday.info/api/ \
  -vvvv
```

### 7.3 Interactive Web Dashboard (`web/` — Next.js 15 + TypeScript + `viem` + Tailwind)

Works **immediately out of the box** in **Interactive Simulation Mode** (using exact ABI-encoded Solidity error selectors via `viem` plus live Chain `44005` RPC block/`tUSD8` telemetry) AND connects 1-click via EIP-3085 to **Live QDay Aevum Testnet (`44005`)**:

```bash
cd web
cp .env.example .env.local
pnpm install
pnpm dev
# Production check:
pnpm typecheck && pnpm lint && pnpm build
```

---

## 8. Repository Structure

```text
aevum-guard/
├── contracts/
│   ├── foundry.toml                     # solc 0.8.39, evm_version = "paris", Chain 44005 RPC/Blockscout
│   ├── src/
│   │   ├── AgentSpendingVault.sol       # Scoped AI-agent treasury vault & guardrail engine
│   │   ├── MilestoneInvoiceEscrow.sol   # Deterministic multi-milestone tUSD8 escrow
│   │   └── interfaces/IMilestoneInvoiceEscrow.sol
│   ├── script/DeployAevumGuard.s.sol    # Chain 44005 deployment script (env PRIVATE_KEY only)
│   └── test/                            # Unit, fuzz, stateful invariant, and live QDay fork suites
├── web/                                 # Next.js 15 + viem + Tailwind executive dashboard (+ Playwright E2E)
├── docs/screenshots/                    # Verified desktop UI screenshots (01-dashboard, 02-guardrail-revert, 03-escrow-milestones)
├── SECURITY-AUDIT.md                    # Full Slither report, threat model & invariant proofs
├── DORAHACKS-BUIDL.md                   # Ready-to-submit DoraHacks BUIDL writeup
├── DEMO-SCRIPT.md                       # Timed 3.5-minute Demo Day speaker walkthrough
├── LICENSE                              # MIT License
└── NOTICE                               # Open-source dependency attributions
```
