import { useState, useEffect } from "react";
import { useAccount, useChainId, useReadContract, useWriteContract, useWaitForTransactionReceipt, usePublicClient } from "wagmi";
import { parseUnits } from "viem";
import { VAULT_FACTORY_ABI, ERC20_ABI, ASSET_REGISTRY_ABI } from "../config/abis.js";
import { getContractsForChain } from "../config/contracts.js";
import { formatTokenAmount } from "../utils/format.js";
import { useMandates, previewMandateApr } from "../hooks/useMandates.js";
import { TIER_LABELS } from "../hooks/useVaultData.js";
import { ActionButton } from "./ActionButton.jsx";
import { Link } from "react-router-dom";

const factoryAbi = VAULT_FACTORY_ABI;
const erc20Abi = ERC20_ABI;
const DAY = 86400;

/**
 * The lender's side of the mandate system: publish terms, watch them, withdraw.
 *
 * Capital never leaves the wallet until a borrower fills — only an allowance is
 * granted. That is what makes publishing cheap enough to do speculatively,
 * which is the point: requiring lenders to escrow funds before a counterparty
 * exists is the friction that empties the scarce side of a two-sided market.
 *
 * October 2026 (frozen contracts, item 13): a mandate now has a TOTAL capacity
 * as well as a per-loan maximum. maxPrincipal bounds each fill; totalCapacity
 * bounds all of them together, and the mandate stops filling once it is used
 * up. Before this a "maximum 100" mandate could be filled for 100 again and
 * again, up to whatever the allowance allowed, and the per-loan figure read
 * like a total. The approval offered here is for the total capacity.
 */
