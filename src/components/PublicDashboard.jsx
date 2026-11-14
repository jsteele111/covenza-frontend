import { useChainId, useReadContracts } from "wagmi";
import { useProtocolStats } from "../hooks/useProtocolStats.js";
import { useTierLimits, formatDuration as formatWindow } from "../hooks/useTierLimits.js";
import { getContractsForChain } from "../config/contracts.js";
import { ASSET_REGISTRY_ABI } from "../config/abis.js";
import { TIER_LABELS } from "../hooks/useVaultData.js";
import { formatUnits } from "viem";
import { formatTokenAmount, shortAddress } from "../utils/format.js";
import { AuditBadge } from "./Trust.jsx";

// Terms the deposit table quotes. A tier that cannot lend that long shows a
// dash rather than a figure for a loan nobody can take (before November 2026
// the page offered a 90-day Blue chip quote; Blue chip lends at most 30 days).
const QUOTE_TERMS = [1, 7, 30];

/**
 * Public protocol dashboard. No wallet needed.
 *
 * November 2026 (Stage C) redesign, for a reader seeing Covenza for the first
 * time: the headline numbers first, then how a lender is protected, then what
 * each risk tier allows and requires, then the assets. The settlement
 * mechanics a technical reviewer wants are still here, folded away at the
 * bottom with the testnet caveat. Every figure is read live from the
 * contracts; nothing on this page is typed in.
 */
export function PublicDashboard() {
  const { isConfigured, assets, protocolConfig, isLoading } = useProtocolStats();
  const { tiers, insuredWindowSeconds } = useTierLimits();

  if (!isConfigured) {
    return (
      <EmptyState
        title="Dashboard not yet live"
        message="The protocol contracts haven't been deployed on this network yet. This view fills in automatically once they are."
      />
    );
  }

  // Headline figures are in the loan asset that has lent the most (tUSDG on
  // testnet); a reserve or principal in another asset is listed below.
  const lead = [...assets].sort((a, b) =>
    (b.totalPrincipal ?? 0n) > (a.totalPrincipal ?? 0n) ? 1 : -1
  ).find((a) => (a.reserve ?? 0n) > 0n || (a.totalPrincipal ?? 0n) > 0n) || assets[0];
  const activeLoans = assets.reduce((n, a) => n + (a.activeVaults || 0), 0);
  const amt = (v, a) => (a && v !== undefined ? `${headline(v, a.decimals)} ${a.symbol}` : "—");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <div>
        <h1 className="serif" style={{ fontSize: 30, fontWeight: 500, margin: "0 0 8px" }}>Protocol dashboard</h1>
        <p className="note" style={{ fontSize: 13.5, margin: "0 0 12px", maxWidth: "70ch" }}>
          The figures that underwrite every loan, read live from the contracts — the same for anyone,
          before they lend or borrow.
        </p>
        <AuditBadge />
      </div>

      <div className="kpi-grid">
        <Kpi label="Insurance reserve" value={lead ? amt(lead.reserve, lead) : "—"} sub="Backs lenders after the borrower's deposit" />
        <Kpi label="Loans written" value={protocolConfig?.totalVaults ?? "—"} sub={`${activeLoans} open now`} />
        <Kpi label="Lent to date" value={lead ? amt(lead.totalPrincipal, lead) : "—"} sub={lead ? `${amt(lead.activePrincipal, lead)} outstanding` : ""} />
        <Kpi label="Assets listed" value={assets.length || "—"} sub="Each with a risk tier and an approved pool" />
      </div>

      <Protection config={protocolConfig} windowSeconds={insuredWindowSeconds} />

      <TierTable tiers={tiers} assets={assets} />

      <AssetTable assets={assets} isLoading={isLoading} />

      <details className="tech card">
        <summary>Settlement mechanics and testnet settings</summary>
        <div style={{ marginTop: 14 }}>
          {/* Several values are tuned so that settlement paths are reachable
              in a single sitting; left unqualified they read as the product's
              real settings. */}
          <p className="note" style={{ fontSize: 12.5, margin: "0 0 14px", lineHeight: 1.6 }}>
            <span style={{ color: "var(--brass)", fontWeight: 600 }}>Testnet values.</span>{" "}
            The price window, grace period and keeper bounty are deliberately short and steep so that
            every settlement path can be exercised in one sitting. Production requires a 30-minute
            price window and a grace period measured in hours; the deploy guard refuses anything shorter.
          </p>
          <ConfigGrid config={protocolConfig} />
        </div>
      </details>
    </div>
  );
}

