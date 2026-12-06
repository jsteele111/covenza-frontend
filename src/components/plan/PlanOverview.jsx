import { Link } from "react-router-dom";
import { IconArrowRight, IconArrowDown, IconFlask } from "@tabler/icons-react";
import { usePlanOverview, usePlanNow, instalmentSchedule } from "../../hooks/usePurchasePlan.js";
import {
  PLAN, PLAN_CASH, PLAN_FEEDS, REVOKED_POLICY_TEXT, etherscanAddress,
} from "../../config/purchasePlan.js";
import { InfoTip } from "../InfoTip.jsx";
import { PlanBadge, fmtCash, fmtAsset, pct, duration, everyWords, claimWords } from "./planFormat.jsx";
import "../../dashboard.css";
import "../../plan.css";

const EXAMPLE_PRICE = 2_000n * 10n ** BigInt(PLAN_CASH.decimals);
const EXAMPLE_APR_BPS = 1200;

/**
 * The Purchase Plan overview (December 2026). No wallet needed.
 *
 * Built like the Trading Vault dashboard, in the order a partner asks:
 * how big it is, what a plan costs with real numbers, how a plan runs, what
 * happens if a payment is missed, who absorbs a loss, the asset on offer,
 * what each side risks, and the settings a technical reviewer wants.
 *
 * Every figure is read live from the Sepolia contracts. The worked example
 * uses the cheapest live offer's rate, or 12% a year if there is none, and
 * says which.
 */
