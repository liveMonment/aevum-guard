import {
  encodeErrorResult,
  encodeFunctionData,
  getAddress,
  keccak256,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { AGENT_SPENDING_VAULT_ABI } from "./abis";
import { formatTusd8, TUSD8_DECIMALS } from "./aevum";

export const ONE_TUSD8 = 10n ** BigInt(TUSD8_DECIMALS);
export const WINDOW_HOURS = 24;
export const BUCKET_SECONDS = 3600;

export type InvoiceStatus =
  | "Draft"
  | "Funded"
  | "Completed"
  | "Disputed"
  | "Refunded"
  | "Cancelled";

export interface PayeeEntry {
  address: Address;
  label: string;
  allowed: boolean;
}

export interface SimMilestone {
  title: string;
  amount: bigint;
  deliverableHash: Hex;
  released: boolean;
}

export interface SimInvoice {
  id: number;
  title: string;
  payer: Address;
  payee: Address;
  payeeLabel: string;
  arbiter: Address;
  totalAmount: bigint;
  releasedAmount: bigint;
  refundedAmount: bigint;
  deadlineSec: number;
  invoiceHash: Hex;
  status: InvoiceStatus;
  milestones: SimMilestone[];
  lastTxHash?: Hex;
}

export interface AuditLogItem {
  id: string;
  timestampSec: number;
  kind: "allowed" | "blocked" | "policy" | "escrow" | "killswitch";
  title: string;
  detail: string;
  errorName?: string;
  errorSelector?: Hex;
  txHash?: Hex;
  isSimulated: boolean;
}

export interface GuardrailCheckStep {
  label: string;
  status: "pass" | "fail" | "skipped";
  detail: string;
}

export interface SimulationOutcome {
  allowed: boolean;
  errorName: string | null;
  errorArgs: string;
  encodedError: Hex | null;
  errorSelector: Hex | null;
  calldata: Hex;
  steps: GuardrailCheckStep[];
  summary: string;
  txHash?: Hex;
}

export interface SimState {
  ownerAddress: Address;
  vaultAddress: Address;
  escrowAddress: Address;
  agentAddress: Address;
  arbiterAddress: Address;
  virtualTimeSec: number;
  paused: boolean;
  vaultBalance: bigint;
  ownerWalletBalance: bigint;
  totalSpentAllTime: bigint;
  mandate: {
    active: boolean;
    enforceAllowlist: boolean;
    maxPerTx: bigint;
    dailyLimit: bigint;
    expiresAtSec: number;
    mandateNonce: number;
  };
  hourlySpent: Record<number, bigint>;
  payees: PayeeEntry[];
  invoices: SimInvoice[];
  logs: AuditLogItem[];
}

export const DEMO_OWNER = getAddress("0x94ef5db164e7bbf4149e298c5588c035ea8e9c05");
export const DEMO_VAULT = getAddress("0xae70000000000000000000000000000000004405");
export const DEMO_ESCROW = getAddress("0xe5c0000000000000000000000000000000004405");
export const DEMO_AGENT = getAddress("0xa1000000000000000000000000000000000099e1");
export const DEMO_ARBITER = getAddress("0xa8b1000000000000000000000000000000007701");
export const DEMO_VENDOR_CLOUD = getAddress("0x71c7656ec7ab88b098defb751b7401b5f6d8976f");
export const DEMO_VENDOR_AUDIT = getAddress("0x2b9184e7c1f33a8021d7f12a89054c61e1104d3a");
export const DEMO_ATTACKER = getAddress("0xdeadbeef0000000000000000000000000000bad1");

export function currentHourIndex(timestampSec: number): number {
  return Math.floor(timestampSec / BUCKET_SECONDS) + WINDOW_HOURS;
}

export function getSimRollingSpent24h(state: SimState): bigint {
  const cur = currentHourIndex(state.virtualTimeSec);
  let sum = 0n;
  for (let i = 0; i < WINDOW_HOURS; i++) {
    sum += state.hourlySpent[cur - i] ?? 0n;
  }
  return sum;
}

export function getSimRemainingDailyBudget(state: SimState): bigint {
  if (!state.mandate.active || state.virtualTimeSec >= state.mandate.expiresAtSec) {
    return 0n;
  }
  const spent = getSimRollingSpent24h(state);
  if (spent >= state.mandate.dailyLimit) return 0n;
  return state.mandate.dailyLimit - spent;
}

export function makePseudoTxHash(seed: string): Hex {
  return keccak256(toHex(seed));
}

export function createInitialSimState(): SimState {
  // Anchor to 23:55 UTC of a late-2026 day so judges can immediately test the midnight rolling-window defense!
  const baseDay = 1_796_342_400; // 2026-12-04 00:00:00 UTC
  const startSec = baseDay + 23 * 3600 + 55 * 60; // 23:55 UTC
  const curHour = currentHourIndex(startSec);

  return {
    ownerAddress: DEMO_OWNER,
    vaultAddress: DEMO_VAULT,
    escrowAddress: DEMO_ESCROW,
    agentAddress: DEMO_AGENT,
    arbiterAddress: DEMO_ARBITER,
    virtualTimeSec: startSec,
    paused: false,
    vaultBalance: 4_750n * ONE_TUSD8,
    ownerWalletBalance: 5_000n * ONE_TUSD8,
    totalSpentAllTime: 250n * ONE_TUSD8,
    mandate: {
      active: true,
      enforceAllowlist: true,
      maxPerTx: 250n * ONE_TUSD8,
      dailyLimit: 500n * ONE_TUSD8,
      expiresAtSec: startSec + 14 * 86400,
      mandateNonce: 1,
    },
    hourlySpent: {
      [curHour]: 250n * ONE_TUSD8,
    },
    payees: [
      {
        address: DEMO_VENDOR_CLOUD,
        label: "QDay Cloud Compute Labs",
        allowed: true,
      },
      {
        address: DEMO_VENDOR_AUDIT,
        label: "Veritas Security Auditors",
        allowed: true,
      },
      {
        address: DEMO_ATTACKER,
        label: "Unverified External Wallet (Rogue)",
        allowed: false,
      },
    ],
    invoices: [
      {
        id: 1,
        title: "QDay Post-Quantum SDK Security Review",
        payer: DEMO_VAULT,
        payee: DEMO_VENDOR_AUDIT,
        payeeLabel: "Veritas Security Auditors",
        arbiter: DEMO_ARBITER,
        totalAmount: 250n * ONE_TUSD8,
        releasedAmount: 100n * ONE_TUSD8,
        refundedAmount: 0n,
        deadlineSec: startSec + 3 * 86400,
        invoiceHash: keccak256(toHex("QDAY-INV-2026-001")),
        status: "Funded",
        milestones: [
          {
            title: "M1: Threat Model & Slither Baseline",
            amount: 100n * ONE_TUSD8,
            deliverableHash: keccak256(toHex("M1-REPORT")),
            released: true,
          },
          {
            title: "M2: Foundry Invariant Suite & Final Sign-off",
            amount: 150n * ONE_TUSD8,
            deliverableHash: keccak256(toHex("M2-INVARIANTS")),
            released: false,
          },
        ],
        lastTxHash: makePseudoTxHash("seed-inv-1-funded"),
      },
      {
        id: 2,
        title: "Aevum RPC Node & Inference Cluster (Dec)",
        payer: DEMO_VAULT,
        payee: DEMO_VENDOR_CLOUD,
        payeeLabel: "QDay Cloud Compute Labs",
        arbiter: DEMO_ARBITER,
        totalAmount: 180n * ONE_TUSD8,
        releasedAmount: 0n,
        refundedAmount: 0n,
        deadlineSec: startSec + 5 * 86400,
        invoiceHash: keccak256(toHex("QDAY-INV-2026-002")),
        status: "Draft",
        milestones: [
          {
            title: "M1: Provision Validator RPC Nodes",
            amount: 80n * ONE_TUSD8,
            deliverableHash: keccak256(toHex("M1-NODES")),
            released: false,
          },
          {
            title: "M2: 99.95% Uptime SLA Delivery",
            amount: 100n * ONE_TUSD8,
            deliverableHash: keccak256(toHex("M2-SLA")),
            released: false,
          },
        ],
      },
      {
        id: 3,
        title: "Suspicious Urgent Wire (Unverified Payee)",
        payer: DEMO_VAULT,
        payee: DEMO_ATTACKER,
        payeeLabel: "Unverified External Wallet (Rogue)",
        arbiter: DEMO_ARBITER,
        totalAmount: 120n * ONE_TUSD8,
        releasedAmount: 0n,
        refundedAmount: 0n,
        deadlineSec: startSec + 2 * 86400,
        invoiceHash: keccak256(toHex("PHISH-INV-999")),
        status: "Draft",
        milestones: [
          {
            title: "M1: Immediate Off-Cycle Transfer",
            amount: 120n * ONE_TUSD8,
            deliverableHash: keccak256(toHex("PHISH-M1")),
            released: false,
          },
        ],
      },
    ],
    logs: [
      {
        id: "seed-1",
        timestampSec: startSec - 300,
        kind: "policy",
        title: "MandateConfigured (Nonce #1)",
        detail:
          "AI Agent authorized with 250.00 tUSD8 per-tx cap, 500.00 tUSD8 rolling 24h cap, Confirmation-of-Payee ENFORCED.",
        txHash: makePseudoTxHash("seed-mandate-1"),
        isSimulated: true,
      },
      {
        id: "seed-2",
        timestampSec: startSec - 120,
        kind: "escrow",
        title: "AgentEscrowFunded (Invoice #1)",
        detail:
          "Agent funded 250.00 tUSD8 into MilestoneInvoiceEscrow for Veritas Security Auditors (rolling 24h: 250.00 / 500.00 tUSD8).",
        txHash: makePseudoTxHash("seed-inv-1-funded"),
        isSimulated: true,
      },
    ],
  };
}

/**
 * Evaluates an agent spend request using the EXACT ordered checks and Solidity custom errors
 * from AgentSpendingVault.sol, encoding real ABI calldata and error revert bytes via viem.
 */
export function evaluateAgentPayment(
  state: SimState,
  recipient: Address,
  amount: bigint,
  memoText: string
): SimulationOutcome {
  const memoHash = keccak256(toHex(memoText || "aevum-guard-memo"));
  const calldata = encodeFunctionData({
    abi: AGENT_SPENDING_VAULT_ABI,
    functionName: "executePayment",
    args: [recipient, amount, memoHash],
  });

  const rollingSpent = getSimRollingSpent24h(state);
  const remaining24h =
    state.mandate.dailyLimit > rollingSpent
      ? state.mandate.dailyLimit - rollingSpent
      : 0n;

  const payeeAllowed = state.payees.some(
    (p) => p.address.toLowerCase() === recipient.toLowerCase() && p.allowed
  );

  const steps: GuardrailCheckStep[] = [];

  const failWith = (
    errorName:
      | "VaultPaused"
      | "MandateNotActive"
      | "MandateExpired"
      | "ZeroAddress"
      | "ZeroAmount"
      | "RecipientNotAllowed"
      | "ExceedsPerTxCap"
      | "ExceedsRollingDailyCap"
      | "InsufficientVaultBalance",
    args: readonly unknown[],
    errorArgs: string,
    summary: string
  ): SimulationOutcome => {
    const encodedError = encodeErrorResult({
      abi: AGENT_SPENDING_VAULT_ABI,
      errorName,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      args: args as any,
    });
    const errorSelector = encodedError.slice(0, 10) as Hex;
    return {
      allowed: false,
      errorName,
      errorArgs,
      encodedError,
      errorSelector,
      calldata,
      steps,
      summary,
    };
  };

  // 1. Kill-switch check
  if (state.paused) {
    steps.push({
      label: "1. Global Kill-Switch (!paused)",
      status: "fail",
      detail: "Vault is emergency-paused by owner.",
    });
    return failWith(
      "VaultPaused",
      [],
      "()",
      "Blocked immediately: Vault emergency kill-switch is engaged."
    );
  }
  steps.push({
    label: "1. Global Kill-Switch (!paused)",
    status: "pass",
    detail: "Vault active (not paused).",
  });

  // 2. Mandate active
  if (!state.mandate.active) {
    steps.push({
      label: "2. Mandate Active",
      status: "fail",
      detail: `Mandate for ${state.agentAddress} has been revoked.`,
    });
    return failWith(
      "MandateNotActive",
      [state.agentAddress],
      `(agent=${state.agentAddress})`,
      "Blocked: AI agent spending mandate is inactive or revoked."
    );
  }
  steps.push({
    label: "2. Mandate Active",
    status: "pass",
    detail: `Active mandate nonce #${state.mandate.mandateNonce}.`,
  });

  // 3. Mandate expiry
  if (state.virtualTimeSec >= state.mandate.expiresAtSec) {
    steps.push({
      label: "3. Mandate Expiry (timestamp < expiresAt)",
      status: "fail",
      detail: `Expired at Unix ${state.mandate.expiresAtSec} (now ${state.virtualTimeSec}).`,
    });
    return failWith(
      "MandateExpired",
      [
        state.agentAddress,
        BigInt(state.mandate.expiresAtSec),
        BigInt(state.virtualTimeSec),
      ],
      `(agent=${state.agentAddress}, expiresAt=${state.mandate.expiresAtSec}, now=${state.virtualTimeSec})`,
      "Blocked: Session mandate has passed its expiration timestamp."
    );
  }
  steps.push({
    label: "3. Mandate Expiry (timestamp < expiresAt)",
    status: "pass",
    detail: `Valid for ${Math.max(1, Math.floor((state.mandate.expiresAtSec - state.virtualTimeSec) / 3600))}h remaining.`,
  });

  // 4. Amount > 0
  if (amount <= 0n) {
    steps.push({
      label: "4. Non-Zero Amount",
      status: "fail",
      detail: "Requested amount is 0 tUSD8.",
    });
    return failWith("ZeroAmount", [], "()", "Blocked: Payment amount must be greater than 0.");
  }
  steps.push({
    label: "4. Non-Zero Amount",
    status: "pass",
    detail: `${formatTusd8(amount)} tUSD8 requested.`,
  });

  // 5. Confirmation of Payee allowlist
  if (state.mandate.enforceAllowlist && !payeeAllowed) {
    steps.push({
      label: "5. Confirmation of Payee Allowlist",
      status: "fail",
      detail: `Recipient ${recipient} is NOT on this agent's verified allowlist.`,
    });
    return failWith(
      "RecipientNotAllowed",
      [state.agentAddress, recipient],
      `(agent=${state.agentAddress}, recipient=${recipient})`,
      "Blocked by Confirmation-of-Payee: unverified destination address rejected on-chain."
    );
  }
  steps.push({
    label: "5. Confirmation of Payee Allowlist",
    status: "pass",
    detail: state.mandate.enforceAllowlist
      ? "Recipient matches verified allowlist."
      : "Allowlist enforcement disabled by owner.",
  });

  // 6. Per-tx cap
  if (amount > state.mandate.maxPerTx) {
    steps.push({
      label: "6. Per-Transaction Cap",
      status: "fail",
      detail: `${formatTusd8(amount)} tUSD8 exceeds maxPerTx (${formatTusd8(state.mandate.maxPerTx)} tUSD8).`,
    });
    return failWith(
      "ExceedsPerTxCap",
      [amount, state.mandate.maxPerTx],
      `(requested=${formatTusd8(amount)} tUSD8, maxPerTx=${formatTusd8(state.mandate.maxPerTx)} tUSD8)`,
      "Blocked: Single-transaction spending ceiling violated."
    );
  }
  steps.push({
    label: "6. Per-Transaction Cap",
    status: "pass",
    detail: `${formatTusd8(amount)} <= ${formatTusd8(state.mandate.maxPerTx)} tUSD8 cap.`,
  });

  // 7. Rolling 24h daily cap
  if (amount > remaining24h) {
    steps.push({
      label: "7. True Rolling 24h Budget Cap",
      status: "fail",
      detail: `${formatTusd8(amount)} tUSD8 exceeds remaining 24h budget (${formatTusd8(remaining24h)} tUSD8).`,
    });
    return failWith(
      "ExceedsRollingDailyCap",
      [amount, remaining24h],
      `(requested=${formatTusd8(amount)} tUSD8, remaining24h=${formatTusd8(remaining24h)} tUSD8)`,
      "Blocked: True rolling 24-hour budget ceiling prevents overspend and midnight-boundary bypass."
    );
  }
  steps.push({
    label: "7. True Rolling 24h Budget Cap",
    status: "pass",
    detail: `Trailing 24h spend will be ${formatTusd8(rollingSpent + amount)} / ${formatTusd8(state.mandate.dailyLimit)} tUSD8.`,
  });

  // 8. Vault liquidity
  if (amount > state.vaultBalance) {
    steps.push({
      label: "8. Vault tUSD8 Liquidity",
      status: "fail",
      detail: `Requested ${formatTusd8(amount)} > vault balance ${formatTusd8(state.vaultBalance)} tUSD8.`,
    });
    return failWith(
      "InsufficientVaultBalance",
      [amount, state.vaultBalance],
      `(requested=${formatTusd8(amount)} tUSD8, available=${formatTusd8(state.vaultBalance)} tUSD8)`,
      "Blocked: Insufficient tUSD8 balance held in vault."
    );
  }
  steps.push({
    label: "8. Vault tUSD8 Liquidity",
    status: "pass",
    detail: `Vault balance ${formatTusd8(state.vaultBalance)} tUSD8 covers payment.`,
  });

  const txHash = makePseudoTxHash(
    `sim-pay-${state.virtualTimeSec}-${recipient}-${amount.toString()}-${memoText}`
  );
  return {
    allowed: true,
    errorName: null,
    errorArgs: "",
    encodedError: null,
    errorSelector: null,
    calldata,
    steps,
    summary: `Approved & settled ${formatTusd8(amount)} tUSD8 cleanly within all 8 on-chain guardrails.`,
    txHash,
  };
}