function Kpi({ label, value, sub }) {
  return (
    <div className="kpi">
      <p className="label">{label}</p>
      <p className="value">{value}</p>
      {sub && <p className="sub">{sub}</p>}
    </div>
  );
}

/** The order in which a lender's principal is protected, with the live caps. */
function Protection({ config, windowSeconds }) {
  const cap = config?.drawCapBps != null ? formatPercent(Number(config.drawCapBps) / 10000) : "—";
  const share = config?.maxDrawShareBps != null ? formatPercent(Number(config.maxDrawShareBps) / 10000) : "—";
  return (
    <div className="card">
      <p style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px" }}>How a lender is protected</p>
      <p className="note" style={{ fontSize: 12.5, margin: "0 0 14px" }}>
        If a loan settles at a loss, it is absorbed in this order.
      </p>
      <div className="layers">
        <div className="layer">
          <span className="n">01</span>
          <h4>The borrower's deposit</h4>
          <p>Takes the first loss, in full. Its size is set by the riskiest assets allowed and the length of the loan — see the table below.</p>
        </div>
        <div className="layer">
          <span className="n">02</span>
          <h4>The insurance pool</h4>
          <p>
            Tops up the lender's principal: up to {cap} of it per loan, and no single payout takes more
            than {share} of the reserve. Covers loans settled up to{" "}
            {windowSeconds !== undefined ? formatWindow(windowSeconds) : "a set window"} after their deadline.
          </p>
        </div>
        <div className="layer">
          <span className="n">03</span>
          <h4>The lender</h4>
          <p>Bears any loss beyond both. Interest is not insured — only principal.</p>
        </div>
      </div>
    </div>
  );
}

