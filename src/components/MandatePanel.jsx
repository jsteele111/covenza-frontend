import { useState, useEffect, useId, cloneElement } from "react";
import { useAccount, useChainId, useReadContract, useWriteContract, useWaitForTransactionReceipt, usePublicClient } from "wagmi";
import { parseUnits } from "viem";
import { VAULT_FACTORY_ABI, ERC20_ABI, ASSET_REGISTRY_ABI } from "../config/abis.js";
import { getContractsForChain } from "../config/contracts.js";
import { formatTokenAmount } from "../utils/format.js";
import { useMandates, previewMandateApr } from "../hooks/useMandates.js";
import { TIER_LABELS } from "../hooks/useVaultData.js";
import { ActionButton } from "./ActionButton.jsx";
import { InfoTip } from "./InfoTip.jsx";
import { Link } from "react-router-dom";

const factoryAbi = VAULT_FACTORY_ABI;
const erc20Abi = ERC20_ABI;
const DAY = 86400;

// How long an offer stays open. Simple choices rather than a number of hours.
const VALIDITY = [
  { hours: 6, label: "6 hours" },
  { hours: 24, label: "1 day" },
  { hours: 72, label: "3 days" },
  { hours: 168, label: "7 days" },
];

/**
 * The lender's side of the mandate system, shown as "Make a lending offer":
 * set the terms, watch them, withdraw. (On screen a mandate is a "lending
 * offer"; the contracts keep their own name.)
 *
 * Capital never leaves the wallet until a borrower takes the offer — only an
 * allowance is granted. That is what makes posting cheap enough to do
 * speculatively, which is the point: requiring lenders to escrow funds before
 * a counterparty exists is the friction that empties the scarce side of a
 * two-sided market.
 *
 * October 2026 (frozen contracts, item 13): an offer has a TOTAL capacity as
 * well as a per-loan maximum. maxPrincipal bounds each fill; totalCapacity
 * bounds all of them together, and the offer stops filling once it is used
 * up. The approval offered here is for the total capacity, never unlimited.
 *
 * December 2026 (partner review): four numbered steps with a live summary
 * beside them, plain words, % instead of basis points, and pricing that is a
 * FLAT RATE by default (Jamie's decision, 6 Dec 2026): the extra per day and
 * the discount for a larger deposit start at zero and the lowest rate equals
 * the rate, so the rate a lender types is the rate every borrower pays. The
 * formula pricing is still available under "Advanced pricing". Nothing that
 * is sent to the contracts has changed in shape.
 */
