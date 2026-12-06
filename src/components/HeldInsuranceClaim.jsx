import { useEffect } from "react";
import { useAccount, useChainId, useReadContract, useReadContracts, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { ASSET_REGISTRY_ABI, INSURANCE_POOL_ABI, ERC20_ABI } from "../config/abis.js";
import { getContractsForChain, isPlaceholder, symbolForToken } from "../config/contracts.js";
import { formatTokenAmount } from "../utils/format.js";

/**
 * Insurance the pool is holding for the connected wallet (Zealynx Q8).
 *
 * When a loan settles at a loss beyond the deposit, the insurance pool tops up
 * the lender's principal. If the token refuses that transfer at the time — the
 * lender's address frozen by the issuer, or the pool's — settlement no longer
 * fails: the pool records the amount against the lender in deferredDrawOf and
 * pays it on claimDeferredDraw once the token allows it.
 *
 * The amount is kept per asset, not per loan, so this reads every listed
 * asset. Renders nothing unless something is held.
 *
 * December 2026: on screen the insurance pool is the "protection reserve".
 */
export function HeldInsuranceClaim() {
  const { address } = useAccount();
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const ready = Boolean(address && contracts && !isPlaceholder(contracts.insurancePool));

  const { data: assets } = useReadContract({
    address: contracts?.assetRegistry, abi: ASSET_REGISTRY_ABI, functionName: "getWhitelistedAssets",
    query: { enabled: ready },
  });
  const list = assets || [];

  const { data: held, refetch } = useReadContracts({
    contracts: list.flatMap((a) => [
      { address: contracts.insurancePool, abi: INSURANCE_POOL_ABI, functionName: "deferredDrawOf", args: [a, address] },
      { address: a, abi: ERC20_ABI, functionName: "decimals" },
    ]),
    query: { enabled: ready && list.length > 0, refetchInterval: 20000 },
  });

  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const { data: receipt, isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  useEffect(() => {
    if (receipt) { refetch(); reset(); }
  }, [receipt, refetch, reset]);

  const rows = list
    .map((a, i) => ({ asset: a, amount: held?.[i * 2]?.result ?? 0n, decimals: held?.[i * 2 + 1]?.result }))
    .filter((r) => r.amount > 0n);
  if (rows.length === 0) return null;

  const refused = error && /STF|frozen|transfer/i.test(error.shortMessage || error.message || "");

  return (
    <div style={{ background: "var(--panel)", border: "1px solid var(--brass)", borderRadius: "var(--radius)", padding: "16px 18px" }}>
      <p style={{ fontSize: 13, color: "var(--parch)", margin: "0 0 6px", fontWeight: 600 }}>
        A protection reserve payment is waiting for you
      </p>
      <p style={{ fontSize: 13, color: "var(--parch-dim)", margin: "0 0 12px", lineHeight: 1.6 }}>
        A loan you lent on closed at a loss, and the protection reserve owes you a top-up of your
        principal. The token wouldn't allow the transfer at the time, so the reserve is holding it for
        you. Nobody else can claim it.
      </p>
      {rows.map((r) => (
        <div key={r.asset} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8 }}>
          <span className="mono" style={{ fontSize: 14, color: "var(--parch)" }}>
            {formatTokenAmount(r.amount, r.decimals ?? 18)} {symbolForToken(chainId, r.asset)}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-auto"
            disabled={isPending || isConfirming}
            onClick={() => writeContract({
              address: contracts.insurancePool, abi: INSURANCE_POOL_ABI, functionName: "claimDeferredDraw", args: [r.asset],
            })}
          >
            {isPending || isConfirming ? "Claiming…" : "Claim"}
          </button>
        </div>
      ))}
      {error && (
        <p style={{ fontSize: 12, color: "var(--brick)", margin: "6px 0 0", lineHeight: 1.5 }}>
          {refused
            ? "The token is still refusing the transfer. Your claim is unchanged; try again once the issuer allows it."
            : error.shortMessage || error.message}
        </p>
      )}
    </div>
  );
}
