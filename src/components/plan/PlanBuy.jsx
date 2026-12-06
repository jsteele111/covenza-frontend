import { useEffect, useMemo, useState } from "react";
import { useAccount, useReadContracts } from "wagmi";
import { parseUnits, formatUnits } from "viem";
import { IconChevronDown, IconCheck, IconX } from "@tabler/icons-react";
import {
  PLAN, PLAN_CASH, PLAN_CHAIN_ID, PLAN_FACTORY_ABI, PLAN_LENS_ABI, PLAN_VAULT_ABI,
  PLAN_TEST_TOKEN_ABI, PLAN_PRICE_ROUTER_ABI, planAsset, etherscanAddress,
} from "../../config/purchasePlan.js";
import {
  usePlanOverview, usePlanNow, usePlanWallet, usePlansFor, planStanding, instalmentSchedule,
} from "../../hooks/usePurchasePlan.js";
import { usePlanTx } from "../../hooks/usePlanTx.js";
import { InfoTip } from "../InfoTip.jsx";
import { PlanBadge, fmtCash, fmtAsset, pct, duration, when } from "./planFormat.jsx";
import { TestWallet, IdentityLine, Field, TxNote } from "./planUi.jsx";
import "../../lend.css";
import "../../plan.css";

const chainId = PLAN_CHAIN_ID;
const BPS = 10000n;
const QUOTE_PRICE = 2_000n * 10n ** BigInt(PLAN_CASH.decimals);
const POOL = { target: "0x0000000000000000000000000000000000000000", data: "0x" };
// Interest on a pay-off runs by the second until the payment lands, so the
// approval carries a little extra (0.10 tUSDC). Only this plan can draw on it,
// and only when the buyer pays.
const PAYOFF_MARGIN = 100_000n;

/**
 * Purchase Plan: Buy (December 2026, Sepolia).
 *
 * In the order a buyer works: the test wallet, the identity line, then
 * start a plan in three steps (choose an offer, choose how much to buy,
 * check exactly what is paid today and when each instalment falls due), and
 * then each plan as a card, with what can be done on it: pay the next
 * instalment, pay off early, collect anything held.
 *
 * Every figure before starting comes from the lens's quoteStart, which runs
 * the factory's own checks, so the page says why a plan can't start before
 * the wallet is asked to sign anything.
 */
export function PlanBuy() {
  const { address } = useAccount();
  const o = usePlanOverview(QUOTE_PRICE);
  const wallet = usePlanWallet(address, o.buyerClaims, o.lenderClaims);
  const mine = usePlansFor(address, "buyer");
  const now = usePlanNow();
  const tx = usePlanTx(() => { o.refetch(); wallet.refetch(); mine.refetch(); });

  return (
    <div className="ld pp">
      <header className="ld-head">
        <p className="ld-kicker">Purchase Plan · Buy</p>
        <h1 className="ld-title">Buy with a Purchase Plan</h1>
        <p className="ld-sub">
          Pay a down payment today and the rest in instalments. The asset is bought straight away and held
          for you in the plan's own vault, then delivered to your wallet when the plan is paid off.
        </p>
        <PlanBadge />
      </header>

      <TestWallet address={address} wallet={wallet} feedUpdatedAt={o.feedUpdatedAt} tx={tx} />

      <IdentityLine eligible={wallet.buyerEligible} claims={o.buyerClaims} role="buyer" />

      <StartPlan o={o} wallet={wallet} address={address} now={now} tx={tx} />

      <YourPlans mine={mine} wallet={wallet} now={now} tx={tx} />

      <BuyerRisks t={o.terms} />
    </div>
  );
}

function SectionHead({ kicker, title, children }) {
  return (
    <div className="ld-section-head">
      <div>
        <p className="ld-section-kicker">{kicker}</p>
        <h2 className="ld-section-title">{title}</h2>
      </div>
      {children}
    </div>
  );
}

function cashInput(text) {
  const clean = String(text).replace(/,/g, "").trim();
  if (!/^\d+(\.\d{0,6})?$/.test(clean)) return undefined;
  try { return parseUnits(clean, PLAN_CASH.decimals); } catch { return undefined; }
}