/** What each tier allows and requires, read from the registry. */
function TierTable({ tiers, assets }) {
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const { data } = useReadContracts({
    contracts: [0, 1, 2].flatMap((t) => QUOTE_TERMS.map((d) => ({
      address: contracts.assetRegistry, abi: ASSET_REGISTRY_ABI,
      functionName: "minimumDepositBpsForTier", args: [t, BigInt(d * 86400)],
    }))),
    query: { refetchInterval: 60000 },
  });
  const floor = (t, i) => data?.[t * QUOTE_TERMS.length + i]?.result;

  return (
    <div className="card">
      <p style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px" }}>Risk tiers</p>
      <p className="note" style={{ fontSize: 12.5, margin: "0 0 14px", maxWidth: "75ch" }}>
        A lender chooses the riskiest tier a borrower may trade into. The tier sets how much of the loan can
        be invested, how long the loan may run, the minimum deposit and the insurance premium. The deposit
        rises with the square root of the term and is enforced by the contract, not advised.
      </p>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Tier</th>
              <th>Assets</th>
              <th className="num">Invest up to</th>
              <th className="num">Longest loan</th>
              {QUOTE_TERMS.map((d) => <th key={d} className="num">Deposit · {d}d</th>)}
              <th className="num">Premium / yr</th>
            </tr>
          </thead>
          <tbody>
            {[0, 1, 2].map((t) => {
              const cfg = tiers[t];
              const listed = assets.filter((a) => a.tier === t).map((a) => a.symbol);
              return (
                <tr key={t}>
                  <td>{TIER_LABELS[t]}</td>
                  <td style={{ color: "var(--parch-dim)" }}>{listed.length ? listed.join(", ") : "—"}</td>
                  <td className="num">{cfg ? `${cfg.capBps / 100}%` : "—"}</td>
                  <td className="num">{cfg ? formatWindow(cfg.maxTermSeconds) : "—"}</td>
                  {QUOTE_TERMS.map((d, i) => {
                    const allowed = cfg && d * 86400 <= cfg.maxTermSeconds;
                    const f = floor(t, i);
                    return (
                      <td key={d} className="num" style={allowed ? undefined : { color: "var(--parch-dim)" }}>
                        {!cfg ? "—" : !allowed ? "n/a" : f === undefined ? "—" : `${(Number(f) / 100).toFixed(1)}%`}
                      </td>
                    );
                  })}
                  <td className="num">{cfg ? formatPercent(cfg.premiumBps / 10000) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="note" style={{ fontSize: 12, margin: "10px 0 0" }}>
        "Invest up to" is a shared limit: a vault's holdings together may use it once, so mixing in a safer
        asset lets more of the loan be invested, never more risk. n/a: longer than the tier allows.
      </p>
    </div>
  );
}

function AssetTable({ assets, isLoading }) {
  return (
    <div className="card">
      <p style={{ fontSize: 14, fontWeight: 600, margin: "0 0 14px" }}>Assets</p>
      {isLoading && assets.length === 0 && <p className="note" style={{ margin: 0 }}>Loading…</p>}
      {!isLoading && assets.length === 0 && <p className="note" style={{ margin: 0 }}>No assets listed yet.</p>}
      {assets.length > 0 && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Tier</th>
                <th className="num">Insurance reserve</th>
                <th className="num">Open loans</th>
                <th className="num">Lent to date</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.address}>
                  <td>
                    {a.symbol}{" "}
                    <span className="mono" style={{ fontSize: 11, color: "var(--parch-dim)" }}>{shortAddress(a.address)}</span>
                  </td>
                  <td>{a.tier === undefined ? "—" : TIER_LABELS[a.tier]}</td>
                  <td className="num">{formatTokenAmount(a.reserve, a.decimals)}</td>
                  <td className="num">{a.activeVaults}</td>
                  <td className="num">{formatTokenAmount(a.totalPrincipal, a.decimals)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ConfigGrid({ config }) {
  if (!config) return <p className="note" style={{ margin: 0 }}>Loading…</p>;
  const pct = (bps) => (bps != null ? formatPercent(Number(bps) / 10000) : "—");
  const items = [
    { label: "Price window (TWAP)", value: config.twapWindow != null ? formatDuration(Number(config.twapWindow)) : "—" },
    { label: "Price tolerance", value: pct(config.twapToleranceBps) },
    { label: "Grace period after deadline", value: config.swapBackGracePeriod != null ? formatDuration(Number(config.swapBackGracePeriod)) : "—" },
    { label: "Keeper bounty rate", value: config.bountyRatePerHourBps != null ? `${pct(config.bountyRatePerHourBps)}/hr` : "—" },
    { label: "Keeper bounty cap", value: pct(config.bountyCapBps) },
    { label: "Insurance cap (of principal)", value: pct(config.drawCapBps) },
    { label: "Insurance cap (of reserve)", value: pct(config.maxDrawShareBps) },
    ...(config.insuranceSkimRateBps > 0n
      ? [{ label: "Lender insurance contribution", value: `${pct(config.insuranceSkimRateBps)} of interest` }]
      : []),
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 12 }}>
      {items.map((item) => (
        <div key={item.label}>
          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 2px" }}>{item.label}</p>
          <p className="mono" style={{ fontSize: 14, color: "var(--parch)", margin: 0 }}>{item.value}</p>
        </div>
      ))}
    </div>
  );
}

function EmptyState({ title, message }) {
  return (
    <div className="card" style={{ textAlign: "center" }}>
      {title && <p style={{ fontSize: 14, color: "var(--parch)", margin: "0 0 8px", fontWeight: 600 }}>{title}</p>}
      <p style={{ fontSize: 13, color: "var(--parch-dim)", margin: 0, lineHeight: 1.5 }}>{message}</p>
    </div>
  );
}

/** "10%", "2.5%", "0.25%": a percentage from basis points, no trailing zeros. */
function formatPercent(fraction) {
  if (fraction === undefined || fraction === null || Number.isNaN(fraction)) return "—";
  return `${Number((fraction * 100).toFixed(2))}%`;
}

/** A headline amount: whole units with separators, two decimals below 1,000. */
function headline(value, decimals) {
  const n = Number(formatUnits(value, decimals ?? 18));
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 2 });
}

/**
 * Seconds in the largest unit that reads cleanly: "90 s", "1.5 min", "2 h".
 * The grace period used to be shown in hours only, so testnet's 90 seconds
 * read as "0.025h" (found on the testnet click-through, 27 October 2026).
 */
function formatDuration(seconds) {
  const round = (n) => Math.round(n * 10) / 10;
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${round(seconds / 60)} min`;
  if (seconds < 86400) return `${round(seconds / 3600)} h`;
  return `${round(seconds / 86400)} d`;
}