export function MandatePanel({ selectedAsset, selectedSymbol, decimals }) {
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
  const [validHours, setValidHours]     = useState("6");
  const [maxTier, setMaxTier]           = useState(0);
  const [baseApr, setBaseApr]           = useState("9");
  const [termPremium, setTermPremium]   = useState("2");
  const [depositCredit, setDepositCredit] = useState("10");
  const [minDeposit, setMinDeposit]     = useState("15");
  const [minApr, setMinApr]             = useState("5");
  // The most of their interest the lender lets the protocol take for the
  // insurance pool (audit L-01), as a percentage. null until they type: the
  // field then shows the rate in force, which is what they consent to by
  // default.
  const [skimCeiling, setSkimCeiling]   = useState(null);

  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const { data: receipt, isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  // See MandateBoard: a reverted transaction still yields a receipt, so
  // liveness has to be read off the status rather than off the query.
  const isSuccess = receipt?.status === "success";

  // Capacity, not intent. A mandate is only fillable up to
  // min(allowance, balance) — publishing terms without an allowance produces a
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

  // Confirm at the point of action — and confirm the RIGHT action.
  //
  // Publishing used to succeed silently: the button returned from "Confirming…"
  // to "Publish mandate" and nothing else visible changed. The mandate did
  // appear under "Your mandates" — off screen, requiring a scroll. A lender who
  // did not scroll had the same evidence of success as of failure.
  //
  // Approving and publishing share a single useWriteContract, so a flag set on
  // isSuccess alone reported "Published — it is live below and borrowers can
  // fill it now" after an approval, when no mandate existed. Confirming
  // something that did not happen is worse than the silence this replaced: the
  // lender would have gone looking for a mandate that was never written.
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

  // The floor depends on the RISK CEILING, not on the loan asset — a mandate
  // permitting Standard-tier holdings is underwriting Standard-tier
  // volatility whatever it lends. Quoting fixed blue-chip figures here was
  // wrong by 10 percentage points the moment the lender moved off blue chip.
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
   * Approves exactly what this mandate can draw — not an unlimited allowance.
   *
   * This used to call approve(factory, maxUint256) behind a button labelled
   * "Raise allowance", with copy reading "only an allowance is granted".
   * Publishing a 100 tUSDG mandate approved the lender's entire balance,
   * without limit or expiry, and nothing on screen said so.
   *
   * A lender lending 100 has not accepted 100 of counterparty risk under that
   * arrangement; they have accepted their balance — against a factory whose
   * owner can repoint its registries, and whose governance multisig is
   * currently single-signer. The convenience of one approval covering every
   * future mandate is real, but it is the lender's convenience to trade, not
   * ours to assume on their behalf.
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

  // Preview the surface at its corners, so the lender sees what they are
  // actually writing rather than a set of coefficients.
  const preview = {
    baseAprBps: Math.round(Number(baseApr) * 100),
    termPremiumBpsPerDay: Math.round(Number(termPremium)),
    depositCreditBpsPerPoint: Math.round(Number(depositCredit)),
    minDepositBps: Math.round(Number(minDeposit) * 100),
    minAprBps: Math.round(Number(minApr) * 100),
  };
  // Declared after `preview`, which it reads — the floor queries above can sit
  // higher because they depend only on the tier and the term.
  const belowFloor =
    floorLongBps !== undefined && preview.minDepositBps < Number(floorLongBps);

  // The tier's longest permitted loan. publishMandate refuses a longer
  // maximum term, and the refusal used to surface only as a wallet gas error
  // (found click-testing: a 30-day Standard mandate, where Standard allows 7).
  // The lender's consent to the insurance skim (audit L-01): a share of
  // their interest the protocol may route to the insurance pool. A fill
  // charges the rate in force at that moment, and only while it is at or
  // below the ceiling the lender published; above it, the mandate stops
  // filling until they republish. Defaults to the rate in force now.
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

  const { data: tierMaxTerm } = useReadContract({
    address: contracts.assetRegistry, abi: ASSET_REGISTRY_ABI,
    functionName: "maxTermForTier",
    args: [maxTier],
  });
  const tierMaxDays = tierMaxTerm !== undefined ? Number(tierMaxTerm) / DAY : undefined;
  const termTooLong = tierMaxDays !== undefined && Number(maxTermDays) > tierMaxDays;

  const [publishError, setPublishError] = useState(null);

  // Quote at the deposit a borrower would ACTUALLY have to post, not at the
  // mandate's advertised minimum.
  //
  // The old preview quoted "30d at 15%" while the notice directly above it
  // explained that 31% was the floor at 30 days. Both panels were individually
  // correct and neither consulted the other, so the screen contradicted itself
  // at the moment the lender was setting their terms — and the headline row
  // was the impossible one.
  //
  // It was also not merely cosmetic: because the credit was measured from the
  // advertised minimum, the quoted 9.60% could never be received. The lowest
  // legal deposit at that term already carried a 160bp discount.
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
      <p style={{ fontSize: 13, color: "var(--parch-dim)" }}>
        Select a whitelisted asset to publish a mandate against.
      </p>
    );
  }

  return (
    <div>
      <p style={sectionLabelStyle}>Publish a mandate</p>
      <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 12px", lineHeight: 1.5 }}>
        Terms a borrower can take without asking you first. Your capital stays in your wallet —
        you approve the factory for this mandate's total capacity, and each fill draws on it. The
        approval is bounded to that amount, not to your balance. It is one figure per asset,
        shared by all your mandates in it: approving sets it, it does not add to it.
      </p>

      {/* Shown above the form rather than after publishing, because the fix is
          an approval the lender has to make either way and finding out from an
          empty board is a worse way to learn it. */}
      <div style={{
        background: "var(--ink)",
        border: `1px solid ${capacityShort ? "var(--brick)" : "var(--hairline)"}`,
        borderRadius: 8,
        padding: "12px 14px",
        marginBottom: 12,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
      }}>
        <div>
          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 3px" }}>Lending capacity</p>
          <p className="mono" style={{ fontSize: 13, color: capacityShort ? "var(--brick)" : "var(--parch)", margin: 0 }}>
            {capacity !== undefined ? `${formatTokenAmount(capacity, decimals)} ${selectedSymbol}` : "—"}
          </p>
          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "4px 0 0", lineHeight: 1.5 }}>
            {capacityShort
              ? "Below the total capacity below — borrowers will only see what you can actually cover."
              : "The lesser of your balance and your allowance to the factory. Funds stay in your wallet."}
          </p>
        </div>
        {capacityShort && (
          <button
            onClick={approveForMandate}
            disabled={busy}
            style={{ ...smallDangerButtonStyle, color: "var(--brass)", borderColor: "var(--brass)", whiteSpace: "nowrap" }}
          >
            {busy ? "Approving…" : `Approve ${totalCapacity} ${selectedSymbol}`}
          </button>
        )}
      </div>

      <div style={cardStyle}>
        <Row2>
          <Field label={`Minimum size (${selectedSymbol})`}>
            <input value={minPrincipal} onChange={(e) => setMinPrincipal(e.target.value)} className="input" />
          </Field>
          <Field label={`Maximum per loan (${selectedSymbol})`}>
            <input value={maxPrincipal} onChange={(e) => setMaxPrincipal(e.target.value)} className="input" />
          </Field>
          <Field label={`Total capacity (${selectedSymbol})`}>
            <input value={totalCapacity} onChange={(e) => setTotalCapacity(e.target.value)} className="input" />
          </Field>
        </Row2>
        <p style={{ fontSize: 12, color: totalBelowMax ? "var(--brick)" : "var(--parch-dim)", margin: "-4px 0 12px", lineHeight: 1.5 }}>
          {totalBelowMax
            ? "Total capacity must be at least the maximum per loan."
            : "The most this mandate lends across all fills. Once it is lent out, the mandate stops filling."}
        </p>

        <Row2>
          <Field label="Shortest term (days)">
            <input value={minTermDays} onChange={(e) => setMinTermDays(e.target.value)} className="input" />
          </Field>
          <Field label="Longest term (days)">
            <input value={maxTermDays} onChange={(e) => setMaxTermDays(e.target.value)} className="input" />
          </Field>
          <Field label="Valid for (hours)">
            <input value={validHours} onChange={(e) => setValidHours(e.target.value)} className="input" />
          </Field>
        </Row2>

        <Field label="Risk ceiling">
          <div style={{ display: "inline-flex", background: "var(--ink)", border: "1px solid var(--hairline)", borderRadius: 8, padding: 3 }}>
            {[0, 1, 2].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setMaxTier(t)}
                style={{
                  border: "none", borderRadius: 6, padding: "6px 14px", fontSize: 12, cursor: "pointer",
                  background: maxTier === t ? "var(--brass)" : "transparent",
                  color: maxTier === t ? "#1C1C1A" : "var(--parch-dim)",
                  fontWeight: maxTier === t ? 600 : 400,
                }}
              >
                {TIER_LABELS[t]}
              </button>
            ))}
          </div>
        </Field>

        <p style={{ fontSize: 12, color: "var(--parch)", margin: "8px 0 8px", fontWeight: 600 }}>Pricing</p>
        <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 10px", lineHeight: 1.5 }}>
          A formula, not a range. Publishing a range would mean publishing your worst
          terms — every borrower takes the longest term on the smallest deposit. Here
          both are priced, so you are indifferent across the whole surface.
        </p>
        <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 10px", lineHeight: 1.5 }}>
          Your minimum deposit sits on top of the protocol's own floor, which rises with
          the square root of term and with the risk ceiling you set above.
          {floorShortBps !== undefined && floorLongBps !== undefined && (
            <> At <strong>{TIER_LABELS[maxTier]}</strong> the floor runs from{" "}
              <strong>{(Number(floorShortBps) / 100).toFixed(1)}%</strong> at {minTermDays}d to{" "}
              <strong>{(Number(floorLongBps) / 100).toFixed(1)}%</strong> at {maxTermDays}d.</>
          )}
          {" "}Whichever is higher binds, so setting yours low does not expose you below
          the floor — it just means the floor is what applies.
          {/* Information, not an error: the floor protects the lender either
              way. It used to turn the whole paragraph red, which read as a
              mistake in the form. */}
          {belowFloor && (
            <span style={{ color: "var(--slate)" }}> Yours is under the floor at the long end, so borrowers
            taking longer terms will be asked for more than you advertised.</span>
          )}
        </p>

        <Row2>
          <Field label="Base rate (% APR)">
            <input value={baseApr} onChange={(e) => setBaseApr(e.target.value)} className="input" />
          </Field>
          <Field label="Per day of term (bps)">
            <input value={termPremium} onChange={(e) => setTermPremium(e.target.value)} className="input" />
          </Field>
        </Row2>
        <Row2>
          <Field label="Credit per % of extra deposit (bps)">
            <input value={depositCredit} onChange={(e) => setDepositCredit(e.target.value)} className="input" />
          </Field>
          <Field label="Minimum deposit (%)">
            <input value={minDeposit} onChange={(e) => setMinDeposit(e.target.value)} className="input" />
          </Field>
          <Field label="Rate floor (% APR)">
            <input value={minApr} onChange={(e) => setMinApr(e.target.value)} className="input" />
          </Field>
        </Row2>

        <div style={{ background: "var(--ink)", border: "1px solid var(--hairline)", borderRadius: 8, padding: "12px 14px", margin: "0 0 12px" }}>
          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 8px" }}>What a borrower would pay</p>
          <Line label={`${minTermDays}d at ${(bindShort / 100).toFixed(1)}% deposit`} value={fmtApr(cheapest)} />
          <Line label={`${maxTermDays}d at ${(bindLong / 100).toFixed(1)}% deposit`} value={fmtApr(dearest)} emphasis />
          <Line label={`${maxTermDays}d at ${((bindLong + 2000) / 100).toFixed(1)}% deposit`} value={fmtApr(generous)} />
          {bindLong > preview.minDepositBps && (
            <p style={{ fontSize: 12, color: "var(--slate)", margin: "8px 0 0", lineHeight: 1.5 }}>
              Quoted at the deposit a borrower must actually post. At the long end the protocol's
              floor exceeds your {minDeposit}% minimum, so that is the figure that applies — and
              the rate you receive is the undiscounted one, because a borrower earns no credit for
              deposit they had no choice about.
            </p>
          )}
        </div>

        <p style={{ fontSize: 12, color: "var(--parch)", margin: "8px 0 8px", fontWeight: 600 }}>Insurance contribution</p>
        <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 10px", lineHeight: 1.5 }}>
          The protocol may take a share of your interest to fund the insurance pool that
          protects your principal.{" "}
          {currentSkimPct !== undefined && (
            <>It is <strong>{currentSkimPct}%</strong> of interest today. </>
          )}
          Set the most you agree to. If the protocol later raises it above your figure, this
          mandate simply stops filling until you republish — you are never charged more than
          you agreed.
        </p>
        <Row2>
          <Field label="Most of your interest it may take (%)">
            <input value={skimText} onChange={(e) => setSkimCeiling(e.target.value)} className="input" />
          </Field>
        </Row2>
        {skimBelowCurrent && (
          <p style={{ fontSize: 12, color: "var(--slate)", margin: "-4px 0 12px", lineHeight: 1.5 }}>
            That is below today's {currentSkimPct}%, so borrowers cannot fill this mandate unless
            the protocol lowers its rate.
          </p>
        )}

        <ActionButton
          label="Publish mandate"
          primary={!totalBelowMax && !termTooLong && !skimInvalid && !skimBelowCurrent}
          disabled={totalBelowMax || termTooLong || wantedTotal === undefined || skimInvalid || skimBelowCurrent}
          disabledReason={
            skimInvalid
              ? "Enter an insurance contribution between 0 and 100%."
              : skimBelowCurrent
              ? `Raise the insurance contribution to at least today's ${currentSkimPct}%, or the mandate cannot be filled.`
              : termTooLong
              ? `${TIER_LABELS[maxTier]} loans can run at most ${tierMaxDays} day${tierMaxDays === 1 ? "" : "s"} — lower the longest term, or choose a safer risk ceiling.`
              : totalBelowMax
              ? "Total capacity is below the maximum per loan."
              : "Enter a total capacity."
          }
          loading={busy}
          onClick={publish}
        />
        {publishError && (
          <p style={{ fontSize: 12, color: "var(--brick)", marginTop: 10 }}>
            The contract would refuse this mandate: {publishError}
          </p>
        )}
        {justPublished && (
          <p style={{ fontSize: 12, color: "var(--sage)", marginTop: 10 }}>
            Published — it is live below and borrowers can fill it now.
          </p>
        )}
        {error && <p style={{ fontSize: 12, color: "var(--brick)", marginTop: 10 }}>{error.shortMessage || error.message}</p>}
      </div>

      {/* Live mandates only. Expired and cancelled ones are on the History
          page, so this list stays the set that borrowers can actually fill. */}
      {mandates.length > live.length && (
        <p className="note" style={{ margin: "16px 0 0" }}>
          {mandates.length - live.length} past mandate{mandates.length - live.length === 1 ? " is" : "s are"} in{" "}
          <Link to="/history">loan history</Link>.
        </p>
      )}
      {live.length > 0 && (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", margin: "20px 0 8px" }}>
            <p style={{ ...sectionLabelStyle, margin: 0 }}>Your live mandates</p>
            {live.length > 1 && (
              <button onClick={cancelAll} disabled={busy} style={smallDangerButtonStyle}>
                Cancel all ({live.length})
              </button>
            )}
          </div>

          {/* One transaction kills every mandate. If withdrawing during a rate
              move were expensive, the rational move would be to leave stale
              mandates standing — and a book of mispriced offers is worse than
              an empty one. */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {live.map((m) => (
              <div key={m.id} style={{ ...cardStyle, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <p style={{ fontSize: 12, color: "var(--parch)", margin: "0 0 3px" }}>
                    {formatTokenAmount(m.minPrincipal, decimals)}–{formatTokenAmount(m.maxPrincipal, decimals)} {m.symbol}
                    {" · "}{m.minTermSeconds / DAY}–{m.maxTermSeconds / DAY}d{" · "}{m.maxTierLabel}
                  </p>
                  <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 2px" }}>
                    lent {formatTokenAmount(m.filled, decimals)} of {formatTokenAmount(m.totalCapacity, decimals)}{" "}
                    {m.symbol} · {formatTokenAmount(m.remaining, decimals)} remaining
                  </p>
                  <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: 0 }}>
                    {!m.isLive
                      ? "no longer live"
                      : m.remaining === 0n
                      ? "fully lent — no further fills"
                      : `fillable now: ${formatTokenAmount(m.fillable, decimals)} ${m.symbol}`}
                    {" · "}insurance contribution up to {m.maxInsuranceSkimRateBps / 100}% of interest
                  </p>
                  {m.isLive && currentSkimBps !== undefined && Number(currentSkimBps) > m.maxInsuranceSkimRateBps && (
                    <p style={{ fontSize: 12, color: "var(--slate)", margin: "3px 0 0" }}>
                      Paused: the protocol now takes {currentSkimPct}% of interest, above the{" "}
                      {m.maxInsuranceSkimRateBps / 100}% you agreed. Republish to accept the new rate.
                    </p>
                  )}
                </div>
                {m.isLive && (
                  <button onClick={() => cancelOne(m.id)} disabled={busy} style={smallDangerButtonStyle}>
                    Cancel
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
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
  return bps == null ? "—" : `${(bps / 100).toFixed(2)}% APR`;
}

function Line({ label, value, emphasis }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
      <span style={{ fontSize: 11, color: "var(--parch-dim)" }}>{label}</span>
      <span className="mono" style={{
        fontSize: 12,
        color: emphasis ? "var(--brass)" : "var(--parch-dim)",
        fontWeight: emphasis ? 600 : 400,
      }}>{value}</span>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div style={{ marginBottom: 12, flex: 1 }}>
      <label style={{ fontSize: 12, color: "var(--parch-dim)", display: "block", marginBottom: 6 }}>{label}</label>
      {children}
    </div>
  );
}

function Row2({ children }) {
  return <div className="row2">{children}</div>;
}

const sectionLabelStyle = { fontSize: 13, fontWeight: 600, color: "var(--parch)", margin: "0 0 8px" };

const cardStyle = {
  background: "var(--panel)",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  padding: "18px 20px",
};


const smallDangerButtonStyle = {
  background: "transparent",
  color: "var(--brick)",
  border: "1px solid var(--brick)",
  borderRadius: 6,
  padding: "5px 11px",
  fontSize: 12,
  fontWeight: 500,
  cursor: "pointer",
};
