import { useState, useEffect } from "react";
import { useAccount, useChainId, useReadContract, useWriteContract, useWaitForTransactionReceipt, usePublicClient } from "wagmi";
import { parseUnits } from "viem";
import { VAULT_FACTORY_ABI, ERC20_ABI } from "../config/abis.js";
import { getContractsForChain } from "../config/contracts.js";
import { formatTokenAmount, shortAddress } from "../utils/format.js";
import { useMandates, previewMandateApr } from "../hooks/useMandates.js";
import { ActionButton } from "./ActionButton.jsx";
import { useChainNow } from "../hooks/useChainNow.js";
import { useTierLimits, investableIn, formatDuration } from "../hooks/useTierLimits.js";
import { TIER_LABELS } from "../hooks/useVaultData.js";
import { InfoTip } from "./InfoTip.jsx";
import "../lend.css";
import "../borrow.css";

const factoryAbi = VAULT_FACTORY_ABI;
const erc20Abi = ERC20_ABI;

const DAY = 86400;

/**
 * Plain-language reasons for VaultFactory.previewMandateFill's result codes
 * (audit L-04). The preview runs the same checks fillMandate will, so a
 * borrower learns why a fill would fail before signing anything, instead of
 * from a wallet's failed gas estimate.
 */
const FILL_REASONS = {
  1: "This offer is no longer open: it has closed, been withdrawn or been fully lent.",
  2: "This offer is reserved for a specific borrower.",
  3: "The amount is outside the sizes this lender offers.",
  4: "Not enough of this offer is left for that amount.",
  5: "The loan length is outside what this lender offers.",
  6: "The deposit is below this lender's minimum.",
  7: "Paused: the reserve contribution has risen above what this lender agreed to. It reopens once they post the offer again.",
  8: "You cannot borrow from your own offer.",
  9: "Your wallet has not passed the identity check to borrow (see above).",
  10: "The lender's identity check has lapsed, so this offer cannot be taken right now.",
  11: "That loan length is longer than this risk level allows.",
  12: "The deposit is below the contracts' minimum for this loan length and risk level.",
  13: "The lender's wallet cannot cover this loan right now. Try a smaller amount.",
};

/**
 * The board of open lending offers a borrower can take. (On screen a mandate
 * is a "lending offer" and filling it is "taking" it; the contracts keep their
 * own names.)
 *
 * December 2026 (partner review): cheapest first; each offer led by its rate;
 * "Take this offer" opens three fields beside a live "Your loan" summary.
 *
 * Every mandate shows its FILLABLE size — min(allowance, balance, per-fill
 * maximum, remaining capacity) read live — rather than what the lender
 * advertised. A lender's capital never
 * leaves their wallet until a fill, and an allowance can be revoked for free,
 * so a board that displayed the offer would list liquidity that isn't there.
 *
 * The quote updates as the borrower moves term and deposit, because the
 * mandate prices those two axes rather than offering a range. Under a range,
 * the longest term and smallest deposit is what everyone picks; here it is the
 * most expensive combination on the surface.
 *
 * October 2026 (frozen contracts):
 *  - fillMandate takes the borrower's APR limit (audit L-6). The limit is the
 *    contract's own quoteMandateApr, read at the moment of confirming, so a
 *    tier change between quote and fill reverts the fill instead of charging
 *    more than was shown.
 *  - A wallet's own mandates are hidden: the factory refuses a loan whose
 *    lender and borrower are the same address.
 *  - Each mandate shows what is left of its total capacity.
 */