export function PlanOverview() {
  const o = usePlanOverview(EXAMPLE_PRICE);
  const now = usePlanNow();
  const t = o.terms;

  return (
    <div className="db pp">
      <header className="db-head">
        <p className="db-kicker">Purchase Plan · live from the contracts on Sepolia</p>
        <h1 className="db-title">The Purchase Plan at a glance</h1>
        <p className="db-sub">
          Buy crypto with a down payment and pay the rest in instalments. The asset is bought on day one
          and held safely until the plan is paid off. Every figure here is read live from the contracts.
        </p>
        <PlanBadge />
      </header>

      <section className="db-kpis" aria-label="Headline figures">
        <Kpi
          label="Protection reserve"
          value={o.reserve ? fmtCash(o.reserve.balance, 0) : "—"}
          sub={o.reserve ? `${fmtCash(o.reserve.headroom, 0)} free for new plans` : ""}
          info={
            <InfoTip label="The protection reserve">
              Funded by the protection fee every buyer pays when a plan starts. If a plan is sold after a
              missed payment for less than the lender is owed, the reserve tops up the lender's lost
              principal, up to {t ? pct(t.asset.reserveLimitBps) : "a set share"} of the purchase price.
              New plans can only start while the reserve covers every plan started in the last 7 days.
            </InfoTip>
          }
        />
        <Kpi label="Plans started" value={o.totalPlans !== undefined ? String(o.totalPlans) : "—"} sub="Since this deployment" />
        <Kpi
          label="Open plan value"
          value={o.openValue !== undefined ? fmtCash(o.openValue, 0) : "—"}
          sub={t ? `Limit ${fmtCash(t.asset.openPlanCap, 0)} for ${o.asset.symbol}` : ""}
        />
        <Kpi
          label="Live lending offers"
          value={o.offers ? String(o.liveOffers.length) : "—"}
          sub={o.cheapest ? `From ${pct(o.cheapest.offer.aprBps)} a year` : "None open right now"}
        />
      </section>

      <WorkedExample o={o} />

      <HowItWorks t={t} />

      <MissedPayment t={t} />

      <Protection t={t} />

      <AssetOnOffer o={o} />

      <WhatEachSideRisks t={t} />

      <section className="pp-next">
        <p className="pp-next-text">
          <strong>Try it yourself.</strong> <Link to="/plan/lend">Lend</Link> with test tokens on Sepolia:
          post an offer and follow each plan you fund. The Buy page is being added next. You'll need demo
          access, explained on <Link to="/app">the Demo Homepage</Link>.
        </p>
      </section>

      <details className="db-tech">
        <summary>Settings for technical reviewers</summary>
        <div className="db-tech-body">
          <p className="note" style={{ fontSize: 13, margin: "0 0 16px", lineHeight: 1.6 }}>
            <span style={{ color: "var(--brass-hi)", fontWeight: 600 }}>Testnet values.</span>{" "}
            Instalments, the grace period and the wait before payment in the asset are set short so a
            whole plan can run in a few days. Prices come from stand-in feeds that anyone can set, and
            the trading pool is our own. None of the tokens have any value.
          </p>
          <TechSettings o={o} now={now} />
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

/** A 2,000 tUSDC plan, priced by the contracts now. */
function WorkedExample({ o }) {
  const t = o.terms;
  const rate = o.cheapest ? Number(o.cheapest.offer.aprBps) : EXAMPLE_APR_BPS;
  const ex = o.example;
  const schedule = t && ex
    ? instalmentSchedule(ex.loan, rate, Number(t.instalmentCount), Number(t.instalmentInterval))
    : [];
  const today = ex ? ex.downPayment + ex.protectionFee : undefined;
  const totalPaid = schedule.reduce((s, i) => s + i.total, today ?? 0n);
  const interest = schedule.reduce((s, i) => s + i.interest, 0n);

  return (
    <section className="db-section" aria-labelledby="pp-example">
      <SectionHead kicker="A worked example" title={<span id="pp-example">Buying {fmtCash(EXAMPLE_PRICE, 0)} of {o.asset.symbol}</span>}>
        {o.cheapest
          ? `At ${pct(rate)} a year, the cheapest live offer right now.`
          : `At ${pct(rate)} a year, an example rate: there is no live offer right now.`}
      </SectionHead>

      <div className="pp-example">
        <div className="pp-example-today">
          <p className="pp-ex-label">The buyer pays today</p>
          <p className="pp-ex-big">{today !== undefined ? fmtCash(today) : "—"}</p>
          <dl className="db-facts">
            <div>
              <dt>Down payment ({t ? pct(t.asset.downPaymentBps) : "—"})</dt>
              <dd>{ex ? fmtCash(ex.downPayment) : "—"}</dd>
            </div>
            <div>
              <dt>
                Protection fee ({t ? pct(t.asset.protectionFeeBps) : "—"}){" "}
                <InfoTip label="The protection fee">
                  Paid once, into the protection reserve, which stands behind lenders if a plan has to be
                  sold for less than is owed.
                </InfoTip>
              </dt>
              <dd>{ex ? fmtCash(ex.protectionFee) : "—"}</dd>
            </div>
            <div>
              <dt>The lender lends</dt>
              <dd>{ex ? fmtCash(ex.loan) : "—"}</dd>
            </div>
            <div>
              <dt>
                Bought on day one{" "}
                <InfoTip label="How the asset is bought">
                  The down payment and the loan together buy the asset in the same transaction that starts
                  the plan, through the approved trading pool. The purchase is refused if it would land
                  more than {o.maxEntryImpactBps !== undefined ? pct(o.maxEntryImpactBps) : "a set margin"} below
                  the reference price. The asset stays in the plan's own vault: the buyer cannot sell it
                  during the plan, and nobody else can move it.
                </InfoTip>
              </dt>
              <dd>{o.exampleAsset !== undefined ? `about ${fmtAsset(o.exampleAsset, o.asset)}` : "—"}</dd>
            </div>
          </dl>
        </div>

        <div className="pp-example-plan">
          <p className="pp-ex-label">Then {t ? Number(t.instalmentCount) : "—"} instalments</p>
          <table className="pp-table">
            <thead>
              <tr>
                <th scope="col">Instalment</th>
                <th scope="col">Due</th>
                <th scope="col" className="num">Loan repaid</th>
                <th scope="col" className="num">Interest</th>
                <th scope="col" className="num">Pays</th>
              </tr>
            </thead>
            <tbody>
              {schedule.map((i) => (
                <tr key={i.number}>
                  <td>{i.number}</td>
                  <td>{duration(i.afterSeconds)} after the start</td>
                  <td className="num">{fmtCash(i.principal)}</td>
                  <td className="num">{fmtCash(i.interest)}</td>
                  <td className="num strong">{fmtCash(i.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="pp-ex-foot">
            In all, {schedule.length ? fmtCash(totalPaid) : "—"}, of which {schedule.length ? fmtCash(interest) : "—"} is
            interest. Then the {o.asset.symbol} is delivered to the buyer's wallet.{" "}
            <InfoTip label="How instalments are worked out">
              Each instalment repays an equal share of the loan plus a full period's interest on what is
              still owed, so each is a fixed amount whenever it is paid. Paying off the whole plan early
              saves interest: only the interest up to that day is charged.
            </InfoTip>
          </p>
        </div>
      </div>
    </section>
  );
}

/** The life of a plan, in four steps. */
function HowItWorks({ t }) {
  const every = t ? everyWords(t.instalmentInterval) : "one each period";
  const steps = [
    {
      title: "A lender posts an offer",
      text: "The rate, the smallest and largest loan, and the total on offer, for up to 30 days. The money stays in the lender's wallet until a plan starts.",
    },
    {
      title: "A buyer starts a plan",
      text: `The buyer pays the down payment and the protection fee; the lender's loan joins it, and the whole price buys the asset in one step.`,
    },
    {
      title: "The buyer pays instalments",
      text: `${t ? Number(t.instalmentCount) : "A set number of"} instalments, ${every}. Paying off early is allowed at any time and saves interest.`,
      info: (
        <InfoTip label="Who can pay">
          Only the buyer's own wallet can pay, the one that passed the identity check. Each payment goes
          straight to the lender.
        </InfoTip>
      ),
    },
    {
      title: "The asset is delivered",
      text: "When the last instalment is paid, the asset moves from the plan's vault to the buyer's wallet, in the same transaction.",
    },
  ];
  return (
    <section className="db-section" aria-labelledby="pp-how">
      <SectionHead kicker="How it works" title={<span id="pp-how">The life of a plan</span>} />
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

/** What happens after a missed instalment, in order. */
function MissedPayment({ t }) {
  const grace = t ? duration(Number(t.plan.gracePeriod)) : "a set grace period";
  const fee = t ? fmtCash(t.plan.lateFee, 0) : "a flat late fee";
  const wait = t ? duration(Number(t.plan.inKindWait)) : "a set wait";
  const steps = [
    {
      title: "Grace period",
      text: `The buyer has ${grace} after the due date to pay, with a flat late fee of ${fee}. No extra interest.`,
    },
    {
      title: "Catch up until a sale",
      text: "After the grace period the plan can be sold. Until it actually is, the buyer can still pay the instalment, or pay off, and keep the plan.",
    },
    {
      title: "The asset is sold",
      text: "Anyone can sell it through the approved pool. The lender is paid first, then a small reward to whoever sold it, and the buyer gets the rest.",
      info: (
        <InfoTip label="The sale">
          The lender is owed what is left of the loan plus interest up to the end of the grace period,
          never beyond. A sale is refused if it lands too far below the reference price, and while the
          price cannot be read nobody can sell, so a buyer is never sold out on a price the contracts cannot check. The
          reward grows by {t ? pct(t.plan.bountyRatePerHourBps) : "a set share"} of the purchase price an
          hour, up to {t ? pct(t.plan.bountyCapBps) : "a cap"}, and is paid only from what is left after
          the lender. The buyer or lender selling it themselves pay no reward.
        </InfoTip>
      ),
    },
    {
      title: "If no sale is possible",
      text: `If the plan still hasn't been sold ${wait} after the grace period, the lender may take what they are owed in the asset instead, and the buyer gets the rest.`,
    },
  ];
  return (
    <section className="db-section" aria-labelledby="pp-missed">
      <SectionHead kicker="If a payment is missed" title={<span id="pp-missed">What happens, in order</span>}>
        The buyer never owes more than the plan: if the sale falls short, the buyer owes nothing further.
      </SectionHead>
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

/** Who absorbs a loss on a sale, in order. */
function Protection({ t }) {
  const limit = t ? pct(t.asset.reserveLimitBps) : "a set share";
  return (
    <section className="db-section" aria-labelledby="pp-protect">
      <SectionHead kicker="If a sale falls short" title={<span id="pp-protect">Who absorbs the loss, in order</span>} />
      <div className="db-layers">
        <Layer n="1" title="The buyer's down payment" text="Takes the first loss: the lender is paid from the sale before the buyer gets anything back." />
        <Arrow />
        <Layer
          n="2"
          title="The protection reserve"
          text={`Tops up the lender's lost principal, up to ${limit} of the purchase price per plan.`}
          info={
            <InfoTip label="The reserve's limits">
              Up to {limit} of the purchase price on any one plan. It covers principal only, never
              interest. New plans cannot start unless the reserve covers that limit on every plan started
              in the last 7 days, and each asset has a cap on the value of plans open at once.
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

/** The asset on offer and its limits. */
function AssetOnOffer({ o }) {
  const t = o.terms;
  const a = o.asset;
  const used = t && o.openValue !== undefined && t.asset.openPlanCap > 0n
    ? Number((o.openValue * 10000n) / t.asset.openPlanCap) / 100
    : undefined;
  return (
    <section className="db-section" aria-labelledby="pp-asset">
      <SectionHead kicker="What can be bought" title={<span id="pp-asset">The asset on offer</span>}>
        Each asset has its own terms, set by the operator. A plan keeps the terms it started with, even
        if they change later.
      </SectionHead>
      <div className="pp-asset-grid">
        <div className="db-level db-level-1">
          <div className="db-level-head">
            <p className="db-level-name">{a.symbol}</p>
            <span className="db-level-assets">{a.name} · paid for in {PLAN_CASH.symbol}</span>
          </div>
          <dl className="db-facts">
            <div><dt>Price now</dt><dd>{o.pricePerAsset !== undefined ? fmtCash(o.pricePerAsset, 2) : "Not readable right now"}</dd></div>
            <div><dt>Down payment</dt><dd>{t ? pct(t.asset.downPaymentBps) : "—"}</dd></div>
            <div><dt>Protection fee</dt><dd>{t ? pct(t.asset.protectionFeeBps) : "—"}</dd></div>
            <div><dt>Reserve cover per plan</dt><dd>{t ? `up to ${pct(t.asset.reserveLimitBps)}` : "—"}</dd></div>
          </dl>
        </div>
        <div className="db-level db-level-1">
          <div className="db-level-head">
            <p className="db-level-name">Limits</p>
            <span className="db-level-assets">So no single plan, or asset, grows too large</span>
          </div>
          <dl className="db-facts">
            <div><dt>Largest plan</dt><dd>{t ? fmtCash(t.asset.maxPlanValue, 0) : "—"}</dd></div>
            <div><dt>All open plans, at most</dt><dd>{t ? fmtCash(t.asset.openPlanCap, 0) : "—"}</dd></div>
            <div><dt>Open now</dt><dd>{o.openValue !== undefined ? `${fmtCash(o.openValue, 0)}${used !== undefined ? ` (${used.toFixed(1)}%)` : ""}` : "—"}</dd></div>
            <div><dt>Highest rate a lender may set</dt><dd>{o.maxAprBps !== undefined ? `${pct(o.maxAprBps)} a year` : "—"}</dd></div>
          </dl>
        </div>
      </div>
    </section>
  );
}

/** BRD REG-4: what each side can lose. Never animated. */
function WhatEachSideRisks({ t }) {
  const limit = t ? pct(t.asset.reserveLimitBps) : "a set share";
  return (
    <section className="db-section" aria-labelledby="pp-risks">
      <SectionHead kicker="Before anyone commits" title={<span id="pp-risks">What each side risks</span>} />
      <div className="db-risks">
        <div className="db-risk">
          <p className="db-risk-title">Buyers</p>
          <ul>
            <li>If a payment is missed and the plan is sold, the buyer can lose the down payment and the instalments already paid, if the price has fallen.</li>
            <li>The asset cannot be sold during the plan, so the buyer cannot cut a loss part way through.</li>
            <li>The protection fee and interest are paid whatever the price does; a late payment adds a flat fee.</li>
          </ul>
        </div>
        <div className="db-risk">
          <p className="db-risk-title">Lenders</p>
          <ul>
            <li>If a plan is sold for less than is owed, the reserve covers lost principal only up to {limit} of the purchase price; any loss beyond that is the lender's.</li>
            <li>Interest is never covered by the reserve.</li>
            <li>A sale can wait while the price cannot be read, and the rate is fixed for the life of the plan.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

/** The settings and addresses, folded away. */
function TechSettings({ o, now }) {
  const t = o.terms;
  const items = [
    ["Instalments", t ? `${Number(t.instalmentCount)}, every ${duration(Number(t.instalmentInterval))}` : "—"],
    ["Grace period", t ? duration(Number(t.plan.gracePeriod)) : "—"],
    ["Late fee", t ? fmtCash(t.plan.lateFee) : "—"],
    ["Wait before payment in the asset", t ? duration(Number(t.plan.inKindWait)) : "—"],
    ["Seller's reward", t ? `${pct(t.plan.bountyRatePerHourBps)} an hour, up to ${pct(t.plan.bountyCapBps)}` : "—"],
    ["Covenza's share of interest", t ? pct(t.plan.protocolFeeBps) : "—"],
    ["If a buyer's identity is revoked", t ? REVOKED_POLICY_TEXT[Number(t.revokedPolicy)] : "—"],
    ["Highest rate", o.maxAprBps !== undefined ? `${pct(o.maxAprBps)} a year` : "—"],
    ["Buyers need", o.buyerClaims !== undefined ? claimWords(o.buyerClaims) : "—"],
    ["Lenders need", o.lenderClaims !== undefined ? claimWords(o.lenderClaims) : "—"],
    ["Sale tolerance", o.twapToleranceBps !== undefined ? `${pct(o.twapToleranceBps)} below the reference price` : "—"],
    ["Purchase tolerance", o.maxEntryImpactBps !== undefined ? `${pct(o.maxEntryImpactBps)} below the reference price` : "—"],
    ["Reserve the 7-day check needs now", o.reserve ? fmtCash(o.reserve.required) : "—"],
    ...PLAN_FEEDS.map((f, i) => {
      const at = o.feedUpdatedAt[i];
      if (at === undefined) return [`${f.label} test price`, "—"];
      const age = Math.max(0, now - Number(at));
      const stale = age > f.maxAge;
      return [`${f.label} test price`, `set ${duration(age)} ago${stale ? ", too old: refresh it on the Lend or Buy page" : ""}`];
    }),
  ];
  const contracts = [
    ["Plan factory", PLAN.planFactory],
    ["Plan lens (read-only)", PLAN.planLens],
    ["Plan settings", PLAN.planAssetSettings],
    ["Protection reserve", PLAN.insurancePool],
    ["Identity registry", PLAN.kycRegistry],
    ["Asset registry", PLAN.assetRegistry],
    ["Price router", PLAN.priceRouter],
    ["Swap executor", PLAN.swapExecutor],
    ["Plan vault template", PLAN.vaultImplementation],
  ];
  return (
    <>
      <div className="db-config">
        {items.map(([label, value]) => (
          <div key={label}>
            <p className="db-config-label">{label}</p>
            <p className="db-config-value">{value}</p>
          </div>
        ))}
      </div>
      <p className="pp-tech-sub"><IconFlask size={15} aria-hidden="true" /> Contracts on Sepolia</p>
      <div className="db-config">
        {contracts.map(([label, address]) => (
          <div key={label}>
            <p className="db-config-label">{label}</p>
            <a className="db-config-value mono pp-addr" href={etherscanAddress(address)} target="_blank" rel="noreferrer">
              {address.slice(0, 8)}…{address.slice(-6)}
            </a>
          </div>
        ))}
      </div>
    </>
  );
}
