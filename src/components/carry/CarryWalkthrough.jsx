import { useState } from "react";
import { formatUnits, parseUnits } from "viem";
import { IconArrowRight, IconArrowDown, IconExternalLink, IconFlask } from "@tabler/icons-react";
import { useCarrySettings, useCarryMinimumDeposit, useCarryDemoLoan } from "../../hooks/useCarry.js";
import { CARRY, CARRY_LOAN, CARRY_HELD, CARRY_DEMO_LOAN, carryAddressLink } from "../../config/carry.js";
import { AUDIT_STATUS } from "../Trust.jsx";
import { InfoTip } from "../InfoTip.jsx";
import { ContactButton } from "../ContactDialog.jsx";
import { Field } from "../plan/planUi.jsx";
import "../../dashboard.css";
import "../../lend.css";
import "../../plan.css";
import "../../carry.css";

const YEAR = 365 * 86400;
const GAPS = [0, 1, 3, 5, 10, 15];

/**
 * The Carry + walkthrough (December 2026). No wallet needed.
 *
 * Carry + borrows one asset to hold a closely matched one and earn the gap
 * between their yields: here, borrow ETH and hold staked ETH. The page walks a
 * partner through it in order: the idea, a worked example they can adjust,
 * the one real risk (a price gap between the two at closing) and who absorbs
 * it, how a loan closes, the actual loan run on Sepolia, and what each side
 * risks.
 *
 * Live from the Sepolia contracts: the deposit rule (via the factory's own
 * quote), the protection fee rate, the reserve and its limits, the closing
 * settings, and the demo loan. Assumptions the contracts cannot know, the
 * staking yield above all, are entered by the reader and labelled as such.
 */
export function CarryWalkthrough() {
  const s = useCarrySettings();
  return (
    <div className="db pp cy">
      <header className="db-head">
        <p className="db-kicker">Carry + · walkthrough · live figures from Sepolia</p>
        <h1 className="db-title">Carry +, step by step</h1>
        <p className="db-sub">
          Borrow ETH, hold staked ETH, and earn the gap between the two. The loan never leaves its vault, and
          nothing is liquidated if prices move during the term.
        </p>
        <span className="pp-badge">Testnet only · Carry + settings not yet audited</span>
      </header>

      <section className="db-kpis" aria-label="Headline figures">
        <Kpi
          label="Protection reserve"
          value={s.reserve !== undefined ? eth(s.reserve, 2) : "—"}
          sub="Stands behind lenders, after the borrower's deposit"
        />
        <Kpi
          label="Minimum deposit"
          value={s.tier ? pct(s.tier.minDepositBps) : "—"}
          sub="Of the loan, for every term"
          info={
            <InfoTip label="Why 12.5%">
              Set from our insurance model (27 November 2026): at 12.5% the deposit and fees cover a
              2022-style 7% gap between staked ETH and ETH, and a 12% one. At 5% they did not.
            </InfoTip>
          }
        />
        <Kpi label="Longest loan" value={s.tier ? days(s.tier.maxTermSeconds) : "—"} sub="Fixed term, chosen at the start" />
        <Kpi label="Loans run on this deployment" value={s.totalLoans !== undefined ? String(s.totalLoans) : "—"} sub="See the demo loan below" />
      </section>

      <TheIdea />

      <Example s={s} />

      <HowItCloses s={s} />

      <DemoLoan />

      <Risks s={s} />

      <section className="pp-next cy-next">
        <p className="pp-next-text">
          <strong>Want to try Carry + with test tokens?</strong> We'll set up a test wallet with the identity
          check and walk you through opening and closing a loan.
        </p>
        <ContactButton
          label="Talk to us"
          buttonClassName="btn btn-primary btn-auto"
          kicker="Carry +"
          title="A hands-on Carry + demo"
          text="Tell us you'd like to try Carry +. We'll set up a test wallet on Sepolia with test tokens and the identity check, and walk you through a loan from start to close."
          subject="Covenza Carry + demo"
        />
      </section>

      <details className="db-tech">
        <summary>Settings for technical reviewers</summary>
        <div className="db-tech-body">
          <p className="note" style={{ fontSize: 13, margin: "0 0 16px", lineHeight: 1.6 }}>
            <span style={{ color: "var(--brass-hi)", fontWeight: 600 }}>Test deployment.</span>{" "}
            Carry + runs on the Trading Vault's contracts ({AUDIT_STATUS}), set up for one matched pair. The
            Carry + settings themselves have not been audited. Test tokens, and a pool we created, of no
            value. The staking yield is not on this test network: the example uses the figure you enter.
          </p>
          <TechSettings s={s} />
        </div>
      </details>
    </div>
  );
}

