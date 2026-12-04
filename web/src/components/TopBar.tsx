"use client";

import {
  Activity,
  Droplets,
  ExternalLink,
  Power,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import {
  AEVUM_CHAIN_ID,
  explorerAddressUrl,
  formatTusd8,
  QDAY_FAUCET_URL,
  shortenAddress,
  TUSD8_ADDRESS,
} from "@/lib/aevum";

export interface NetworkTelemetry {
  online: boolean;
  blockNumber: bigint | null;
  tusd8Supply: bigint | null;
  tusd8Version: string | null;
  tusd8Paused: boolean | null;
}

interface TopBarProps {
  mode: "simulation" | "testnet";
  onModeChange: (mode: "simulation" | "testnet") => void;
  telemetry: NetworkTelemetry;
  walletAddress: string | null;
  walletChainId: number | null;
  connecting: boolean;
  onConnectWallet: () => void;
  paused: boolean;
  onTogglePause: () => void;
  busyLabel: string | null;
}

export function TopBar({
  mode,
  onModeChange,
  telemetry,
  walletAddress,
  walletChainId,
  connecting,
  onConnectWallet,
  paused,
  onTogglePause,
  busyLabel,
}: TopBarProps) {
  const onWrongChain =
    walletAddress !== null && walletChainId !== null && walletChainId !== AEVUM_CHAIN_ID;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#050810]/90 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/10 text-sky-400 shadow-inner shadow-sky-400/20">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-white">
                AevumGuard
              </h1>
              <span className="rounded-full border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-300">
                QDay Aevum · 44005
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Scoped AI Treasury &amp; Milestone tUSD8 Escrow
            </p>
          </div>
        </div>

        {/* Live Telemetry & Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Live Chain 44005 RPC Status */}
          <a
            href={explorerAddressUrl(TUSD8_ADDRESS)}
            target="_blank"
            rel="noreferrer"
            className="hidden items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-300 transition hover:border-sky-500/40 lg:flex"
            title="Inspect live tUSD8 FiatTokenV2 proxy on Aevum Explorer"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                telemetry.online ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-amber-400"
              }`}
            />
            <Activity className="h-3.5 w-3.5 text-sky-400" />
            <span className="font-mono text-[11px]">
              {telemetry.blockNumber !== null
                ? `Block #${telemetry.blockNumber.toLocaleString()}`
                : "Connecting RPC..."}
            </span>
            {telemetry.tusd8Supply !== null && (
              <span className="border-l border-slate-700 pl-2 font-mono text-[11px] text-emerald-300">
                tUSD8: {formatTusd8(telemetry.tusd8Supply, 0)}
              </span>
            )}
            <ExternalLink className="h-3 w-3 text-slate-500" />
          </a>

          {/* Mode Toggle */}
          <div className="flex rounded-lg border border-slate-800 bg-slate-900/90 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => onModeChange("simulation")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                mode === "simulation"
                  ? "bg-sky-500/20 text-sky-300 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Interactive Sim
            </button>
            <button
              type="button"
              onClick={() => onModeChange("testnet")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                mode === "testnet"
                  ? "bg-emerald-500/20 text-emerald-300 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Live Testnet
            </button>
          </div>

          {/* Faucet Helper */}
          <a
            href={QDAY_FAUCET_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300"
          >
            <Droplets className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden sm:inline">tUSD8 Faucet</span>
          </a>

          {/* Emergency Kill-Switch */}
          <button
            type="button"
            disabled={busyLabel !== null}
            onClick={onTogglePause}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
              paused
                ? "border-red-500/70 bg-red-500/20 text-red-200 shadow-[0_0_16px_rgba(239,68,68,0.28)] hover:bg-red-500/30"
                : "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:border-red-500/60 hover:bg-red-500/15 hover:text-red-200"
            }`}
          >
            {paused ? (
              <>
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>PAUSED · Resume</span>
              </>
            ) : (
              <>
                <Power className="h-3.5 w-3.5" />
                <span>Kill-Switch</span>
              </>
            )}
          </button>

          {/* 1-Click Wallet Connect */}
          <button
            type="button"
            disabled={connecting}
            onClick={onConnectWallet}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              onWrongChain
                ? "border-amber-400/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                : walletAddress
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                  : "border-sky-400/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
            }`}
          >
            <Wallet className="h-3.5 w-3.5" />
            {connecting
              ? "Connecting..."
              : onWrongChain
                ? "Switch to Chain 44005"
                : walletAddress
                  ? shortenAddress(walletAddress)
                  : "Connect Aevum"}
          </button>
        </div>
      </div>
    </header>
  );
}
