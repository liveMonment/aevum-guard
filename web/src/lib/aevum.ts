import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  formatUnits,
  http,
  parseUnits,
  type Address,
  type EIP1193Provider,
} from "viem";

export const AEVUM_CHAIN_ID = 44005;
export const AEVUM_CHAIN_ID_HEX = "0xabe5";

export const AEVUM_RPC_URL =
  process.env.NEXT_PUBLIC_AEVUM_RPC_URL || "https://rpc-test.qday.info";

export const AEVUM_EXPLORER_URL =
  process.env.NEXT_PUBLIC_AEVUM_EXPLORER_URL ||
  "https://explorer-test.qday.info";

export const TUSD8_ADDRESS = (process.env.NEXT_PUBLIC_TUSD8_ADDRESS ||
  "0x456569838f1d43009A91ebA4263147Afd7233483") as Address;

export const DEFAULT_VAULT_ADDRESS = (process.env.NEXT_PUBLIC_VAULT_ADDRESS ||
  "") as string;

export const DEFAULT_ESCROW_ADDRESS = (process.env.NEXT_PUBLIC_ESCROW_ADDRESS ||
  "") as string;

export const TUSD8_DECIMALS = 6;
export const QDAY_FAUCET_URL = "https://qday.io/build";
export const QDAY_CHALLENGE_URL = "https://qday.io/builder-challenge";

export const qdayAevumTestnet = defineChain({
  id: AEVUM_CHAIN_ID,
  name: "QDay Aevum Testnet",
  nativeCurrency: {
    name: "Test QDay",
    symbol: "tQDAY",
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [AEVUM_RPC_URL],
      webSocket: ["wss://rpc-test.qday.info"],
    },
  },
  blockExplorers: {
    default: {
      name: "Aevum Explorer",
      url: AEVUM_EXPLORER_URL,
    },
  },
  testnet: true,
});

export const ERC20_TUSD8_ABI = [
  {
    type: "function",
    name: "name",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "symbol",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint8" }],
  },
  {
    type: "function",
    name: "version",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "paused",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "bool" }],
  },
  {
    type: "function",
    name: "totalSupply",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

export const aevumPublicClient = createPublicClient({
  chain: qdayAevumTestnet,
  transport: http(AEVUM_RPC_URL, { timeout: 20_000 }),
});

export function getInjectedProvider(): EIP1193Provider | null {
  if (typeof window === "undefined") return null;
  const eth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
  return eth ?? null;
}

export function createAevumWalletClient(provider: EIP1193Provider) {
  return createWalletClient({
    chain: qdayAevumTestnet,
    transport: custom(provider),
  });
}

export async function addOrSwitchAevumChain(provider: EIP1193Provider): Promise<void> {
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: AEVUM_CHAIN_ID_HEX }],
    });
  } catch (err) {
    const code = (err as { code?: number })?.code;
    if (code === 4902 || code === -32603) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: AEVUM_CHAIN_ID_HEX,
            chainName: "QDay Aevum Testnet",
            nativeCurrency: {
              name: "Test QDay",
              symbol: "tQDAY",
              decimals: 18,
            },
            rpcUrls: [AEVUM_RPC_URL],
            blockExplorerUrls: [AEVUM_EXPLORER_URL],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export function formatTusd8(amount: bigint, maxFrac = 2): string {
  const raw = formatUnits(amount, TUSD8_DECIMALS);
  const num = Number(raw);
  if (!Number.isFinite(num)) return raw;
  const clampedMax = Math.max(0, Math.min(6, maxFrac));
  const minFrac = Math.min(2, clampedMax);
  return num.toLocaleString("en-US", {
    minimumFractionDigits: minFrac,
    maximumFractionDigits: clampedMax,
  });
}

export function parseTusd8(value: string): bigint {
  const cleaned = value.trim().replace(/,/g, "");
  if (!cleaned || Number.isNaN(Number(cleaned)) || Number(cleaned) < 0) {
    return 0n;
  }
  try {
    return parseUnits(cleaned, TUSD8_DECIMALS);
  } catch {
    return 0n;
  }
}

export function shortenAddress(addr: string): string {
  if (!addr || addr.length < 10) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function explorerTxUrl(txHash: string): string {
  return `${AEVUM_EXPLORER_URL}/tx/${txHash}`;
}

export function explorerAddressUrl(address: string): string {
  return `${AEVUM_EXPLORER_URL}/address/${address}`;
}
