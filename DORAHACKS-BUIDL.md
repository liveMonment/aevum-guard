# DoraHacks BUIDL Submission — AevumGuard

> **Hackathon:** QDay Aevum Builder Challenge #1 (`https://dorahacks.io/hackathon/aevum-builder-challenge-1`)  
> **Tracks:** Native AI Assistants · Invoice Payments · Confirmation of Payee  
> **Settlement Asset & Chain:** QDay Aevum Testnet (`Chain ID 44005`) · `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`)

---

## Project Name
**AevumGuard**

## One-Line Tagline
Non-custodial `tUSD8` treasury vault and deterministic milestone invoice escrow that lets businesses safely delegate stablecoin spending to AI agents on QDay Aevum — with on-chain per-tx caps, true rolling 24h limits, Confirmation-of-Payee allowlists, and an instant emergency kill-switch.

---

## Problem Statement
Autonomous AI agents are rapidly taking over cloud procurement, contractor invoicing, and API settlement — yet giving an agent a funded EOA wallet exposes 100% of treasury capital to a single prompt injection, infinite spending loop, or phishing invoice. Even basic smart-contract spending limits often fail at two subtle real-world attack vectors:
1. **Midnight Boundary Double-Spend:** Fixed UTC-day caps let a compromised agent spend 100% at `23:55 UTC` and another 100% at `00:05 UTC` (2× daily budget in 10 minutes).
2. **Escrow Spoofing & Unverified Payees:** An agent granted approval to fund an invoice contract can be tricked into funding a spoofed escrow or a legitimate invoice pointing to an attacker payee.

---

## Solution & End-to-End QDay Aevum Payment Flow
**AevumGuard** ships one cohesive, production-grade `tUSD8` payment rail natively built for QDay Aevum Testnet (`Chain ID 44005`):

1. **Non-Custodial Treasury Vault (`AgentSpendingVault.sol`):**
   - Human owner (`Ownable2Step`) deposits `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`) and configures strictly scoped mandates for AI agent signers: `maxPerTx`, **true rolling 24-hour `dailyLimit`** (24-slot hourly ledger defeating midnight-boundary bypass), `expiresAt` timestamp, and mandatory **Confirmation-of-Payee** recipient allowlist (`isRecipientAllowed`).
   - Instant global **Kill-Switch (`pause()`)** and per-agent **`revokeMandate()`** immediately block all agent spend while **owner custody (`withdraw` / `emergencyWithdrawAll`) stays 100% accessible even during pause**.
2. **Cross-Contract Guardrailed Milestone Escrow (`MilestoneInvoiceEscrow.sol`):**
   - Vendors or treasury owners draft multi-milestone `tUSD8` invoices (up to 16 milestones, deliverable hashes, optional neutral arbiter, timeout deadline).
   - AI agents autonomously call `AgentSpendingVault.fundEscrowInvoice(escrow, invoiceId)`. The vault inspects `escrow.token()` and `escrow.getInvoice(id)` on-chain, enforces trusted-escrow allowlist + **Confirmation-of-Payee against the invoice's actual `payee`** + per-tx & rolling 24h caps, funds via `SafeERC20`, and resets allowance strictly back to `0`.
   - Human owner approves milestone releases, opens disputes for a neutral arbiter (strict 100% value conservation between payee and payer; arbiter can never take funds), or anyone can trigger permissionless timeout auto-refunds after `deadline` returning 100% of remaining `tUSD8` to the vault.
3. **Executive Web Console & Guardrail Attack Simulator (`web/`):**
   - **1-click EIP-3085 QDay Aevum (`44005`) wallet connect**, live Chain `44005` block height & `tUSD8` telemetry strip, `tUSD8` balance/allowance/faucet helper (`qday.io/build`), Visual AI Agent Mandate Builder, Live Milestone Escrow Tracker with `explorer-test.qday.info` links, AND an interactive **Guardrail Attack Simulator** (works both on live testnet via `eth_call` AND immediately without a wallet using real ABI-encoded Solidity custom error selectors via `viem`).

---

## Technical Quality, Security & QDay Integration Proof
- **Live Chain `44005` Inspection:** Verified real `tUSD8` FiatTokenV2 proxy (`decimals = 6`, `version = "2"`) and live Chain `44005` block headers (Shanghai without Cancun EIP-4844 blobs) -> compiled with `solc 0.8.39` targeting `evm_version = "paris"` for rock-solid compatibility.
- **Foundry Verification:** **28/28 unit + fuzz tests PASS** (`1,024` fuzz runs), **5/5 stateful invariants PASS** (`2,048` randomized multi-actor calls), and **2/2 live QDay Aevum fork tests PASS** interacting with the real deployed `tUSD8` contract.
- **Coverage:** **`98.96%` lines / `100%` functions** on `AgentSpendingVault.sol`; **`98.51%` lines / `100%` functions** on `MilestoneInvoiceEscrow.sol`.
- **Slither Static Analysis (`v0.11.6`):** **0 High · 0 Medium · 0 Informational · 0 actionable Low findings** across all 102 detectors (full audit report in `SECURITY-AUDIT.md`).

---

## Product Screenshots (Verified via Headless Playwright E2E)

### 1. Scoped AI Mandate Builder, Rolling 24h Gauge & Live Chain `44005` Telemetry
![AevumGuard Dashboard](./docs/screenshots/01-dashboard.png)

### 2. Guardrail Attack Simulator (`RecipientNotAllowed` Deterministic EVM Revert)
![AevumGuard Guardrail Attack Simulator](./docs/screenshots/02-guardrail-revert.png)

### 3. Milestone Invoice Escrow & Zero-Fee Neutral Arbiter Split
![AevumGuard Milestone Escrow](./docs/screenshots/03-escrow-milestones.png)

---

## Links & Checklist (Populate Contract Addresses After Testnet Broadcast)
- **Public GitHub Repo (MIT License):** `https://github.com/liveMonment/aevum-guard`
- **Live Vercel Web App (Verified HTTP 200):** `https://aevum-guard-ten.vercel.app`
- **Owner / Payout EVM Address:** `0xd29dd4659b19fbf1db15bfa1d61f825c43eeefb6`
- **Official QDay Aevum Faucet:** `https://faucet.qday.info/en` (Discord backup: `https://discord.gg/bYPhjmrSfK` `#faucet` `/faucet <address>`)
- **Deployed `AgentSpendingVault` (Chain `44005`):** `<PASTE_VAULT_ADDRESS_AFTER_FAUCET_DEPLOY>` (`https://explorer-test.qday.info/address/<VAULT>`)
- **Deployed `MilestoneInvoiceEscrow` (Chain `44005`):** `<PASTE_ESCROW_ADDRESS_AFTER_FAUCET_DEPLOY>` (`https://explorer-test.qday.info/address/<ESCROW>`)
- **Verified Live `tUSD8` Contract:** `0x456569838f1d43009A91ebA4263147Afd7233483`