/* ---- formatting --------------------------------------------------------- */

function pct(bps, places = 2) {
  if (bps === undefined || bps === null) return "—";
  return `${Number((Number(bps) / 100).toFixed(places))}%`;
}

function eth(value, places = 4) {
  if (value === undefined || value === null) return "—";
  const n = typeof value === "bigint" ? Number(formatUnits(value, 18)) : value;
  return `${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: places })} ${CARRY_LOAN.symbol}`;
}

function days(seconds) {
  const d = Math.round(Number(seconds) / 86400);
  if (d >= 1) return `${d} day${d === 1 ? "" : "s"}`;
  const h = Math.round(Number(seconds) / 3600);
  return `${h} hour${h === 1 ? "" : "s"}`;
}

function minutes(seconds) {
  const m = Math.round(Number(seconds) / 60);
  return m >= 60 ? days(seconds) : `${m} minutes`;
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

function SectionHead({ kicker, title, children }) {
  return (
    <div className="db-section-head">
      <p className="db-section-kicker">{kicker}</p>
      <h2 className="db-section-title">{title}</h2>
      {children && <p className="db-section-sub">{children}</p>}
    </div>
  );
}

/* ---- 1. The idea -------------------------------------------------------- */

/**
 * The flow of a loan, drawn in code. The dashed lines move to show the
 * direction money travels; with reduced motion they stand still (carry.css).
 */
function TheIdea() {
  return (
    <section className="db-section" aria-labelledby="cy-idea">
      <SectionHead kicker="01 · The idea" title={<span id="cy-idea">Earn the gap between two matched assets</span>}>
        Staked ETH earns a staking yield and tracks the price of ETH closely. Borrow ETH at a lower rate, hold
        staked ETH, and the difference is the borrower's return.
      </SectionHead>
      <div className="cy-diagram">
        <svg viewBox="0 0 960 230" role="img" aria-labelledby="cy-diagram-title cy-diagram-desc">
          <title id="cy-diagram-title">How a Carry + loan works</title>
          <desc id="cy-diagram-desc">
            The lender lends ETH into a vault, where it joins the borrower's deposit. The vault holds staked ETH
            for the term. At the end it is sold back to ETH: the lender is repaid first, and the borrower keeps
            the rest.
          </desc>
          <defs>
            <marker id="cy-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className="cy-arrowhead" />
            </marker>
          </defs>

          <g className="cy-node">
            <rect x="10" y="30" width="190" height="78" rx="12" />
            <text x="105" y="62" className="cy-node-title">Lender</text>
            <text x="105" y="86" className="cy-node-sub">lends ETH at a fixed rate</text>
          </g>
          <g className="cy-node">
            <rect x="10" y="132" width="190" height="78" rx="12" />
            <text x="105" y="164" className="cy-node-title">Borrower</text>
            <text x="105" y="188" className="cy-node-sub">pays the deposit and fee</text>
          </g>

          <path d="M200,69 C250,69 260,110 300,110" className="cy-flow" markerEnd="url(#cy-arrow)" />
          <path d="M200,171 C250,171 260,130 300,130" className="cy-flow" markerEnd="url(#cy-arrow)" />

          <g className="cy-node cy-vault">
            <rect x="305" y="55" width="330" height="130" rx="14" />
            <text x="470" y="88" className="cy-node-title">The loan's vault</text>
            <text x="470" y="113" className="cy-node-sub">holds staked ETH for the term,</text>
            <text x="470" y="133" className="cy-node-sub">earning the staking yield</text>
            <text x="470" y="160" className="cy-node-sub cy-em">the loan never leaves it</text>
          </g>

          <path d="M635,100 C690,100 700,69 755,69" className="cy-flow" markerEnd="url(#cy-arrow)" />
          <path d="M635,140 C690,140 700,171 755,171" className="cy-flow cy-flow-late" markerEnd="url(#cy-arrow)" />

          <g className="cy-node">
            <rect x="760" y="30" width="190" height="78" rx="12" />
            <text x="855" y="62" className="cy-node-title">1. Lender repaid</text>
            <text x="855" y="86" className="cy-node-sub">loan plus interest, in ETH</text>
          </g>
          <g className="cy-node cy-good">
            <rect x="760" y="132" width="190" height="78" rx="12" />
            <text x="855" y="164" className="cy-node-title">2. Borrower keeps</text>
            <text x="855" y="188" className="cy-node-sub">the deposit plus the gap</text>
          </g>
        </svg>
      </div>
    </section>
  );
}

/* ---- 2 and 3. The worked example, and the price gap --------------------- */

function numberInput(text) {
  const n = Number(String(text).replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
}

function Example({ s }) {
  const [loanText, setLoanText] = useState("100");
  const [daysText, setDaysText] = useState("30");
  const [yieldText, setYieldText] = useState("3");
  const [rateText, setRateText] = useState("2");
  const [gapPct, setGapPct] = useState(0);

  const P = numberInput(loanText);
  const D = Math.round(numberInput(daysText));
  const Y = numberInput(yieldText);
  const R = numberInput(rateText);
  const maxDays = s.tier ? Math.floor(s.tier.maxTermSeconds / 86400) : 120;
  const T = D * 86400;

  const problems = {
    loan: !(P > 0) ? "Enter a loan size above 0." : null,
    days: !(D >= 1) ? "At least 1 day." : D > maxDays ? `At most ${maxDays} days.` : null,
    yield: !(Y >= 0 && Y < 50) ? "Enter a yield between 0% and 50%." : null,
    rate: !(R >= 0 && R < 50) ? "Enter a rate between 0% and 50%." : null,
  };
  const ok = !Object.values(problems).some(Boolean) && s.tier && s.insuredWindow !== undefined;

  let principalWei;
  try { principalWei = P > 0 ? parseUnits(String(P), 18) : undefined; } catch { principalWei = undefined; }
  const quoted = useCarryMinimumDeposit(principalWei, ok ? T : 0);

  const m = ok ? (() => {
    const deposit = quoted !== undefined ? Number(formatUnits(quoted, 18)) : (P * s.tier.minDepositBps) / 10000;
    const fee = (P * s.tier.premiumBps * (T + s.insuredWindow)) / (10000 * YEAR);
    const interest = (P * (R / 100) * T) / YEAR;
    const growth = (Y / 100) * (T / YEAR);
    const trading = P * 2 * (CARRY.poolFeeBps / 10000);
    const owed = P + interest;

    const at = (gap) => {
      const returned = deposit + P * (1 + growth) * (1 - gap / 100) - trading;
      const lenderFromVault = Math.min(returned, owed);
      const borrowerBack = Math.max(0, returned - owed);
      const principalShort = Math.max(0, P - returned);
      const reserveCap = Math.min(
        (P * (s.drawCapBps ?? 0)) / 10000,
        s.reserve !== undefined ? (Number(formatUnits(s.reserve, 18)) * (s.maxDrawShareBps ?? 0)) / 10000 : 0
      );
      const reserveDraw = Math.min(principalShort, reserveCap);
      const lenderLoss = Math.max(0, owed - lenderFromVault - reserveDraw);
      return {
        returned, lenderFromVault, borrowerBack, reserveDraw, lenderLoss,
        borrowerNet: borrowerBack - deposit - fee,
      };
    };
    const base = at(0);
    // The gap the deposit and earnings can absorb before the lender is short.
    const breakEvenGap = Math.max(0, (1 - (owed + trading - deposit) / (P * (1 + growth))) * 100);
    return {
      deposit, fee, interest, staking: P * growth, trading, owed, base, at, breakEvenGap,
      annual: base.borrowerNet / (deposit + fee) * (YEAR / T),
      reserveCap: Math.min(
        (P * (s.drawCapBps ?? 0)) / 10000,
        s.reserve !== undefined ? (Number(formatUnits(s.reserve, 18)) * (s.maxDrawShareBps ?? 0)) / 10000 : 0
      ),
    };
  })() : null;

  const g = m ? m.at(gapPct) : null;

  return (
    <>
      <section className="db-section" aria-labelledby="cy-example">
        <SectionHead kicker="02 · A worked example" title={<span id="cy-example">Try your own numbers</span>}>
          The deposit and the protection fee are worked out by the contracts on Sepolia, live. The staking
          yield and the borrowing rate are yours to set: the yield comes from outside the contracts, and the
          rate is whatever a lender offers.
        </SectionHead>

        <div className="ld-offer-grid">
          <div className="ld-steps">
            <div className="ld-step">
              <p className="ld-step-title"><span className="ld-step-n">1</span> The loan</p>
              <div className="ld-row3">
                <Field label={`Loan size (${CARRY_LOAN.symbol})`} hint={problems.loan}>
                  <input className="input" inputMode="decimal" value={loanText} onChange={(e) => setLoanText(e.target.value)} />
                </Field>
                <Field label="Term (days)" hint={problems.days || `1 to ${maxDays} days`}>
                  <input className="input" inputMode="numeric" value={daysText} onChange={(e) => setDaysText(e.target.value)} />
                </Field>
              </div>
            </div>
            <div className="ld-step">
              <p className="ld-step-title"><span className="ld-step-n">2</span> Your assumptions</p>
              <div className="ld-row3">
                <Field
                  label="Staking yield, % a year"
                  hint={problems.yield || "An assumption: what staked ETH earns over ETH"}
                  info={
                    <InfoTip label="The staking yield">
                      Staked ETH earns Ethereum's staking rewards, so over time it is worth a little more ETH.
                      The rate moves with the network and is not known to the contracts, so set the figure you
                      want to test. The test tokens on Sepolia do not earn it.
                    </InfoTip>
                  }
                >
                  <input className="input" inputMode="decimal" value={yieldText} onChange={(e) => setYieldText(e.target.value)} />
                </Field>
                <Field label="Borrowing rate, % a year" hint={problems.rate || "Set by the lender's offer"}>
                  <input className="input" inputMode="decimal" value={rateText} onChange={(e) => setRateText(e.target.value)} />
                </Field>
              </div>
            </div>
          </div>

          <aside className="ld-summary" aria-label="The result">
            <p className="ld-summary-kicker">If prices stay matched</p>
            <p className="ld-summary-headline">
              {m ? `${m.base.borrowerNet >= 0 ? "+" : ""}${eth(m.base.borrowerNet)}` : "—"}
            </p>
            <p className="ld-summary-sub">
              {m ? `the borrower's net return, about ${(m.annual * 100).toFixed(1)}% a year on what they put in` : "Enter the loan to see the result"}
            </p>

            <div className="ld-summary-block">
              <p className="ld-summary-label">The borrower puts in</p>
              <div className="ld-sumline"><span>Deposit ({s.tier ? pct(s.tier.minDepositBps) : "—"}, live)</span><span className="mono">{m ? eth(m.deposit) : "—"}</span></div>
              <div className="ld-sumline">
                <span>Protection fee (live)</span>
                <span className="mono">{m ? eth(m.fee, 5) : "—"}</span>
              </div>
            </div>

            <div className="ld-summary-block">
              <p className="ld-summary-label">Over {Number.isFinite(D) ? D : "—"} days</p>
              <div className="ld-sumline"><span>Staking earns</span><span className="mono">{m ? `+${eth(m.staking)}` : "—"}</span></div>
              <div className="ld-sumline"><span>Interest to the lender</span><span className="mono">{m ? `−${eth(m.interest)}` : "—"}</span></div>
              <div className="ld-sumline"><span>Protection fee</span><span className="mono">{m ? `−${eth(m.fee, 5)}` : "—"}</span></div>
              <div className="ld-sumline">
                <span>Trading costs{" "}
                  <InfoTip label="Trading costs">
                    Buying staked ETH at the start and selling it at the end, each through the approved 0.01% pool.
                    A large loan in a thin pool also moves the price; the contracts refuse a trade that lands more
                    than the set margin from the average market price.
                  </InfoTip>
                </span>
                <span className="mono">{m ? `−${eth(m.trading)}` : "—"}</span>
              </div>
              <div className="ld-sumline"><span>Net</span><span className="em">{m ? eth(m.base.borrowerNet) : "—"}</span></div>
            </div>
            <p className="ld-hint" style={{ margin: 0 }}>
              An illustration from the live settings and your assumptions, not a forecast.
            </p>
          </aside>
        </div>
      </section>

      <section className="db-section" aria-labelledby="cy-gap">
        <SectionHead kicker="03 · The one real risk" title={<span id="cy-gap">If staked ETH trades below ETH at the end</span>}>
          The two usually trade within a fraction of a percent. If staked ETH is below ETH when the loan
          closes, the gap is a loss, and it is absorbed in this order.
        </SectionHead>

        <div className="db-term" role="group" aria-label="Price gap at closing">
          <span className="db-term-label">Gap at closing:</span>
          {GAPS.map((gp) => (
            <button key={gp} type="button" className={`db-term-btn${gapPct === gp ? " active" : ""}`} aria-pressed={gapPct === gp} onClick={() => setGapPct(gp)}>
              {gp}%
            </button>
          ))}
        </div>

        <div className="db-layers">
          <Layer
            n="1"
            title="The borrower's deposit"
            text={g ? (g.borrowerBack > 0
              ? `Absorbs it. The borrower gets back ${eth(g.borrowerBack)} of a ${eth(m.deposit)} deposit.`
              : `Used up in full: the borrower gets nothing back.`) : "Takes the first loss, in full."}
          />
          <Arrow />
          <Layer
            n="2"
            title="The protection reserve"
            text={g ? (g.reserveDraw > 0
              ? `Pays ${eth(g.reserveDraw)} towards the lender's lost principal (up to ${eth(m.reserveCap)} on this loan).`
              : "Not needed at this gap.") : "Tops up the lender's lost principal, within limits."}
            info={
              <InfoTip label="The reserve's limits">
                Up to {pct(s.drawCapBps)} of the loan's principal, and no single payout takes more than{" "}
                {pct(s.maxDrawShareBps)} of the reserve. It covers loans closed up to{" "}
                {s.insuredWindow !== undefined ? days(s.insuredWindow) : "a set window"} after their end date.
                Principal only, never interest.
              </InfoTip>
            }
          />
          <Arrow />
          <Layer
            n="3"
            title="The lender"
            text={g ? (g.lenderLoss > 0.0000001 ? `Loses ${eth(g.lenderLoss)} of the ${eth(m.owed)} owed.` : `Repaid in full: ${eth(m.owed)}, loan plus interest.`) : "Bears any loss beyond both."}
          />
        </div>
        {m && (
          <p className="ld-hint" style={{ margin: 0 }}>
            With these numbers, the borrower's deposit and earnings cover a gap of up to about{" "}
            <strong>{m.breakEvenGap.toFixed(1)}%</strong> before the lender is short. For comparison, the widest gap
            in 2022 was about 7%.
          </p>
        )}
      </section>
    </>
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

/* ---- 4. How it closes --------------------------------------------------- */

function HowItCloses({ s }) {
  const steps = [
    {
      title: "Open",
      text: `The lender's ETH and the borrower's deposit move into a new vault together, and the loan buys staked ETH through the approved pool.`,
    },
    {
      title: "Hold",
      text: "For the whole term. Nothing is liquidated if prices move: a gap only counts if it is still there when the loan closes.",
    },
    {
      title: "Sell back",
      text: `At the end date the staked ETH is sold back to ETH. The sale must land within ${pct(s.twapToleranceBps)} of the ${s.twapWindow !== undefined ? minutes(s.twapWindow) : "set"} average price, or it is refused.`,
    },
    {
      title: "Repay",
      text: "The lender is paid first, loan plus interest, in ETH. The borrower keeps the rest.",
      info: (
        <InfoTip label="If nobody closes it">
          The borrower can close at any time. After the end date there is a grace period of{" "}
          {s.graceSeconds !== undefined ? days(s.graceSeconds) : "a set time"} for the borrower or lender to
          close it; after that anyone may, for a reward of {pct(s.bountyRatePerHourBps)} of the loan an hour, up
          to {pct(s.bountyCapBps)}, taken from what the borrower would get back.
        </InfoTip>
      ),
    },
  ];
  return (
    <section className="db-section" aria-labelledby="cy-close">
      <SectionHead kicker="04 · Start to finish" title={<span id="cy-close">The life of a loan</span>} />
      <ol className="db-steps">
        {steps.map((st, i) => (
          <li className="db-step" key={st.title}>
            <span className="db-step-n">{String(i + 1).padStart(2, "0")}</span>
            <h3 className="db-step-title">{st.title} {st.info}</h3>
            <p className="db-step-text">{st.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ---- 5. The demo loan --------------------------------------------------- */

function DemoLoan() {
  const d = useCarryDemoLoan();
  const opened = new Date(CARRY_DEMO_LOAN.openedAt);
  const closesAt = d.deadline !== undefined ? new Date(Number(d.deadline) * 1000) : undefined;
  const fmt = (dt) => dt ? dt.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
  const term = closesAt ? Math.round((closesAt - opened) / 60000) : undefined;
  return (
    <section className="db-section" aria-labelledby="cy-demo">
      <SectionHead kicker="05 · Proof it runs" title={<span id="cy-demo">The loan we ran on Sepolia</span>}>
        A short loan opened and closed through the contracts, on the test network, to check every step. Read
        live from its vault.
      </SectionHead>
      <div className="pp-asset-grid">
        <div className="db-level db-level-1">
          <div className="db-level-head">
            <p className="db-level-name">The loan</p>
            <span className="db-level-assets">
              Opened {fmt(opened)}{term !== undefined ? `, for ${term >= 120 ? days(term * 60) : `${term} minutes`}` : ""}
            </span>
          </div>
          <dl className="db-facts">
            <div><dt>Lent</dt><dd>{eth(d.principal)}</dd></div>
            <div><dt>Rate</dt><dd>{d.aprBps !== undefined ? `${pct(d.aprBps)} a year` : "—"}</dd></div>
            <div><dt>Borrower's deposit</dt><dd>{eth(d.deposit)}</dd></div>
            <div><dt>Protection fee</dt><dd>{eth(d.insurancePremium, 6)}</dd></div>
            <div><dt>Held</dt><dd>{CARRY_HELD.symbol} (test staked ETH)</dd></div>
          </dl>
        </div>
        <div className={`db-level ${d.isSettled ? "db-level-0" : "db-level-1"}`}>
          <div className="db-level-head">
            <p className="db-level-name">{d.isSettled ? "Closed" : "Open"}</p>
            <span className="db-level-assets">{d.isSettled ? `End date ${fmt(closesAt)}` : `Closes ${fmt(closesAt)}`}</span>
          </div>
          {d.isSettled ? (
            <dl className="db-facts">
              <div><dt>The vault returned</dt><dd>{eth(d.settledTotalReturned)}</dd></div>
              <div><dt>Lender received</dt><dd>{eth(d.settledLenderPayout, 6)}</dd></div>
              <div><dt>of which interest</dt><dd>{eth(d.settledFee, 7)}</dd></div>
              <div><dt>Borrower received</dt><dd>{eth(d.settledBorrowerPayout)}</dd></div>
              <div><dt>Reserve paid</dt><dd>{eth(d.settledInsuranceDraw)}</dd></div>
            </dl>
          ) : (
            <p className="ld-hint">Still open: the closing figures appear here once it closes.</p>
          )}
        </div>
      </div>
      <p className="ld-hint" style={{ margin: 0 }}>
        It ran before the minimum deposit was raised to 12.5%, so its deposit is the earlier 5%.{" "}
        <a className="pp-txlink" href={carryAddressLink(CARRY_DEMO_LOAN.vault)} target="_blank" rel="noreferrer">
          See the vault on Etherscan <IconExternalLink size={14} aria-hidden="true" />
        </a>
      </p>
    </section>
  );
}

/* ---- 6. What each side risks -------------------------------------------- */

function Risks({ s }) {
  return (
    <section className="db-section" aria-labelledby="cy-risks">
      <SectionHead kicker="06 · Before anyone commits" title={<span id="cy-risks">What each side risks</span>} />
      <div className="db-risks">
        <div className="db-risk">
          <p className="db-risk-title">Borrowers</p>
          <ul>
            <li>If staked ETH is below ETH when the loan closes, the gap comes out of the deposit first, and can take all of it.</li>
            <li>If the staking yield falls below the borrowing rate, the loan costs more than it earns.</li>
            <li>The protection fee and trading costs are paid whatever happens.</li>
          </ul>
        </div>
        <div className="db-risk">
          <p className="db-risk-title">Lenders</p>
          <ul>
            <li>A gap larger than the deposit and earnings is a loss; the reserve covers lost principal only up to {pct(s.drawCapBps)} of the loan, within its own limits.</li>
            <li>Interest is never covered by the reserve.</li>
            <li>A closing sale can wait while the price cannot be checked, so repayment can be late.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

/* ---- Technical settings ------------------------------------------------- */

function TechSettings({ s }) {
  const t = s.tier;
  const items = [
    ["Minimum deposit", t ? pct(t.minDepositBps) : "—"],
    ["Assumed volatility", t ? pct(t.assumedVolBps) : "—"],
    ["Longest loan", t ? days(t.maxTermSeconds) : "—"],
    ["Most of a loan that can be invested", t ? pct(t.maxExposureBps) : "—"],
    ["Protection fee", t ? `${pct(t.premiumBps)} a year, for the term plus the insured window` : "—"],
    ["Insured window after the end date", s.insuredWindow !== undefined ? days(s.insuredWindow) : "—"],
    ["Average price window", s.twapWindow !== undefined ? minutes(s.twapWindow) : "—"],
    ["Sale tolerance", s.twapToleranceBps !== undefined ? pct(s.twapToleranceBps) : "—"],
    ["Grace period to close", s.graceSeconds !== undefined ? days(s.graceSeconds) : "—"],
    ["Closing reward", s.bountyRatePerHourBps !== undefined ? `${pct(s.bountyRatePerHourBps)} an hour, up to ${pct(s.bountyCapBps)}` : "—"],
    ["Reserve payout cap", s.drawCapBps !== undefined ? `${pct(s.drawCapBps)} of a loan; ${pct(s.maxDrawShareBps)} of the reserve` : "—"],
  ];
  const contracts = [
    ["Loan factory", CARRY.vaultFactory],
    ["Asset registry", CARRY.assetRegistry],
    ["Protection reserve", CARRY.insurancePool],
    ["Identity registry", CARRY.kycRegistry],
    ["Operator (Safe)", CARRY.operatorSafe],
    ["Approved pool (0.01%)", CARRY.pool],
    [`${CARRY_LOAN.symbol}`, CARRY_LOAN.address],
    [`${CARRY_HELD.symbol}`, CARRY_HELD.address],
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
            <a className="db-config-value mono pp-addr" href={carryAddressLink(address)} target="_blank" rel="noreferrer">
              {address.slice(0, 8)}…{address.slice(-6)}
            </a>
          </div>
        ))}
      </div>
    </>
  );
}
