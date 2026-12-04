"use client";

import { useState } from "react";
import {
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  Gavel,
  Plus,
  RotateCcw,
  Scale,
  ShieldAlert,
} from "lucide-react";
import { getAddress, isAddress, type Address } from "viem";
import {
  explorerTxUrl,
  formatTusd8,
  parseTusd8,
  shortenAddress,
} from "@/lib/aevum";
import {
  DEMO_ARBITER,
  DEMO_VENDOR_CLOUD,
  type SimInvoice,
  type SimState,
} from "@/lib/simulator";

interface EscrowTrackerTabProps {
  mode: "simulation" | "testnet";
  sim: SimState;
  busyLabel: string | null;
  onCreateInvoice: (params: {
    title: string;
    payee: Address;
    arbiter: Address;
    deadlineDays: number;
    milestones: { title: string; amount: bigint }[];
  }) => void;
  onAgentFundInvoice: (invoiceId: number) => void;
  onReleaseMilestone: (invoiceId: number, milestoneIndex: number) => void;
  onOpenDispute: (invoiceId: number) => void;
  onResolveDispute: (invoiceId: number, payeeShare: bigint) => void;
  onClaimTimeoutRefund: (invoiceId: number) => void;
}

const STATUS_BADGE: Record<SimInvoice["status"], string> = {
  Draft: "bg-slate-700/60 text-slate-200 ring-slate-600/60",
  Funded: "bg-sky-500/15 text-sky-300 ring-sky-500/40",
  Completed: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40",
  Disputed: "bg-amber-500/15 text-amber-300 ring-amber-500/40",
  Refunded: "bg-indigo-500/15 text-indigo-300 ring-indigo-500/40",
  Cancelled: "bg-slate-800 text-slate-400 ring-slate-700",
};

