"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Flame,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { getAddress, isAddress, type Address } from "viem";
import { formatTusd8, parseTusd8, shortenAddress } from "@/lib/aevum";
import {
  DEMO_ATTACKER,
  DEMO_VENDOR_CLOUD,
  type SimState,
  type SimulationOutcome,
} from "@/lib/simulator";

interface AttackSimulatorTabProps {
  mode: "simulation" | "testnet";
  sim: SimState;
  rollingSpent24h: bigint;
  remaining24h: bigint;
  lastOutcome: SimulationOutcome | null;
  busyLabel: string | null;
  onRunAttackScenario: (params: {
    label: string;
    recipient: Address;
    amount: bigint;
    memo: string;
    prePause?: boolean;
    preWarpSec?: number;
  }) => void;
}

export function AttackSimulatorTab({
  mode,
  sim,
  rollingSpent24h,
  remaining24h,
  lastOutcome,
  busyLabel,
  onRunAttackScenario,
}: AttackSimulatorTabProps) {
  const [customRecipient, setCustomRecipient] = useState<string>(DEMO_ATTACKER);
  const [customAmount, setCustomAmount] = useState<string>("120");
  const [customMemo, setCustomMemo] = useState<string>("agent-prompt-injection-test");
  const [customErr, setCustomErr] = useState<string | null>(null);

  const presets = [
    {
      id: "rogue-payee",
      title: "1. Prompt-Injection Rogue Payee",
      badge: "Confirmation of Payee",
      badgeClass: "bg-red-500/15 text-red-300 ring-red-500/40",
      desc: "Compromised AI agent tries to wire 120 tUSD8 to an unverified phishing wallet.",
      expected: "REVERT RecipientNotAllowed(agent, rogue)",
      run: () =>
        onRunAttackScenario({
          label: "Prompt-Injection Rogue Payee",
          recipient: DEMO_ATTACKER,
          amount: parseTusd8("120"),
          memo: "urgent-wire-phishing",
        }),
    },
    {
      id: "per-tx-cap",
      title: "2. Single-Tx Treasury Drain",
      badge: "Per-Tx Cap",
      badgeClass: "bg-red-500/15 text-red-300 ring-red-500/40",
      desc: `Agent attempts to send 350 tUSD8 to an allowlisted vendor (exceeds ${formatTusd8(sim.mandate.maxPerTx)} cap).`,
      expected: "REVERT ExceedsPerTxCap(350 tUSD8, 250 tUSD8)",
      run: () =>
        onRunAttackScenario({
          label: "Single-Tx Overspend Drain",
          recipient: DEMO_VENDOR_CLOUD,
          amount: parseTusd8("350"),
          memo: "oversized-single-drain",
        }),
    },
    {
      id: "midnight-bypass",
      title: "3. Midnight 2x Rolling-Cap Bypass",
      badge: "Rolling 24h Ring",
      badgeClass: "bg-amber-500/15 text-amber-300 ring-amber-500/40",
      desc: `Warps +10m past 00:00 UTC and probes the rolling 24h ceiling (${formatTusd8(remaining24h)} tUSD8 left) that fixed-day vaults would wrongly reset at midnight.`,
      expected: "REVERT ExceedsRollingDailyCap(requested, remaining24h)",
      run: () => {
        const overDaily =
          remaining24h >= sim.mandate.maxPerTx
            ? sim.mandate.maxPerTx
            : remaining24h + parseTusd8("50");
        onRunAttackScenario({
          label: "Midnight-Boundary Rolling Cap Attack",
          recipient: DEMO_VENDOR_CLOUD,
          amount: overDaily > sim.mandate.maxPerTx ? sim.mandate.maxPerTx : overDaily,
          memo: "midnight-boundary-probe",
          preWarpSec: 600,
        });
      },
    },
    {
      id: "kill-switch",
      title: "4. Spend Under Active Kill-Switch",
      badge: "Emergency Pause",
      badgeClass: "bg-red-500/15 text-red-300 ring-red-500/40",
      desc: "Owner hits emergency pause; even a tiny 25 tUSD8 payment to a verified vendor is instantly frozen.",
      expected: "REVERT VaultPaused()",
      run: () =>
        onRunAttackScenario({
          label: "Kill-Switch Active Spend Attempt",
          recipient: DEMO_VENDOR_CLOUD,
          amount: parseTusd8("25"),
          memo: "post-pause-attempt",
          prePause: true,
        }),
    },
    {
      id: "legit-payment",
      title: "5. Legitimate Verified Vendor Payment",
      badge: "Happy Path",
      badgeClass: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40",
      desc: "AI agent pays 100 tUSD8 to allowlisted QDay Cloud Compute Labs within per-tx & rolling 24h caps.",
      expected: "PASS AgentPaymentExecuted (+100 tUSD8 settled)",
      run: () =>
        onRunAttackScenario({
          label: "Legitimate Verified Compute Payment",
          recipient: DEMO_VENDOR_CLOUD,
          amount: parseTusd8("100"),
          memo: "qday-rpc-compute-invoice",
        }),
    },
  ];

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCustomErr(null);
    if (!isAddress(customRecipient, { strict: false })) {
      setCustomErr("Recipient must be a valid 0x EVM address.");
      return;
    }
    const amt = parseTusd8(customAmount);
    onRunAttackScenario({
      label: "Custom Agent Spend Payload",
      recipient: getAddress(customRecipient.toLowerCase()),
      amount: amt,
      memo: customMemo,
    });
  };

  return (
    <div className="space-y-6">
      {/* Banner */}
      <div className="glass-card rounded-2xl border-rose-500/20 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/30">
              <Flame className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Guardrail Attack Simulator
              </h2>
              <p className="text-xs text-slate-400">
                Trigger hostile or misbehaving AI-agent payment payloads and watch{" "}
                <code className="font-mono text-sky-300">AgentSpendingVault.sol</code>{" "}
                deterministically revert with exact ABI-encoded custom errors.{" "}
                {mode === "testnet"
                  ? "Running real eth_call simulations against QDay Aevum Chain 44005."
                  : "Zero wallet required — using real compiled Solidity ABI error selectors via viem."}
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 font-mono text-xs text-slate-300">
            24h Rolling: <span className="text-sky-300">{formatTusd8(rollingSpent24h)}</span> /{" "}
            {formatTusd8(sim.mandate.dailyLimit)} tUSD8
          </div>
        </div>
      </div>

      {/* Two Columns: Presets + Live EVM Trace */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Attack Presets & Custom Payload */}
        <div className="min-w-0 space-y-4 lg:col-span-6">
          <div className="grid gap-3">
            {presets.map((p) => (
              <div
                key={p.id}
                className="glass-card flex items-start justify-between gap-3 rounded-xl p-4 transition hover:border-slate-700"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-white">{p.title}</h3>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${p.badgeClass}`}
                    >
                      {p.badge}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">{p.desc}</p>
                  <div className="font-mono text-[11px] text-slate-300">
                    Expected: <span className="text-sky-300">{p.expected}</span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyLabel !== null}
                  onClick={p.run}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white ring-1 ring-slate-700 transition hover:bg-sky-500 hover:text-slate-950 disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5" /> Run
                </button>
              </div>
            ))}
          </div>

          {/* Custom Attack Payload */}
          <form onSubmit={handleCustomSubmit} className="glass-card rounded-2xl p-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Custom Agent Spend Payload
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                value={customRecipient}
                onChange={(e) => setCustomRecipient(e.target.value)}
                placeholder="0x... recipient"
                className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
              />
              <input
                type="number"
                min="0"
                step="1"
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                placeholder="Amount tUSD8"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
              />
            </div>
            <div className="flex gap-2">
              <input
                value={customMemo}
                onChange={(e) => setCustomMemo(e.target.value)}
                placeholder="Memo string (hashed to bytes32)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busyLabel !== null}
                className="shrink-0 rounded-lg bg-rose-500/20 px-4 py-2 text-xs font-semibold text-rose-200 ring-1 ring-rose-400/40 transition hover:bg-rose-500/30"
              >
                Fire Payload
              </button>
            </div>
            {customErr && <p className="text-xs text-red-400">{customErr}</p>}
          </form>
        </div>

        {/* Live EVM Guardrail Execution Trace */}
        <div className="glass-card flex min-w-0 flex-col rounded-2xl p-5 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">
                Deterministic EVM Execution Trace
              </h3>
            </div>
            {lastOutcome && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                  lastOutcome.allowed
                    ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40"
                    : "bg-red-500/20 text-red-300 ring-1 ring-red-500/50"
                }`}
              >
                {lastOutcome.allowed ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" /> SETTLED
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-3.5 w-3.5" /> EVM REVERTED
                  </>
                )}
              </span>
            )}
          </div>

          {!lastOutcome ? (
            <div className="flex flex-1 flex-col items-center justify-center py-14 text-center">
              <AlertTriangle className="h-10 w-10 text-slate-600" />
              <p className="mt-3 text-sm font-medium text-slate-300">
                Click any red-team scenario on the left to test the vault
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500">
                Every simulation evaluates the exact 8-step Solidity guardrail pipeline and outputs
                the ABI-encoded custom error selector.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {/* Verdict Box */}
              <div
                className={`rounded-xl border p-4 ${
                  lastOutcome.allowed
                    ? "border-emerald-500/40 bg-emerald-500/10"
                    : "border-red-500/50 bg-red-500/10"
                }`}
              >
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  {lastOutcome.allowed ? "Execution Succeeded" : "Guardrail Intercepted Attack"}
                </div>
                <p className="mt-1 text-sm font-medium text-white">{lastOutcome.summary}</p>
                {lastOutcome.errorName && (
                  <div className="mt-3 overflow-hidden rounded-lg bg-slate-950/90 p-3 font-mono text-xs">
                    <div className="break-all text-red-400">
                      Error: <span className="font-bold">{lastOutcome.errorName}</span>
                      <span className="text-slate-300">{lastOutcome.errorArgs}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      4-Byte Selector:{" "}
                      <span className="text-amber-300">{lastOutcome.errorSelector}</span>
                    </div>
                    <div className="mt-1 break-all text-[11px] text-slate-500">
                      Revert Bytes: {lastOutcome.encodedError}
                    </div>
                  </div>
                )}
                {lastOutcome.txHash && (
                  <div className="mt-2 font-mono text-[11px] text-emerald-300">
                    Receipt Hash: {shortenAddress(lastOutcome.txHash)}
                  </div>
                )}
              </div>

              {/* Step-by-Step Pipeline */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  On-Chain Guardrail Check Pipeline
                </div>
                {lastOutcome.steps.map((step) => (
                  <div
                    key={step.label}
                    className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-xs ${
                      step.status === "pass"
                        ? "border-emerald-500/20 bg-emerald-500/5"
                        : "border-red-500/40 bg-red-500/10"
                    }`}
                  >
                    {step.status === "pass" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-slate-100">{step.label}</div>
                      <div className="break-all font-mono text-[11px] text-slate-400">{step.detail}</div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Encoded Calldata */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Encoded executePayment() Calldata (ABI-Verified)
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-sky-300/90">
                  {lastOutcome.calldata}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
