import { useChainId, useReadContracts } from "wagmi";
import { ASSET_REGISTRY_ABI } from "../config/abis.js";
import { getContractsForChain } from "../config/contracts.js";

/**
 * Each risk tier's exposure cap and insurance premium, plus the insured
 * window, read from the AssetRegistry.
 *
 * Why the borrower needs the caps (audit M-07): a vault's holdings share ONE
 * exposure budget. Each holding uses value / (its tier's cap × principal) of
 * it, and the total may not exceed 100%. So at a 70% Blue chip cap a borrower
 * can invest at most 70% of the loan in Blue chip assets, and a riskier asset
 * uses the budget faster: 50% in Standard fills it on its own. Whatever is
 * not invested stays in the loan asset. Showing this before and during the
 * loan is the only way a borrower learns it short of a refused swap.
 *
 * Tiers are numbered safest first: 0 Blue chip, 1 Standard, 2 Speculative.
 * A vault whose ceiling is tier N may hold tiers 0..N.
 */
export function useTierLimits() {
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const registry = contracts?.assetRegistry;

  const { data, isLoading } = useReadContracts({
    contracts: [0, 1, 2].map((t) => ({
      address: registry, abi: ASSET_REGISTRY_ABI, functionName: "tierConfig", args: [t],
    })).concat([{ address: registry, abi: ASSET_REGISTRY_ABI, functionName: "insuredWindow" }]),
    query: { enabled: Boolean(registry), refetchInterval: 60000 },
  });

  const tiers = [0, 1, 2].map((t) => {
    const r = data?.[t]?.result;
    return r
      ? { tier: t, capBps: Number(r[3]), premiumBps: Number(r[4]), maxTermSeconds: Number(r[2]) }
      : undefined;
  });
  const window = data?.[3]?.result;

  return {
    isLoading,
    tiers,                                    // index by tier number; undefined until read
    insuredWindowSeconds: window !== undefined ? Number(window) : undefined,
  };
}

/**
 * The most of `principal` a borrower may invest in assets of `tier`,
 * given budget already used (in basis points of the budget, 0..10000).
 * Mirrors Vault._enforceLossBudget: used += value * 10000 / capBps, in
 * principal units, must stay <= principal.
 */
export function investableIn(principal, capBps, usedBudgetBps = 0) {
  if (principal === undefined || principal === null || !capBps) return 0n;
  const left = BigInt(Math.max(0, 10000 - usedBudgetBps));
  return (principal * BigInt(capBps) * left) / (10000n * 10000n);
}

/** "5 days", "36 hours", "90 minutes" — for the insured window and similar. */
export function formatDuration(seconds) {
  if (seconds === undefined || seconds === null) return "—";
  if (seconds % 86400 === 0) return `${seconds / 86400} day${seconds === 86400 ? "" : "s"}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  return `${Math.round(seconds / 60)} minutes`;
}