export function MandateBoard({ onFilled }) {
  const { address } = useAccount();
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const publicClient = usePublicClient();

  const { mandates, isLoading, refetch } = useMandates({ onlyLive: true });

  function handleFilled() {
    refetch();
    onFilled?.();
  }
  const [selected, setSelected] = useState(null);

  if (isLoading) {
    return <EmptyState message="Loading offers…" />;
  }

  const me = (address || "").toLowerCase();
  const fillable = mandates.filter(
    (m) =>
      m.lender.toLowerCase() !== me &&
      (!m.isTargeted || m.permittedBorrower.toLowerCase() === me)
  );

  if (fillable.length === 0) {
    return (
      <EmptyState message="No open offers right now. When a lender posts one, it appears here and can be taken in a single step." />
    );
  }

  // Cheapest first, priced at each offer's own minimum deposit and shortest
  // length: the lowest rate actually on offer.
  const sorted = [...fillable].sort(
    (a, b) => previewMandateApr(a, a.minTermSeconds, a.minDepositBps) - previewMandateApr(b, b.minTermSeconds, b.minDepositBps)
  );

  return (
    <div className="bo-list">
      {sorted.map((m) => (
        <MandateCard
          key={m.id}
          mandate={m}
          expanded={selected === m.id}
          onToggle={() => setSelected(selected === m.id ? null : m.id)}
          contracts={contracts}
          publicClient={publicClient}
          onFilled={handleFilled}
        />
      ))}
    </div>
  );
}