const cashText = (v) => (v === undefined ? "" : String(Number(formatUnits(v, PLAN_CASH.decimals))));

/* ---- Start a plan ------------------------------------------------------- */

function StartPlan({ o, wallet, address, now, tx }) {
  const t = o.terms;
  const me = (address || "").toLowerCase();
  const offers = useMemo(
    () => [...o.liveOffers].sort((a, b) => Number(a.offer.aprBps) - Number(b.offer.aprBps)),
    [o.liveOffers]
  );
  const [chosenId, setChosenId] = useState(null);
  const chosen = offers.find((x) => String(x.id) === chosenId && x.offer.lender.toLowerCase() !== me)
    || offers.find((x) => x.offer.lender.toLowerCase() !== me);

  // The purchase prices this offer allows: its smallest and largest loan (and
  // what it has left), grossed up by the down payment, within the largest plan.
  const d = t ? BigInt(t.asset.downPaymentBps) : undefined;
  const range = chosen && t ? (() => {
    const cap = chosen.room < chosen.offer.maxLoan ? chosen.room : chosen.offer.maxLoan;
    const lo = (chosen.offer.minLoan * BPS + (BPS - d) - 1n) / (BPS - d) + 1n;
    let hi = (cap * BPS) / (BPS - d);
    if (hi > t.asset.maxPlanValue) hi = t.asset.maxPlanValue;
    return { lo, hi };
  })() : undefined;

  const [priceText, setPriceText] = useState("");
  useEffect(() => {
    if (!range) return;
    const want = QUOTE_PRICE < range.lo ? range.lo : QUOTE_PRICE > range.hi ? range.hi : QUOTE_PRICE;
    setPriceText(cashText(want - (want % 1_000_000n)));   // whole tUSDC
  }, [chosen?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  const price = cashInput(priceText);
  const asset = chosen ? planAsset(chosen.offer.asset) : o.asset;

  const { data: q } = useReadContracts({
    contracts: chosen && price ? [
      { chainId, address: PLAN.planLens, abi: PLAN_LENS_ABI, functionName: "quoteStart", args: [PLAN.planFactory, chosen.id, price] },
      { chainId, address: PLAN.priceRouter, abi: PLAN_PRICE_ROUTER_ABI, functionName: "quote", args: [PLAN_CASH.address, asset.address, price] },
      { chainId, address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "allowance", args: [chosen.offer.lender, PLAN.planFactory] },
      { chainId, address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "balanceOf", args: [chosen.offer.lender] },
    ] : [],
    query: { enabled: Boolean(chosen && price), refetchInterval: 20000 },
  });
  const ok = (i) => q?.[i]?.status === "success" ? q[i].result : undefined;
  const quote = ok(0);
  const ref = ok(1);
  const lenderAllowance = ok(2);
  const lenderCash = ok(3);

  const refOut = ref && ref[0] ? ref[1] : undefined;
  const minOut = refOut !== undefined && o.maxEntryImpactBps !== undefined
    ? (refOut * (BPS - o.maxEntryImpactBps)) / BPS
    : undefined;
  const schedule = quote && t && chosen
    ? instalmentSchedule(quote.loan, Number(chosen.offer.aprBps), Number(t.instalmentCount), Number(t.instalmentInterval))
    : [];
  const interest = schedule.reduce((s, i) => s + i.interest, 0n);

  const lenderCanFund = quote && lenderAllowance !== undefined && lenderCash !== undefined
    ? lenderAllowance >= quote.loan && lenderCash >= quote.loan
    : undefined;

  const checks = quote ? [
    { ok: quote.listed, text: `${asset.symbol} is listed` },
    { ok: quote.offerFits, text: "The offer is open and has room for this loan" },
    { ok: quote.withinLargestPlan, text: `Within the largest plan (${t ? fmtCash(t.asset.maxPlanValue, 0) : "—"})` },
    { ok: quote.withinAssetCap, text: `Within the limit on open ${asset.symbol} plans` },
    { ok: quote.reserveCovers, text: "The protection reserve covers it" },
    { ok: lenderCanFund, text: "The lender's wallet holds and has approved the loan" },
    { ok: refOut !== undefined, text: "The price can be read now" },
    { ok: wallet.buyerEligible, text: "Your wallet has passed the identity check" },
  ] : [];
  const allOk = checks.length > 0 && checks.every((c) => c.ok === true);
  const short = quote && wallet.cash !== undefined && wallet.cash < quote.buyerPays;
  const needsApproval = quote && wallet.allowance !== undefined && wallet.allowance < quote.buyerPays;

  // The button says what it will do, or why it can't yet, in the order the
  // buyer can fix it (December 2026: a short balance used to leave it off
  // with no word on the button itself).
  const firstFail = checks.find((c) => c.ok !== true);
  const startLabel =
    tx.busy === "approveStart" ? "Approving…"
    : tx.busy === "start" ? "Starting the plan…"
    : !price ? "Enter a purchase price"
    : !quote ? "Checking…"
    : wallet.buyerEligible === false ? "Identity check needed first"
    : refOut === undefined ? "Refresh test prices first"
    : short ? "Get test tokens first"
    : firstFail ? (firstFail.ok === undefined ? "Checking…" : "Can't start: see the checks above")
    : needsApproval ? "Approve, then start the plan"
    : "Start the plan";

  async function start() {
    if (needsApproval) {
      const okA = await tx.run("approveStart", {
        address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "approve", args: [PLAN.planFactory, quote.buyerPays],
      });
      if (!okA) return;
    }
    await tx.run("start", {
      address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "startPlan",
      args: [chosen.id, price, POOL, minOut],
    });
  }

  if (offers.length === 0 || !chosen) {
    return (
      <section className="ld-section" aria-labelledby="pp-start">
        <SectionHead kicker="Step by step" title={<span id="pp-start">Start a plan</span>} />
        <div className="ld-card">
          <p className="ld-subtitle" style={{ marginBottom: 6 }}>No offers open right now</p>
          <p className="ld-hint" style={{ margin: 0 }}>
            {offers.length > 0
              ? "The only open offers are your own; a buyer can't take their own offer. Use another wallet to buy."
              : "A lender needs to post an offer first. In the demo you can post one yourself on the Lend page, from a different wallet."}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="ld-section" aria-labelledby="pp-start">
      <SectionHead kicker="Step by step" title={<span id="pp-start">Start a plan</span>} />
      <div className="ld-offer-grid">
        <div className="ld-steps">
          <div className="ld-step">
            <p className="ld-step-title"><span className="ld-step-n">1</span> Choose an offer</p>
            <div className="pp-offer-list" role="radiogroup" aria-label="Lending offers">
              {offers.map((x) => {
                const own = x.offer.lender.toLowerCase() === me;
                const sel = chosen && x.id === chosen.id;
                const a = planAsset(x.offer.asset);
                return (
                  <button
                    key={String(x.id)}
                    type="button"
                    role="radio"
                    aria-checked={sel}
                    disabled={own}
                    className={`pp-offer${sel ? " active" : ""}`}
                    onClick={() => setChosenId(String(x.id))}
                  >
                    <span className="pp-offer-rate">{pct(x.offer.aprBps)} a year</span>
                    <span className="pp-offer-sub">
                      {a?.symbol} · loans {fmtCash(x.offer.minLoan, 0)} to {fmtCash(x.offer.maxLoan, 0)} ·{" "}
                      {fmtCash(x.room, 0)} available · open until {when(x.offer.expiry)}
                    </span>
                    {own && <span className="pp-offer-sub">Your own offer: a buyer can't take it</span>}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="ld-step">
            <p className="ld-step-title"><span className="ld-step-n">2</span> How much {asset.symbol} to buy</p>
            <div className="ld-row3">
              <Field
                label={`Purchase price (${PLAN_CASH.symbol})`}
                hint={range ? `This offer allows about ${fmtCash(range.lo, 0)} to ${fmtCash(range.hi, 0)}` : ""}
                bad={quote && !quote.offerFits}
              >
                <input className="input" inputMode="decimal" value={priceText} onChange={(e) => setPriceText(e.target.value)} />
              </Field>
            </div>
            <p className="ld-hint">
              {refOut !== undefined
                ? <>At today's reference price that buys about <strong>{fmtAsset(refOut, asset)}</strong>. The purchase is refused if it would give less than <strong>{fmtAsset(minOut, asset)}</strong>.</>
                : "The price can't be read right now. Refresh the test prices above."}
            </p>
          </div>

          <div className="ld-step">
            <p className="ld-step-title"><span className="ld-step-n">3</span> Your instalments</p>
            {schedule.length === 0 ? (
              <p className="ld-hint" style={{ margin: 0 }}>Enter a purchase price to see the schedule.</p>
            ) : (
              <>
                <table className="pp-table">
                  <thead>
                    <tr>
                      <th scope="col">Instalment</th>
                      <th scope="col">Due</th>
                      <th scope="col" className="num">Loan repaid</th>
                      <th scope="col" className="num">Interest</th>
                      <th scope="col" className="num">You pay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedule.map((i) => (
                      <tr key={i.number}>
                        <td>{i.number}</td>
                        <td>{duration(i.afterSeconds)} after you start</td>
                        <td className="num">{fmtCash(i.principal)}</td>
                        <td className="num">{fmtCash(i.interest)}</td>
                        <td className="num strong">{fmtCash(i.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="ld-hint">
                  Miss one and you have {t ? duration(Number(t.plan.gracePeriod)) : "a grace period"} to pay it, with a late
                  fee of {t ? fmtCash(t.plan.lateFee, 0) : "—"}. After that the plan can be sold. You can pay the whole plan
                  off early at any time, and only pay interest to that day.
                </p>
              </>
            )}
          </div>
        </div>

        <aside className="ld-summary" aria-label="Your plan">
          <p className="ld-summary-kicker">Your plan</p>
          <p className="ld-summary-headline">{price ? `${fmtCash(price, 0)} of ${asset.symbol}` : "—"}</p>
          <p className="ld-summary-sub">at {pct(chosen.offer.aprBps)} a year, from offer #{String(chosen.id)}</p>

          <div className="ld-summary-block">
            <p className="ld-summary-label">You pay today</p>
            <div className="ld-sumline"><span>Down payment ({t ? pct(t.asset.downPaymentBps) : "—"})</span><span className="mono">{fmtCash(quote?.downPayment)}</span></div>
            <div className="ld-sumline">
              <span>Protection fee ({t ? pct(t.asset.protectionFeeBps) : "—"})</span>
              <span className="mono">{fmtCash(quote?.protectionFee)}</span>
            </div>
            <div className="ld-sumline"><span>In all</span><span className="em">{fmtCash(quote?.buyerPays)}</span></div>
            <div className="ld-sumline"><span>Your wallet holds</span><span className={short ? "warn" : "mono"}>{fmtCash(wallet.cash)}</span></div>
          </div>

          <div className="ld-summary-block">
            <p className="ld-summary-label">Then</p>
            <div className="ld-sumline"><span>The lender lends</span><span className="mono">{fmtCash(quote?.loan)}</span></div>
            <div className="ld-sumline"><span>Interest over the plan</span><span className="mono">{schedule.length ? fmtCash(interest) : "—"}</span></div>
            <div className="ld-sumline"><span>{t ? Number(t.instalmentCount) : "—"} instalments, the first in</span><span className="mono">{t ? duration(Number(t.instalmentInterval)) : "—"}</span></div>
          </div>

          {checks.length > 0 && (
            <div className="ld-summary-block">
              <p className="ld-summary-label">
                Checks{" "}
                <InfoTip label="The checks">
                  The same checks the contracts make when a plan starts, read now. If any fails, the plan can't
                  start, so the button stays off.
                </InfoTip>
              </p>
              <ul className="pp-checks">
                {checks.map((c) => (
                  <li key={c.text} className={c.ok ? "ok" : c.ok === false ? "bad" : ""}>
                    {c.ok ? <IconCheck size={15} aria-hidden="true" /> : <IconX size={15} aria-hidden="true" />}
                    {c.text}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {short && (
            <p className="ld-hint bad" style={{ margin: 0 }}>
              Your wallet holds less than today's payment. Use "Get test tokens" above.
            </p>
          )}

          <button type="button" className="btn btn-primary" disabled={!allOk || short || minOut === undefined || Boolean(tx.busy)} onClick={start}>
            {startLabel}
          </button>
          {needsApproval && allOk && (
            <p className="ld-hint" style={{ margin: "-6px 0 0" }}>
              Two wallet confirmations: approving today's {fmtCash(quote?.buyerPays)}, then starting the plan.
            </p>
          )}
          <TxNote tx={tx} keys={["approveStart", "start"]} />
        </aside>
      </div>
    </section>
  );
}

/* ---- Your plans --------------------------------------------------------- */

/**
 * December 2026: plans are numbered in the order they started (Plan 1 is the
 * first), with the price and start date on the card's own line, and closed
 * plans fold away under their own heading. A buyer with several plans once
 * paid the wrong one: the cards showed only an address, side by side.
 */
function YourPlans({ mine, wallet, now, tx }) {
  const count = mine.plans.length;
  const numbered = mine.plans.map((p, i) => ({ ...p, number: count - i }));   // newest first
  const open = numbered.filter((p) => p.view && Number(p.view.state) === 1);
  const closed = numbered.filter((p) => p.view && Number(p.view.state) !== 1);
  return (
    <section className="ld-section" aria-labelledby="pp-mine">
      <SectionHead kicker="Yours" title={<span id="pp-mine">Your plans</span>} />
      {count === 0 ? (
        <p className="ld-hint">{mine.isLoading ? "Loading…" : "None yet. A plan you start appears here."}</p>
      ) : (
        <>
          <p className="ld-subtitle">Open plans ({open.length})</p>
          {open.length === 0 ? (
            <p className="ld-hint" style={{ margin: 0 }}>None open right now.</p>
          ) : (
            <div className="ld-loans">
              {open.map((p) => <BuyerPlan key={p.vault} p={p} wallet={wallet} now={now} tx={tx} />)}
            </div>
          )}
          {closed.length > 0 && (
            <details className="ld-direct">
              <summary>
                <span className="ld-direct-title">Closed plans ({closed.length})</span>
                <span className="ld-direct-sub">Paid off, or sold after a missed payment</span>
              </summary>
              <div className="ld-direct-body">
                <div className="ld-loans">
                  {closed.map((p) => <BuyerPlan key={p.vault} p={p} wallet={wallet} now={now} tx={tx} />)}
                </div>
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function BuyerPlan({ p, wallet, now, tx }) {
  const [confirm, setConfirm] = useState(null);   // "instalment" | "payOff" | null
  const v = p.view;
  if (!v) return null;
  const st = planStanding(v, now);
  const a = planAsset(v.asset);
  const active = Number(v.state) === 1;
  const key = (k) => `${k}:${p.vault}`;
  const c = p.claimable;
  const late = active && now > Number(v.nextDue);
  const title = `Plan ${p.number}`;

  // Each payment approves this plan for exactly what it will draw (a pay-off
  // carries a small margin for interest that runs by the second), then pays.
  async function pay(kind) {
    const amount = kind === "payOff" ? v.payOffTotal + PAYOFF_MARGIN : v.nextTotal;
    const okA = await tx.run(key(kind), {
      address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "approve", args: [p.vault, amount],
    });
    if (!okA) return;
    await tx.run(key(kind), {
      address: p.vault, abi: PLAN_VAULT_ABI, functionName: kind === "payOff" ? "payOff" : "payInstalment",
    });
    setConfirm(null);
  }

  const cannotPay = (amount) => wallet.cash !== undefined && wallet.cash < amount;

  return (
    <details className={`ld-loan pp-plan status-${st.tone}`} open={active || undefined}>
      <summary className="ld-loan-row">
        <span data-label="Plan" className="pp-plan-name">
          <strong>{title}</strong>
          <span>{fmtCash(v.purchasePrice, 0)} of {a?.symbol} · started {when(v.startedAt)}</span>
        </span>
        <span data-label="Held for you">{active ? fmtAsset(v.assetHeld, a) : "—"}</span>
        <span data-label="Paid">{Number(v.instalmentsPaid)} of {Number(v.instalmentCount)} instalments</span>
        <span data-label="Still owed">{active ? fmtCash(v.balance) : "—"}</span>
        <span data-label="Status"><span className={`ld-chip ${st.tone}`}>{st.label}</span></span>
        <IconChevronDown className="ld-loan-chev" size={18} aria-hidden="true" />
      </summary>
      <div className="ld-loan-body">
        <dl className="pp-facts">
          <div><dt>Plan address</dt><dd><a className="pp-txlink mono" href={etherscanAddress(p.vault)} target="_blank" rel="noreferrer">{p.vault.slice(0, 6)}…{p.vault.slice(-4)}</a></dd></div>
          <div><dt>Purchase price</dt><dd>{fmtCash(v.purchasePrice)}</dd></div>
          <div><dt>Rate</dt><dd>{pct(v.aprBps)} a year</dd></div>
          <div><dt>Started</dt><dd>{when(v.startedAt)}</dd></div>
          <div><dt>Interest and fees paid</dt><dd>{fmtCash(v.interestPaid + v.lateFeesPaid)}</dd></div>
          {active && (
            <>
              <div><dt>Held for you</dt><dd>{fmtAsset(v.assetHeld, a)}{v.priced ? `, worth ${fmtCash(v.holdingValue, 0)} now` : ""}</dd></div>
              <div><dt>Instalment {Number(v.nextNumber)} due</dt><dd>{when(v.nextDue)}</dd></div>
              <div><dt>It costs</dt><dd>{fmtCash(v.nextTotal)}{v.nextLateFee > 0n ? ` (includes the ${fmtCash(v.nextLateFee, 0)} late fee)` : ""}</dd></div>
              <div><dt>To pay off everything now</dt><dd>{fmtCash(v.payOffTotal)}</dd></div>
            </>
          )}
          {Number(v.state) === 3 && p.sale && (
            <>
              <div><dt>Sold for</dt><dd>{fmtCash(p.sale.soldFor)}</dd></div>
              <div><dt>Paid to the lender</dt><dd>{fmtCash(p.sale.lenderFromSale)}</dd></div>
              <div><dt>Seller's reward</dt><dd>{fmtCash(p.sale.bounty)}</dd></div>
              <div><dt>Returned to you</dt><dd>{fmtCash(p.sale.buyerReceived)}</dd></div>
            </>
          )}
        </dl>

        {active && v.inDefault && (
          <p className="pp-warn bad">
            <strong>Instalment {Number(v.nextNumber)} is overdue and the grace period has ended.</strong> The plan can be sold
            at any moment. Until it is, you can still pay the instalment (with the late fee) or pay off, and keep it.
          </p>
        )}
        {active && late && !v.inDefault && (
          <p className="pp-warn">
            <strong>Instalment {Number(v.nextNumber)} is late.</strong> Pay by {when(v.nextGraceEnd)} to keep the plan; the
            late fee is included in the amount below.
          </p>
        )}
        {Number(v.state) === 2 && (
          <p className="pp-warn ok"><strong>Paid off.</strong> The {a?.symbol} was delivered to your wallet.</p>
        )}

        {active && confirm && (
          <div className="pp-confirm">
            <p>
              {confirm === "payOff"
                ? <>Pay off <strong>{title}</strong> ({fmtCash(v.purchasePrice, 0)} of {a?.symbol}, started {when(v.startedAt)}) in full: about <strong>{fmtCash(v.payOffTotal)}</strong>. The {fmtAsset(v.assetHeld, a)} is then delivered to your wallet and the plan closes. It can't be undone.</>
                : <>Pay instalment {Number(v.nextNumber)} of <strong>{title}</strong> ({fmtCash(v.purchasePrice, 0)} of {a?.symbol}, started {when(v.startedAt)}): <strong>{fmtCash(v.nextTotal)}</strong>, straight to the lender.</>}
              {" "}Two wallet confirmations: the approval, then the payment.
            </p>
            <div className="pp-confirm-btns">
              <button type="button" className="btn btn-primary btn-auto" disabled={Boolean(tx.busy)} onClick={() => pay(confirm)}>
                {tx.busy === key(confirm) ? "Paying…" : confirm === "payOff" ? `Confirm: pay off ${title}` : `Confirm: pay ${title}`}
              </button>
              <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy)} onClick={() => setConfirm(null)}>Cancel</button>
            </div>
          </div>
        )}

        {active && !confirm && (
          <div className="pp-confirm-btns">
            <button type="button" className="btn btn-primary btn-auto" disabled={Boolean(tx.busy) || cannotPay(v.nextTotal)} onClick={() => setConfirm("instalment")}>
              {`Pay instalment ${Number(v.nextNumber)}: ${fmtCash(v.nextTotal)}…`}
            </button>
            <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy) || cannotPay(v.payOffTotal + PAYOFF_MARGIN)} onClick={() => setConfirm("payOff")}>
              {`Pay off now: ${fmtCash(v.payOffTotal)}…`}
            </button>
            <InfoTip label="How paying works">
              Each payment takes two wallet confirmations: approving this plan to take exactly that amount, then
              paying. Only your wallet can pay. A pay-off approves 0.10 {PLAN_CASH.symbol} extra, because interest runs
              by the second until the payment lands; only this plan can draw on it, and only when you pay.
              {cannotPay(v.nextTotal) ? " Your wallet holds less than the next instalment: use Get test tokens above." : ""}
            </InfoTip>
          </div>
        )}

        {(v.heldForIdentity > 0n || (c && (c.inCash > 0n || c.inAsset > 0n))) && (
          <div className="pp-act">
            <p className="pp-act-text"><strong>Money is waiting for you on this plan.</strong></p>
            <div className="pp-confirm-btns">
              {v.heldForIdentity > 0n && (
                <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy)}
                  onClick={() => tx.run(key("held"), { address: p.vault, abi: PLAN_VAULT_ABI, functionName: "claimHeldSurplus" })}>
                  Collect {fmtCash(v.heldForIdentity)} (needs a current identity check)
                </button>
              )}
              {c?.inCash > 0n && (
                <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy)}
                  onClick={() => tx.run(key("claim"), { address: p.vault, abi: PLAN_VAULT_ABI, functionName: "claim", args: [v.loanAsset] })}>
                  Collect {fmtCash(c.inCash)}
                </button>
              )}
              {c?.inAsset > 0n && (
                <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy)}
                  onClick={() => tx.run(key("claimAsset"), { address: p.vault, abi: PLAN_VAULT_ABI, functionName: "claim", args: [v.asset] })}>
                  Collect {fmtAsset(c.inAsset, a)}
                </button>
              )}
            </div>
          </div>
        )}

        <TxNote tx={tx} keys={[key("instalment"), key("payOff"), key("held"), key("claim"), key("claimAsset")]} />
      </div>
    </details>
  );
}

/* ---- What you risk ------------------------------------------------------ */

function BuyerRisks({ t }) {
  return (
    <section className="ld-risk" aria-labelledby="pp-brisk">
      <p className="ld-subtitle" id="pp-brisk">What you risk as a buyer</p>
      <ul>
        <li>If you miss a payment and the grace period ends, the plan can be sold. If the price has fallen, you can lose your down payment and the instalments already paid. You never owe more than that.</li>
        <li>You can't sell the asset during the plan, so you can't cut a loss part way through.</li>
        <li>The protection fee and interest are paid whatever the price does; a late payment adds a flat fee of {t ? fmtCash(t.plan.lateFee, 0) : "a set amount"}.</li>
      </ul>
      <p className="ld-hint" style={{ marginBottom: 0 }}>
        Test tokens on Sepolia, of no value. The Purchase Plan contracts are in build and have not been audited.
      </p>
    </section>
  );
}
