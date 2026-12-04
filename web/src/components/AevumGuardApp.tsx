"use client";

import { useCallback, useEffect, useState } from "react";
import {
  FileCheck2,
  Flame,
  History,
  Info,
  Shield,
  Sliders,
} from "lucide-react";
import {
  BaseError,
  ContractFunctionRevertedError,
  isAddress,
  keccak256,
  toHex,
  type Address,
  type Hex,
} from "viem";
import {
  AGENT_SPENDING_VAULT_ABI,
  MILESTONE_INVOICE_ESCROW_ABI,
} from "@/lib/abis";
import {
  addOrSwitchAevumChain,
  AEVUM_CHAIN_ID,
  aevumPublicClient,
  createAevumWalletClient,
  DEFAULT_ESCROW_ADDRESS,
  DEFAULT_VAULT_ADDRESS,
  ERC20_TUSD8_ABI,
  formatTusd8,
  getInjectedProvider,
  TUSD8_ADDRESS,
} from "@/lib/aevum";
import {
  createInitialSimState,
  currentHourIndex,
  evaluateAgentPayment,
  getSimRemainingDailyBudget,
  getSimRollingSpent24h,
  makePseudoTxHash,
  type AuditLogItem,
  type PayeeEntry,
  type SimState,
  type SimulationOutcome,
} from "@/lib/simulator";
import { TopBar, type NetworkTelemetry } from "./TopBar";
import { VaultMandateTab } from "./VaultMandateTab";
import { AttackSimulatorTab } from "./AttackSimulatorTab";
import { EscrowTrackerTab } from "./EscrowTrackerTab";
import { AuditLedgerTab } from "./AuditLedgerTab";

type ActiveTab = "vault" | "simulator" | "escrow" | "audit";