function MandateCard({ mandate: m, expanded, onToggle, contracts, publicClient, onFilled }) {
  const { address } = useAccount();
  const { tiers, insuredWindowSeconds } = useTierLimits();
  // Mandate expiry is block.timestamp-based; count down against chain time.
  const chainNow = useChainNow(30);
  const [principal, setPrincipal] = useState("");
  const [termDays, setTermDays] = useState(String(Math.floor(m.minTermSeconds / DAY) || 1));
  const [depositPct, setDepositPct] = useState(String(m.minDepositBps / 100));
  // December 2026: the deposit is set automatically to the minimum that
  // applies (the higher of the lender's minimum and the contracts' floor for
  // this amount and length). A borrower can choose to put down more only where
  // the offer gives a discount for it; otherwise more deposit buys nothing.
  const [manualDeposit, setManualDeposit] = useState(false);
  const offersDepositDiscount = m.depositCreditBpsPerPoint > 0;
  // "idle" → "approving" → "approved" → "filling". Approve and fill are two
  // transactions over one writeContract, so the receipt handler has to know
  // which one it just watched confirm; a plain boolean would treat the
  // approval receipt as a completed fill.
  const [step, setStep] = useState("idle");

  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const { data: receipt, isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  // isSuccess on this hook means the RECEIPT was fetched, not that the
  // transaction did what it was asked. A reverted fill produces a perfectly
  // good receipt with status "reverted", which would otherwise advance the
  // step machine and report a loan that does not exist.
  const [reverted, setReverted] = useState(false);

  // The APR the contract quoted when the borrower confirmed, passed to
  // fillMandate as the most they will pay. Held in state so the button can
  // show the figure being agreed to.
  const [agreedAprBps, setAgreedAprBps] = useState(null);

  useEffect(() => {
    if (!receipt) return;
    if (receipt.status !== "success") {
      setReverted(true);
      setStep("idle");
      reset();
      return;
    }
    setReverted(false);
    if (step === "approving") {
      setStep("approved");
    } else if (step === "filling") {
      setStep("idle");
      setAgreedAprBps(null);
      onFilled();
    }
    reset();
  }, [receipt]);

  const approving = step === "approved";

  const parsedPrincipal = tryParse(principal, m.decimals);
  const termSeconds = Math.round(Number(termDays) * DAY);
  const depositBps = Math.round(Number(depositPct) * 100);


  // The protocol's own deposit floor, which is INDEPENDENT of the mandate's
  // minimum and usually higher at the long end. It scales with the square root
  // of term, so a mandate advertising a flat 15% minimum over a 1–30 day range
  // is under the floor for most of that range — at 30 days a BlueChip loan
  // needs ~31%. Validating against the mandate alone lets the borrower
  // configure a fill that reverts.
  const { data: tierFloor } = useReadContract({
    address: contracts.vaultFactory,
    abi: factoryAbi,
    functionName: "quoteMinimumDeposit",
    args: [parsedPrincipal ?? 0n, m.maxTier, BigInt(termSeconds || 0), true],
    query: { enabled: Boolean(parsedPrincipal) && termSeconds > 0 },
  });

  // The minimum that applies, in basis points, rounded UP so the deposit it
  // produces always meets the contracts' floor.
  const floorBpsCeil =
    tierFloor !== undefined && parsedPrincipal
      ? Number((tierFloor * 10000n + parsedPrincipal - 1n) / parsedPrincipal)
      : 0;
  const requiredBps = Math.max(m.minDepositBps, floorBpsCeil);
  const useManual = manualDeposit && offersDepositDiscount;

  const depositAmount = !parsedPrincipal
    ? undefined
    : useManual
    ? (Number.isFinite(depositBps) && depositBps >= 0 ? (parsedPrincipal * BigInt(depositBps)) / 10000n : undefined)
    // Automatic: rounded up, so that fillMandate's own recomputation
    // (deposit * 10000 / principal) never lands a basis point under the floor.
    : (parsedPrincipal * BigInt(requiredBps) + 9999n) / 10000n;

  // The deposit percentage AS THE CONTRACT WILL SEE IT. fillMandate recomputes
  // it as deposit * 10000 / principal, and the APR is priced from that figure.
  const effectiveDepositBps =
    depositAmount !== undefined && parsedPrincipal ? Number((depositAmount * 10000n) / parsedPrincipal) : (useManual ? depositBps : requiredBps);

  const termValid = termSeconds >= m.minTermSeconds && termSeconds <= m.maxTermSeconds;
  const sizeValid =
    parsedPrincipal !== undefined &&
    parsedPrincipal >= m.minPrincipal &&
    parsedPrincipal <= m.maxPrincipal &&
    parsedPrincipal <= m.remaining &&
    parsedPrincipal <= m.fillable;

  // Both floors bind; the effective one is whichever is higher.
  const meetsMandate = effectiveDepositBps >= m.minDepositBps;
  const meetsFloor =
    tierFloor === undefined || depositAmount === undefined || depositAmount >= tierFloor;
  const floorPct =
    tierFloor !== undefined && parsedPrincipal
      ? (Number((tierFloor * 10000n) / parsedPrincipal) / 100).toFixed(1)
      : null;

  // Quote against the BINDING deposit, matching VaultFactory.quoteMandateApr.
  //
  // Declared here rather than beside the other derived values because it needs
  // tierFloor, which is a chain read. Pricing from the mandate's minimum alone
  // credited the borrower for deposit the protocol had compelled — 160bp on a
  // thirty-day Blue chip loan — so the rate shown here disagreed with the one
  // the contract would charge.
  const floorBpsNum =
    tierFloor !== undefined && parsedPrincipal
      ? Number((tierFloor * 10000n) / parsedPrincipal)
      : 0;
  const bindingBps = Math.max(m.minDepositBps, floorBpsNum);

  const apr = previewMandateApr(m, termSeconds, effectiveDepositBps, bindingBps);

  const inputsReady = Boolean(parsedPrincipal) && depositAmount !== undefined && termSeconds > 0 && Boolean(address);

  // The contract's own verdict on this exact fill (audit L-04): the same
  // checks fillMandate runs, plus eligibility, tier limits and the lender's
  // funds. Re-read every 15 seconds, because the lender's allowance and the
  // protocol's settings can change while the borrower is deciding.
  const { data: previewResult } = useReadContract({
    address: contracts.vaultFactory, abi: factoryAbi, functionName: "previewMandateFill",
    args: [BigInt(m.id), address, parsedPrincipal ?? 0n, BigInt(termSeconds || 0), true, depositAmount ?? 0n],
    query: { enabled: inputsReady, refetchInterval: 15000 },
  });
  const previewCode = previewResult ? Number(previewResult[0]) : undefined;

  // What the borrower pays at the fill: the deposit and the insurance
  // premium. Since audit M-06 the premium covers the term PLUS the insured
  // window after the deadline, so a short loan still pays for the days it is
  // insured after it ends.
  const { data: fillCost } = useReadContract({
    address: contracts.vaultFactory, abi: factoryAbi, functionName: "quoteFillCost",
    args: [BigInt(m.id), parsedPrincipal ?? 0n, BigInt(termSeconds || 0), true, depositAmount ?? 0n],
    query: { enabled: inputsReady },
  });
  const premium = fillCost?.[1];
  const payNow = premium !== undefined && depositAmount !== undefined ? depositAmount + premium : undefined;

  const { data: myBalance } = useReadContract({
    address: m.asset, abi: erc20Abi, functionName: "balanceOf", args: [address],
    query: { enabled: Boolean(address), refetchInterval: 15000 },
  });
  const cannotAfford = payNow !== undefined && myBalance !== undefined && myBalance < payNow;

  // How much of the loan can go into each tier the mandate permits (audit
  // M-07). Tiers 0..maxTier, safest first.
  const investRows = parsedPrincipal
    ? tiers.slice(0, m.maxTier + 1).filter(Boolean).map((t) => ({
        label: TIER_LABELS[t.tier],
        capPct: t.capBps / 100,
        amount: investableIn(parsedPrincipal, t.capBps),
      }))
    : [];

  const reason = !parsedPrincipal
    ? "Enter how much you want to borrow."
    : parsedPrincipal > m.remaining
    ? `Only ${formatTokenAmount(m.remaining, m.decimals)} ${m.symbol} of this offer is left.`
    : parsedPrincipal > m.fillable
    ? `Only ${formatTokenAmount(m.fillable, m.decimals)} ${m.symbol} is available right now.`
    : !sizeValid
    ? "The amount is outside what this offer lends."
    : !termValid
    ? "The loan length is outside what this offer allows."
    : !meetsMandate
    ? `The deposit must be at least ${m.minDepositBps / 100}%.`
    : !meetsFloor
    ? `A ${termDays}-day loan at this risk level needs a deposit of at least ${floorPct}%.`
    : cannotAfford
    ? `Your wallet holds ${formatTokenAmount(myBalance, m.decimals)} ${m.symbol}; this loan needs ${formatTokenAmount(payNow, m.decimals)} now (deposit plus protection fee).`
    : previewCode !== undefined && previewCode !== 0
    ? FILL_REASONS[previewCode] || "The contracts would refuse this loan."
    : null;

  async function fill() {
    try {
      const fees = await publicClient.estimateFeesPerGas();

      // Deposit AND premium are pulled by the factory in the fill transaction,
      // so the approval has to cover both. Approving generously here rather
      // than computing the premium client-side — the contract is the authority
      // on it and an under-approval reverts the whole fill.
      const [, premium] = await publicClient.readContract({
        address: contracts.vaultFactory,
        abi: factoryAbi,
        functionName: "quoteFillCost",
        args: [BigInt(m.id), parsedPrincipal, BigInt(termSeconds), true, depositAmount],
      });

      setStep("approving");
      writeContract({
        address: m.asset,
        abi: erc20Abi,
        functionName: "approve",
        args: [contracts.vaultFactory, depositAmount + premium],
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
    } catch {
      setStep("idle");
    }
  }

  async function confirmFill() {
    try {
      const fees = await publicClient.estimateFeesPerGas();

      // The contract's own price for these exact terms, read now. Passed as
      // the limit: if the registry's tier settings move before this is mined,
      // the fill reverts rather than charging a higher rate (audit L-6).
      const quoted = await publicClient.readContract({
        address: contracts.vaultFactory,
        abi: factoryAbi,
        functionName: "quoteMandateApr",
        args: [BigInt(m.id), BigInt(termSeconds), BigInt(effectiveDepositBps)],
      });
      setAgreedAprBps(Number(quoted));

      setStep("filling");
      writeContract({
        address: contracts.vaultFactory,
        abi: factoryAbi,
        functionName: "fillMandate",
        args: [BigInt(m.id), parsedPrincipal, BigInt(termSeconds), true, depositAmount, quoted],
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
    } catch {
      setStep("idle");
    }
  }

  const expiresIn = m.expiry - chainNow;
  const fromApr = previewMandateApr(m, m.minTermSeconds, m.minDepositBps);
  const closes = expiresIn > 0 ? `closes in ${Math.floor(expiresIn / 3600)}h ${Math.floor((expiresIn % 3600) / 60)}m` : "closed";
  const sym = m.symbol;

  return (
    <div className={`bo-card${expanded ? " open" : ""}`}>
      {/* A button, not a div with an onClick: a keyboard user must be able to
          open an offer, which is to say to borrow at all. */}
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="bo-head">
        <span className="bo-rate">
          {/* Priced at the offer's OWN minimum deposit and shortest length —
              the cheapest terms actually on offer, never a headline rate
              reachable only with a far larger deposit. */}
          <span className="bo-rate-from">from</span> {(fromApr / 100).toFixed(2)}% <span className="bo-rate-unit">a year</span>
        </span>
        <span className="bo-terms">
          Up to {formatTokenAmount(m.maxPrincipal, m.decimals)} {sym} per loan · {m.minTermSeconds / DAY}–{m.maxTermSeconds / DAY} days
          {" · "}{m.maxTierLabel}{" · "}deposit from {m.minDepositBps / 100}%, more for longer loans
        </span>
        <span className="bo-meta">
          <span className="bo-avail">{formatTokenAmount(m.fillable, m.decimals)} {sym} available now</span>
          {" · "}from lender {shortAddress(m.lender)}{" · "}{closes}
        </span>
        <span className="bo-cta" aria-hidden="true">{expanded ? "Close" : "Take this offer"}</span>
      </button>

      {expanded && (
        <div className="bo-body">
          <div className="bo-grid">
            <div>
              <div className="ld-row3">
                <div className="ld-field">
                  <label className="ld-field-label" htmlFor={`bo-amt-${m.id}`}>How much ({sym})</label>
                  <input id={`bo-amt-${m.id}`} value={principal} onChange={(e) => setPrincipal(e.target.value)} className="input" placeholder="0.0" inputMode="decimal" />
                </div>
                <div className="ld-field">
                  <label className="ld-field-label" htmlFor={`bo-len-${m.id}`}>How long (days)</label>
                  <input id={`bo-len-${m.id}`} value={termDays} onChange={(e) => setTermDays(e.target.value)} className="input" inputMode="numeric" />
                </div>
                {useManual && (
                  <div className="ld-field">
                    <label className="ld-field-label" htmlFor={`bo-dep-${m.id}`}>Deposit (% of the loan)</label>
                    <input id={`bo-dep-${m.id}`} value={depositPct} onChange={(e) => setDepositPct(e.target.value)} className="input" inputMode="decimal" />
                  </div>
                )}
              </div>
              <p className="ld-hint">
                This offer lends {formatTokenAmount(m.minPrincipal, m.decimals)}–{formatTokenAmount(m.maxPrincipal, m.decimals)} {sym}{" "}
                for {m.minTermSeconds / DAY}–{m.maxTermSeconds / DAY} days.
              </p>

              {!useManual && (
                <div className="bo-deposit">
                  <span className="bo-deposit-label">
                    Your deposit{parsedPrincipal ? ` for ${termDays} day${Number(termDays) === 1 ? "" : "s"}` : ""}{" "}
                    <InfoTip label="How your deposit is set">
                      Set automatically to the minimum that applies. Two minimums apply to every loan and the
                      higher one wins: the lender's ({m.minDepositBps / 100}% for this offer), and the
                      contracts' own, which can't be lowered. The contracts' minimum is sized to absorb a large
                      price fall in the assets you may buy, so it rises with the loan's length and with the
                      risk level.
                    </InfoTip>
                  </span>
                  <span className="bo-deposit-value mono">
                    {parsedPrincipal
                      ? `${(effectiveDepositBps / 100).toFixed(1)}% · ${formatTokenAmount(depositAmount, m.decimals)} ${sym}`
                      : `from ${m.minDepositBps / 100}% of the loan`}
                  </span>
                </div>
              )}
              {offersDepositDiscount && (
                <button
                  type="button"
                  className="ld-link"
                  style={{ marginTop: 8 }}
                  onClick={() => {
                    if (!manualDeposit) setDepositPct(String((requiredBps / 100).toFixed(2)));
                    setManualDeposit((v) => !v);
                  }}
                >
                  {useManual ? "Use the minimum deposit" : "Put down more for a lower rate"}
                </button>
              )}
              {useManual && (
                <p className="ld-hint">
                  The minimum for {termDays} days is {(requiredBps / 100).toFixed(1)}%. Each extra 1% above it takes{" "}
                  {m.depositCreditBpsPerPoint / 100}% a year off the rate.
                </p>
              )}

              {investRows.length > 0 && (
                <div className="bo-invest">
                  <p className="ld-summary-label" style={{ marginBottom: 6 }}>
                    How much of this loan you can invest{" "}
                    <InfoTip label="The investment limit">
                      These share one limit: putting some into a riskier level leaves less room for the
                      others. Whatever you do not invest stays in {sym} in the vault, and you still pay
                      interest on the full amount borrowed, so borrow only what you plan to use.
                    </InfoTip>
                  </p>
                  {investRows.map((r) => (
                    <SumLine key={r.label} label={`In ${r.label} assets (up to ${r.capPct}%)`} value={`${formatTokenAmount(r.amount, m.decimals)} ${sym}`} />
                  ))}
                </div>
              )}
            </div>

            <aside className="ld-summary bo-summary" aria-label="Your loan">
              <p className="ld-summary-kicker">Your loan</p>
              <div className="ld-summary-block" style={{ borderTop: "none", paddingTop: 0 }}>
                <SumLine label="Rate at these terms" value={apr != null ? `${(apr / 100).toFixed(2)}% a year` : "—"} emphasis />
                {depositAmount !== undefined && (
                  <SumLine label="Deposit you put down" value={`${formatTokenAmount(depositAmount, m.decimals)} ${sym}`} />
                )}
                {premium !== undefined && (
                  <SumLine label="Protection fee (not refunded)" value={`${formatTokenAmount(premium, m.decimals)} ${sym}`} />
                )}
                {payNow !== undefined && (
                  <SumLine label="You pay now" value={`${formatTokenAmount(payNow, m.decimals)} ${sym}`} emphasis />
                )}
                {agreedAprBps !== null && (
                  <SumLine label="The most you agree to pay" value={`${(agreedAprBps / 100).toFixed(2)}% a year`} />
                )}
              </div>
              <p className="ld-hint" style={{ margin: 0 }}>
                Your deposit comes back when the loan closes, less any loss.{" "}
                {premium !== undefined && insuredWindowSeconds ? (
                  <InfoTip label="The protection fee">
                    Paid into the protection reserve that stands behind the lender. It covers the {termDays} days
                    plus {formatDuration(insuredWindowSeconds)} after the end date, and is not refunded.
                  </InfoTip>
                ) : null}
              </p>

              <ActionButton
                label={approving ? "Confirm and take the loan" : "Approve and take offer"}
                primary={reason === null}
                disabled={reason !== null}
                disabledReason={reason || ""}
                loading={isPending || isConfirming}
                onClick={approving ? confirmFill : fill}
              />
              <p className="ld-hint" style={{ margin: 0 }}>
                Two steps in your wallet: approve the payment, then confirm. The loan, your deposit and the
                fee then move in one transaction: all of it, or none of it.
              </p>

              {reverted && !error && (
                <p className="ld-hint bad" style={{ margin: 0 }}>
                  The transaction went through but was refused by the contracts, so nothing moved. The rate may
                  have risen above the one you agreed to, the offer may have been fully lent, or the lender may
                  have withdrawn their funds since this quote was read.
                </p>
              )}
              {error && <p className="ld-hint bad" style={{ margin: 0 }}>{error.shortMessage || error.message}</p>}
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}

function tryParse(v, decimals) {
  if (!v) return undefined;
  try {
    // parseUnits rather than float arithmetic: Math.round(x * 1e18) loses
    // precision above ~2^53 and silently rounds a user's exact figure.
    const parsed = parseUnits(v, decimals ?? 18);
    return parsed > 0n ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function SumLine({ label, value, emphasis }) {
  return (
    <div className="ld-sumline">
      <span>{label}</span>
      <span className={`mono${emphasis ? " em" : ""}`}>{value}</span>
    </div>
  );
}

function EmptyState({ message }) {
  return (
    <div className="card" style={{ textAlign: "center", padding: "24px 22px" }}>
      <p className="note" style={{ fontSize: 14, margin: 0, lineHeight: 1.6 }}>{message}</p>
    </div>
  );
}
