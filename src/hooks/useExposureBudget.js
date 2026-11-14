import { useChainId, useReadContracts } from "wagmi";
import { ASSET_REGISTRY_ABI, VAULT_LENS_ABI } from "../config/abis.js";
import { getContractsForChain } from "../config/contracts.js";

/**
 * How much of a vault's exposure budget its holdings use, and how much more
 * the borrower may buy of a given asset (audit M-07).
 *
 * Mirrors Vault._enforceLossBudget, which runs after every purchase:
 *
 *   used = Σ value(holding) × 10000 / cap(holding)      (in loan-asset units)
 *   used ≤ principal
 *
 * where value is the holding at the TWAP and cap is the riskiest tier's cap
 * the asset has had since the loan began (registry.maxExposureBpsSince). So
 * the room left for an asset with cap c is (principal − used) × c / 10000.
 *
 * Valuation: the lens quotes loan asset → token at the TWAP, and that quote is
 * linear in the amount (Uniswap's getQuoteAtTick), so a holding's value is
 * amount × ref / quote(ref) for a reference amount. This is a display figure,
 * computed a block or two behind the swap it informs; the vault re-checks
 * exactly, so an estimate that is slightly generous can only mean a refusal,
 * never a breach. The room shown is trimmed by 0.5% to keep the button from
 * offering an amount that fails on rounding.
 *
 * A holding that cannot be priced blocks purchases in the contract; here it
 * marks the budget unknown and reports `blocked`.
 */
export function useExposureBudget(vault, heldAssets, target) {
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const ready = Boolean(vault?.address && vault.principal && vault.originatedAt !== undefined && contracts?.vaultLens);
  const held = ready ? heldAssets.filter((h) => h.amount > 0n && h.feeTier) : [];
  const ref = vault?.principal ?? 0n;

  const reads = held.flatMap((h) => [
    { address: contracts.assetRegistry, abi: ASSET_REGISTRY_ABI, functionName: "maxExposureBpsSince", args: [h.address, BigInt(vault.originatedAt)] },
    { address: contracts.vaultLens, abi: VAULT_LENS_ABI, functionName: "quoteSwapOut", args: [vault.address, h.address, ref, h.feeTier] },
  ]);
  if (ready && target) {
    reads.push({ address: contracts.assetRegistry, abi: ASSET_REGISTRY_ABI, functionName: "maxExposureBpsSince", args: [target, BigInt(vault.originatedAt)] });
  }

  const { data } = useReadContracts({
    contracts: reads,
    query: { enabled: ready && reads.length > 0, refetchInterval: 15000 },
  });

  if (!ready) return { ready: false };

  let used = 0n;
  let blocked = false;
  let loading = false;
  const holdings = held.map((h, i) => {
    const cap = data?.[i * 2]?.result;
    const q = data?.[i * 2 + 1]?.result;
    if (cap === undefined || q === undefined) { loading = true; return { ...h }; }
    const capBps = Number(cap);
    const quotable = q[0] === true && q[1] > 0n;
    if (!quotable || capBps === 0) { blocked = true; return { ...h, capBps, priced: false }; }
    const value = (h.amount * ref) / q[1];
    const uses = (value * 10000n + BigInt(capBps) - 1n) / BigInt(capBps);
    used += uses;
    return { ...h, capBps, priced: true, value, budgetBps: Number((uses * 10000n) / vault.principal) };
  });

  const usedBps = Math.min(10000, Number((used * 10000n) / vault.principal));
  const left = used >= vault.principal ? 0n : vault.principal - used;

  let targetCapBps;
  let roomForTarget;
  if (target) {
    const c = data?.[held.length * 2]?.result;
    if (c === undefined) loading = true;
    else {
      targetCapBps = Number(c);
      roomForTarget = blocked ? 0n : (left * BigInt(targetCapBps) * 995n) / (10000n * 1000n);
    }
  }

  return { ready: true, loading, blocked, holdings, usedBps, targetCapBps, roomForTarget };
}