export function AevumGuardApp() {
  const [mode, setMode] = useState<"simulation" | "testnet">("simulation");
  const [activeTab, setActiveTab] = useState<ActiveTab>("vault");
  const [sim, setSim] = useState<SimState>(() => createInitialSimState());
  const [lastOutcome, setLastOutcome] = useState<SimulationOutcome | null>(null);

  // Live QDay Aevum Chain 44005 telemetry & wallet state
  const [telemetry, setTelemetry] = useState<NetworkTelemetry>({
    online: false,
    blockNumber: null,
    tusd8Supply: null,
    tusd8Version: null,
    tusd8Paused: null,
  });
  const [walletAddress, setWalletAddress] = useState<Address | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);

  const [liveVaultAddress, setLiveVaultAddress] = useState<string>(DEFAULT_VAULT_ADDRESS);
  const [liveEscrowAddress, setLiveEscrowAddress] = useState<string>(DEFAULT_ESCROW_ADDRESS);
  const [liveWalletTusd8, setLiveWalletTusd8] = useState<bigint | null>(null);
  const [liveWalletAllowance, setLiveWalletAllowance] = useState<bigint | null>(null);

  const pushToast = useCallback((kind: "ok" | "err" | "info", text: string) => {
    setToast({ kind, text });
  }, []);

  const appendLog = useCallback((entry: Omit<AuditLogItem, "id">) => {
    setSim((prev) => ({
      ...prev,
      logs: [
        { ...entry, id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}` },
        ...prev.logs,
      ].slice(0, 50),
    }));
  }, []);

  // Poll REAL QDay Aevum Testnet (Chain ID 44005) block height & tUSD8 metadata
  const fetchTelemetry = useCallback(async () => {
    const [blockRes, supplyRes, versionRes, pausedRes] = await Promise.allSettled([
      aevumPublicClient.getBlockNumber(),
      aevumPublicClient.readContract({
        address: TUSD8_ADDRESS,
        abi: ERC20_TUSD8_ABI,
        functionName: "totalSupply",
      }),
      aevumPublicClient.readContract({
        address: TUSD8_ADDRESS,
        abi: ERC20_TUSD8_ABI,
        functionName: "version",
      }),
      aevumPublicClient.readContract({
        address: TUSD8_ADDRESS,
        abi: ERC20_TUSD8_ABI,
        functionName: "paused",
      }),
    ]);

    const blockNumber = blockRes.status === "fulfilled" ? blockRes.value : null;
    const tusd8Supply = supplyRes.status === "fulfilled" ? supplyRes.value : null;
    const tusd8Version = versionRes.status === "fulfilled" ? versionRes.value : null;
    const tusd8Paused = pausedRes.status === "fulfilled" ? pausedRes.value : null;

    setTelemetry((prev) => ({
      online: blockNumber !== null || tusd8Supply !== null,
      blockNumber: blockNumber ?? prev.blockNumber,
      tusd8Supply: tusd8Supply ?? prev.tusd8Supply,
      tusd8Version: tusd8Version ?? prev.tusd8Version,
      tusd8Paused: tusd8Paused ?? prev.tusd8Paused,
    }));
  }, []);

  useEffect(() => {
    void fetchTelemetry();
    const timer = setInterval(() => void fetchTelemetry(), 20_000);
    return () => clearInterval(timer);
  }, [fetchTelemetry]);

  // Refresh live wallet tUSD8 balance & vault state when connected in Testnet mode
  const refreshLiveState = useCallback(async () => {
    if (!walletAddress) return;
    try {
      const bal = await aevumPublicClient.readContract({
        address: TUSD8_ADDRESS,
        abi: ERC20_TUSD8_ABI,
        functionName: "balanceOf",
        args: [walletAddress],
      });
      setLiveWalletTusd8(bal);

      if (isAddress(liveVaultAddress)) {
        const [allowance, summary, mandate, rolling] = await Promise.all([
          aevumPublicClient.readContract({
            address: TUSD8_ADDRESS,
            abi: ERC20_TUSD8_ABI,
            functionName: "allowance",
            args: [walletAddress, liveVaultAddress as Address],
          }),
          aevumPublicClient.readContract({
            address: liveVaultAddress as Address,
            abi: AGENT_SPENDING_VAULT_ABI,
            functionName: "getVaultSummary",
          }),
          aevumPublicClient.readContract({
            address: liveVaultAddress as Address,
            abi: AGENT_SPENDING_VAULT_ABI,
            functionName: "getMandate",
            args: [sim.agentAddress],
          }),
          aevumPublicClient.readContract({
            address: liveVaultAddress as Address,
            abi: AGENT_SPENDING_VAULT_ABI,
            functionName: "getRollingSpent24h",
            args: [sim.agentAddress],
          }),
        ]);
        setLiveWalletAllowance(allowance);
        if (mode === "testnet") {
          const curHour = currentHourIndex(Math.floor(Date.now() / 1000));
          setSim((prev) => ({
            ...prev,
            vaultAddress: liveVaultAddress as Address,
            paused: summary.isPaused,
            vaultBalance: summary.balance,
            totalSpentAllTime: summary.totalSpentAllTime,
            hourlySpent: { [curHour]: rolling },
            mandate: {
              active: mandate.active,
              enforceAllowlist: mandate.enforceAllowlist,
              maxPerTx: mandate.maxPerTx,
              dailyLimit: mandate.dailyLimit,
              expiresAtSec: Number(mandate.expiresAt),
              mandateNonce: Number(mandate.mandateNonce),
            },
          }));
        }
      }
    } catch {
      // Non-fatal if user hasn't bound deployed contracts yet
    }
  }, [walletAddress, liveVaultAddress, mode, sim.agentAddress]);

  useEffect(() => {
    void refreshLiveState();
  }, [refreshLiveState]);

  const handleConnectWallet = async () => {
    const provider = getInjectedProvider();
    if (!provider) {
      pushToast(
        "info",
        "No browser wallet detected (MetaMask/Rabby). You can explore all features immediately in Interactive Sim mode!"
      );
      return;
    }
    setConnecting(true);
    try {
      await addOrSwitchAevumChain(provider);
      const accounts = (await provider.request({
        method: "eth_requestAccounts",
      })) as Address[];
      const chainHex = (await provider.request({ method: "eth_chainId" })) as string;
      const cid = Number.parseInt(chainHex, 16);
      setWalletAddress(accounts[0] ?? null);
      setWalletChainId(cid);
      if (cid === AEVUM_CHAIN_ID) {
        pushToast("ok", `Connected to QDay Aevum Testnet (Chain ${AEVUM_CHAIN_ID}).`);
      } else {
        pushToast("err", `Please switch your wallet to QDay Aevum Testnet (${AEVUM_CHAIN_ID}).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Wallet connection rejected.";
      pushToast("err", msg);
    } finally {
      setConnecting(false);
    }
  };

  // Helper to get connected wallet client for Live Testnet writes
  const requireLiveWallet = () => {
    const provider = getInjectedProvider();
    if (!provider || !walletAddress) {
      pushToast("err", "Connect a wallet on QDay Aevum Testnet (44005) first.");
      return null;
    }
    if (walletChainId !== AEVUM_CHAIN_ID) {
      pushToast("err", "Switch wallet network to QDay Aevum Testnet (Chain 44005).");
      return null;
    }
    if (!isAddress(liveVaultAddress)) {
      pushToast("err", "Bind a deployed AgentSpendingVault address on Chain 44005 first.");
      return null;
    }
    return {
      walletClient: createAevumWalletClient(provider),
      account: walletAddress,
      vaultAddr: liveVaultAddress as Address,
    };
  };

  // Kill-Switch toggle
  const handleTogglePause = async () => {
    if (mode === "testnet") {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel(sim.paused ? "Unpausing..." : "Engaging Kill-Switch...");
      try {
        const hash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: sim.paused ? "unpause" : "pause",
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash });
        appendLog({
          timestampSec: Math.floor(Date.now() / 1000),
          kind: "killswitch",
          title: sim.paused ? "EmergencyUnpaused" : "EmergencyPaused",
          detail: sim.paused
            ? "Owner resumed AI agent spending on Aevum Testnet."
            : "Owner engaged global kill-switch — all agent spend frozen.",
          txHash: hash,
          isSimulated: false,
        });
        pushToast("ok", sim.paused ? "Vault resumed on Chain 44005." : "Kill-switch engaged on Chain 44005!");
        await refreshLiveState();
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "Transaction reverted.");
      } finally {
        setBusyLabel(null);
      }
      return;
    }

    const nextPaused = !sim.paused;
    const txHash = makePseudoTxHash(`pause-${nextPaused}-${sim.virtualTimeSec}`);
    setSim((prev) => ({ ...prev, paused: nextPaused }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "killswitch",
      title: nextPaused ? "EmergencyPaused (Kill-Switch ON)" : "EmergencyUnpaused",
      detail: nextPaused
        ? "All AI agent payments and escrow funding are instantly halted. Owner custody remains open."
        : "Agent spending mandate execution resumed.",
      txHash,
      isSimulated: true,
    });
    pushToast(
      nextPaused ? "err" : "ok",
      nextPaused ? "Kill-Switch ENGAGED — all agent spends will revert VaultPaused()." : "Vault unpaused."
    );
  };

  // Configure Mandate
  const handleConfigureMandate = async (params: {
    agent: Address;
    maxPerTx: bigint;
    dailyLimit: bigint;
    expiryDays: number;
    enforceAllowlist: boolean;
  }) => {
    const expiresAt = BigInt(
      (mode === "testnet" ? Math.floor(Date.now() / 1000) : sim.virtualTimeSec) +
        params.expiryDays * 86400
    );

    if (mode === "testnet") {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Updating mandate...");
      try {
        const hash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "configureMandate",
          args: [
            params.agent,
            params.maxPerTx,
            params.dailyLimit,
            expiresAt,
            params.enforceAllowlist,
          ],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash });
        appendLog({
          timestampSec: Math.floor(Date.now() / 1000),
          kind: "policy",
          title: "MandateConfigured (Chain 44005)",
          detail: `Per-tx ${formatTusd8(params.maxPerTx)} tUSD8 · Rolling 24h ${formatTusd8(params.dailyLimit)} tUSD8.`,
          txHash: hash,
          isSimulated: false,
        });
        pushToast("ok", "Agent mandate saved on QDay Aevum Testnet!");
        await refreshLiveState();
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "configureMandate failed.");
      } finally {
        setBusyLabel(null);
      }
      return;
    }

    const nextNonce = sim.mandate.mandateNonce + 1;
    setSim((prev) => ({
      ...prev,
      agentAddress: params.agent,
      mandate: {
        active: true,
        enforceAllowlist: params.enforceAllowlist,
        maxPerTx: params.maxPerTx,
        dailyLimit: params.dailyLimit,
        expiresAtSec: Number(expiresAt),
        mandateNonce: nextNonce,
      },
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "policy",
      title: `MandateConfigured (Nonce #${nextNonce})`,
      detail: `Per-tx ${formatTusd8(params.maxPerTx)} tUSD8, Rolling 24h ${formatTusd8(params.dailyLimit)} tUSD8, Allowlist ${params.enforceAllowlist ? "ENFORCED" : "OPEN"}.`,
      txHash: makePseudoTxHash(`mandate-${nextNonce}-${sim.virtualTimeSec}`),
      isSimulated: true,
    });
    pushToast("ok", "Mandate policy updated.");
  };

  // Revoke Mandate
  const handleRevokeMandate = async () => {
    if (mode === "testnet") {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Revoking mandate...");
      try {
        const hash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "revokeMandate",
          args: [sim.agentAddress],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash });
        pushToast("ok", "Agent mandate revoked on Chain 44005.");
        await refreshLiveState();
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "revokeMandate failed.");
      } finally {
        setBusyLabel(null);
      }
      return;
    }

    const nextNonce = sim.mandate.mandateNonce + 1;
    setSim((prev) => ({
      ...prev,
      mandate: { ...prev.mandate, active: false, mandateNonce: nextNonce },
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "killswitch",
      title: `MandateRevoked (Nonce #${nextNonce})`,
      detail: "AI agent signer permanently revoked until owner explicitly configures a new mandate.",
      txHash: makePseudoTxHash(`revoke-${nextNonce}`),
      isSimulated: true,
    });
    pushToast("err", "AI agent mandate revoked immediately.");
  };

  // Allowlist toggles
  const handleTogglePayee = async (payee: PayeeEntry) => {
    const nextAllowed = !payee.allowed;
    if (mode === "testnet") {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Updating allowlist...");
      try {
        const hash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "setAgentRecipient",
          args: [sim.agentAddress, payee.address, nextAllowed],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash });
        pushToast("ok", `Allowlist updated for ${payee.label}.`);
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "Allowlist update failed.");
        setBusyLabel(null);
        return;
      } finally {
        setBusyLabel(null);
      }
    }

    setSim((prev) => ({
      ...prev,
      payees: prev.payees.map((p) =>
        p.address.toLowerCase() === payee.address.toLowerCase()
          ? { ...p, allowed: nextAllowed }
          : p
      ),
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "policy",
      title: "RecipientAllowlistUpdated",
      detail: `${payee.label} (${payee.address}) -> ${nextAllowed ? "ALLOWED" : "BLOCKED"}.`,
      txHash: makePseudoTxHash(`allow-${payee.address}-${nextAllowed}`),
      isSimulated: mode === "simulation",
    });
  };

  const handleAddPayee = async (address: Address, label: string) => {
    if (mode === "testnet") {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Allowlisting payee...");
      try {
        const hash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "setAgentRecipient",
          args: [sim.agentAddress, address, true],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash });
        pushToast("ok", `Allowlisted ${label} on Chain 44005.`);
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "setAgentRecipient failed.");
        setBusyLabel(null);
        return;
      } finally {
        setBusyLabel(null);
      }
    }

    setSim((prev) => {
      const exists = prev.payees.some(
        (p) => p.address.toLowerCase() === address.toLowerCase()
      );
      return {
        ...prev,
        payees: exists
          ? prev.payees.map((p) =>
              p.address.toLowerCase() === address.toLowerCase()
                ? { ...p, label, allowed: true }
                : p
            )
          : [...prev.payees, { address, label, allowed: true }],
      };
    });
    pushToast("ok", `Added ${label} to Confirmation-of-Payee allowlist.`);
  };

  // Deposit / Withdraw
  const handleApproveAndDeposit = async (amount: bigint) => {
    if (amount <= 0n) return;
    if (mode === "testnet") {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Approving & Depositing tUSD8...");
      try {
        const approveHash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: TUSD8_ADDRESS,
          abi: ERC20_TUSD8_ABI,
          functionName: "approve",
          args: [ctx.vaultAddr, amount],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash: approveHash });

        const depHash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "deposit",
          args: [amount],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash: depHash });
        pushToast("ok", `Deposited ${formatTusd8(amount)} tUSD8 into Vault on Chain 44005.`);
        await refreshLiveState();
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "Deposit failed.");
      } finally {
        setBusyLabel(null);
      }
      return;
    }

    setSim((prev) => ({
      ...prev,
      vaultBalance: prev.vaultBalance + amount,
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "policy",
      title: "Deposited",
      detail: `Owner deposited ${formatTusd8(amount)} tUSD8 into AgentSpendingVault.`,
      txHash: makePseudoTxHash(`dep-${amount}-${sim.virtualTimeSec}`),
      isSimulated: true,
    });
    pushToast("ok", `Deposited ${formatTusd8(amount)} tUSD8 into vault.`);
  };

  const handleOwnerWithdraw = async (amount: bigint) => {
    if (amount <= 0n) return;
    if (mode === "testnet") {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Withdrawing tUSD8...");
      try {
        const hash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "withdraw",
          args: [ctx.account, amount],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash });
        pushToast("ok", `Withdrew ${formatTusd8(amount)} tUSD8 to owner wallet.`);
        await refreshLiveState();
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "Withdraw failed.");
      } finally {
        setBusyLabel(null);
      }
      return;
    }

    if (amount > sim.vaultBalance) {
      pushToast("err", "InsufficientVaultBalance: requested amount exceeds vault balance.");
      return;
    }
    setSim((prev) => ({
      ...prev,
      vaultBalance: prev.vaultBalance - amount,
      ownerWalletBalance: prev.ownerWalletBalance + amount,
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "policy",
      title: "OwnerWithdrawn",
      detail: `Owner withdrew ${formatTusd8(amount)} tUSD8 (custody preserved${sim.paused ? " while paused" : ""}).`,
      txHash: makePseudoTxHash(`wd-${amount}-${sim.virtualTimeSec}`),
      isSimulated: true,
    });
    pushToast("ok", `Owner withdrew ${formatTusd8(amount)} tUSD8.`);
  };

  // Time-warp helper for rolling 24h demonstration
  const handleTimeWarp = (seconds: number, label: string) => {
    setSim((prev) => ({ ...prev, virtualTimeSec: prev.virtualTimeSec + seconds }));
    appendLog({
      timestampSec: sim.virtualTimeSec + seconds,
      kind: "policy",
      title: `Clock Advanced (${label})`,
      detail: `Simulated block.timestamp warped by +${seconds}s to demonstrate rolling 24-hour hourly bucket accounting.`,
      isSimulated: true,
    });
    pushToast("info", `Clock warped ${label}.`);
  };

  // Guardrail Attack Simulator execution (both Live Testnet eth_call AND Interactive Sim!)
  const handleRunAttackScenario = async (params: {
    label: string;
    recipient: Address;
    amount: bigint;
    memo: string;
    prePause?: boolean;
    preWarpSec?: number;
  }) => {
    let workingSim = sim;
    if (mode === "simulation") {
      if (params.prePause && !sim.paused) {
        workingSim = { ...workingSim, paused: true };
      }
      if (params.preWarpSec && params.preWarpSec > 0) {
        workingSim = {
          ...workingSim,
          virtualTimeSec: workingSim.virtualTimeSec + params.preWarpSec,
        };
      }
    }

    // If Live Testnet mode with bound vault contract, execute real eth_call against Chain 44005!
    if (mode === "testnet" && isAddress(liveVaultAddress)) {
      setBusyLabel("Running live eth_call on Chain 44005...");
      const localPreview = evaluateAgentPayment(
        workingSim,
        params.recipient,
        params.amount,
        params.memo
      );
      try {
        await aevumPublicClient.simulateContract({
          address: liveVaultAddress as Address,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "executePayment",
          args: [params.recipient, params.amount, keccak256(toHex(params.memo))],
          account: sim.agentAddress,
        });
        setLastOutcome({
          ...localPreview,
          allowed: true,
          summary: `Live Chain 44005 eth_call SUCCEEDED for ${formatTusd8(params.amount)} tUSD8.`,
        });
        pushToast("ok", "Live Chain 44005 eth_call simulation succeeded!");
      } catch (err) {
        let decodedName = localPreview.errorName || "CustomGuardrailRevert";
        if (err instanceof BaseError) {
          const revertErr = err.walk((e) => e instanceof ContractFunctionRevertedError);
          if (revertErr instanceof ContractFunctionRevertedError && revertErr.data?.errorName) {
            decodedName = revertErr.data.errorName;
          }
        }
        setLastOutcome({
          ...localPreview,
          allowed: false,
          errorName: decodedName,
          summary: `Live Chain 44005 RPC deterministically reverted with ${decodedName}.`,
        });
        appendLog({
          timestampSec: Math.floor(Date.now() / 1000),
          kind: "blocked",
          title: `Live RPC Revert: ${params.label}`,
          detail: `Chain 44005 eth_call reverted with ${decodedName}.`,
          errorName: decodedName,
          errorSelector: localPreview.errorSelector ?? undefined,
          isSimulated: false,
        });
        pushToast("err", `Live Chain 44005 reverted: ${decodedName}`);
      } finally {
        setBusyLabel(null);
      }
      return;
    }

    // Interactive Simulation Mode (exact Solidity ABI revert encoding)
    const outcome = evaluateAgentPayment(
      workingSim,
      params.recipient,
      params.amount,
      params.memo
    );
    setLastOutcome(outcome);

    if (outcome.allowed) {
      const curHour = currentHourIndex(workingSim.virtualTimeSec);
      const nextSim: SimState = {
        ...workingSim,
        vaultBalance: workingSim.vaultBalance - params.amount,
        totalSpentAllTime: workingSim.totalSpentAllTime + params.amount,
        hourlySpent: {
          ...workingSim.hourlySpent,
          [curHour]: (workingSim.hourlySpent[curHour] ?? 0n) + params.amount,
        },
      };
      setSim(nextSim);
      appendLog({
        timestampSec: workingSim.virtualTimeSec,
        kind: "allowed",
        title: `AgentPaymentExecuted · ${params.label}`,
        detail: `Settled ${formatTusd8(params.amount)} tUSD8 to ${params.recipient}.`,
        txHash: outcome.txHash,
        isSimulated: true,
      });
      pushToast("ok", `Settled ${formatTusd8(params.amount)} tUSD8 within guardrails.`);
    } else {
      setSim(workingSim);
      appendLog({
        timestampSec: workingSim.virtualTimeSec,
        kind: "blocked",
        title: `Attack Blocked · ${params.label}`,
        detail: outcome.summary,
        errorName: outcome.errorName ?? undefined,
        errorSelector: outcome.errorSelector ?? undefined,
        isSimulated: true,
      });
      pushToast("err", `Blocked on-chain: ${outcome.errorName}${outcome.errorArgs}`);
    }
  };

  // Escrow Actions
  const handleCreateInvoice = async (params: {
    title: string;
    payee: Address;
    arbiter: Address;
    deadlineDays: number;
    milestones: { title: string; amount: bigint }[];
  }) => {
    const total = params.milestones.reduce((a, b) => a + b.amount, 0n);
    const deadlineSec =
      (mode === "testnet" ? Math.floor(Date.now() / 1000) : sim.virtualTimeSec) +
      params.deadlineDays * 86400;

    if (mode === "testnet" && isAddress(liveEscrowAddress)) {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Creating invoice on Chain 44005...");
      try {
        const hash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "createEscrowInvoice",
          args: [
            liveEscrowAddress as Address,
            params.payee,
            params.arbiter,
            BigInt(deadlineSec),
            keccak256(toHex(params.title)),
            params.milestones.map((m) => m.amount),
            params.milestones.map((m) => keccak256(toHex(m.title))),
          ],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash });
        pushToast("ok", "Invoice created on QDay Aevum Testnet!");
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "createEscrowInvoice failed.");
        setBusyLabel(null);
        return;
      } finally {
        setBusyLabel(null);
      }
    }

    const nextId = sim.invoices.reduce((m, i) => Math.max(m, i.id), 0) + 1;
    const knownPayee = sim.payees.find(
      (p) => p.address.toLowerCase() === params.payee.toLowerCase()
    );
    const txHash = makePseudoTxHash(`inv-create-${nextId}-${sim.virtualTimeSec}`);

    setSim((prev) => ({
      ...prev,
      invoices: [
        {
          id: nextId,
          title: params.title,
          payer: prev.vaultAddress,
          payee: params.payee,
          payeeLabel: knownPayee?.label ?? "External Counterparty",
          arbiter: params.arbiter,
          totalAmount: total,
          releasedAmount: 0n,
          refundedAmount: 0n,
          deadlineSec,
          invoiceHash: keccak256(toHex(params.title)),
          status: "Draft",
          milestones: params.milestones.map((m) => ({
            title: m.title,
            amount: m.amount,
            deliverableHash: keccak256(toHex(m.title)),
            released: false,
          })),
          lastTxHash: txHash,
        },
        ...prev.invoices,
      ],
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "escrow",
      title: `InvoiceCreated (#${nextId})`,
      detail: `${params.title} — ${formatTusd8(total)} tUSD8 across ${params.milestones.length} milestones.`,
      txHash,
      isSimulated: mode === "simulation",
    });
    pushToast("ok", `Draft Invoice #${nextId} created.`);
  };

  const handleAgentFundInvoice = async (invoiceId: number) => {
    const inv = sim.invoices.find((i) => i.id === invoiceId);
    if (!inv) return;

    if (mode === "testnet" && isAddress(liveEscrowAddress)) {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Funding escrow invoice on Chain 44005...");
      try {
        const hash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "fundEscrowInvoice",
          args: [liveEscrowAddress as Address, BigInt(invoiceId)],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash });
        appendLog({
          timestampSec: Math.floor(Date.now() / 1000),
          kind: "escrow",
          title: `AgentEscrowFunded (Chain 44005 · Invoice #${invoiceId})`,
          detail: `Funded ${formatTusd8(inv.totalAmount)} tUSD8 via AgentSpendingVault on Aevum Testnet.`,
          txHash: hash,
          isSimulated: false,
        });
        pushToast("ok", `Funded Invoice #${invoiceId} on Chain 44005!`);
        await refreshLiveState();
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "fundEscrowInvoice reverted.");
      } finally {
        setBusyLabel(null);
      }
      return;
    }

    // Run EXACT same AgentSpendingVault guardrails against invoice.payee and invoice.totalAmount!
    const outcome = evaluateAgentPayment(
      sim,
      inv.payee,
      inv.totalAmount,
      `fund-escrow-invoice-${invoiceId}`
    );
    setLastOutcome(outcome);

    if (!outcome.allowed) {
      appendLog({
        timestampSec: sim.virtualTimeSec,
        kind: "blocked",
        title: `AgentEscrowFunded BLOCKED (Invoice #${invoiceId})`,
        detail: `${outcome.errorName}${outcome.errorArgs} — ${outcome.summary}`,
        errorName: outcome.errorName ?? undefined,
        errorSelector: outcome.errorSelector ?? undefined,
        isSimulated: true,
      });
      pushToast(
        "err",
        `Escrow funding reverted: ${outcome.errorName}! Inspect full trace in Attack Simulator.`
      );
      return;
    }

    const curHour = currentHourIndex(sim.virtualTimeSec);
    setSim((prev) => ({
      ...prev,
      vaultBalance: prev.vaultBalance - inv.totalAmount,
      totalSpentAllTime: prev.totalSpentAllTime + inv.totalAmount,
      hourlySpent: {
        ...prev.hourlySpent,
        [curHour]: (prev.hourlySpent[curHour] ?? 0n) + inv.totalAmount,
      },
      invoices: prev.invoices.map((i) =>
        i.id === invoiceId
          ? { ...i, status: "Funded", lastTxHash: outcome.txHash }
          : i
      ),
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "escrow",
      title: `AgentEscrowFunded (Invoice #${invoiceId})`,
      detail: `AI agent autonomously funded ${formatTusd8(inv.totalAmount)} tUSD8 for ${inv.payeeLabel} (allowance reset to 0).`,
      txHash: outcome.txHash,
      isSimulated: true,
    });
    pushToast("ok", `AI Agent funded Invoice #${invoiceId} (${formatTusd8(inv.totalAmount)} tUSD8).`);
  };

  const handleReleaseMilestone = async (invoiceId: number, milestoneIndex: number) => {
    const inv = sim.invoices.find((i) => i.id === invoiceId);
    if (!inv || inv.status !== "Funded") return;
    const ms = inv.milestones[milestoneIndex];
    if (!ms || ms.released) return;

    let txHash: Hex = makePseudoTxHash(`rel-${invoiceId}-${milestoneIndex}-${sim.virtualTimeSec}`);
    if (mode === "testnet" && isAddress(liveEscrowAddress)) {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Releasing milestone on Chain 44005...");
      try {
        txHash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "releaseEscrowMilestone",
          args: [liveEscrowAddress as Address, BigInt(invoiceId), BigInt(milestoneIndex)],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash: txHash });
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "releaseEscrowMilestone failed.");
        setBusyLabel(null);
        return;
      } finally {
        setBusyLabel(null);
      }
    }

    const nextReleased = inv.releasedAmount + ms.amount;
    const completed = nextReleased === inv.totalAmount;

    setSim((prev) => ({
      ...prev,
      invoices: prev.invoices.map((i) =>
        i.id === invoiceId
          ? {
              ...i,
              releasedAmount: nextReleased,
              status: completed ? "Completed" : "Funded",
              lastTxHash: txHash,
              milestones: i.milestones.map((m, idx) =>
                idx === milestoneIndex ? { ...m, released: true } : m
              ),
            }
          : i
      ),
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "escrow",
      title: `MilestoneReleased (Invoice #${invoiceId} · M${milestoneIndex + 1})`,
      detail: `Released ${formatTusd8(ms.amount)} tUSD8 to ${inv.payeeLabel}${completed ? " — Invoice COMPLETED." : "."}`,
      txHash,
      isSimulated: mode === "simulation",
    });
    pushToast("ok", `Released ${formatTusd8(ms.amount)} tUSD8 to ${inv.payeeLabel}.`);
  };

  const handleOpenDispute = async (invoiceId: number) => {
    let txHash: Hex = makePseudoTxHash(`disp-${invoiceId}-${sim.virtualTimeSec}`);
    if (mode === "testnet" && isAddress(liveEscrowAddress)) {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Opening dispute on Chain 44005...");
      try {
        txHash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "openEscrowDispute",
          args: [liveEscrowAddress as Address, BigInt(invoiceId), keccak256(toHex("dispute-opened"))],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash: txHash });
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "openEscrowDispute failed.");
        setBusyLabel(null);
        return;
      } finally {
        setBusyLabel(null);
      }
    }
    setSim((prev) => ({
      ...prev,
      invoices: prev.invoices.map((i) =>
        i.id === invoiceId ? { ...i, status: "Disputed", lastTxHash: txHash } : i
      ),
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "escrow",
      title: `DisputeOpened (Invoice #${invoiceId})`,
      detail: "Invoice frozen pending neutral arbiter ruling (releases and timeout refunds paused).",
      txHash,
      isSimulated: mode === "simulation",
    });
    pushToast("info", `Dispute opened on Invoice #${invoiceId}. Adjust Arbiter Split slider to resolve.`);
  };

  const handleResolveDispute = async (invoiceId: number, payeeShare: bigint) => {
    const inv = sim.invoices.find((i) => i.id === invoiceId);
    if (!inv || inv.status !== "Disputed") return;
    const remaining = inv.totalAmount - inv.releasedAmount - inv.refundedAmount;
    const payerShare = remaining - payeeShare;
    let txHash: Hex = makePseudoTxHash(`resolve-${invoiceId}-${payeeShare}`);

    if (mode === "testnet" && isAddress(liveEscrowAddress)) {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Resolving dispute on Chain 44005...");
      try {
        txHash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: liveEscrowAddress as Address,
          abi: MILESTONE_INVOICE_ESCROW_ABI,
          functionName: "resolveDispute",
          args: [BigInt(invoiceId), payeeShare, keccak256(toHex("arbiter-ruling"))],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash: txHash });
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "resolveDispute failed.");
        setBusyLabel(null);
        return;
      } finally {
        setBusyLabel(null);
      }
    }

    setSim((prev) => ({
      ...prev,
      vaultBalance: prev.vaultBalance + payerShare,
      invoices: prev.invoices.map((i) =>
        i.id === invoiceId
          ? {
              ...i,
              releasedAmount: i.releasedAmount + payeeShare,
              refundedAmount: i.refundedAmount + payerShare,
              status: payeeShare > 0n ? "Completed" : "Refunded",
              lastTxHash: txHash,
            }
          : i
      ),
    }));
    appendLog({
      timestampSec: sim.virtualTimeSec,
      kind: "escrow",
      title: `DisputeResolved (Invoice #${invoiceId})`,
      detail: `Arbiter split ${formatTusd8(payeeShare)} tUSD8 to payee and ${formatTusd8(payerShare)} tUSD8 refunded to Vault (Arbiter fee: 0.00).`,
      txHash,
      isSimulated: mode === "simulation",
    });
    pushToast("ok", `Dispute settled: ${formatTusd8(payeeShare)} to payee, ${formatTusd8(payerShare)} refunded to vault.`);
  };

  const handleClaimTimeoutRefund = async (invoiceId: number) => {
    const inv = sim.invoices.find((i) => i.id === invoiceId);
    if (!inv || inv.status !== "Funded") return;
    const remaining = inv.totalAmount - inv.releasedAmount - inv.refundedAmount;
    let txHash: Hex = makePseudoTxHash(`refund-${invoiceId}-${sim.virtualTimeSec}`);

    if (mode === "testnet" && isAddress(liveEscrowAddress)) {
      const ctx = requireLiveWallet();
      if (!ctx) return;
      setBusyLabel("Claiming timeout refund on Chain 44005...");
      try {
        txHash = await ctx.walletClient.writeContract({
          account: ctx.account,
          address: ctx.vaultAddr,
          abi: AGENT_SPENDING_VAULT_ABI,
          functionName: "claimEscrowRefund",
          args: [liveEscrowAddress as Address, BigInt(invoiceId)],
        });
        await aevumPublicClient.waitForTransactionReceipt({ hash: txHash });
      } catch (err) {
        pushToast("err", err instanceof Error ? err.message : "claimEscrowRefund failed.");
        setBusyLabel(null);
        return;
      } finally {
        setBusyLabel(null);
      }
    }

    setSim((prev) => ({
      ...prev,
      virtualTimeSec: Math.max(prev.virtualTimeSec, inv.deadlineSec + 1),
      vaultBalance: prev.vaultBalance + remaining,
      invoices: prev.invoices.map((i) =>
        i.id === invoiceId
          ? {
              ...i,
              refundedAmount: i.refundedAmount + remaining,
              status: "Refunded",
              lastTxHash: txHash,
            }
          : i
      ),
    }));
    appendLog({
      timestampSec: Math.max(sim.virtualTimeSec, inv.deadlineSec + 1),
      kind: "escrow",
      title: `TimeoutRefundClaimed (Invoice #${invoiceId})`,
      detail: `Permissionless deadline timeout returned ${formatTusd8(remaining)} tUSD8 strictly back to Vault.`,
      txHash,
      isSimulated: mode === "simulation",
    });
    pushToast("ok", `Timeout auto-refund returned ${formatTusd8(remaining)} tUSD8 back to Vault.`);
  };

  const rollingSpent24h = getSimRollingSpent24h(sim);
  const remaining24h = getSimRemainingDailyBudget(sim);

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode; badge?: string }[] = [
    { id: "vault", label: "Mandate & Vault", icon: <Sliders className="h-4 w-4" /> },
    {
      id: "simulator",
      label: "Guardrail Attack Simulator",
      icon: <Flame className="h-4 w-4" />,
      badge: "Demo",
    },
    {
      id: "escrow",
      label: "Milestone Escrow",
      icon: <FileCheck2 className="h-4 w-4" />,
      badge: String(sim.invoices.length),
    },
    {
      id: "audit",
      label: "Audit & Receipts",
      icon: <History className="h-4 w-4" />,
      badge: String(sim.logs.length),
    },
  ];

  return (
    <div className="min-h-screen pb-16">
      <TopBar
        mode={mode}
        onModeChange={(m) => {
          setMode(m);
          pushToast(
            "info",
            m === "testnet"
              ? "Switched to Live QDay Aevum Testnet (Chain 44005). Connect wallet and bind deployed contracts."
              : "Switched to Interactive Simulation Mode (ABI-exact viem guardrails, zero wallet required)."
          );
        }}
        telemetry={telemetry}
        walletAddress={walletAddress}
        walletChainId={walletChainId}
        connecting={connecting}
        onConnectWallet={() => void handleConnectWallet()}
        paused={sim.paused}
        onTogglePause={() => void handleTogglePause()}
        busyLabel={busyLabel}
      />

      <main className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
        {/* Status Toast / Busy Notice */}
        {(toast || busyLabel) && (
          <div
            className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
              busyLabel
                ? "border-sky-500/40 bg-sky-500/10 text-sky-200"
                : toast?.kind === "err"
                  ? "border-red-500/40 bg-red-500/10 text-red-200"
                  : toast?.kind === "ok"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : "border-indigo-500/40 bg-indigo-500/10 text-indigo-200"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Info className="h-4 w-4 shrink-0" />
              <span className="break-all">{busyLabel ?? toast?.text}</span>
            </div>
            {!busyLabel && (
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-[11px] opacity-70 hover:opacity-100"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {/* Executive Hero Strip */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800/80 bg-slate-900/40 px-5 py-3.5 lg:flex-nowrap">
          <div className="flex items-center gap-3">
            <Shield className="h-5 w-5 shrink-0 text-sky-400" />
            <div className="text-xs text-slate-300">
              <span className="font-semibold text-white">End-to-End Agentic Payment Safety:</span>{" "}
              Non-custodial <code className="font-mono text-sky-300">tUSD8</code> treasury with
              on-chain per-tx caps, true rolling 24h limits, Confirmation-of-Payee allowlists, and
              milestone escrows.
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-slate-400">
            <span>Solc 0.8.39 (Paris)</span>
            <span>·</span>
            <span>OZ v5.1.0</span>
            <span>·</span>
            <span className="text-emerald-300">Slither Clean</span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mb-6 flex flex-wrap gap-2 border-b border-slate-800/80 pb-3">
          {navItems.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                activeTab === tab.id
                  ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50"
                  : "bg-slate-900/60 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge && (
                <span className="rounded-full bg-slate-950/80 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Tab Views */}
        {activeTab === "vault" && (
          <VaultMandateTab
            mode={mode}
            sim={sim}
            rollingSpent24h={rollingSpent24h}
            remaining24h={remaining24h}
            busyLabel={busyLabel}
            liveVaultAddress={liveVaultAddress}
            liveEscrowAddress={liveEscrowAddress}
            liveWalletTusd8={liveWalletTusd8}
            liveWalletAllowance={liveWalletAllowance}
            onSaveLiveContracts={(v, e) => {
              setLiveVaultAddress(v);
              setLiveEscrowAddress(e);
              pushToast("ok", "Bound QDay Aevum contract addresses.");
            }}
            onConfigureMandate={(p) => void handleConfigureMandate(p)}
            onRevokeMandate={() => void handleRevokeMandate()}
            onTogglePayee={(p) => void handleTogglePayee(p)}
            onAddPayee={(a, l) => void handleAddPayee(a, l)}
            onApproveAndDeposit={(amt) => void handleApproveAndDeposit(amt)}
            onOwnerWithdraw={(amt) => void handleOwnerWithdraw(amt)}
            onTimeWarp={handleTimeWarp}
          />
        )}

        {activeTab === "simulator" && (
          <AttackSimulatorTab
            mode={mode}
            sim={sim}
            rollingSpent24h={rollingSpent24h}
            remaining24h={remaining24h}
            lastOutcome={lastOutcome}
            busyLabel={busyLabel}
            onRunAttackScenario={(p) => void handleRunAttackScenario(p)}
          />
        )}

        {activeTab === "escrow" && (
          <EscrowTrackerTab
            mode={mode}
            sim={sim}
            busyLabel={busyLabel}
            onCreateInvoice={(p) => void handleCreateInvoice(p)}
            onAgentFundInvoice={(id) => void handleAgentFundInvoice(id)}
            onReleaseMilestone={(id, idx) => void handleReleaseMilestone(id, idx)}
            onOpenDispute={(id) => void handleOpenDispute(id)}
            onResolveDispute={(id, share) => void handleResolveDispute(id, share)}
            onClaimTimeoutRefund={(id) => void handleClaimTimeoutRefund(id)}
          />
        )}

        {activeTab === "audit" && <AuditLedgerTab logs={sim.logs} />}
      </main>
    </div>
  );
}
