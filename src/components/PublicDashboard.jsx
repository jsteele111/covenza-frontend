import { useState } from "react";
import { useChainId, useReadContracts } from "wagmi";
import { formatUnits } from "viem";
import { IconArrowRight, IconArrowDown } from "@tabler/icons-react";
import { useProtocolStats } from "../hooks/useProtocolStats.js";
import { useTierLimits, formatDuration as formatWindow } from "../hooks/useTierLimits.js";
import { getContractsForChain } from "../config/contracts.js";
import { ASSET_REGISTRY_ABI } from "../config/abis.js";
import { TIER_LABELS } from "../hooks/useVaultData.js";
import { formatTokenAmount, shortAddress } from "../utils/format.js";
import { AuditBadge } from "./Trust.jsx";
import { InfoTip } from "./InfoTip.jsx";
import "../dashboard.css";

// Loan lengths the deposit figures can be shown for. A risk level that cannot
// lend that long says so rather than quoting a loan nobody can take.
const QUOTE_TERMS = [1, 7, 30];

/**
 * The Trading Vault dashboard (December 2026 rewrite). No wallet needed.
 *
 * Meant to give a partner every aspect of the product on one page, in the
 * order they would ask about it: how big it is, how a loan works, what
 * happens if one loses money, what borrowers may invest in, which assets are
 * approved, what each side risks, and finally the settings a technical
 * reviewer wants. The headline is plain English; the detail is in the ⓘ
 * bubbles and the folded section at the end.
 *
 * Every figure is read live from the contracts; nothing on this page is typed
 * in. Words used on screen (the contracts keep their own names): protection
 * reserve and protection fee (insurance pool and premium), risk level (tier),
 * keeper (anyone who closes an overdue loan for a reward).
 */
export function PublicDashboard() {
  const { isConfigured, assets, protocolConfig, isLoading } = useProtocolStats();
  const { tiers, insuredWindowSeconds } = useTierLimits();

  if (!isConfigured) {
    return (
      <div className="card" style={{ textAlign: "center", marginTop: 32 }}>
        <p style={{ fontSize: 15, color: "var(--parch)", margin: "0 0 8px", fontWeight: 600 }}>Dashboard not yet live</p>
        <p className="note" style={{ fontSize: 13.5, margin: 0 }}>
          The Trading Vault contracts aren't deployed on this network yet. This page fills in
          automatically once they are.
        </p>
      </div>
    );
  }

  // Headline figures are in the loan currency that has lent the most (tUSDG on
  // testnet); a reserve or loans in another currency show in the assets table.
  const lead = [...assets].sort((a, b) =>
    (b.totalPrincipal ?? 0n) > (a.totalPrincipal ?? 0n) ? 1 : -1
  ).find((a) => (a.reserve ?? 0n) > 0n || (a.totalPrincipal ?? 0n) > 0n) || assets[0];
  const openLoans = assets.reduce((n, a) => n + (a.activeVaults || 0), 0);
  const amt = (v, a) => (a && v !== undefined ? `${headline(v, a.decimals)} ${a.symbol}` : "—");

  return (
    <div className="db">
      <header className="db-head">
        <p className="db-kicker">Trading Vault · live from the contracts</p>
        <h1 className="db-title">The Trading Vault at a glance</h1>
        <p className="db-sub">
          How it works, how lenders are protected, and the limits on every loan. Every figure is read
          live from the contracts, the same for anyone, before they lend or borrow.
        </p>
        <AuditBadge />
      </header>

      <section className="db-kpis" aria-label="Headline figures">
        <Kpi
          label="Protection reserve"
          value={lead ? amt(lead.reserve, lead) : "—"}
          sub="Stands behind lenders, after the borrower's deposit"
          info={
            <InfoTip label="The protection reserve">
              Funded by the protection fee each borrower pays when a loan opens. If a loan closes at a
              loss larger than the borrower's deposit, the reserve tops up the lender's principal, up
              to stated limits. Reserves in other loan currencies are listed in the assets table.
            </InfoTip>
          }
        />
        <Kpi label="Loans written" value={protocolConfig?.totalVaults ?? "—"} sub={`${openLoans} open now`} />
        <Kpi
          label="Lent to date"
          value={lead ? amt(lead.totalPrincipal, lead) : "—"}
          sub={lead ? `${amt(lead.activePrincipal, lead)} out on loan now` : ""}
        />
        <Kpi
          label="Approved assets"
          value={assets.length || "—"}
          sub="Each with a risk level and one approved trading pool"
          info={
            <InfoTip label="Approved assets">
              Borrowers can only buy assets the operator has approved. Each has a risk level, which
              sets how much of a loan can go into it, and one approved trading pool whose average
              price is used to value it.
            </InfoTip>
          }
        />
      </section>

      <HowItWorks config={protocolConfig} />

      <Protection config={protocolConfig} windowSeconds={insuredWindowSeconds} />

      <RiskLevels tiers={tiers} assets={assets} />

      <AssetTable assets={assets} isLoading={isLoading} />

      <WhatEachSideRisks config={protocolConfig} />

      <details className="db-tech">
        <summary>Settings for technical reviewers</summary>
        <div className="db-tech-body">
          <p className="note" style={{ fontSize: 13, margin: "0 0 16px", lineHeight: 1.6 }}>
            <span style={{ color: "var(--brass-hi)", fontWeight: 600 }}>Testnet values.</span>{" "}
            The price window, grace period and keeper reward are deliberately short and steep so that
            every way a loan can close can be tried in one sitting. Production requires a 30-minute
            price window and a grace period measured in hours; the deployment scripts refuse anything
            shorter.
          </p>
          <ConfigGrid config={protocolConfig} />
        </div>
      </details>
    </div>
  );
}

