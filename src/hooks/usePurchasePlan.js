import { useEffect, useRef, useState } from "react";
import { useBlock, useReadContracts } from "wagmi";
import {
  PLAN, PLAN_CASH, PLAN_ASSETS, PLAN_FEEDS, PLAN_CHAIN_ID,
  PLAN_FACTORY_ABI, PLAN_LENS_ABI, PLAN_SETTINGS_ABI, PLAN_PRICE_ROUTER_ABI,
  PLAN_REGISTRY_ABI, PLAN_TEST_FEED_ABI,
} from "../config/purchasePlan.js";

/**
 * Purchase Plan reads (December 2026).
 *
 * Every read names the Sepolia chain itself, so the Purchase Plan pages show
 * live figures whichever network a wallet is on, or with no wallet at all.
 * Nothing here is typed in: every figure comes from the contracts.
 */

const chainId = PLAN_CHAIN_ID;
const BPS = 10000n;

/** Sepolia's time in seconds, as block.timestamp will be (see useChainNow). */
export function usePlanNow(tickSeconds = 15) {
  const { data: block } = useBlock({ chainId, watch: true });
  const seen = useRef({ number: null, ts: 0, at: 0 });
  const [, setTick] = useState(0);

  if (block && block.number !== seen.current.number) {
    seen.current = { number: block.number, ts: Number(block.timestamp), at: Date.now() };
  }

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), tickSeconds * 1000);
    return () => clearInterval(t);
  }, [tickSeconds]);

  if (seen.current.number === null) return Math.floor(Date.now() / 1000);
  return seen.current.ts + Math.floor((Date.now() - seen.current.at) / 1000);
}

/**
 * The product's settings and headline figures, for the Overview page and the
 * Lend and Buy pages.
 *
 * @param examplePrice  purchase price for the worked example, in tUSDC units
 */
export function usePlanOverview(examplePrice) {
  const asset = PLAN_ASSETS[0];
  const oneAsset = 10n ** BigInt(asset.decimals);

  const { data, isLoading, error, refetch } = useReadContracts({
    contracts: [
      /* 0 */ { chainId, address: PLAN.planAssetSettings, abi: PLAN_SETTINGS_ABI, functionName: "termsFor", args: [asset.address] },
      /* 1 */ { chainId, address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "maxAprBps" },
      /* 2 */ { chainId, address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "requiredBuyerClaims" },
      /* 3 */ { chainId, address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "requiredLenderClaims" },
      /* 4 */ { chainId, address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "totalPlans" },
      /* 5 */ { chainId, address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "totalOffers" },
      /* 6 */ { chainId, address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "openValue", args: [asset.address] },
      /* 7 */ { chainId, address: PLAN.planLens, abi: PLAN_LENS_ABI, functionName: "reserveStatus", args: [PLAN.planFactory] },
      /* 8 */ { chainId, address: PLAN.planLens, abi: PLAN_LENS_ABI, functionName: "offers", args: [PLAN.planFactory, 0n, 200n] },
      /* 9 */ { chainId, address: PLAN.priceRouter, abi: PLAN_PRICE_ROUTER_ABI, functionName: "quote", args: [asset.address, PLAN_CASH.address, oneAsset] },
      /* 10 */ { chainId, address: PLAN.assetRegistry, abi: PLAN_REGISTRY_ABI, functionName: "twapToleranceBps" },
      /* 11 */ { chainId, address: PLAN.assetRegistry, abi: PLAN_REGISTRY_ABI, functionName: "maxEntryImpactBps" },
      /* 12 */ { chainId, address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "quoteStart", args: [asset.address, examplePrice] },
      /* 13 */ { chainId, address: PLAN.priceRouter, abi: PLAN_PRICE_ROUTER_ABI, functionName: "quote", args: [PLAN_CASH.address, asset.address, examplePrice] },
      ...PLAN_FEEDS.map((f) => ({ chainId, address: f.address, abi: PLAN_TEST_FEED_ABI, functionName: "updatedAt" })),
    ],
    query: { refetchInterval: 30000 },
  });

  const r = (i) => data?.[i]?.status === "success" ? data[i].result : undefined;

  const terms = r(0);
  const reserve = r(7);
  const offerList = r(8) || [];
  const price = r(9);
  const start = r(12);
  const exampleAsset = r(13);

  const liveOffers = offerList.filter((o) => o.live && o.rateAllowed && o.room > 0n);
  const cheapest = liveOffers.reduce((best, o) => (!best || o.offer.aprBps < best.offer.aprBps ? o : best), null);

  return {
    isLoading,
    error,
    refetch,
    asset,
    terms,                                   // Snapshot: asset, plan, instalmentCount, instalmentInterval, revokedPolicy
    maxAprBps: r(1),
    buyerClaims: r(2),
    lenderClaims: r(3),
    totalPlans: r(4),
    totalOffers: r(5),
    openValue: r(6),
    reserve: reserve ? { balance: reserve[0], required: reserve[1], headroom: reserve[2] } : undefined,
    offers: offerList,
    liveOffers,
    cheapest,
    pricePerAsset: price && price[0] ? price[1] : undefined,   // tUSDC for one whole tWETH, or undefined if unreadable
    twapToleranceBps: r(10),
    maxEntryImpactBps: r(11),
    example: start ? { downPayment: start[0], protectionFee: start[1], loan: start[2] } : undefined,
    exampleAsset: exampleAsset && exampleAsset[0] ? exampleAsset[1] : undefined,
    feedUpdatedAt: PLAN_FEEDS.map((_, i) => r(14 + i)),
  };
}

/**
 * The instalment schedule the vault will charge, worked out the way it does
 * (PurchasePlanVault.nextInstalment): each instalment repays an equal share of
 * the loan (the last one whatever is left) plus a full period's interest on
 * the balance still owed.
 */
export function instalmentSchedule(loan, aprBps, count, intervalSeconds) {
  if (loan === undefined || aprBps === undefined || !count || !intervalSeconds) return [];
  const YEAR = 365n * 24n * 3600n;
  const n = BigInt(count);
  const share = loan / n;
  let balance = loan;
  const out = [];
  for (let i = 1; i <= count; i++) {
    const principal = i === count ? balance : share;
    const interest = (balance * BigInt(aprBps) * BigInt(intervalSeconds)) / (BPS * YEAR);
    out.push({ number: i, principal, interest, total: principal + interest, afterSeconds: i * Number(intervalSeconds) });
    balance -= principal;
  }
  return out;
}
