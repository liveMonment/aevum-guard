"use client";

import { useState } from "react";
import {
  Ban,
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Lock,
  Plus,
  Shield,
  Sliders,
  Unlock,
  UserCheck,
  Vault,
} from "lucide-react";
import { getAddress, isAddress, type Address } from "viem";
import {
  explorerAddressUrl,
  formatTusd8,
  parseTusd8,
  shortenAddress,
  TUSD8_ADDRESS,
} from "@/lib/aevum";
import type { PayeeEntry, SimState } from "@/lib/simulator";

interface VaultMandateTabProps {
  mode: "simulation" | "testnet";
  sim: SimState;
  rollingSpent24h: bigint;
  remaining24h: bigint;
  busyLabel: string | null;
  liveVaultAddress: string;
  liveEscrowAddress: string;
  liveWalletTusd8: bigint | null;
  liveWalletAllowance: bigint | null;
  onSaveLiveContracts: (vaultAddr: string, escrowAddr: string) => void;
  onConfigureMandate: (params: {
    agent: Address;
    maxPerTx: bigint;
    dailyLimit: bigint;
    expiryDays: number;
    enforceAllowlist: boolean;
  }) => void;
  onRevokeMandate: () => void;
  onTogglePayee: (payee: PayeeEntry) => void;
  onAddPayee: (address: Address, label: string) => void;
  onApproveAndDeposit: (amount: bigint) => void;
  onOwnerWithdraw: (amount: bigint) => void;
  onTimeWarp: (seconds: number, label: string) => void;
}

