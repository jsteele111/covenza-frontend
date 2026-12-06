import { useState } from "react";
import { useAccount } from "wagmi";
import { parseUnits } from "viem";
import { IconChevronDown } from "@tabler/icons-react";
import {
  PLAN, PLAN_CASH, PLAN_FACTORY_ABI, PLAN_VAULT_ABI, PLAN_TEST_TOKEN_ABI, planAsset,
} from "../../config/purchasePlan.js";
import { usePlanOverview, usePlanNow, usePlanWallet, usePlansFor, planStanding } from "../../hooks/usePurchasePlan.js";
import { usePlanTx } from "../../hooks/usePlanTx.js";
import { InfoTip } from "../InfoTip.jsx";
import { PlanBadge, fmtCash, fmtAsset, pct, when } from "./planFormat.jsx";
import { TestWallet, IdentityLine, Field, TxNote } from "./planUi.jsx";
import "../../lend.css";
import "../../plan.css";

const QUOTE_PRICE = 2_000n * 10n ** BigInt(PLAN_CASH.decimals);
const POOL = { target: "0x0000000000000000000000000000000000000000", data: "0x" };
const VALIDITY = [
  { label: "1 day", seconds: 86400 },
  { label: "3 days", seconds: 3 * 86400 },
  { label: "7 days", seconds: 7 * 86400 },
  { label: "30 days", seconds: 30 * 86400 },
];

/**
 * Purchase Plan: Lend (December 2026, Sepolia).
 *
 * In the order a lender works: the test wallet, the identity line, make an
 * offer (rate, loan sizes and total, how long it is open, re-lending), the
 * offers already posted, then each plan funded, with what can be done on it:
 * sell a plan in default, take payment in the asset once that opens, and
 * collect anything a token refused to deliver earlier.
 *
 * The lender's money stays in the lender's wallet until a plan starts; the
 * factory draws each loan under the approval given here. So the approval
 * asked for covers this offer plus whatever the lender's other live offers
 * could still lend.
 */
