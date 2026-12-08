import { useReadContract, useReadContracts } from "wagmi";
import { ASSET_REGISTRY_ABI, INSURANCE_POOL_ABI, VAULT_FACTORY_ABI, VAULT_ABI } from "../config/abis.js";
import { CARRY, CARRY_CHAIN_ID, CARRY_LOAN, CARRY_DEMO_LOAN } from "../config/carry.js";

/**
 * Carry + reads (December 2026). Every read names Sepolia itself, so the
 * walkthrough shows live figures with or without a wallet, on any network.
 */

const chainId = CARRY_CHAIN_ID;
const TIER = 0;   // the matched-pair tier occupies the first slot

export function useCarrySettings() {
  const reg = { chainId, address: CARRY.assetRegistry, abi: ASSET_REGISTRY_ABI };
  const pool = { chainId, address: CARRY.insurancePool, abi: INSURANCE_POOL_ABI };
  const { data, isLoading } = useReadContracts({
    contracts: [
      /* 0 */ { ...reg, functionName: "tierConfig", args: [TIER] },
      /* 1 */ { ...reg, functionName: "insuredWindow" },
      /* 2 */ { ...reg, functionName: "twapWindow" },
      /* 3 */ { ...reg, functionName: "twapToleranceBps" },
      /* 4 */ { ...reg, functionName: "swapBackGracePeriod" },
      /* 5 */ { ...reg, functionName: "bountyRatePerHourBps" },
      /* 6 */ { ...reg, functionName: "bountyCapBps" },
      /* 7 */ { ...pool, functionName: "reserveOf", args: [CARRY_LOAN.address] },
      /* 8 */ { ...pool, functionName: "drawCapBps" },
      /* 9 */ { ...pool, functionName: "maxDrawShareBps" },
      /* 10 */ { chainId, address: CARRY.vaultFactory, abi: VAULT_FACTORY_ABI, functionName: "totalVaults" },
    ],
    query: { refetchInterval: 60000 },
  });
  const r = (i) => data?.[i]?.status === "success" ? data[i].result : undefined;
  const t = r(0);
  return {
    isLoading,
    tier: t ? {
      assumedVolBps: Number(t[0]), minDepositBps: Number(t[1]), maxTermSeconds: Number(t[2]),
      maxExposureBps: Number(t[3]), premiumBps: Number(t[4]),
    } : undefined,
    insuredWindow: r(1) !== undefined ? Number(r(1)) : undefined,
    twapWindow: r(2) !== undefined ? Number(r(2)) : undefined,
    twapToleranceBps: r(3) !== undefined ? Number(r(3)) : undefined,
    graceSeconds: r(4) !== undefined ? Number(r(4)) : undefined,
    bountyRatePerHourBps: r(5) !== undefined ? Number(r(5)) : undefined,
    bountyCapBps: r(6) !== undefined ? Number(r(6)) : undefined,
    reserve: r(7),
    drawCapBps: r(8) !== undefined ? Number(r(8)) : undefined,
    maxDrawShareBps: r(9) !== undefined ? Number(r(9)) : undefined,
    totalLoans: r(10),
  };
}

/** The deposit the factory requires for a loan of this size and term, read live. */
export function useCarryMinimumDeposit(principal, termSeconds) {
  const { data } = useReadContract({
    chainId,
    address: CARRY.vaultFactory,
    abi: VAULT_FACTORY_ABI,
    functionName: "quoteMinimumDeposit",
    args: [principal ?? 0n, TIER, BigInt(termSeconds || 0), true],
    query: { enabled: Boolean(principal && principal > 0n && termSeconds > 0) },
  });
  return data;
}

/** The rehearsal loan, as the vault records it. */
export function useCarryDemoLoan() {
  const v = { chainId, address: CARRY_DEMO_LOAN.vault, abi: VAULT_ABI };
  const fns = [
    "principal", "deposit", "deadline", "isSettled", "aprBps", "insurancePremium",
    "settledTotalReturned", "settledLenderPayout", "settledBorrowerPayout", "settledInsuranceDraw", "settledFee",
    "lender", "borrower",
  ];
  const { data, isLoading } = useReadContracts({
    contracts: fns.map((functionName) => ({ ...v, functionName })),
  });
  const out = { isLoading };
  fns.forEach((f, i) => { out[f] = data?.[i]?.status === "success" ? data[i].result : undefined; });
  return out;
}