export function MandatePanel({ selectedAsset, selectedSymbol, decimals, currencyPicker }) {
  const { address } = useAccount();
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const publicClient = usePublicClient();

  const { mandates, refetch } = useMandates({ lenderFilter: address, onlyLive: false });

  const [minPrincipal, setMinPrincipal] = useState("10");
  const [maxPrincipal, setMaxPrincipal] = useState("100");
  const [totalCapacity, setTotalCapacity] = useState("300");
  const [minTermDays, setMinTermDays]   = useState("1");
  const [maxTermDays, setMaxTermDays]   = useState("30");
  const [validHours, setValidHours]     = useState(24);
  const [maxTier, setMaxTier]           = useState(0);
  const [baseApr, setBaseApr]           = useState("9");
  // Advanced pricing, in % a year. Zero and "same as the rate" by default, so
  // the offer is a flat rate unless the lender opens Advanced and changes it.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [termPremiumPct, setTermPremiumPct]     = useState("0");
  const [depositCreditPct, setDepositCreditPct] = useState("0");
  const [minDeposit, setMinDeposit]     = useState("15");
  const [minApr, setMinApr]             = useState(null); // null: same as the rate
  // The most of their interest the lender lets the protocol take for the
  // protection reserve (audit L-01), as a percentage. null until they type: the
  // field then shows the rate in force, which is what they consent to by
  // default.
  const [skimCeiling, setSkimCeiling]   = useState(null);

  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const { data: receipt, isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  // See MandateBoard: a reverted transaction still yields a receipt, so
  // liveness has to be read off the status rather than off the query.
  const isSuccess = receipt?.status === "success";

  // Capacity, not intent. An offer is only fillable up to
  // min(allowance, balance) — posting terms without an allowance produces a
  // board entry showing zero available, which reads as a bug rather than as
  // the missing approval it is.
  const { data: allowance, refetch: refetchAllowance } = useReadContract({
    address: selectedAsset, abi: erc20Abi, functionName: "allowance",
    args: [address, contracts.vaultFactory],
    query: { enabled: Boolean(selectedAsset && address), refetchInterval: 15000 },
  });

  const { data: balance } = useReadContract({
    address: selectedAsset, abi: erc20Abi, functionName: "balanceOf",
    args: [address],
    query: { enabled: Boolean(selectedAsset && address), refetchInterval: 15000 },
  });

  // Confirm at the point of action — and confirm the RIGHT action. Approving
  // and posting share a single useWriteContract, so success is only reported
  // as "posted" when it was the post that succeeded.
  const [pendingAction, setPendingAction] = useState(null); // "approve" | "publish"
  const [justPublished, setJustPublished] = useState(false);

  useEffect(() => {
    if (!isSuccess) return;
    refetch();
    refetchAllowance();
    reset();

    if (pendingAction === "publish") {
      setJustPublished(true);
      const t = setTimeout(() => setJustPublished(false), 8000);
      setPendingAction(null);
      return () => clearTimeout(t);
    }
    setPendingAction(null);
  }, [isSuccess]);

  const busy = isPending || isConfirming;

  const capacity =
    allowance !== undefined && balance !== undefined
      ? (allowance < balance ? allowance : balance)
      : undefined;

  const wantedMax = tryParse(maxPrincipal, decimals);
  const wantedTotal = tryParse(totalCapacity, decimals);
  const capacityShort = capacity !== undefined && wantedTotal !== undefined && capacity < wantedTotal;
  const totalBelowMax = wantedMax !== undefined && wantedTotal !== undefined && wantedTotal < wantedMax;

  // The floor depends on the RISK LEVEL, not on the loan currency — an offer
  // permitting Standard holdings is underwriting Standard volatility whatever
  // it lends.
  const { data: floorShortBps } = useReadContract({
    address: contracts.assetRegistry, abi: ASSET_REGISTRY_ABI,
    functionName: "minimumDepositBpsForTier",
    args: [maxTier, BigInt(Math.round(Number(minTermDays) * DAY) || 0)],
    query: { enabled: Number(minTermDays) > 0 },
  });

  const { data: floorLongBps } = useReadContract({
    address: contracts.assetRegistry, abi: ASSET_REGISTRY_ABI,
    functionName: "minimumDepositBpsForTier",
    args: [maxTier, BigInt(Math.round(Number(maxTermDays) * DAY) || 0)],
    query: { enabled: Number(maxTermDays) > 0 },
  });

  /**
   * Approves exactly what this offer can draw — not an unlimited allowance.
   *
   * This used to call approve(factory, maxUint256): posting a 100 tUSDG offer
   * approved the lender's entire balance, without limit or expiry. The
   * convenience of one approval covering every future offer is the lender's
   * to trade, not ours to assume on their behalf.
   */
  async function approveForMandate() {
    const wanted = tryParse(totalCapacity, decimals);
    if (wanted === undefined) return;
    setPendingAction("approve");
    const fees = await publicClient.estimateFeesPerGas();
    writeContract({
      address: selectedAsset, abi: erc20Abi, functionName: "approve",
      args: [contracts.vaultFactory, wanted],
      maxFeePerGas: fees.maxFeePerGas * 2n, maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    });
  }

  // The pricing sent to the contracts. Flat unless Advanced has been changed.
  const baseBps = Math.round(Number(baseApr) * 100);
  const preview = {
    baseAprBps: baseBps,
    termPremiumBpsPerDay: Math.round(Number(termPremiumPct) * 100),
    depositCreditBpsPerPoint: Math.round(Number(depositCreditPct) * 100),
    minDepositBps: Math.round(Number(minDeposit) * 100),
    minAprBps: minApr === null ? baseBps : Math.round(Number(minApr) * 100),
  };
  const pricingInvalid =
    !Number.isFinite(baseBps) || baseBps <= 0 ||
    !Number.isFinite(preview.termPremiumBpsPerDay) || preview.termPremiumBpsPerDay < 0 ||
    !Number.isFinite(preview.depositCreditBpsPerPoint) || preview.depositCreditBpsPerPoint < 0 ||
    !Number.isFinite(preview.minDepositBps) || preview.minDepositBps < 0 ||
    !Number.isFinite(preview.minAprBps) || preview.minAprBps < 0 || preview.minAprBps > baseBps;
  const flat = preview.termPremiumBpsPerDay === 0 && preview.depositCreditBpsPerPoint === 0;

  // The lender's consent to the reserve contribution (audit L-01): a share of
  // their interest the protocol may route to the protection reserve. A fill
  // charges the rate in force at that moment, and only while it is at or below
  // the ceiling the lender set; above it, the offer stops filling until they
  // post it again. Defaults to the rate in force now.
  const { data: currentSkimBps } = useReadContract({
    address: contracts.vaultFactory, abi: factoryAbi, functionName: "insuranceSkimRateBps",
    query: { refetchInterval: 30000 },
  });
  const currentSkimPct = currentSkimBps !== undefined ? Number(currentSkimBps) / 100 : undefined;
  const skimText = skimCeiling ?? (currentSkimPct !== undefined ? String(currentSkimPct) : "");
  const skimCeilingBps = skimText.trim() === "" || !Number.isFinite(Number(skimText))
    ? undefined : Math.round(Number(skimText) * 100);
  const skimInvalid = skimCeilingBps === undefined || skimCeilingBps < 0 || skimCeilingBps > 10000;
  const skimBelowCurrent = !skimInvalid && currentSkimBps !== undefined && skimCeilingBps < Number(currentSkimBps);

  // The level's longest permitted loan. The contract refuses a longer
  // maximum, and the refusal used to surface only as a wallet gas error.
  const { data: tierMaxTerm } = useReadContract({
    address: contracts.assetRegistry, abi: ASSET_REGISTRY_ABI,
    functionName: "maxTermForTier",
    args: [maxTier],
  });
  const tierMaxDays = tierMaxTerm !== undefined ? Number(tierMaxTerm) / DAY : undefined;
  const termTooLong = tierMaxDays !== undefined && Number(maxTermDays) > tierMaxDays;

  const [publishError, setPublishError] = useState(null);

  // Quote at the deposit a borrower would ACTUALLY have to post (the greater
  // of the offer's minimum and the protocol's floor), not at the advertised
  // minimum, so the summary never shows a rate nobody can be charged.
  const bindShort = Math.max(preview.minDepositBps, Number(floorShortBps ?? 0));
  const bindLong  = Math.max(preview.minDepositBps, Number(floorLongBps ?? 0));

  const cheapest = previewMandateApr(preview, Number(minTermDays) * DAY, bindShort, bindShort);
  const dearest  = previewMandateApr(preview, Number(maxTermDays) * DAY, bindLong, bindLong);
  const generous = previewMandateApr(preview, Number(maxTermDays) * DAY, bindLong + 2000, bindLong);

  async function publish() {
    const min = tryParse(minPrincipal, decimals);
    const max = tryParse(maxPrincipal, decimals);
    const total = tryParse(totalCapacity, decimals);
    if (min === undefined || max === undefined || total === undefined) return;
    setPublishError(null);
    const terms = {
      asset: selectedAsset,
      minPrincipal: min,
      maxPrincipal: max,
      minTermSeconds: BigInt(Math.round(Number(minTermDays) * DAY)),
      maxTermSeconds: BigInt(Math.round(Number(maxTermDays) * DAY)),
      validForSeconds: BigInt(Math.round(Number(validHours) * 3600)),
      maxTier,
      permittedBorrower: "0x0000000000000000000000000000000000000000",
      baseAprBps: BigInt(preview.baseAprBps),
      termPremiumBpsPerDay: BigInt(preview.termPremiumBpsPerDay),
      depositCreditBpsPerPoint: BigInt(preview.depositCreditBpsPerPoint),
      minDepositBps: BigInt(preview.minDepositBps),
      minAprBps: BigInt(preview.minAprBps),
      totalCapacity: total,
      maxInsuranceSkimRateBps: BigInt(skimCeilingBps ?? 0),
    };

    // Dry-run first, so a refusal shows the contract's own reason rather than
    // a wallet's failed gas estimate.
    try {
      await publicClient.simulateContract({
        address: contracts.vaultFactory, abi: factoryAbi, functionName: "publishMandate",
        args: [terms], account: address,
      });
    } catch (err) {
      const raw = err?.shortMessage || err?.message || "";
      setPublishError(raw.match(/reverted with the following reason:\s*(.+)/i)?.[1]?.trim() || raw);
      return;
    }

    setPendingAction("publish");
    try {
      const fees = await publicClient.estimateFeesPerGas();
      writeContract({
        address: contracts.vaultFactory,
        abi: factoryAbi,
        functionName: "publishMandate",
        args: [terms],
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
    } catch { /* surfaced below */ }
  }

  async function cancelOne(id) {
    const fees = await publicClient.estimateFeesPerGas();
    writeContract({
      address: contracts.vaultFactory, abi: factoryAbi, functionName: "cancelMandate",
      args: [BigInt(id)],
      maxFeePerGas: fees.maxFeePerGas * 2n, maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    });
  }

  async function cancelAll() {
    const fees = await publicClient.estimateFeesPerGas();
    writeContract({
      address: contracts.vaultFactory, abi: factoryAbi, functionName: "cancelAllMandates", args: [],
      maxFeePerGas: fees.maxFeePerGas * 2n, maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    });
  }

  const live = mandates.filter((m) => m.isLive);

  if (!selectedAsset || decimals === undefined) {
    return (
      <div className="ld-card">
        {currencyPicker}
        <p className="note" style={{ fontSize: 13.5, margin: "8px 0 0" }}>
          Choose the currency to lend in to set up an offer.
        </p>
      </div>
    );
  }

  const sym = selectedSymbol;
  const missingTotal = wantedTotal === undefined;
  const blockedReason = pricingInvalid
    ? "Enter a rate above 0%, with the lowest rate no higher than the rate."
    : skimInvalid
    ? "Enter a reserve contribution between 0 and 100% (in Advanced pricing)."
    : skimBelowCurrent
    ? `Raise the reserve contribution to at least today's ${currentSkimPct}% (in Advanced pricing), or no borrower can take the offer.`
    : termTooLong
    ? `${TIER_LABELS[maxTier]} loans can run at most ${tierMaxDays} day${tierMaxDays === 1 ? "" : "s"}. Shorten the longest loan, or choose a safer risk level.`
    : totalBelowMax
    ? "The total to lend must be at least the largest loan."
    : missingTotal
    ? "Enter the total to lend."
    : null;

  return (
    <div className="ld-offer">
      <div className="ld-offer-grid">
        {/* ---- The four steps ---- */}
        <div className="ld-steps">
          <Step n="1" title="How much">
            {currencyPicker}
            <div className="ld-row3">
              <Field label={`Smallest loan (${sym})`}>
                <input value={minPrincipal} onChange={(e) => setMinPrincipal(e.target.value)} className="input" inputMode="decimal" />
              </Field>
              <Field label={`Largest loan (${sym})`}>
                <input value={maxPrincipal} onChange={(e) => setMaxPrincipal(e.target.value)} className="input" inputMode="decimal" />
              </Field>
              <Field label={`Total to lend (${sym})`}>
                <input value={totalCapacity} onChange={(e) => setTotalCapacity(e.target.value)} className="input" inputMode="decimal" />
              </Field>
            </div>
            <p className={`ld-hint${totalBelowMax ? " bad" : ""}`}>
              {totalBelowMax
                ? "The total to lend must be at least the largest loan."
                : "The most this offer lends across all borrowers. Once it is lent out, the offer stops."}
            </p>
          </Step>

          <Step n="2" title="How long">
            <div className="ld-row3">
              <Field label="Shortest loan (days)">
                <input value={minTermDays} onChange={(e) => setMinTermDays(e.target.value)} className="input" inputMode="numeric" />
              </Field>
              <Field label="Longest loan (days)">
                <input value={maxTermDays} onChange={(e) => setMaxTermDays(e.target.value)} className="input" inputMode="numeric" />
              </Field>
            </div>
            <p className={`ld-hint${termTooLong ? " bad" : ""}`}>
              {tierMaxDays !== undefined
                ? `${TIER_LABELS[maxTier]} loans can run up to ${tierMaxDays} day${tierMaxDays === 1 ? "" : "s"}.`
                : "Each risk level has a longest loan."}
              {termTooLong && " Shorten the longest loan, or choose a safer risk level below."}
            </p>
            <div className="ld-field-label" style={{ marginTop: 6 }}>The offer stays open for</div>
            <div className="ld-seg" role="group" aria-label="How long the offer stays open">
              {VALIDITY.map((v) => (
                <button
                  key={v.hours}
                  type="button"
                  className={`ld-seg-btn${validHours === v.hours ? " active" : ""}`}
                  aria-pressed={validHours === v.hours}
                  onClick={() => setValidHours(v.hours)}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </Step>

          <Step
            n="3"
            title="What borrowers may buy"
            info={
              <InfoTip label="Risk levels">
                The riskiest level of asset a borrower may buy with your money. A riskier level lets
                borrowers into more assets but means a larger minimum deposit and a shorter longest
                loan; the contracts enforce both. The Dashboard lists the assets in each level.
              </InfoTip>
            }
          >
            <div className="ld-levels" role="radiogroup" aria-label="Riskiest level a borrower may buy">
              {[0, 1, 2].map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={maxTier === t}
                  className={`ld-level ld-level-${t}${maxTier === t ? " active" : ""}`}
                  onClick={() => setMaxTier(t)}
                >
                  <span className="ld-level-name">{TIER_LABELS[t]}</span>
                  <span className="ld-level-line">
                    {t === 0 ? "The safest assets only" : t === 1 ? "Up to mid-risk assets" : "Any approved asset"}
                  </span>
                </button>
              ))}
            </div>
            {floorShortBps !== undefined && floorLongBps !== undefined && (
              <p className="ld-hint">
                Minimum deposit at this level: {(Number(floorShortBps) / 100).toFixed(1)}% for {minTermDays}{" "}
                day{Number(minTermDays) === 1 ? "" : "s"}, rising to {(Number(floorLongBps) / 100).toFixed(1)}% for{" "}
                {maxTermDays} days.{" "}
                <InfoTip label="The minimum deposit">
                  Set by the contracts for every loan, and rising with the square root of the loan's
                  length. Your own minimum deposit (in Advanced pricing) applies on top: whichever is
                  higher binds, so setting yours low never exposes you below this floor.
                </InfoTip>
              </p>
            )}
          </Step>

          <Step n="4" title="Your rate">
            <div className="ld-row3">
              <Field label="Rate (% a year)">
                <input value={baseApr} onChange={(e) => setBaseApr(e.target.value)} className="input" inputMode="decimal" />
              </Field>
            </div>
            <p className="ld-hint">
              {flat
                ? "One flat rate for every borrower, whatever the loan length or deposit. Interest accrues only for the time the loan is open."
                : "Your advanced pricing varies the rate by loan length and deposit; see the summary."}
            </p>

            <details className="ld-advanced" open={advancedOpen} onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}>
              <summary>Advanced pricing</summary>
              <div className="ld-advanced-body">
                <p className="ld-hint" style={{ marginTop: 0 }}>
                  Price longer loans higher and larger deposits lower. Leave both at 0 for a flat rate.
                </p>
                <div className="ld-row3">
                  <Field
                    label="Extra per day of loan (% a year)"
                    info={
                      <InfoTip label="Extra per day of loan">
                        Added to your rate for each day of the loan's length. At 0.02, a 30-day loan
                        pays your rate plus 0.6% a year.
                      </InfoTip>
                    }
                  >
                    <input value={termPremiumPct} onChange={(e) => setTermPremiumPct(e.target.value)} className="input" inputMode="decimal" />
                  </Field>
                  <Field
                    label="Discount per extra 1% deposit (% a year)"
                    info={
                      <InfoTip label="Discount for a larger deposit">
                        Taken off the rate for each 1% of deposit a borrower chooses to post above the
                        minimum. A deposit the contracts require earns no discount.
                      </InfoTip>
                    }
                  >
                    <input value={depositCreditPct} onChange={(e) => setDepositCreditPct(e.target.value)} className="input" inputMode="decimal" />
                  </Field>
                </div>
                <div className="ld-row3">
                  <Field
                    label="Your minimum deposit (%)"
                    info={
                      <InfoTip label="Your minimum deposit">
                        A deposit you require on top of the contracts' own floor. Whichever is higher
                        applies.
                      </InfoTip>
                    }
                  >
                    <input value={minDeposit} onChange={(e) => setMinDeposit(e.target.value)} className="input" inputMode="decimal" />
                  </Field>
                  <Field label="Lowest rate (% a year)">
                    <input
                      value={minApr === null ? baseApr : minApr}
                      onChange={(e) => setMinApr(e.target.value)}
                      className="input"
                      inputMode="decimal"
                    />
                  </Field>
                  <Field
                    label="Reserve contribution, at most (% of your interest)"
                    info={
                      <InfoTip label="Your contribution to the reserve">
                        The protocol may take a share of your interest to fund the protection reserve
                        that stands behind your principal.
                        {currentSkimPct !== undefined && <> Today it is {currentSkimPct}% of interest.</>}{" "}
                        This is the most you agree to. If it is later raised above your figure, the
                        offer simply stops until you post it again; you are never charged more than
                        you agreed.
                      </InfoTip>
                    }
                  >
                    <input value={skimText} onChange={(e) => setSkimCeiling(e.target.value)} className="input" inputMode="decimal" />
                  </Field>
                </div>
                {skimBelowCurrent && (
                  <p className="ld-hint bad">
                    That is below today's {currentSkimPct}%, so no borrower could take the offer unless the
                    protocol lowers it.
                  </p>
                )}
              </div>
            </details>
          </Step>
        </div>

        {/* ---- The live summary ---- */}
        <aside className="ld-summary" aria-label="Offer summary">
          <p className="ld-summary-kicker">Your offer</p>
          <p className="ld-summary-headline">
            {formatOrDash(minPrincipal)}–{formatOrDash(maxPrincipal)} {sym}
          </p>
          <p className="ld-summary-sub">
            {minTermDays}–{maxTermDays} days · {TIER_LABELS[maxTier]} · {formatOrDash(totalCapacity)} {sym} in total
          </p>

          <div className="ld-summary-block">
            <p className="ld-summary-label">What borrowers pay</p>
            {flat && minApr === null ? (
              <SumLine label="Every loan" value={fmtApr(cheapest)} emphasis />
            ) : (
              <>
                <SumLine label={`${minTermDays} days, ${(bindShort / 100).toFixed(1)}% deposit`} value={fmtApr(cheapest)} />
                <SumLine label={`${maxTermDays} days, ${(bindLong / 100).toFixed(1)}% deposit`} value={fmtApr(dearest)} emphasis />
                <SumLine label={`${maxTermDays} days, ${((bindLong + 2000) / 100).toFixed(1)}% deposit`} value={fmtApr(generous)} />
              </>
            )}
          </div>

          <div className="ld-summary-block">
            <p className="ld-summary-label">
              Your money{" "}
              <InfoTip label="Approving the offer">
                Your money stays in your wallet. Approving lets the contracts draw it only when a
                borrower takes the offer, and never more than the total you set. One approval covers
                all your offers in {sym}: approving again replaces the figure, it does not add to it.
              </InfoTip>
            </p>
            <SumLine label="Available to this offer" value={capacity !== undefined ? `${formatTokenAmount(capacity, decimals)} ${sym}` : "—"} warn={capacityShort} />
            <p className="ld-hint" style={{ margin: "6px 0 0" }}>
              {capacityShort
                ? "Less than the total to lend. Approve the total so borrowers can see all of it."
                : "The lesser of your balance and what you have approved."}
            </p>
          </div>

          {capacityShort ? (
            <ActionButton
              label={`Approve ${totalCapacity} ${sym}`}
              primary={!busy}
              disabled={busy || missingTotal}
              disabledReason="Enter the total to lend."
              loading={busy && pendingAction === "approve"}
              onClick={approveForMandate}
            />
          ) : (
            <ActionButton
              label="Post offer"
              primary={!blockedReason}
              disabled={Boolean(blockedReason)}
              disabledReason={blockedReason}
              loading={busy && pendingAction === "publish"}
              onClick={publish}
            />
          )}
          {publishError && (
            <p className="ld-hint bad" style={{ marginTop: 10 }}>
              The contracts would refuse this offer: {publishError}
            </p>
          )}
          {justPublished && (
            <p className="ld-hint good" style={{ marginTop: 10 }}>
              Posted. It is live below, and borrowers can take it now.
            </p>
          )}
          {error && <p className="ld-hint bad" style={{ marginTop: 10 }}>{error.shortMessage || error.message}</p>}
        </aside>
      </div>

      {/* Live offers only. Expired and cancelled ones are on the History page,
          so this list stays the set that borrowers can actually take. */}
      {(live.length > 0 || mandates.length > live.length) && (
        <section className="ld-live" aria-labelledby="ld-live-title">
          <div className="ld-live-head">
            <h3 id="ld-live-title" className="ld-subtitle">Your live offers ({live.length})</h3>
            {live.length > 1 && (
              <button onClick={cancelAll} disabled={busy} className="ld-cancel">
                Cancel all
              </button>
            )}
          </div>
          {/* One transaction withdraws every offer. If withdrawing during a rate
              move were expensive, the rational move would be to leave stale
              offers standing — and a book of mispriced offers is worse than an
              empty one. */}
          <div className="ld-live-list">
            {live.map((m) => (
              <div key={m.id} className="ld-live-card">
                <div style={{ minWidth: 0 }}>
                  <p className="ld-live-main">
                    {formatTokenAmount(m.minPrincipal, decimals)}–{formatTokenAmount(m.maxPrincipal, decimals)} {m.symbol}
                    {" · "}{m.minTermSeconds / DAY}–{m.maxTermSeconds / DAY} days{" · "}{m.maxTierLabel}
                  </p>
                  <p className="ld-live-sub">
                    {formatTokenAmount(m.filled, decimals)} of {formatTokenAmount(m.totalCapacity, decimals)} {m.symbol} lent
                    {" · "}
                    {m.remaining === 0n
                      ? "fully lent"
                      : `${formatTokenAmount(m.fillable, decimals)} ${m.symbol} available to borrowers now`}
                  </p>
                  {currentSkimBps !== undefined && Number(currentSkimBps) > m.maxInsuranceSkimRateBps && (
                    <p className="ld-live-sub" style={{ color: "var(--slate)" }}>
                      Paused: the reserve contribution is now {currentSkimPct}% of interest, above the{" "}
                      {m.maxInsuranceSkimRateBps / 100}% you agreed. Post the offer again to accept it.
                    </p>
                  )}
                </div>
                <button onClick={() => cancelOne(m.id)} disabled={busy} className="ld-cancel">
                  Cancel
                </button>
              </div>
            ))}
          </div>
          {mandates.length > live.length && (
            <p className="note" style={{ margin: "10px 0 0", fontSize: 13 }}>
              {mandates.length - live.length} past offer{mandates.length - live.length === 1 ? " is" : "s are"} in{" "}
              <Link to="/history">loan history</Link>.
            </p>
          )}
        </section>
      )}
    </div>
  );

  function formatOrDash(v) {
    const n = Number(v);
    return Number.isFinite(n) && v !== "" ? n.toLocaleString("en-US") : "—";
  }
}

function Step({ n, title, info, children }) {
  return (
    <section className="ld-step">
      <h3 className="ld-step-title">
        <span className="ld-step-n">{n}</span>
        {title} {info}
      </h3>
      {children}
    </section>
  );
}

function tryParse(v, decimals) {
  if (!v || decimals === undefined || decimals === null) return undefined;
  try {
    const parsed = parseUnits(v, decimals);
    return parsed > 0n ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function fmtApr(bps) {
  return bps == null || Number.isNaN(bps) ? "—" : `${(bps / 100).toFixed(2)}% a year`;
}

function SumLine({ label, value, emphasis, warn }) {
  return (
    <div className="ld-sumline">
      <span>{label}</span>
      <span className={`mono${emphasis ? " em" : ""}${warn ? " warn" : ""}`}>{value}</span>
    </div>
  );
}

// The label is tied to the input by id rather than by wrapping, so the info
// button beside it stays a separate control.
function Field({ label, info, children }) {
  const id = useId();
  return (
    <div className="ld-field">
      <span className="ld-field-label">
        <label htmlFor={id}>{label}</label> {info}
      </span>
      {cloneElement(children, { id })}
    </div>
  );
}