export function VaultMandateTab({
  mode,
  sim,
  rollingSpent24h,
  remaining24h,
  busyLabel,
  liveVaultAddress,
  liveEscrowAddress,
  liveWalletTusd8,
  liveWalletAllowance,
  onSaveLiveContracts,
  onConfigureMandate,
  onRevokeMandate,
  onTogglePayee,
  onAddPayee,
  onApproveAndDeposit,
  onOwnerWithdraw,
  onTimeWarp,
}: VaultMandateTabProps) {
  const [agentInput, setAgentInput] = useState<string>(sim.agentAddress);
  const [maxPerTxInput, setMaxPerTxInput] = useState<string>(
    (Number(sim.mandate.maxPerTx) / 1e6).toString()
  );
  const [dailyLimitInput, setDailyLimitInput] = useState<string>(
    (Number(sim.mandate.dailyLimit) / 1e6).toString()
  );
  const [expiryDays, setExpiryDays] = useState<number>(14);
  const [enforceAllowlist, setEnforceAllowlist] = useState<boolean>(
    sim.mandate.enforceAllowlist
  );
  const [formError, setFormError] = useState<string | null>(null);

  const [newPayeeAddr, setNewPayeeAddr] = useState("");
  const [newPayeeLabel, setNewPayeeLabel] = useState("");
  const [depositInput, setDepositInput] = useState("500");
  const [withdrawInput, setWithdrawInput] = useState("250");

  const [vaultAddrDraft, setVaultAddrDraft] = useState(liveVaultAddress);
  const [escrowAddrDraft, setEscrowAddrDraft] = useState(liveEscrowAddress);

  const usedPct =
    sim.mandate.dailyLimit > 0n
      ? Math.min(100, Number((rollingSpent24h * 100n) / sim.mandate.dailyLimit))
      : 0;

  const utcClock = new Date(sim.virtualTimeSec * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";

  const handleSaveMandate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!isAddress(agentInput, { strict: false })) {
      setFormError("Enter a valid EVM address for the AI agent signer.");
      return;
    }
    const perTx = parseTusd8(maxPerTxInput);
    const daily = parseTusd8(dailyLimitInput);
    if (perTx <= 0n || daily <= 0n) {
      setFormError("Per-tx cap and rolling 24h cap must be greater than 0 tUSD8.");
      return;
    }
    if (perTx > daily) {
      setFormError("Per-tx cap cannot exceed rolling 24h daily limit (InvalidMandateLimits).");
      return;
    }
    onConfigureMandate({
      agent: getAddress(agentInput.toLowerCase()),
      maxPerTx: perTx,
      dailyLimit: daily,
      expiryDays,
      enforceAllowlist,
    });
  };

  const handleAddPayee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAddress(newPayeeAddr, { strict: false })) {
      setFormError("New payee must be a valid 0x EVM address.");
      return;
    }
    setFormError(null);
    onAddPayee(getAddress(newPayeeAddr.toLowerCase()), newPayeeLabel.trim() || "Verified Vendor");
    setNewPayeeAddr("");
    setNewPayeeLabel("");
  };

  return (
    <div className="space-y-6">
      {/* Live Contract Config Banner when in Testnet Mode */}
      {mode === "testnet" && (
        <div className="glass-card rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-emerald-300">
                QDay Aevum Testnet (Chain 44005) Contract Binding
              </h2>
              <p className="text-xs text-slate-400">
                Real <code className="font-mono text-sky-300">tUSD8</code> is fixed at{" "}
                <a
                  href={explorerAddressUrl(TUSD8_ADDRESS)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-sky-300 underline decoration-sky-500/40 hover:text-sky-200"
                >
                  {TUSD8_ADDRESS}
                </a>
                . Paste your deployed Vault &amp; Escrow addresses after running{" "}
                <code className="font-mono text-slate-200">DeployAevumGuard.s.sol</code>.
              </p>
            </div>
            {liveWalletTusd8 !== null && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs text-emerald-300">
                Wallet: {formatTusd8(liveWalletTusd8)} tUSD8 · Allowance:{" "}
                {formatTusd8(liveWalletAllowance ?? 0n)} tUSD8
              </div>
            )}
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
            <input
              value={vaultAddrDraft}
              onChange={(e) => setVaultAddrDraft(e.target.value)}
              placeholder="AgentSpendingVault address (0x...)"
              className="rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            <input
              value={escrowAddrDraft}
              onChange={(e) => setEscrowAddrDraft(e.target.value)}
              placeholder="MilestoneInvoiceEscrow address (0x...)"
              className="rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => onSaveLiveContracts(vaultAddrDraft.trim(), escrowAddrDraft.trim())}
              className="rounded-lg bg-emerald-500/20 px-4 py-2 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30"
            >
              Bind Contracts
            </button>
          </div>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Vault Treasury Balance</span>
            <Vault className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            {formatTusd8(sim.vaultBalance)}{" "}
            <span className="text-sm font-medium text-sky-300">tUSD8</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Non-custodial · Owner custody active even when paused
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>True Rolling 24h Spend</span>
            <Clock className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            {formatTusd8(rollingSpent24h)}{" "}
            <span className="text-xs font-normal text-slate-400">
              / {formatTusd8(sim.mandate.dailyLimit)}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-all ${
                usedPct >= 90 ? "bg-red-500" : usedPct >= 65 ? "bg-amber-400" : "bg-emerald-400"
              }`}
              style={{ width: `${usedPct}%` }}
            />
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-400">
            Remaining 24h: {formatTusd8(remaining24h)} tUSD8
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Per-Transaction Cap</span>
            <Shield className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            {formatTusd8(sim.mandate.maxPerTx)}{" "}
            <span className="text-sm font-medium text-indigo-300">tUSD8</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Allowlist:{" "}
            <span className={sim.mandate.enforceAllowlist ? "text-emerald-300" : "text-amber-300"}>
              {sim.mandate.enforceAllowlist ? "ENFORCED (Confirmation of Payee)" : "Open"}
            </span>
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Mandate &amp; Kill-Switch</span>
            {sim.paused || !sim.mandate.active ? (
              <Lock className="h-4 w-4 text-red-400" />
            ) : (
              <Unlock className="h-4 w-4 text-emerald-400" />
            )}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                sim.paused
                  ? "bg-red-500/20 text-red-300 ring-1 ring-red-500/40"
                  : !sim.mandate.active
                    ? "bg-slate-700/60 text-slate-300"
                    : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40"
              }`}
            >
              {sim.paused ? "EMERGENCY PAUSED" : sim.mandate.active ? "ACTIVE" : "REVOKED"}
            </span>
            <span className="font-mono text-xs text-slate-400">
              Nonce #{sim.mandate.mandateNonce}
            </span>
          </div>
          <p className="mt-2 font-mono text-[11px] text-slate-400">
            Agent: {shortenAddress(sim.agentAddress)}
          </p>
        </div>
      </div>

      {/* Main Grid: Mandate Builder + Allowlist & Treasury */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Visual AI Agent Mandate Builder */}
        <div className="glass-card rounded-2xl p-5 lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-white">
                AI Agent Mandate Builder
              </h2>
            </div>
            <button
              type="button"
              disabled={busyLabel !== null || !sim.mandate.active}
              onClick={onRevokeMandate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-300 transition hover:bg-red-500/20 disabled:opacity-40"
            >
              <Ban className="h-3.5 w-3.5" />
              Instant Revoke
            </button>
          </div>

          <form onSubmit={handleSaveMandate} className="mt-4 space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                AI Agent Signer Address
              </label>
              <input
                value={agentInput}
                onChange={(e) => setAgentInput(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-slate-950/80 px-3 py-2 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Max Per-Tx Cap (tUSD8)
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={maxPerTxInput}
                  onChange={(e) => setMaxPerTxInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-slate-950/80 px-3 py-2 font-mono text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Rolling 24h Limit (tUSD8)
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={dailyLimitInput}
                  onChange={(e) => setDailyLimitInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-slate-950/80 px-3 py-2 font-mono text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Mandate Expiry Window
                </label>
                <select
                  value={expiryDays}
                  onChange={(e) => setExpiryDays(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700/80 bg-slate-950/80 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                >
                  <option value={1}>24 Hours</option>
                  <option value={7}>7 Days</option>
                  <option value={14}>14 Days</option>
                  <option value={30}>30 Days</option>
                </select>
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <input
                type="checkbox"
                checked={enforceAllowlist}
                onChange={(e) => setEnforceAllowlist(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-sky-500"
              />
              <div>
                <div className="text-xs font-semibold text-white">
                  Enforce Confirmation-of-Payee Recipient Allowlist
                </div>
                <p className="text-[11px] text-slate-400">
                  Requires every direct payment and MilestoneInvoiceEscrow payee to match an
                  owner-approved address on-chain. Reverts with{" "}
                  <code className="font-mono text-rose-300">RecipientNotAllowed</code> otherwise.
                </p>
              </div>
            </label>

            {formError && (
              <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={busyLabel !== null}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4" />
              {mode === "testnet"
                ? "Sign configureMandate() on Chain 44005"
                : "Update On-Chain Mandate Policy"}
            </button>
          </form>

          {/* Interactive Rolling Window Time-Warp Control (Sim Mode) */}
          {mode === "simulation" && (
            <div className="mt-5 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-indigo-200">
                    Rolling 24h Clock &amp; Midnight-Boundary Test
                  </div>
                  <div className="font-mono text-[11px] text-slate-400">
                    Simulated Block Time: <span className="text-indigo-300">{utcClock}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onTimeWarp(600, "+10m (Cross Midnight 00:05 UTC)")}
                    className="rounded-md border border-indigo-400/40 bg-indigo-500/15 px-2.5 py-1 font-mono text-[11px] text-indigo-200 hover:bg-indigo-500/25"
                  >
                    +10m (Past Midnight)
                  </button>
                  <button
                    type="button"
                    onClick={() => onTimeWarp(3600 * 12, "+12h")}
                    className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-slate-300 hover:border-indigo-400/40"
                  >
                    +12h
                  </button>
                  <button
                    type="button"
                    onClick={() => onTimeWarp(3600 * 24, "+24h (Roll Out Expired Buckets)")}
                    className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                  >
                    +24h (Reset Window)
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Payee Allowlist + Treasury Custody */}
        <div className="space-y-6 lg:col-span-5">
          {/* Confirmation of Payee Allowlist */}
          <div className="glass-card rounded-2xl p-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-white">
                  Confirmation-of-Payee Allowlist
                </h2>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                {sim.payees.filter((p) => p.allowed).length} Verified
              </span>
            </div>

            <div className="mt-3 space-y-2">
              {sim.payees.map((p) => (
                <div
                  key={p.address}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-950/60 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-slate-100">
                      {p.label}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      {shortenAddress(p.address)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyLabel !== null}
                    onClick={() => onTogglePayee(p)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      p.allowed
                        ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-red-500/15 hover:text-red-300"
                        : "bg-red-500/15 text-red-300 ring-1 ring-red-500/40 hover:bg-emerald-500/15 hover:text-emerald-300"
                    }`}
                  >
                    {p.allowed ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" /> Allowed
                      </>
                    ) : (
                      <>
                        <Ban className="h-3 w-3" /> Blocked
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddPayee} className="mt-3 space-y-2 border-t border-slate-800/80 pt-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  value={newPayeeLabel}
                  onChange={(e) => setNewPayeeLabel(e.target.value)}
                  placeholder="Vendor label"
                  className="rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                />
                <input
                  value={newPayeeAddr}
                  onChange={(e) => setNewPayeeAddr(e.target.value)}
                  placeholder="0x... vendor address"
                  className="rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 font-mono text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busyLabel !== null}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
              >
                <Plus className="h-3.5 w-3.5" /> Add &amp; Allowlist Payee
              </button>
            </form>
          </div>

          {/* Treasury Deposit & Emergency Owner Withdraw */}
          <div className="glass-card rounded-2xl p-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 className="text-sm font-semibold text-white">
                tUSD8 Custody (Deposit &amp; Owner Withdraw)
              </h2>
              <a
                href={explorerAddressUrl(TUSD8_ADDRESS)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-400 hover:underline"
              >
                tUSD8 <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="mt-3 space-y-3">
              <div className="flex gap-2">
                <input
                  type="number"
                  min="1"
                  value={depositInput}
                  onChange={(e) => setDepositInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-slate-950/80 px-3 py-2 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busyLabel !== null}
                  onClick={() => onApproveAndDeposit(parseTusd8(depositInput))}
                  className="shrink-0 rounded-lg bg-sky-500/20 px-3.5 py-2 text-xs font-semibold text-sky-200 ring-1 ring-sky-400/40 transition hover:bg-sky-500/30 disabled:opacity-40"
                >
                  Deposit tUSD8
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="1"
                  value={withdrawInput}
                  onChange={(e) => setWithdrawInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-slate-950/80 px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busyLabel !== null}
                  onClick={() => onOwnerWithdraw(parseTusd8(withdrawInput))}
                  className="shrink-0 rounded-lg bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 ring-1 ring-amber-400/40 transition hover:bg-amber-500/25 disabled:opacity-40"
                >
                  Owner Withdraw
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Owner withdrawals bypass <code className="font-mono text-slate-300">paused</code> so
                treasury funds can never be trapped during an AI incident.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
