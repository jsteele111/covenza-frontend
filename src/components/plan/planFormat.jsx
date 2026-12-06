import { formatUnits } from "viem";
import { IconAlertTriangle } from "@tabler/icons-react";
import { PLAN_CASH } from "../../config/purchasePlan.js";
import { CLAIM_LABELS } from "../../config/contracts.js";

/**
 * Shared bits for the Purchase Plan pages (December 2026): the badge, and
 * plain formatting of amounts, rates and times.
 */

/** The Purchase Plan contracts are not audited; every page says so. */
export function PlanBadge() {
  return (
    <span className="pp-badge">
      <IconAlertTriangle size={15} aria-hidden="true" />
      In build · not audited · test tokens on Sepolia
    </span>
  );
}

function grouped(value, decimals, places) {
  if (value === undefined || value === null) return "—";
  const n = Number(formatUnits(value, decimals));
  return n.toLocaleString(undefined, { minimumFractionDigits: places, maximumFractionDigits: places });
}

/** An amount of the loan currency, e.g. "1,500.00 tUSDC". */
export function fmtCash(value, places = 2) {
  if (value === undefined || value === null) return "—";
  return `${grouped(value, PLAN_CASH.decimals, places)} ${PLAN_CASH.symbol}`;
}

/** An amount of an asset, e.g. "0.6663 tWETH". */
export function fmtAsset(value, asset, places = 4) {
  if (value === undefined || value === null || !asset) return "—";
  return `${grouped(value, asset.decimals, places)} ${asset.symbol}`;
}

/** Basis points as a percentage, without trailing zeros: 2500 -> "25%", 30 -> "0.3%". */
export function pct(bps) {
  if (bps === undefined || bps === null) return "—";
  const n = Number(bps) / 100;
  return `${Number(n.toFixed(2))}%`;
}

/** Seconds as plain words: "1 day", "2 hours", "7 days", "45 minutes". */
export function duration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds)));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const unit = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (d > 0) return h > 0 && d < 3 ? `${unit(d, "day")} ${unit(h, "hour")}` : unit(d, "day");
  if (h > 0) return m > 0 && h < 6 ? `${unit(h, "hour")} ${unit(m, "minute")}` : unit(h, "hour");
  if (m > 0) return unit(m, "minute");
  return "under a minute";
}

/** How often instalments fall due: "a day", "a week", or "every 3 days". */
export function everyWords(seconds) {
  const s = Number(seconds);
  if (s === 86400) return "one a day";
  if (s === 7 * 86400) return "one a week";
  return `one every ${duration(s)}`;
}

/** A date and time in the viewer's own time zone. */
export function when(seconds) {
  if (!seconds) return "—";
  return new Date(Number(seconds) * 1000).toLocaleString(undefined, {
    weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });
}

/** The identity claims a mask requires, in words. */
export function claimWords(mask) {
  const m = Number(mask);
  if (m === 0) return "no identity check";
  return [1, 2, 4].filter((b) => m & b).map((b) => CLAIM_LABELS[b]).join(", ");
}