export function EscrowTrackerTab({
  mode,
  sim,
  busyLabel,
  onCreateInvoice,
  onAgentFundInvoice,
  onReleaseMilestone,
  onOpenDispute,
  onResolveDispute,
  onClaimTimeoutRefund,
}: EscrowTrackerTabProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("QDay Integration Milestone Retainer");
  const [payee, setPayee] = useState<string>(DEMO_VENDOR_CLOUD);
  const [arbiter, setArbiter] = useState<string>(DEMO_ARBITER);
  const [deadlineDays, setDeadlineDays] = useState<number>(7);
  const [m1Title, setM1Title] = useState("M1: Architecture & Spec");
  const [m1Amt, setM1Amt] = useState("80");
  const [m2Title, setM2Title] = useState("M2: Testnet Deployment & QA");
  const [m2Amt, setM2Amt] = useState("120");
  const [createErr, setCreateErr] = useState<string | null>(null);

  // Per-invoice dispute split percentage (0..100% to payee)
  const [splitPctById, setSplitPctById] = useState<Record<number, number>>({});

  const totalEscrowed = sim.invoices.reduce((acc, inv) => {
    if (inv.status === "Funded" || inv.status === "Disputed") {
      return acc + (inv.totalAmount - inv.releasedAmount - inv.refundedAmount);
    }
    return acc;
  }, 0n);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setCreateErr(null);
    if (!isAddress(payee, { strict: false })) {
      setCreateErr("Payee must be a valid 0x EVM address.");
      return;
    }
    if (!isAddress(arbiter, { strict: false })) {
      setCreateErr("Arbiter must be a valid 0x EVM address (or 0x000...000 to disable disputes).");
      return;
    }
    const a1 = parseTusd8(m1Amt);
    const a2 = parseTusd8(m2Amt);
    const ms: { title: string; amount: bigint }[] = [];
    if (a1 > 0n) ms.push({ title: m1Title.trim() || "Milestone 1", amount: a1 });
    if (a2 > 0n) ms.push({ title: m2Title.trim() || "Milestone 2", amount: a2 });
    if (ms.length === 0) {
      setCreateErr("At least one non-zero milestone is required.");
      return;
    }
    onCreateInvoice({
      title: title.trim() || "Untitled Milestone Invoice",
      payee: getAddress(payee.toLowerCase()),
      arbiter: getAddress(arbiter.toLowerCase()),
      deadlineDays,
      milestones: ms,
    });
    setShowCreate(false);
  };

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
            <FileCheck2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white">
              Milestone Invoice Escrow Tracker
            </h2>
            <p className="break-words text-xs text-slate-400">
              AI agents fund draft invoices through{" "}
              <code className="break-all font-mono text-sky-300">
                AgentSpendingVault.fundEscrowInvoice()
              </code>{" "}
              with Confirmation-of-Payee verification; human owners release milestones, trigger
              disputes, or auto-refund expired balances.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-right">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Locked in Escrow
            </div>
            <div className="font-mono text-sm font-bold text-sky-300">
              {formatTusd8(totalEscrowed)} tUSD8
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <Plus className="h-4 w-4" />
            New Invoice
          </button>
        </div>
      </div>

      {/* Create Invoice Form */}
      {showCreate && (
        <form onSubmit={handleCreate} className="glass-card rounded-2xl border-sky-500/30 p-5 space-y-4">
          <div className="text-sm font-semibold text-white">
            Create Multi-Milestone tUSD8 Invoice
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-slate-400">Invoice Description</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Payee Address</label>
              <input
                value={payee}
                onChange={(e) => setPayee(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Neutral Arbiter</label>
              <input
                value={arbiter}
                onChange={(e) => setArbiter(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-5">
            <input
              value={m1Title}
              onChange={(e) => setM1Title(e.target.value)}
              placeholder="Milestone 1 deliverable"
              className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
            <input
              type="number"
              min="1"
              value={m1Amt}
              onChange={(e) => setM1Amt(e.target.value)}
              placeholder="M1 tUSD8"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
            />
            <input
              type="number"
              min="1"
              value={deadlineDays}
              onChange={(e) => setDeadlineDays(Number(e.target.value))}
              placeholder="Deadline (days)"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
            />
            <div className="flex items-center font-mono text-[11px] text-slate-400">
              Timeout: +{deadlineDays}d
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-5">
            <input
              value={m2Title}
              onChange={(e) => setM2Title(e.target.value)}
              placeholder="Milestone 2 deliverable (optional)"
              className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
            <input
              type="number"
              min="0"
              value={m2Amt}
              onChange={(e) => setM2Amt(e.target.value)}
              placeholder="M2 tUSD8"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
            />
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyLabel !== null}
                className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                {mode === "testnet" ? "Submit createInvoice()" : "Create Draft Invoice"}
              </button>
            </div>
          </div>

          {createErr && <p className="text-xs text-red-400">{createErr}</p>}
        </form>
      )}

      {/* Invoice Cards */}
      <div className="grid gap-5">
        {sim.invoices.map((inv) => {
          const isPayeeAllowlisted = sim.payees.some(
            (p) => p.address.toLowerCase() === inv.payee.toLowerCase() && p.allowed
          );
          const remaining = inv.totalAmount - inv.releasedAmount - inv.refundedAmount;
          const settledPct =
            inv.totalAmount > 0n
              ? Number(((inv.releasedAmount + inv.refundedAmount) * 100n) / inv.totalAmount)
              : 0;
          const isExpired = sim.virtualTimeSec >= inv.deadlineSec;
          const splitPct = splitPctById[inv.id] ?? 50;
          const payeeSplitAmt = (remaining * BigInt(splitPct)) / 100n;
          const payerSplitAmt = remaining - payeeSplitAmt;

          return (
            <div key={inv.id} className="glass-card min-w-0 overflow-hidden rounded-2xl p-5">
              {/* Invoice Top Row */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-400">
                      INV #{inv.id}
                    </span>
                    <h3 className="text-sm font-semibold text-white">{inv.title}</h3>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_BADGE[inv.status]}`}
                    >
                      {inv.status}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        isPayeeAllowlisted
                          ? "bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-500/30"
                          : "bg-red-500/15 text-red-300 ring-1 ring-red-500/40"
                      }`}
                    >
                      {isPayeeAllowlisted ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" /> Payee Allowlisted
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="h-3 w-3" /> Unverified Payee (Will Revert!)
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-400">
                    <span>
                      Payee: <span className="text-slate-200">{inv.payeeLabel}</span> (
                      {shortenAddress(inv.payee)})
                    </span>
                    <span>Arbiter: {shortenAddress(inv.arbiter)}</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {isExpired
                        ? "Deadline Passed (Refundable)"
                        : `Deadline: ${new Date(inv.deadlineSec * 1000).toISOString().slice(0, 10)}`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <div className="font-mono text-lg font-bold text-white">
                      {formatTusd8(inv.totalAmount)}{" "}
                      <span className="text-xs font-medium text-sky-300">tUSD8</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      Released {formatTusd8(inv.releasedAmount)} · Refunded{" "}
                      {formatTusd8(inv.refundedAmount)}
                    </div>
                  </div>
                  {inv.lastTxHash && (
                    <a
                      href={explorerTxUrl(inv.lastTxHash)}
                      target="_blank"
                      rel="noreferrer"
                      title="View settlement tx on explorer-test.qday.info"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-sky-300 hover:border-sky-400/50"
                    >
                      Explorer <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>

              {/* Settlement Progress */}
              <div className="mt-3">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all"
                    style={{ width: `${settledPct}%` }}
                  />
                </div>
              </div>

              {/* Milestones List */}
              <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                {inv.milestones.map((ms, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-100">
                        {ms.title}
                      </div>
                      <div className="font-mono text-[11px] text-sky-300">
                        {formatTusd8(ms.amount)} tUSD8
                      </div>
                    </div>
                    {ms.released ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Released
                      </span>
                    ) : inv.status === "Funded" ? (
                      <button
                        type="button"
                        disabled={busyLabel !== null}
                        onClick={() => onReleaseMilestone(inv.id, idx)}
                        className="shrink-0 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30 disabled:opacity-40"
                      >
                        Approve &amp; Release
                      </button>
                    ) : (
                      <span className="font-mono text-[11px] text-slate-500">
                        {inv.status === "Draft" ? "Awaiting Funding" : inv.status}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {/* Action Controls Footer */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  {inv.status === "Draft" && (
                    <button
                      type="button"
                      disabled={busyLabel !== null}
                      onClick={() => onAgentFundInvoice(inv.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition disabled:opacity-40 ${
                        isPayeeAllowlisted
                          ? "bg-sky-500 text-slate-950 hover:bg-sky-400"
                          : "bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/50 hover:bg-rose-500/30"
                      }`}
                    >
                      <Bot className="h-4 w-4" />
                      {isPayeeAllowlisted
                        ? "AI Agent Fund Escrow (Within Guardrails)"
                        : "Test Agent Fund (Expect CoP Revert!)"}
                    </button>
                  )}

                  {inv.status === "Funded" && (
                    <>
                      <button
                        type="button"
                        disabled={busyLabel !== null}
                        onClick={() => onOpenDispute(inv.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20"
                      >
                        <Gavel className="h-3.5 w-3.5" /> Open Dispute
                      </button>
                      <button
                        type="button"
                        disabled={busyLabel !== null}
                        onClick={() => onClaimTimeoutRefund(inv.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/20"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />{" "}
                        {isExpired ? "Claim Timeout Refund" : "Simulate Deadline Refund"}
                      </button>
                    </>
                  )}
                </div>

                {/* Neutral Arbiter Dispute Resolver */}
                {inv.status === "Disputed" && (
                  <div className="w-full rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                        <Scale className="h-4 w-4" />
                        Neutral Arbiter Ruling (Strict 100% Value Conservation · 0.00 Arbiter Fee)
                      </div>
                      <span className="font-mono text-xs text-slate-300">
                        Remaining: {formatTusd8(remaining)} tUSD8
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-4">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={splitPct}
                        onChange={(e) =>
                          setSplitPctById((prev) => ({
                            ...prev,
                            [inv.id]: Number(e.target.value),
                          }))
                        }
                        className="h-2 flex-1 cursor-pointer accent-amber-400"
                      />
                      <div className="font-mono text-xs text-slate-200">
                        Payee: <span className="text-emerald-300">{formatTusd8(payeeSplitAmt)}</span>{" "}
                        · Vault Refund:{" "}
                        <span className="text-sky-300">{formatTusd8(payerSplitAmt)}</span>
                      </div>
                      <button
                        type="button"
                        disabled={busyLabel !== null}
                        onClick={() => onResolveDispute(inv.id, payeeSplitAmt)}
                        className="rounded-lg bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300"
                      >
                        Execute Arbiter Split
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