export function PlanLend() {
  const { address } = useAccount();
  const o = usePlanOverview(QUOTE_PRICE);
  const wallet = usePlanWallet(address, o.buyerClaims, o.lenderClaims);
  const book = usePlansFor(address, "lender");
  const now = usePlanNow();
  const tx = usePlanTx(() => { o.refetch(); wallet.refetch(); book.refetch(); });

  const myOffers = (o.offers || []).filter((x) => x.offer.lender.toLowerCase() === (address || "").toLowerCase()).reverse();
  const liveRoom = myOffers.filter((x) => x.live).reduce((s, x) => s + x.room, 0n);

  return (
    <div className="ld pp">
      <header className="ld-head">
        <p className="ld-kicker">Purchase Plan · Lend</p>
        <h1 className="ld-title">Lend to buyers</h1>
        <p className="ld-sub">
          Post an offer at your own rate. Your money stays in your wallet until a buyer starts a plan, and
          each instalment is paid straight back to you.
        </p>
        <PlanBadge />
      </header>

      <TestWallet address={address} wallet={wallet} feedUpdatedAt={o.feedUpdatedAt} tx={tx} />

      <IdentityLine eligible={wallet.lenderEligible} claims={o.lenderClaims} role="lender" />

      <MakeOffer o={o} wallet={wallet} liveRoom={liveRoom} tx={tx} />

      <YourOffers offers={myOffers} wallet={wallet} liveRoom={liveRoom} now={now} tx={tx} />

      <FundedPlans book={book} now={now} tx={tx} />

      <LenderRisks t={o.terms} />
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

/** Reads a typed amount of the loan currency, or undefined if it isn't one. */
function cashInput(text) {
  const clean = String(text).replace(/,/g, "").trim();
  if (!/^\d+(\.\d{0,6})?$/.test(clean)) return undefined;
  try { return parseUnits(clean, PLAN_CASH.decimals); } catch { return undefined; }
}

/* ---- Make an offer ------------------------------------------------------ */

function MakeOffer({ o, wallet, liveRoom, tx }) {
  const asset = o.asset;
  const t = o.terms;
  const [rate, setRate] = useState("12");
  const [minLoan, setMinLoan] = useState("100");
  const [maxLoan, setMaxLoan] = useState("1500");
  const [total, setTotal] = useState("3000");
  const [validFor, setValidFor] = useState(VALIDITY[2].seconds);
  const [relend, setRelend] = useState(false);

  const rateNum = Number(rate);
  const aprBps = Number.isFinite(rateNum) ? Math.round(rateNum * 100) : NaN;
  const min = cashInput(minLoan);
  const max = cashInput(maxLoan);
  const tot = cashInput(total);
  const maxApr = o.maxAprBps !== undefined ? Number(o.maxAprBps) : undefined;

  // The largest loan any plan can carry: the largest plan less its down payment.
  const largestPlanLoan = t ? t.asset.maxPlanValue - (t.asset.maxPlanValue * BigInt(t.asset.downPaymentBps)) / 10000n : undefined;

  const problems = {
    rate: !(aprBps > 0) ? "Set a rate above 0%." : maxApr !== undefined && aprBps > maxApr ? `The highest rate allowed is ${pct(maxApr)} a year.` : null,
    min: min === undefined || min === 0n ? "Set the smallest loan." : null,
    max: max === undefined ? "Set the largest loan." : min !== undefined && max < min ? "Must be at least the smallest loan." : null,
    total: tot === undefined ? "Set the total." : max !== undefined && tot < max ? "Must be at least the largest loan." : null,
  };
  const valid = !Object.values(problems).some(Boolean);

  // What the factory must be able to draw: this offer's total plus what your
  // other live offers could still lend.
  const needed = valid ? tot + liveRoom : undefined;
  const needsApproval = valid && wallet.allowance !== undefined && wallet.allowance < needed;
  const short = valid && wallet.cash !== undefined && wallet.cash < needed;

  // What a buyer of the smallest and largest loan would pay for the asset.
  const priceFor = (loan) => (t && loan !== undefined ? (loan * 10000n) / BigInt(10000 - Number(t.asset.downPaymentBps)) : undefined);

  async function submit() {
    if (needsApproval) {
      const ok = await tx.run("approve", {
        address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "approve", args: [PLAN.planFactory, needed],
      });
      if (!ok) return;
    }
    await tx.run("post", {
      address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "postOffer",
      args: [asset.address, BigInt(aprBps), min, max, tot, BigInt(validFor), relend],
    });
  }

  return (
    <section className="ld-section" aria-labelledby="pp-make">
      <SectionHead kicker="Step by step" title={<span id="pp-make">Make an offer</span>} />
      <div className="ld-offer-grid">
        <div className="ld-steps">
          <div className="ld-step">
            <p className="ld-step-title"><span className="ld-step-n">1</span> What buyers can buy with it</p>
            <div className="ld-seg" role="group" aria-label="Asset">
              <button type="button" className="ld-seg-btn active" aria-pressed="true">{asset.symbol}</button>
            </div>
            <p className="ld-hint">
              One asset per offer. {asset.symbol} is the only asset listed on this test deployment.
            </p>
          </div>

          <div className="ld-step">
            <p className="ld-step-title"><span className="ld-step-n">2</span> Your rate</p>
            <div className="ld-row3">
              <Field
                label="% a year"
                info={
                  <InfoTip label="The rate">
                    Fixed for the life of every plan started from this offer. Each instalment carries a
                    full period's interest on what is still owed. Offers can't be edited, only cancelled,
                    so the rate a buyer sees is the rate they get.
                  </InfoTip>
                }
                hint={problems.rate || (maxApr !== undefined ? `Up to ${pct(maxApr)} a year` : "")}
                bad={Boolean(problems.rate)}
              >
                <input className="input" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
              </Field>
            </div>
          </div>

          <div className="ld-step">
            <p className="ld-step-title"><span className="ld-step-n">3</span> How much</p>
            <div className="ld-row3">
              <Field label={`Smallest loan (${PLAN_CASH.symbol})`} hint={problems.min} bad={Boolean(problems.min)}>
                <input className="input" inputMode="decimal" value={minLoan} onChange={(e) => setMinLoan(e.target.value)} />
              </Field>
              <Field label={`Largest loan (${PLAN_CASH.symbol})`} hint={problems.max} bad={Boolean(problems.max)}>
                <input className="input" inputMode="decimal" value={maxLoan} onChange={(e) => setMaxLoan(e.target.value)} />
              </Field>
              <Field
                label={`Total (${PLAN_CASH.symbol})`}
                info={
                  <InfoTip label="The total">
                    Without re-lending, the most this offer will ever lend. With re-lending, the most it has
                    out at once: as buyers repay, that room opens up for the next plan.
                  </InfoTip>
                }
                hint={problems.total}
                bad={Boolean(problems.total)}
              >
                <input className="input" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
              </Field>
            </div>
            <p className="ld-hint">
              The loan is {t ? pct(10000 - Number(t.asset.downPaymentBps)) : "—"} of the purchase price, so these
              loans suit purchases of about <strong>{fmtCash(priceFor(min), 0)}</strong> to{" "}
              <strong>{fmtCash(priceFor(max), 0)}</strong>.
              {largestPlanLoan !== undefined && max !== undefined && max > largestPlanLoan
                ? ` No plan's loan can exceed ${fmtCash(largestPlanLoan, 0)} (the largest plan less its down payment).`
                : ""}
            </p>
          </div>

          <div className="ld-step">
            <p className="ld-step-title"><span className="ld-step-n">4</span> How long it's open, and re-lending</p>
            <div className="ld-seg" role="group" aria-label="How long the offer is open">
              {VALIDITY.map((v) => (
                <button
                  key={v.seconds}
                  type="button"
                  className={`ld-seg-btn${validFor === v.seconds ? " active" : ""}`}
                  aria-pressed={validFor === v.seconds}
                  onClick={() => setValidFor(v.seconds)}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <p className="ld-hint">Offers last 30 days at most. Plans already started run to their end either way.</p>
            <label className="ld-check">
              <input type="checkbox" checked={relend} onChange={(e) => setRelend(e.target.checked)} />
              Re-lend repaid money to new buyers
              <InfoTip label="Re-lending">
                Off: once the total has been lent, the offer is used up. On: as buyers repay, the repaid loan
                frees room on this offer for the next plan, up to the total out at once. Either way the money
                is drawn from your wallet only when a plan starts.
              </InfoTip>
            </label>
          </div>
        </div>

        <aside className="ld-summary" aria-label="Your offer">
          <p className="ld-summary-kicker">Your offer</p>
          <p className="ld-summary-headline">{aprBps > 0 ? `${pct(aprBps)} a year` : "—"}</p>
          <p className="ld-summary-sub">
            {asset.symbol} plans · open {VALIDITY.find((v) => v.seconds === validFor)?.label}
            {relend ? " · re-lending on" : ""}
          </p>

          <div className="ld-summary-block">
            <p className="ld-summary-label">Loans</p>
            <div className="ld-sumline"><span>Each</span><span className="mono">{min !== undefined && max !== undefined ? `${fmtCash(min, 0)} to ${fmtCash(max, 0)}` : "—"}</span></div>
            <div className="ld-sumline"><span>In all</span><span className="mono">{fmtCash(tot, 0)}</span></div>
            <div className="ld-sumline"><span>Your wallet holds</span><span className={short ? "warn" : "mono"}>{fmtCash(wallet.cash, 0)}</span></div>
          </div>

          <div className="ld-summary-block">
            <p className="ld-summary-label">
              Approval for the factory{" "}
              <InfoTip label="Why an approval">
                Your money stays in your wallet. The approval lets the plan factory draw a loan from it at
                the moment a buyer starts a plan, and never more than you approve. It covers this offer plus
                what your other live offers could still lend ({fmtCash(liveRoom, 0)}).
              </InfoTip>
            </p>
            <div className="ld-sumline"><span>Approved now</span><span className="mono">{fmtCash(wallet.allowance, 0)}</span></div>
            <div className="ld-sumline"><span>Needed</span><span className={needsApproval ? "em" : "mono"}>{fmtCash(needed, 0)}</span></div>
          </div>

          {short && (
            <p className="ld-hint bad" style={{ margin: 0 }}>
              Your wallet holds less than the offer could lend. A plan can only start while your wallet holds
              its loan, so top up with "Get test tokens" above.
            </p>
          )}

          <button type="button" className="btn btn-primary" disabled={!valid || Boolean(tx.busy)} onClick={submit}>
            {tx.busy === "approve" ? "Approving…" : tx.busy === "post" ? "Posting…" : needsApproval ? "Approve, then post the offer" : "Post the offer"}
          </button>
          {needsApproval && (
            <p className="ld-hint" style={{ margin: "-6px 0 0" }}>Two wallet confirmations: the approval, then the offer.</p>
          )}
          <TxNote tx={tx} keys={["approve", "post"]} />
        </aside>
      </div>
    </section>
  );
}

/* ---- Your offers -------------------------------------------------------- */

function offerStatus(x, now) {
  if (x.offer.cancelled) return { tone: "wait", label: "Cancelled" };
  if (now > Number(x.offer.expiry)) return { tone: "wait", label: "Ended" };
  if (!x.live) return { tone: "wait", label: "Cancelled" };
  if (x.room === 0n) return { tone: "wait", label: "Fully lent" };
  if (!x.rateAllowed) return { tone: "act", label: "Rate above today's maximum" };
  return { tone: "ok", label: "Open" };
}

function YourOffers({ offers, wallet, liveRoom, now, tx }) {
  const anyLive = offers.some((x) => x.live);
  const underApproved = wallet.allowance !== undefined && liveRoom > 0n && wallet.allowance < liveRoom;
  return (
    <section className="ld-section" aria-labelledby="pp-offers">
      <SectionHead kicker="Posted" title={<span id="pp-offers">Your offers</span>}>
        {anyLive && (
          <button
            type="button"
            className="ld-cancel"
            disabled={Boolean(tx.busy)}
            onClick={() => tx.run("cancelAll", { address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "cancelAllOffers" })}
          >
            {tx.busy === "cancelAll" ? "Cancelling…" : "Cancel all"}
          </button>
        )}
      </SectionHead>
      <TxNote tx={tx} keys={["cancelAll", "cancel", "topup"]} />

      {underApproved && (
        <div className="pp-inline-warn">
          <span>
            Your approval ({fmtCash(wallet.allowance, 0)}) is below what your open offers could lend
            ({fmtCash(liveRoom, 0)}). A plan whose loan is above the approval can't start.
          </span>
          <button
            type="button"
            className="btn btn-auto"
            disabled={Boolean(tx.busy)}
            onClick={() => tx.run("topup", {
              address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "approve", args: [PLAN.planFactory, liveRoom],
            })}
          >
            {tx.busy === "topup" ? "Approving…" : `Approve ${fmtCash(liveRoom, 0)}`}
          </button>
        </div>
      )}

      {offers.length === 0 ? (
        <p className="ld-hint">None yet. An offer you post appears here, and stays listed after it ends.</p>
      ) : (
        <div className="ld-live-list">
          {offers.map((x) => {
            const st = offerStatus(x, now);
            const a = planAsset(x.offer.asset);
            const lent = x.offer.used;
            return (
              <div className={`ld-live-card pp-edge-${st.tone}`} key={String(x.id)}>
                <div>
                  <p className="ld-live-main">
                    Offer #{String(x.id)} · {pct(x.offer.aprBps)} a year · {a?.symbol || "asset"}{" "}
                    <span className={`ld-chip ${st.tone}`}>{st.label}</span>
                  </p>
                  <p className="ld-live-sub">
                    Loans {fmtCash(x.offer.minLoan, 0)} to {fmtCash(x.offer.maxLoan, 0)} · total {fmtCash(x.offer.total, 0)}
                    {x.offer.relend ? " out at once (re-lending)" : ""} · {fmtCash(lent, 0)} {x.offer.relend ? "out now" : "lent"}
                    {x.live ? ` · ${fmtCash(x.room, 0)} still available` : ""} ·{" "}
                    {now > Number(x.offer.expiry) ? "ended" : "open until"} {when(x.offer.expiry)}
                  </p>
                </div>
                {x.live && !x.offer.cancelled && (
                  <button
                    type="button"
                    className="ld-cancel"
                    disabled={Boolean(tx.busy)}
                    onClick={() => tx.run("cancel", { address: PLAN.planFactory, abi: PLAN_FACTORY_ABI, functionName: "cancelOffer", args: [x.id] })}
                  >
                    Cancel
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ---- Plans you've funded ------------------------------------------------ */

function FundedPlans({ book, now, tx }) {
  const views = book.plans.map((p) => p.view).filter(Boolean);
  const active = views.filter((v) => Number(v.state) === 1);
  const outNow = active.reduce((s, v) => s + v.balance, 0n);
  const interest = views.reduce((s, v) => s + v.interestPaid + v.lateFeesPaid, 0n);
  const needAction = active.filter((v) => v.inDefault).length;

  return (
    <section className="ld-section" aria-labelledby="pp-funded">
      <SectionHead kicker="Your book" title={<span id="pp-funded">Plans you've funded</span>} />
      {book.plans.length === 0 ? (
        <p className="ld-hint">{book.isLoading ? "Loading…" : "None yet. When a buyer starts a plan from one of your offers, it appears here."}</p>
      ) : (
        <>
          <div className="ld-strip">
            <Strip label="Open plans" value={String(active.length)} />
            <Strip label="Lent out now" value={fmtCash(outNow, 0)} />
            <Strip label="Interest and fees received" value={fmtCash(interest)} tone={interest > 0n ? "good" : ""} />
            <Strip label="Closed plans" value={String(views.length - active.length)} />
            <Strip label="Need your attention" value={String(needAction)} tone={needAction ? "bad" : ""} />
          </div>
          <div className="ld-loans">
            {book.plans.map((p) => <FundedPlan key={p.vault} p={p} now={now} tx={tx} />)}
          </div>
        </>
      )}
    </section>
  );
}

function Strip({ label, value, tone }) {
  return (
    <div className="ld-strip-item">
      <span className="ld-strip-label">{label}</span>
      <span className={`ld-strip-value${tone ? ` ${tone}` : ""}`}>{value}</span>
    </div>
  );
}

function FundedPlan({ p, now, tx }) {
  const v = p.view;
  const [confirm, setConfirm] = useState(null);   // "sell" | "inKind" | null
  if (!v) return null;
  const st = planStanding(v, now);
  const a = planAsset(v.asset);
  const active = Number(v.state) === 1;
  const canInKind = active && now >= Number(v.inKindOpensAt) && v.inDefault;
  const key = (k) => `${k}:${p.vault}`;
  const c = p.claimable;

  return (
    <details className={`ld-loan pp-plan status-${st.tone}`} open={st.tone === "bad" || undefined}>
      <summary className="ld-loan-row pp-plan-row">
        <span data-label="Plan" className="mono">{p.vault.slice(0, 6)}…{p.vault.slice(-4)}</span>
        <span data-label="Price">{fmtCash(v.purchasePrice, 0)} of {a?.symbol}</span>
        <span data-label="Rate">{pct(v.aprBps)} a year</span>
        <span data-label="Still owed">{active ? fmtCash(v.balance) : "—"}</span>
        <span data-label="Status"><span className={`ld-chip ${st.tone}`}>{st.label}</span></span>
        <IconChevronDown className="ld-loan-chev" size={18} aria-hidden="true" />
      </summary>
      <div className="ld-loan-body">
        <dl className="pp-facts">
          <Fact label="Buyer" value={<span className="mono">{v.buyer.slice(0, 6)}…{v.buyer.slice(-4)}</span>} />
          <Fact label="Your loan" value={fmtCash(v.loan)} />
          <Fact label="Instalments paid" value={`${Number(v.instalmentsPaid)} of ${Number(v.instalmentCount)}`} />
          <Fact label="Interest and fees received" value={fmtCash(v.interestPaid + v.lateFeesPaid)} />
          {active && (
            <>
              <Fact label={`Instalment ${Number(v.nextNumber)} due`} value={when(v.nextDue)} />
              <Fact label="It pays you" value={fmtCash(v.nextTotal)} />
              <Fact label="Grace period ends" value={when(v.nextGraceEnd)} />
              <Fact
                label="Held for the buyer"
                value={`${fmtAsset(v.assetHeld, a)}${v.priced ? `, worth ${fmtCash(v.holdingValue, 0)}` : " (price not readable now)"}`}
              />
            </>
          )}
          {Number(v.state) === 3 && p.sale && (
            <>
              <Fact label="Sold for" value={fmtCash(p.sale.soldFor)} />
              <Fact label="You were owed" value={fmtCash(p.sale.owedToLender)} />
              <Fact label="Paid to you from the sale" value={fmtCash(p.sale.lenderFromSale)} />
              <Fact label="Paid to you by the reserve" value={fmtCash(p.sale.reserveDrawn)} />
              <Fact label="Seller's reward" value={fmtCash(p.sale.bounty)} />
              <Fact label="Returned to the buyer" value={fmtCash(p.sale.buyerReceived)} />
            </>
          )}
        </dl>

        {active && v.inDefault && (
          <div className="pp-act">
            <p className="pp-act-text">
              <strong>The buyer missed instalment {Number(v.nextNumber)} and the grace period has ended.</strong>{" "}
              {v.priced
                ? `You can sell the ${a?.symbol} now. Anyone else can too, for a reward of ${fmtCash(v.bountyNow)} at the moment; selling it yourself pays no reward. The buyer can still catch up until it is sold.`
                : "The price can't be read right now, so nobody can sell it yet. Refresh the test prices above, then come back."}
            </p>
            {v.priced && confirm !== "sell" && (
              <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy)} onClick={() => setConfirm("sell")}>
                Sell the plan's {a?.symbol}…
              </button>
            )}
            {confirm === "sell" && (
              <div className="pp-confirm">
                <p>
                  This sells all {fmtAsset(v.assetHeld, a)} through the approved pool, for at least{" "}
                  {fmtCash(v.saleFloor)} (the reference price less the tolerance), and closes the plan. You are
                  paid first; the reserve tops up lost principal within its limit; the buyer gets the rest. It
                  can't be undone.
                </p>
                <div className="pp-confirm-btns">
                  <button
                    type="button"
                    className="btn btn-primary btn-auto"
                    disabled={Boolean(tx.busy)}
                    onClick={() => tx.run(key("sell"), { address: p.vault, abi: PLAN_VAULT_ABI, functionName: "sell", args: [POOL, 0n] }).then(() => setConfirm(null))}
                  >
                    {tx.busy === key("sell") ? "Selling…" : "Confirm the sale"}
                  </button>
                  <button type="button" className="btn btn-auto" onClick={() => setConfirm(null)}>Keep waiting</button>
                </div>
              </div>
            )}
            {canInKind && confirm !== "inKind" && (
              <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy)} onClick={() => setConfirm("inKind")}>
                Take payment in {a?.symbol}…
              </button>
            )}
            {confirm === "inKind" && (
              <div className="pp-confirm">
                <p>
                  No sale has happened since the grace period ended, so you may take what you are owed in{" "}
                  {a?.symbol}, valued at the reference price; the buyer gets the rest. The reserve pays nothing on
                  this route. It can't be undone.
                </p>
                <div className="pp-confirm-btns">
                  <button
                    type="button"
                    className="btn btn-primary btn-auto"
                    disabled={Boolean(tx.busy)}
                    onClick={() => tx.run(key("inKind"), { address: p.vault, abi: PLAN_VAULT_ABI, functionName: "takeInKind" }).then(() => setConfirm(null))}
                  >
                    {tx.busy === key("inKind") ? "Taking payment…" : `Confirm: take ${a?.symbol}`}
                  </button>
                  <button type="button" className="btn btn-auto" onClick={() => setConfirm(null)}>Not now</button>
                </div>
              </div>
            )}
            {active && !canInKind && (
              <p className="ld-hint" style={{ margin: 0 }}>
                If no sale happens, you may take payment in {a?.symbol} from {when(v.inKindOpensAt)}.
              </p>
            )}
          </div>
        )}

        {c && (c.inCash > 0n || c.inAsset > 0n) && (
          <div className="pp-act">
            <p className="pp-act-text">
              <strong>A payment is waiting for you.</strong> A token refused to deliver it earlier, so the plan
              held it for you to collect.
            </p>
            <div className="pp-confirm-btns">
              {c.inCash > 0n && (
                <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy)}
                  onClick={() => tx.run(key("claim"), { address: p.vault, abi: PLAN_VAULT_ABI, functionName: "claim", args: [v.loanAsset] })}>
                  Collect {fmtCash(c.inCash)}
                </button>
              )}
              {c.inAsset > 0n && (
                <button type="button" className="btn btn-auto" disabled={Boolean(tx.busy)}
                  onClick={() => tx.run(key("claimAsset"), { address: p.vault, abi: PLAN_VAULT_ABI, functionName: "claim", args: [v.asset] })}>
                  Collect {fmtAsset(c.inAsset, a)}
                </button>
              )}
            </div>
          </div>
        )}

        <TxNote tx={tx} keys={[key("sell"), key("inKind"), key("claim"), key("claimAsset")]} />
      </div>
    </details>
  );
}

function Fact({ label, value }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/* ---- What you risk ------------------------------------------------------ */

function LenderRisks({ t }) {
  const limit = t ? pct(t.asset.reserveLimitBps) : "a set share";
  return (
    <section className="ld-risk" aria-labelledby="pp-lrisk">
      <p className="ld-subtitle" id="pp-lrisk">What you risk as a lender</p>
      <ul>
        <li>If a buyer misses a payment and the plan is sold for less than you're owed, the protection reserve tops up your lost principal only up to {limit} of the purchase price. Any loss beyond that is yours.</li>
        <li>Interest is never covered by the reserve. On a sale, interest runs only to the end of the grace period.</li>
        <li>A sale can't happen while the price can't be read, so you may wait for your money.</li>
        <li>The rate is fixed for the life of each plan, and offers can't be edited, only cancelled.</li>
      </ul>
      <p className="ld-hint" style={{ marginBottom: 0 }}>
        Test tokens on Sepolia, of no value. The Purchase Plan contracts are in build and have not been audited.
      </p>
    </section>
  );
}

