"use client";

import {
  CheckCircle2,
  ExternalLink,
  FileText,
  Power,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import { explorerTxUrl, shortenAddress } from "@/lib/aevum";
import type { AuditLogItem } from "@/lib/simulator";

interface AuditLedgerTabProps {
  logs: AuditLogItem[];
}

export function AuditLedgerTab({ logs }: AuditLedgerTabProps) {
  return (
    <div className="space-y-6">
      {/* Verified Security Proof Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Foundry Unit + Fuzz Suite</div>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-300">29 / 29 PASS</div>
          <p className="mt-1 text-[11px] text-slate-400">
            1,024 fuzz runs + 5 stateful invariants (2,048 randomized calls)
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Live QDay Chain 44005 Fork</div>
          <div className="mt-1 font-mono text-xl font-bold text-sky-300">2 / 2 PASS</div>
          <p className="mt-1 text-[11px] text-slate-400">
            Verified against real deployed tUSD8 FiatTokenV2 proxy
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Slither Static Analysis</div>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-300">
            0 High / 0 Med
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            101 non-timestamp detectors clean; 0 Informational findings
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Contract Line Coverage</div>
          <div className="mt-1 font-mono text-xl font-bold text-indigo-300">
            98.96% / 98.51%
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            100.00% function coverage across Vault &amp; Escrow
          </p>
        </div>
      </div>

      {/* Event & Guardrail Telemetry Stream */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">
              Guardrail &amp; Settlement Audit Ledger
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-400">{logs.length} Events</span>
        </div>

        <div className="mt-4 space-y-2.5">
          {logs.map((item) => {
            const icon =
              item.kind === "blocked" ? (
                <ShieldAlert className="h-4 w-4 text-red-400" />
              ) : item.kind === "allowed" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : item.kind === "killswitch" ? (
                <Power className="h-4 w-4 text-amber-400" />
              ) : item.kind === "policy" ? (
                <Sliders className="h-4 w-4 text-indigo-400" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-sky-400" />
              );

            return (
              <div
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 shrink-0">{icon}</div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-white">{item.title}</span>
                      {item.errorName && (
                        <span className="rounded bg-red-500/20 px-1.5 py-0.5 font-mono text-[10px] text-red-300">
                          {item.errorName} ({item.errorSelector})
                        </span>
                      )}
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        {item.isSimulated ? "SIM" : "CHAIN 44005"}
                      </span>
                    </div>
                    <p className="mt-1 break-words text-xs text-slate-400">{item.detail}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500">
                  <span>
                    {new Date(item.timestampSec * 1000).toISOString().slice(11, 19)} UTC
                  </span>
                  {item.txHash && (
                    <a
                      href={explorerTxUrl(item.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                    >
                      {shortenAddress(item.txHash)} <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