function Kpi({ label, value, sub, info }) {
  return (
    <div className="db-kpi">
      <p className="db-kpi-label">{label} {info}</p>
      <p className="db-kpi-value">{value}</p>
      {sub && <p className="db-kpi-sub">{sub}</p>}
    </div>
  );
}

function SectionHead({ kicker, title, info, children }) {
  return (
    <div className="db-section-head">
      <p className="db-section-kicker">{kicker}</p>
      <h2 className="db-section-title">{title} {info}</h2>
      {children && <p className="db-section-sub">{children}</p>}
    </div>
  );
}

/** The life of a loan, in four steps, with the live closing settings. */
function HowItWorks({ config }) {
  const grace = config?.swapBackGracePeriod != null ? formatDuration(Number(config.swapBackGracePeriod)) : "a set grace period";
  const twap = config?.twapWindow != null ? formatDuration(Number(config.twapWindow)) : "a set window";
  const tol = pct(config?.twapToleranceBps);
  const steps = [
    {
      title: "A lender offers terms",
      text: "The rate, loan sizes and total amount on offer. The money stays with the lender until a borrower takes it.",
    },
    {
      title: "A borrower takes them",
      text: "The loan, the borrower's deposit and the protection fee move into a new vault together, in one step.",
    },
    {
      title: "The borrower invests within limits",
      text: "Only approved assets, up to the limit for their risk level. Nothing is liquidated if prices move.",
    },
    {
      title: "It closes at the end date",
      text: "Holdings are sold back near the average market price. The lender is repaid first; the borrower keeps the rest.",
      info: (
        <InfoTip label="How a loan closes">
          The borrower can close at any time. After the end date there is a grace period of {grace} for
          the borrower or lender to close it; after that anyone (a "keeper") may close it for a small
          reward taken from what the borrower would get back. Sales must land within {tol} of the{" "}
          {twap} average price from the approved pool, or they are refused.
        </InfoTip>
      ),
    },
  ];
  return (
    <section className="db-section" aria-labelledby="db-how">
      <SectionHead kicker="How it works" title={<span id="db-how">The life of a loan</span>} />
      <ol className="db-steps">
        {steps.map((s, i) => (
          <li className="db-step" key={s.title}>
            <span className="db-step-n">{String(i + 1).padStart(2, "0")}</span>
            <h3 className="db-step-title">{s.title} {s.info}</h3>
            <p className="db-step-text">{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The order in which a loss is absorbed, with the live caps. */
function Protection({ config, windowSeconds }) {
  const cap = pct(config?.drawCapBps);
  const share = pct(config?.maxDrawShareBps);
  const win = windowSeconds !== undefined ? formatWindow(windowSeconds) : "a set window";
  return (
    <section className="db-section" aria-labelledby="db-protect">
      <SectionHead kicker="If a loan loses money" title={<span id="db-protect">Who absorbs the loss, in order</span>}>
        Nothing is liquidated mid-term, so a loss is only counted when the loan closes. It is then
        absorbed in this order.
      </SectionHead>
      <div className="db-layers">
        <Layer n="1" title="The borrower's deposit" text="Takes the first loss, in full." />
        <Arrow />
        <Layer
          n="2"
          title="The protection reserve"
          text={`Tops up the lender's principal, up to ${cap} of it per loan.`}
          info={
            <InfoTip label="The reserve's limits">
              Up to {cap} of the loan's principal, and no single payout takes more than {share} of the
              reserve. It covers loans closed up to {win} after their end date. Interest is not covered,
              only principal.
            </InfoTip>
          }
        />
        <Arrow />
        <Layer n="3" title="The lender" text="Bears any loss beyond both. Interest is not covered." />
      </div>
    </section>
  );
}

function Layer({ n, title, text, info }) {
  return (
    <div className="db-layer">
      <span className="db-layer-n">{n}</span>
      <h3 className="db-layer-title">{title} {info}</h3>
      <p className="db-layer-text">{text}</p>
    </div>
  );
}

function Arrow() {
  return (
    <span className="db-arrow" aria-hidden="true">
      <IconArrowRight className="db-arrow-wide" size={20} />
      <IconArrowDown className="db-arrow-narrow" size={20} />
    </span>
  );
}

/** What each risk level allows and requires, read from the registry. */
function RiskLevels({ tiers, assets }) {
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const [termIdx, setTermIdx] = useState(1);
  const days = QUOTE_TERMS[termIdx];
  const { data } = useReadContracts({
    contracts: [0, 1, 2].flatMap((t) => QUOTE_TERMS.map((d) => ({
      address: contracts.assetRegistry, abi: ASSET_REGISTRY_ABI,
      functionName: "minimumDepositBpsForTier", args: [t, BigInt(d * 86400)],
    }))),
    query: { refetchInterval: 60000 },
  });
  const floor = (t) => data?.[t * QUOTE_TERMS.length + termIdx]?.result;

  return (
    <section className="db-section" aria-labelledby="db-levels">
      <SectionHead
        kicker="What borrowers can invest in"
        title={<span id="db-levels">Three risk levels</span>}
        info={
          <InfoTip label="How risk levels work">
            Each lender chooses the riskiest level a borrower may buy into. The level sets how much of
            the loan can be invested, how long the loan may run, the minimum deposit and the protection
            fee. The minimum deposit rises with the square root of the loan's length and is enforced by
            the contracts, not advised. The investment limit is shared across everything a vault holds,
            so mixing in a safer asset lets more of the loan be invested, never more risk.
          </InfoTip>
        }
      >
        The riskier the assets, the less of the loan can go into them and the larger the deposit.
      </SectionHead>

      <div className="db-term" role="group" aria-label="Loan length for the deposit figures">
        <span className="db-term-label">Deposit shown for a loan of</span>
        {QUOTE_TERMS.map((d, i) => (
          <button
            key={d}
            type="button"
            className={`db-term-btn${i === termIdx ? " active" : ""}`}
            aria-pressed={i === termIdx}
            onClick={() => setTermIdx(i)}
          >
            {d} {d === 1 ? "day" : "days"}
          </button>
        ))}
      </div>

      <div className="db-levels">
        {[0, 1, 2].map((t) => {
          const cfg = tiers[t];
          const listed = assets.filter((a) => a.tier === t).map((a) => a.symbol);
          const allowed = cfg && days * 86400 <= cfg.maxTermSeconds;
          const f = floor(t);
          return (
            <div className={`db-level db-level-${t}`} key={t}>
              <div className="db-level-head">
                <h3 className="db-level-name">{TIER_LABELS[t]}</h3>
                <span className="db-level-assets">{listed.length ? listed.join(", ") : "No assets yet"}</span>
              </div>
              <dl className="db-facts">
                <div><dt>Can be invested</dt><dd>{cfg ? `up to ${cfg.capBps / 100}%` : "—"}</dd></div>
                <div><dt>Longest loan</dt><dd>{cfg ? formatWindow(cfg.maxTermSeconds) : "—"}</dd></div>
                <div>
                  <dt>Minimum deposit, {days} {days === 1 ? "day" : "days"}</dt>
                  <dd>{!cfg ? "—" : !allowed ? "Too long for this level" : f === undefined ? "—" : `${(Number(f) / 100).toFixed(1)}%`}</dd>
                </div>
                <div><dt>Protection fee</dt><dd>{cfg ? `${pct(cfg.premiumBps)} a year` : "—"}</dd></div>
              </dl>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function AssetTable({ assets, isLoading }) {
  return (
    <section className="db-section" aria-labelledby="db-assets">
      <SectionHead kicker="Approved assets" title={<span id="db-assets">What is on the list today</span>} />
      <div className="db-table-card">
        {isLoading && assets.length === 0 && <p className="note" style={{ margin: 0, padding: 18 }}>Loading…</p>}
        {!isLoading && assets.length === 0 && <p className="note" style={{ margin: 0, padding: 18 }}>No assets approved yet.</p>}
        {assets.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Risk level</th>
                  <th className="num">Open loans</th>
                  <th className="num">Lent to date</th>
                  <th className="num">Protection reserve</th>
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
                    <td className="num">{a.activeVaults}</td>
                    <td className="num">{formatTokenAmount(a.totalPrincipal, a.decimals)}</td>
                    <td className="num">{formatTokenAmount(a.reserve, a.decimals)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * The Trading Vault's own risk disclosure (BRD REG-4), specific rather than
 * generic: a borrower's exposure is the whole deposit, a lender's is whatever
 * the reserve's caps leave uncovered. Never animated.
 */
function WhatEachSideRisks({ config }) {
  const cap = pct(config?.drawCapBps);
  return (
    <section className="db-section" aria-labelledby="db-risks">
      <SectionHead kicker="Before anyone commits" title={<span id="db-risks">What each side risks</span>} />
      <div className="db-risks">
        <div className="db-risk">
          <h3 className="db-risk-title">Borrowers</h3>
          <ul>
            <li>The deposit takes any loss first, and can be lost entirely.</li>
            <li>The protection fee is paid when the loan opens and is not refunded.</li>
            <li>If the loan is not closed in time, a keeper may close it, and their reward comes out of what the borrower gets back.</li>
          </ul>
        </div>
        <div className="db-risk">
          <h3 className="db-risk-title">Lenders</h3>
          <ul>
            <li>Protected by the borrower's deposit, then by the protection reserve, up to {cap} of the principal per loan.</li>
            <li>The reserve is also limited by its own size, and does not cover interest.</li>
            <li>Any loss beyond both is the lender's. The limits are shown before a loan is agreed.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

function ConfigGrid({ config }) {
  if (!config) return <p className="note" style={{ margin: 0 }}>Loading…</p>;
  const items = [
    { label: "Average price window (TWAP)", value: config.twapWindow != null ? formatDuration(Number(config.twapWindow)) : "—" },
    { label: "Price tolerance when selling", value: pct(config.twapToleranceBps) },
    { label: "Grace period after the end date", value: config.swapBackGracePeriod != null ? formatDuration(Number(config.swapBackGracePeriod)) : "—" },
    { label: "Keeper reward rate", value: config.bountyRatePerHourBps != null ? `${pct(config.bountyRatePerHourBps)} an hour` : "—" },
    { label: "Keeper reward cap", value: pct(config.bountyCapBps) },
    { label: "Reserve cap per loan (of principal)", value: pct(config.drawCapBps) },
    { label: "Reserve cap per payout (of the reserve)", value: pct(config.maxDrawShareBps) },
    ...(config.insuranceSkimRateBps > 0n
      ? [{ label: "Lender contribution to the reserve", value: `${pct(config.insuranceSkimRateBps)} of interest` }]
      : []),
  ];
  return (
    <div className="db-config">
      {items.map((item) => (
        <div key={item.label}>
          <p className="db-config-label">{item.label}</p>
          <p className="db-config-value mono">{item.value}</p>
        </div>
      ))}
    </div>
  );
}

/** "10%", "2.5%", "0.25%": a percentage from basis points, no trailing zeros. */
function pct(bps) {
  if (bps === undefined || bps === null) return "—";
  const n = Number(bps) / 100;
  if (Number.isNaN(n)) return "—";
  return `${Number(n.toFixed(2))}%`;
}

/** A headline amount: whole units with separators, two decimals below 1,000. */
function headline(value, decimals) {
  const n = Number(formatUnits(value, decimals ?? 18));
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 2 });
}

/**
 * Seconds in the largest unit that reads cleanly: "90 seconds", "1.5 minutes",
 * "2 hours". Testnet's 90-second grace period once read as "0.025h" (found on
 * the testnet click-through, 27 October 2026).
 */
function formatDuration(seconds) {
  const round = (n) => Math.round(n * 10) / 10;
  if (seconds < 60) return `${seconds} seconds`;
  if (seconds < 3600) return `${round(seconds / 60)} minutes`;
  if (seconds < 86400) return `${round(seconds / 3600)} hours`;
  return `${round(seconds / 86400)} days`;
}
