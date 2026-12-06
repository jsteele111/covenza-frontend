import { useEffect, useRef, useState } from "react";
import { useBalance, useBlock, useReadContract, useReadContracts } from "wagmi";
import {
  PLAN, PLAN_CASH, PLAN_ASSETS, PLAN_FEEDS, PLAN_CHAIN_ID,
  PLAN_FACTORY_ABI, PLAN_LENS_ABI, PLAN_SETTINGS_ABI, PLAN_PRICE_ROUTER_ABI,
  PLAN_REGISTRY_ABI, PLAN_TEST_FEED_ABI, PLAN_TEST_TOKEN_ABI, PLAN_KYC_ABI, PLAN_VAULT_ABI,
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

/**
 * One wallet's side of the Purchase Plan: its test balances, what it has
 * approved the factory to draw, and whether it passes the identity check as
 * a lender and as a buyer (the claims are read from the factory).
 */
export function usePlanWallet(address, buyerClaims, lenderClaims) {
  const asset = PLAN_ASSETS[0];
  const ready = Boolean(address);
  const { data, refetch, isLoading } = useReadContracts({
    contracts: [
      { chainId, address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "balanceOf", args: [address] },
      { chainId, address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "allowance", args: [address, PLAN.planFactory] },
      { chainId, address: asset.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "balanceOf", args: [address] },
      { chainId, address: PLAN.kycRegistry, abi: PLAN_KYC_ABI, functionName: "isEligible", args: [address, buyerClaims ?? 0n] },
      { chainId, address: PLAN.kycRegistry, abi: PLAN_KYC_ABI, functionName: "isEligible", args: [address, lenderClaims ?? 0n] },
    ],
    query: { enabled: ready && buyerClaims !== undefined && lenderClaims !== undefined, refetchInterval: 20000 },
  });
  const { data: eth, refetch: refetchEth } = useBalance({ address, chainId, query: { enabled: ready, refetchInterval: 30000 } });
  const r = (i) => data?.[i]?.status === "success" ? data[i].result : undefined;
  return {
    isLoading,
    cash: r(0),
    allowance: r(1),
    assetBalance: r(2),
    buyerEligible: buyerClaims === 0n ? true : r(3),
    lenderEligible: lenderClaims === 0n ? true : r(4),
    eth: eth?.value,
    refetch: () => { refetch(); refetchEth(); },
  };
}

/**
 * Every plan a wallet has lent to or bought, as the lens sees it now, with
 * anything it can collect and, for a plan sold after a default, how the sale
 * was shared out.
 *
 * @param role  "lender" or "buyer"
 */
export function usePlansFor(address, role) {
  const { data: vaults, refetch: refetchList } = useReadContract({
    chainId,
    address: PLAN.planFactory,
    abi: PLAN_FACTORY_ABI,
    functionName: role === "lender" ? "plansByLender" : "plansByBuyer",
    args: [address],
    query: { enabled: Boolean(address), refetchInterval: 20000 },
  });
  const list = vaults || [];
  const { data, refetch, isLoading } = useReadContracts({
    contracts: list.flatMap((v) => [
      { chainId, address: PLAN.planLens, abi: PLAN_LENS_ABI, functionName: "plan", args: [v] },
      { chainId, address: PLAN.planLens, abi: PLAN_LENS_ABI, functionName: "claimable", args: [v, address] },
      { chainId, address: v, abi: PLAN_VAULT_ABI, functionName: "sale" },
    ]),
    query: { enabled: list.length > 0, refetchInterval: 20000 },
  });
  const plans = list.map((vault, i) => {
    const get = (k) => data?.[i * 3 + k]?.status === "success" ? data[i * 3 + k].result : undefined;
    const c = get(1);
    const s = get(2);
    return {
      vault,
      view: get(0),
      claimable: c ? { inCash: c[0], inAsset: c[1], held: c[2] } : undefined,
      sale: s ? { soldFor: s[0], owedToLender: s[1], lenderFromSale: s[2], reserveDrawn: s[3], bounty: s[4], protocolFee: s[5], buyerReceived: s[6] } : undefined,
    };
  }).reverse();   // newest first
  return {
    isLoading: isLoading || (Boolean(address) && vaults === undefined),
    plans,
    refetch: () => { refetchList(); refetch(); },
  };
}

/**
 * Where a plan stands, in a word, for the coloured edge and the chip:
 *   ok    on time       act   late, in the grace period
 *   bad   in default    done  closed (paid off, sold, or paid in the asset)
 */
export function planStanding(view, now) {
  if (!view) return { tone: "wait", label: "Loading" };
  const st = Number(view.state);
  if (st === 2) return { tone: "done", label: "Paid off" };
  if (st === 3) return { tone: "done", label: "Sold after a missed payment" };
  if (st === 4) return { tone: "done", label: "Lender paid in the asset" };
  if (st !== 1) return { tone: "wait", label: "Not started" };
  if (view.inDefault) return { tone: "bad", label: "In default: can be sold" };
  if (now > Number(view.nextDue)) return { tone: "act", label: "Late: in the grace period" };
  return { tone: "ok", label: "On time" };
}
