import { useState, useEffect } from "react";
import { useAccount, useChainId, useReadContract, useWriteContract, useWaitForTransactionReceipt, usePublicClient } from "wagmi";
import { parseUnits, isAddress } from "viem";
import { VAULT_FACTORY_ABI, ASSET_REGISTRY_ABI, ERC20_ABI, INSURANCE_POOL_ABI } from "../config/abis.js";
import { getContractsForChain, isPlaceholder, symbolForToken, ZERO_ADDRESS } from "../config/contracts.js";
import { TIER_LABELS } from "../hooks/useVaultData.js";
import { MandatePanel } from "./MandatePanel.jsx";
import { useLenderBook } from "../hooks/useLenderBook.js";
import { useLatestVault } from "../hooks/useLatestVault.js";
import { useVaultSelection } from "../hooks/useVaultSelection.js";
import { UnclaimedBanner } from "./HistoryPage.jsx";
import { HeldInsuranceClaim } from "./HeldInsuranceClaim.jsx";
import { LenderProtection } from "./LoanPanels.jsx";
import { Link } from "react-router-dom";
import { useVaultData } from "../hooks/useVaultData.js";
import { useEligibility } from "../hooks/useEligibility.js";
import { recommendedDeposit } from "../utils/deposit.js";
import { formatTokenAmount, formatPercent, shortAddress } from "../utils/format.js";
import { VaultStatement } from "./VaultStatement.jsx";
import { VaultActions } from "./VaultActions.jsx";
import { KycGate } from "./KycGate.jsx";
import { ActionButton } from "./ActionButton.jsx";
import { InfoTip } from "./InfoTip.jsx";
import { ContactButton } from "./ContactDialog.jsx";
import "../lend.css";

// Direct originations through this interface pass ZERO_ADDRESS as referrer.
// A platform integrating Covenza as a lending backend would pass its own
// address and earn a share of the protocol fee.

// abis.js already exports pre-parsed ABIs — do not re-wrap in parseAbi().
const factoryAbi = VAULT_FACTORY_ABI;
const assetRegistryAbi = ASSET_REGISTRY_ABI;
const erc20Abi = ERC20_ABI;

function tryParseUnits(value, decimals) {
  if (!value || decimals === undefined || decimals === null) return undefined;
  try {
    const parsed = parseUnits(value, decimals);
    return parsed > 0n ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function tryBigInt(value) {
  if (!value) return undefined;
  try {
    const parsed = BigInt(value);
    return parsed > 0n ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Group E4 rewrite. v1 was single-asset (ETH only) and originated a vault
 * in one payable transaction. v2 is multi-asset and ERC20-native — every
 * origination is now two on-chain steps:
 *
 *   1. approve() — the lender authorizes the VaultFactory to pull
 *      `principal + insuranceSkim` of the chosen asset (quoteInsuranceSkim
 *      tells us the exact skim amount up front, per FR-8/insurance pool
 *      funding).
 *   2. deployVault() — non-payable, 7 args, asset-first (see abis.js).
 *
 * Both are modeled as one `pendingAction` state ("approve" | "deploy")
 * over a single writeContract/waitForReceipt pair, since they're always
 * sequential (approve, wait, then deploy) and never concurrent — same
 * shape as OperatorTab's revokingAddress pattern.
 *
 * October 2026 — brought up to the contracts frozen for audit:
 *
 *   - Lenders are screened too. The factory requires requiredLenderClaims
 *     (sanctions screening by default) of the lender at every origination,
 *     mandate fills included, so an unscreened lender's mandates would sit on
 *     the board unfillable. Publishing and originating are gated here; the
 *     book and existing vaults stay visible either way.
 *   - The borrower check is eligibility (claims and expiry), not "verified",
 *     and a lender cannot lend to themselves.
 *   - The insurance note states both limits on a draw: the per-loan cap and
 *     the share of the pool's reserve any one settlement may take (item 8).
 *   - Each vault card carries its actions. A lender whose borrower went quiet
 *     can settle, settle in kind, cancel an unfunded loan and claim a refused
 *     payout from here rather than from a script.
 *
 * December 2026 (partner review): laid out for a partner reading it for the
 * first time. A heading; "your lending at a glance" and open loans once there
 * are any; "Make a lending offer" (MandatePanel) as four steps with a live
 * summary; "Lend to someone you know" (direct origination) folded away at the
 * bottom; and the lender's own risk panel (BRD REG-4). Plain words on screen:
 * lending offer (mandate), protection reserve (insurance pool), risk level
 * (tier). Every check and contract call is unchanged.
 */
export function LenderTab() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const registryReady = !isPlaceholder(contracts.assetRegistry) && !isPlaceholder(contracts.vaultFactory);

  const [selectedAsset, setSelectedAsset] = useState("");
  const [borrower, setBorrower] = useState("");
  const [principal, setPrincipal] = useState("");
  const [feeRatePercent, setFeeRatePercent] = useState("3"); // e.g. "3" = 3%, charged in full regardless of early or on-time close
  const [depositRequired, setDepositRequired] = useState("");
  const [durationValue, setDurationValue] = useState("7");
  const [shortMode, setShortMode] = useState(false);
  const [pendingAction, setPendingAction] = useState(null); // "approve" | "deploy" | null

  const publicClient = usePublicClient();

  // --- Whitelisted assets ---
  const { data: whitelistedAssets } = useReadContract({
    address: contracts.assetRegistry,
    abi: assetRegistryAbi,
    functionName: "getWhitelistedAssets",
    query: { enabled: registryReady },
  });

  const assets = whitelistedAssets || [];

  useEffect(() => {
    if (!selectedAsset && assets.length > 0) setSelectedAsset(assets[0]);
  }, [assets, selectedAsset]);

  const selectedSymbol = selectedAsset ? symbolForToken(chainId, selectedAsset) : "";

  const { data: decimals } = useReadContract({
    address: selectedAsset,
    abi: erc20Abi,
    functionName: "decimals",
    query: { enabled: Boolean(selectedAsset) },
  });

  // --- Eligibility: this wallet as lender, the counterparty as borrower ---
  const lenderElig = useEligibility(address, "lender");

  const borrowerIsValidAddress = isAddress(borrower);
  const borrowerIsSelf =
    borrowerIsValidAddress && address && borrower.toLowerCase() === address.toLowerCase();
  const borrowerElig = useEligibility(borrowerIsValidAddress ? borrower : undefined, "borrower");

  // --- Amount parsing ---
  const parsedPrincipal = tryParseUnits(principal, decimals);
  const parsedDeposit = tryParseUnits(depositRequired, decimals);
  // The rate the lender enters is now an ANNUAL rate. 3% means 3% per year,
  // accruing pro-rata — so the absolute interest depends on the term, and
  // every quote below has to be told the duration.
  const aprBps = feeRatePercent ? Math.round(parseFloat(feeRatePercent) * 100) : NaN;
  const aprValid = Number.isFinite(aprBps) && aprBps > 0;
  const durationBigInt = tryBigInt(durationValue);

  // The risk ceiling. This is the lender's only control over what the borrower
  // does with the money AFTER terms are agreed — without it, a lender pricing
  // for WETH exposure can end up backing a memecoin position they never had a
  // chance to price.
  const [maxTier, setMaxTier] = useState(0);

  const quoteArgs = [
    parsedPrincipal ?? 0n,
    BigInt(aprValid ? aprBps : 0),
    durationBigInt ?? 0n,
    shortMode,
  ];
  const quotesReady = Boolean(parsedPrincipal) && aprValid && durationBigInt !== undefined && durationBigInt > 0n;

  // What the loan earns if it runs to term. The lender's headline number.
  const { data: fullTermFee } = useReadContract({
    address: contracts.vaultFactory,
    abi: factoryAbi,
    functionName: "quoteFullTermFee",
    args: quoteArgs,
    query: { enabled: quotesReady },
  });

  const { data: insuranceSkim } = useReadContract({
    address: contracts.vaultFactory,
    abi: factoryAbi,
    functionName: "quoteInsuranceSkim",
    args: quoteArgs,
    query: { enabled: quotesReady },
  });

  // The lender is paying a skim for insurance, so the limit of that insurance
  // belongs next to the price of it. Read live rather than hardcoded — the cap
  // is operator-configurable and a stale number here would be a false promise.
  const insuranceReady = !isPlaceholder(contracts.insurancePool);
  const { data: drawCapBps } = useReadContract({
    address: contracts.insurancePool,
    abi: INSURANCE_POOL_ABI,
    functionName: "drawCapBps",
    query: { enabled: insuranceReady },
  });

  // The second limit (item 8): one settlement may take at most this share of
  // the asset's reserve, so a single loss cannot empty the pool for everyone
  // behind it. On a small pool this binds long before the per-loan cap does.
  const { data: maxDrawShareBps } = useReadContract({
    address: contracts.insurancePool,
    abi: INSURANCE_POOL_ABI,
    functionName: "maxDrawShareBps",
    query: { enabled: insuranceReady },
  });

  const { data: reserve } = useReadContract({
    address: contracts.insurancePool,
    abi: INSURANCE_POOL_ABI,
    functionName: "reserveOf",
    args: [selectedAsset],
    query: { enabled: insuranceReady && Boolean(selectedAsset) },
  });

  // Deposit floor rises with the SQUARE ROOT of term and with the tier's
  // assumed volatility, so it moves as the lender adjusts either. Read live
  // rather than recomputed here — the contract is the authority and getting
  // the fixed-point arithmetic subtly different would be worse than useless.
  const { data: minDeposit } = useReadContract({
    address: contracts.vaultFactory,
    abi: factoryAbi,
    functionName: "quoteMinimumDeposit",
    args: [parsedPrincipal ?? 0n, maxTier, durationBigInt ?? 0n, shortMode],
    query: {
      enabled: Boolean(parsedPrincipal) && durationBigInt !== undefined && durationBigInt > 0n,
    },
  });

  const { data: tierCfg } = useReadContract({
    address: contracts.assetRegistry,
    abi: assetRegistryAbi,
    functionName: "tierConfig",
    args: [maxTier],
    query: { enabled: registryReady },
  });

  const depositBelowFloor =
    parsedDeposit !== undefined && minDeposit !== undefined && parsedDeposit < minDeposit;

  const requiredApproval =
    parsedPrincipal !== undefined ? parsedPrincipal + (insuranceSkim || 0n) : undefined;

  // Protocol fee is an ADD-ON charged to the borrower at settlement — it
  // does not reduce the lender's return and is not part of what the lender
  // approves here. Surfaced so the origination form shows the borrower's
  // true all-in cost rather than just the headline fee.
  const { data: protocolFee } = useReadContract({
    address: contracts.vaultFactory,
    abi: factoryAbi,
    functionName: "quoteProtocolFee",
    args: quoteArgs,
    query: { enabled: quotesReady && registryReady },
  });

  const { data: allowance, refetch: refetchAllowance } = useReadContract({
    address: selectedAsset,
    abi: erc20Abi,
    functionName: "allowance",
    args: [address, contracts.vaultFactory],
    query: { enabled: Boolean(selectedAsset) && Boolean(address) },
  });

  const needsApproval =
    requiredApproval !== undefined && (allowance === undefined || allowance < requiredApproval);

  // --- Deposit-model hint (Group E3's model, applied here at origination) ---
  const durationDays = !shortMode ? Number(durationValue) : null;
  const depositHint =
    selectedSymbol && durationDays > 0 ? recommendedDeposit(selectedSymbol, durationDays) : null;

  function applyRecommended(pct) {
    if (!depositHint || parsedPrincipal === undefined || decimals === undefined) return;
    const suggested = (Number(principal) * pct).toFixed(decimals);
    setDepositRequired(suggested);
  }

  // --- Writes (single pair, sequential approve-then-deploy) ---
  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const { isLoading: isConfirming, data: receipt } = useWaitForTransactionReceipt({ hash });
  // A reverted transaction still produces a receipt; only "success" counts.
  const isSuccess = receipt?.status === "success";
  const reverted = receipt?.status === "reverted";

  const { allVaults, refetch: refetchVaultList } = useLatestVault(address, "lender");
  // Open loans only; closed ones are on the History page (26 October 2026).
  const { vaults: openVaults, refetch: refetchOpen } = useVaultSelection(allVaults, { activeOnly: true });
  const closedCount = (allVaults || []).length - openVaults.length;

  useEffect(() => {
    if (!isSuccess) return;
    if (pendingAction === "approve") {
      refetchAllowance();
    } else if (pendingAction === "deploy") {
      refetchVaultList();
      setBorrower("");
      setPrincipal("");
      setDepositRequired("");
    }
    setPendingAction(null);
    reset();
  }, [isSuccess]);

  if (!isConnected) {
    return <EmptyState message="Connect the lender wallet to lend." />;
  }

  if (!registryReady) {
    return (
      <EmptyState message="The Trading Vault contracts aren't deployed on this network yet." />
    );
  }

  const lenderBlocked = lenderElig.eligible === false;

  const disabled =
    lenderBlocked ||
    !selectedAsset ||
    !borrowerIsValidAddress ||
    borrowerIsSelf ||
    borrowerElig.eligible !== true ||
    !aprValid ||
    depositBelowFloor ||
    parsedPrincipal === undefined ||
    parsedDeposit === undefined ||
    durationBigInt === undefined;

  const disabledReason = lenderBlocked
    ? "This wallet needs an identity check before it can lend (see above)."
    : !selectedAsset
    ? "Choose a currency."
    : !borrowerIsValidAddress
    ? "Enter the borrower's wallet address."
    : borrowerIsSelf
    ? "You cannot lend to your own wallet."
    : borrowerElig.eligible === undefined
    ? "Checking the borrower's identity check..."
    : borrowerElig.eligible === false
    ? "This wallet has not passed the identity check to borrow."
    : !aprValid
    ? "Enter a rate above 0%."
    : depositBelowFloor
    ? "The deposit is below the minimum for this risk level and loan length."
    : parsedPrincipal === undefined
    ? "Enter the loan amount."
    : parsedDeposit === undefined
    ? "Enter the deposit."
    : durationBigInt === undefined
    ? "Enter the loan length."
    : null;

  const busy = (isPending || isConfirming) && pendingAction !== null;

  async function approve() {
    if (requiredApproval === undefined) return;
    setPendingAction("approve");
    try {
      const fees = await publicClient.estimateFeesPerGas();
      writeContract({
        address: selectedAsset,
        abi: erc20Abi,
        functionName: "approve",
        args: [contracts.vaultFactory, requiredApproval],
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
    } catch {
      setPendingAction(null);
    }
  }

  async function originate() {
    setPendingAction("deploy");
    try {
      const fees = await publicClient.estimateFeesPerGas();
      writeContract({
        address: contracts.vaultFactory,
        abi: factoryAbi,
        // WithTier, not plain deployVault: the plain form defaults the ceiling
        // to Speculative, which preserves pre-tier behaviour but grants the
        // lender no protection at all.
        functionName: "deployVaultWithTier",
        args: [
          selectedAsset,
          borrower,
          parsedPrincipal,
          BigInt(aprBps),
          durationBigInt,
          shortMode,
          parsedDeposit,
          ZERO_ADDRESS,          // referrer — direct origination, no integrator
          maxTier,
        ],
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
    } catch {
      setPendingAction(null);
    }
  }

  const currencyPicker = (
    <div className="ld-field" style={{ marginBottom: 12 }}>
      <span className="ld-field-label">Currency</span>
      <AssetSwitcher assets={assets} chainId={chainId} value={selectedAsset} onChange={setSelectedAsset} />
    </div>
  );

  return (
    <div className="ld">
      <header className="ld-head">
        <p className="ld-kicker">Trading Vault · Lend</p>
        <h1 className="ld-title">Lend on the Trading Vault</h1>
        <p className="ld-sub">
          Offer a loan on your own terms. Your money stays in your wallet until a borrower takes the
          offer, and every borrower has passed an identity check.
        </p>
      </header>

      <UnclaimedBanner address={address} />
      <HeldInsuranceClaim />

      {lenderBlocked && (
        <section className="ld-blocked" aria-labelledby="ld-blocked-title">
          <div className="ld-blocked-text">
            <h2 id="ld-blocked-title" className="ld-subtitle">This wallet needs an identity check to lend</h2>
            <p className="note" style={{ fontSize: 14, margin: 0 }}>
              Every lender and borrower must pass one; the contracts enforce it. In the demo we set this
              up for you. If you already have a check from a recognised provider, present it below.
            </p>
          </div>
          <ContactButton
            label="Request demo access"
            buttonClassName="btn btn-primary btn-auto"
            kicker="Demo access"
            title="Request demo access"
            text="Tell us which product you'd like to try. We'll set up a test wallet with test tokens and the identity check, and walk you through it."
            subject="Covenza demo access"
          />
        </section>
      )}
      {lenderBlocked && <KycGate address={address} role="lender" onEligible={lenderElig.refetch} />}

      {!lenderBlocked && (
        <section className="ld-section" aria-labelledby="ld-offer-title">
          <div className="ld-section-head">
            <div>
              <p className="ld-section-kicker">For any verified borrower</p>
              <h2 id="ld-offer-title" className="ld-section-title">Make a lending offer</h2>
            </div>
          </div>
          <MandatePanel
            selectedAsset={selectedAsset}
            selectedSymbol={selectedSymbol}
            decimals={decimals}
            currencyPicker={currencyPicker}
          />
        </section>
      )}

      {/* December 2026: the offer comes first (it is what the page is for);
          a lender's loans follow as a compact list, with any that need action
          at the top. Closed loans are in History. */}
      <LenderLoans
        allVaults={allVaults}
        openVaults={openVaults}
        closedCount={closedCount}
        onClosed={() => { refetchOpen(); refetchVaultList(); }}
      />

      {!lenderBlocked && (
        <details className="ld-direct">
          <summary>
            <span className="ld-direct-title">Lend to someone you know</span>
            <span className="ld-direct-sub">Fixed terms for one named borrower, who can only take them once you send them.</span>
          </summary>
          <div className="ld-direct-body">
            {currencyPicker}

            <div className="ld-row3">
              <div className="ld-field" style={{ flex: 2 }}>
                <label className="ld-field-label" htmlFor="ld-borrower">Borrower's wallet address</label>
                <input
                  id="ld-borrower"
                  value={borrower}
                  onChange={(e) => setBorrower(e.target.value)}
                  placeholder="0x..."
                  className="input"
                />
              </div>
            </div>
            {borrowerIsValidAddress && (
              <p className={`ld-hint${borrowerIsSelf || borrowerElig.eligible === false ? " bad" : borrowerElig.eligible ? " good" : ""}`}>
                {borrowerIsSelf
                  ? "That is your own wallet. The contracts refuse a loan to yourself."
                  : borrowerElig.eligible === undefined
                  ? "Checking their identity check..."
                  : borrowerElig.eligible
                  ? `Identity check passed, valid until ${new Date(borrowerElig.validUntil * 1000).toLocaleDateString()}`
                  : borrowerElig.reason || "This wallet has not passed the identity check to borrow."}
              </p>
            )}

            <div className="ld-row3">
              <div className="ld-field">
                <label className="ld-field-label" htmlFor="ld-principal">Loan amount ({selectedSymbol || "—"})</label>
                <input id="ld-principal" value={principal} onChange={(e) => setPrincipal(e.target.value)} className="input" placeholder="0.0" inputMode="decimal" />
              </div>
              <div className="ld-field">
                <label className="ld-field-label" htmlFor="ld-deposit">Deposit they put down ({selectedSymbol || "—"})</label>
                <input id="ld-deposit" value={depositRequired} onChange={(e) => setDepositRequired(e.target.value)} className="input" placeholder="0.0" inputMode="decimal" />
              </div>
            </div>

            {depositHint && (
              <p className="ld-hint">
                Suggested deposit for {durationDays} days in {selectedSymbol}: {formatPercent(depositHint.pct95)} or, more
                cautiously, {formatPercent(depositHint.pct99)} of the loan.{" "}
                <InfoTip label="The suggested deposit">
                  From Covenza's deposit model: the deposit that would cover the loss on the riskiest
                  approved assets over this length in 95% (or 99%) of past market moves. A suggestion
                  only; the contracts enforce their own minimum, shown below.
                </InfoTip>{" "}
                {parsedPrincipal !== undefined && (
                  <>
                    <button type="button" onClick={() => applyRecommended(depositHint.pct95)} className="ld-link">
                      Use {formatPercent(depositHint.pct95)}
                    </button>{" · "}
                    <button type="button" onClick={() => applyRecommended(depositHint.pct99)} className="ld-link">
                      Use {formatPercent(depositHint.pct99)}
                    </button>
                  </>
                )}
              </p>
            )}

            <div className="ld-row3">
              <div className="ld-field">
                <label className="ld-field-label" htmlFor="ld-rate">Rate (% a year)</label>
                <input id="ld-rate" value={feeRatePercent} onChange={(e) => setFeeRatePercent(e.target.value)} className="input" inputMode="decimal" />
              </div>
              <div className="ld-field">
                <label className="ld-field-label" htmlFor="ld-length">{shortMode ? "Loan length (seconds)" : "Loan length (days)"}</label>
                <input id="ld-length" value={durationValue} onChange={(e) => setDurationValue(e.target.value)} className="input" inputMode="numeric" />
              </div>
            </div>

            <div className="ld-field" style={{ marginBottom: 12 }}>
              <span className="ld-field-label">What the borrower may buy</span>
              <div className="ld-seg" role="group" aria-label="What the borrower may buy">
                {[0, 1, 2].map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`ld-seg-btn${maxTier === t ? " active" : ""}`}
                    aria-pressed={maxTier === t}
                    onClick={() => setMaxTier(t)}
                  >
                    {TIER_LABELS[t]}
                  </button>
                ))}
              </div>
            </div>

            {/* The deposit floor is the actual risk control, so it is shown as a
                live figure rather than left to be discovered on a revert. */}
            {minDeposit !== undefined && minDeposit > 0n && (
              <p className={`ld-hint${depositBelowFloor ? " bad" : ""}`}>
                Minimum deposit for this risk level and length:{" "}
                <strong>{formatTokenAmount(minDeposit, decimals)} {selectedSymbol}</strong>
                {parsedPrincipal !== undefined && parsedPrincipal > 0n && (
                  <> ({(Number(minDeposit * 10000n / parsedPrincipal) / 100).toFixed(1)}% of the loan)</>
                )}
                {depositBelowFloor && <>. The deposit entered is below this and would be refused.</>}
                {tierCfg && tierCfg[0] > 0n && (
                  <>
                    {" "}
                    <InfoTip label="How the minimum is set">
                      It assumes {Number(tierCfg[0]) / 100}% yearly price volatility for this risk level, and
                      rises with the square root of the loan's length.
                    </InfoTip>
                  </>
                )}
              </p>
            )}

            <p className="ld-hint">
              Interest accrues only for the time the loan is open, so a borrower who closes early owes less.
              {fullTermFee !== undefined && fullTermFee > 0n && (
                <> Held to the end date this loan earns you {formatTokenAmount(fullTermFee, decimals)} {selectedSymbol}, the most it can.</>
              )}
              {insuranceSkim !== undefined && insuranceSkim > 0n && (
                <> A reserve contribution of {formatTokenAmount(insuranceSkim, decimals)} {selectedSymbol} is taken from you
                when the loan opens, priced on the full length.</>
              )}
            </p>

            {/* What the reserve does NOT cover, stated before the loan rather
                than discovered at closing. */}
            {drawCapBps != null && (
              <p className="ld-hint">
                <strong>What the protection reserve covers.</strong> After the borrower's deposit, it pays the
                lesser of <strong>{Number(drawCapBps) / 100}% of the loan</strong>
                {maxDrawShareBps != null && (
                  <> and <strong>{Number(maxDrawShareBps) / 100}% of the {selectedSymbol} reserve</strong></>
                )}
                {reserve != null && decimals !== undefined && (
                  <> (now {formatTokenAmount(reserve, decimals)} {selectedSymbol}
                    {maxDrawShareBps != null && (
                      <>, so at most {formatTokenAmount((reserve * maxDrawShareBps) / 10000n, decimals)} {selectedSymbol}</>
                    )})</>
                )}
                . A larger loss is yours.
              </p>
            )}

            {/* Time-weighting interest shrinks the buffer that absorbs a loss
                before the deposit is touched; on a very short loan it is close
                to nothing. */}
            {fullTermFee !== undefined && parsedPrincipal !== undefined && parsedPrincipal > 0n &&
             fullTermFee * 200n < parsedPrincipal && (
              <p className="ld-hint bad">
                A short loan at this rate earns under 0.5% of the loan in interest, so almost nothing absorbs a
                loss before the deposit does. Consider asking for a larger deposit.
              </p>
            )}

            {protocolFee !== undefined && protocolFee > 0n && (
              <p className="ld-hint">
                The borrower also pays a {formatTokenAmount(protocolFee, decimals)} {selectedSymbol} protocol fee when
                the loan closes. It does not reduce your return: it is taken only from what is left for the
                borrower once you are paid in full.
              </p>
            )}

            <label className="ld-check">
              <input type="checkbox" checked={shortMode} onChange={(e) => setShortMode(e.target.checked)} />
              Test mode: count the loan length in seconds, not days (to try closing quickly)
            </label>

            <div style={{ display: "flex", gap: 10, marginTop: 6, maxWidth: 360 }}>
              {needsApproval ? (
                <ActionButton
                  label={`Approve ${selectedSymbol}`}
                  primary={!disabled}
                  disabled={disabled}
                  disabledReason={disabledReason}
                  loading={busy && pendingAction === "approve"}
                  onClick={approve}
                />
              ) : (
                <ActionButton
                  label="Open the loan"
                  primary={!disabled}
                  disabled={disabled}
                  disabledReason={disabledReason}
                  loading={busy && pendingAction === "deploy"}
                  onClick={originate}
                />
              )}
            </div>

            {error && <p className="ld-hint bad" style={{ marginTop: 12 }}>{error.shortMessage || error.message}</p>}
            {reverted && !error && (
              <p className="ld-hint bad" style={{ marginTop: 12 }}>
                The transaction went through but was refused by the contracts. Nothing moved.
              </p>
            )}
          </div>
        </details>
      )}

      <LenderRisks drawCapBps={drawCapBps} />
    </div>
  );
}

/**
 * The lender's own risk disclosure (BRD REG-4), with the live cap. Never
 * animated.
 */
function LenderRisks({ drawCapBps }) {
  const cap = drawCapBps != null ? `${Number(drawCapBps) / 100}%` : "a capped share";
  return (
    <section className="ld-risk" aria-labelledby="ld-risk-title">
      <h2 id="ld-risk-title" className="ld-subtitle">What you risk as a lender</h2>
      <ul>
        <li>You are protected first by the borrower's deposit, then by the protection reserve, up to {cap} of the loan.</li>
        <li>The reserve is also limited by its own size, and does not cover interest.</li>
        <li>Any loss beyond both is yours. Nothing is liquidated mid-term, so a loss is only counted when the loan closes.</li>
      </ul>
    </section>
  );
}

/**
 * "Your loans": a one-line summary of the lender's book, then each open loan
 * as a row that opens to its full statement and actions. Loans that need the
 * lender's attention (past their end date, or still waiting for the borrower's
 * deposit) are listed first.
 */
function LenderLoans({ allVaults, openVaults, closedCount, onClosed }) {
  const { book } = useLenderBook(allVaults);
  const hasBook = book && book.length > 0;
  if (!hasBook && openVaults.length === 0 && closedCount === 0) return null;

  return (
    <section className="ld-section" aria-labelledby="ld-loans-title">
      <div className="ld-section-head">
        <h2 id="ld-loans-title" className="ld-section-title">Your loans</h2>
        {closedCount > 0 && (
          <Link to="/history" style={{ fontSize: 13.5 }}>
            {closedCount} closed: loan history &rarr;
          </Link>
        )}
      </div>

      {hasBook && book.map((row) => <BookStrip key={row.symbol} row={row} />)}

      {openVaults.length > 0 ? (
        <div className="ld-loans">
          <div className="ld-loans-head" aria-hidden="true">
            <span>Borrower</span><span>Loan</span><span>Rate</span><span>Ends</span><span>Status</span><span />
          </div>
          <LoanRows vaults={openVaults} onClosed={onClosed} />
        </div>
      ) : (
        <p className="note" style={{ margin: 0, fontSize: 13.5 }}>No open loans right now.</p>
      )}
    </section>
  );
}

/**
 * The book for one currency, in one line. Shortfall is always shown, zero
 * included: a summary that only shows a loss once there is one teaches the
 * reader that its absence means safety, when it may only mean they have not
 * looked.
 */
function BookStrip({ row }) {
  const f = (v) => `${formatTokenAmount(v, row.decimals)} ${row.symbol}`;
  return (
    <div className="ld-strip">
      <StripItem label="Out on loan" value={f(row.outstanding)} />
      <StripItem label="Interest building" value={f(row.accruing)} />
      <StripItem label="Interest earned" value={f(row.interestEarned)} tone="good" />
      <StripItem label="Paid by the reserve" value={f(row.insuranceDrawn)} />
      <StripItem label="Shortfall" value={f(row.shortfall)} tone={row.shortfall > 0n ? "bad" : undefined} />
      {(row.inKindCount > 0) && (
        <p className="ld-hint" style={{ gridColumn: "1 / -1", margin: 0 }}>
          {row.inKindCount} loan{row.inKindCount > 1 ? "s were" : " was"} closed by handing you assets the vault could
          not sell; they are not counted in these cash figures.
        </p>
      )}
    </div>
  );
}

function StripItem({ label, value, tone }) {
  return (
    <div className="ld-strip-item">
      <span className="ld-strip-label">{label}</span>
      <span className={`ld-strip-value mono${tone ? ` ${tone}` : ""}`}>{value}</span>
    </div>
  );
}

/** Each open loan as one row; loans needing attention first. */
function LoanRows({ vaults, onClosed }) {
  // Rows read their own data, so ordering by attention happens through a
  // shared map the rows report into.
  const [attention, setAttention] = useState({});
  const report = (addr, needs) =>
    setAttention((m) => (m[addr] === needs ? m : { ...m, [addr]: needs }));
  const ordered = [...vaults].reverse().sort(
    (a, b) => Number(Boolean(attention[b.address])) - Number(Boolean(attention[a.address]))
  );
  return ordered.map((v) => (
    <LoanRow key={v.address} vaultAddress={v.address} onClosed={onClosed} report={report} />
  ));
}

function LoanRow({ vaultAddress, onClosed, report }) {
  const { vault, refetch } = useVaultData(vaultAddress);
  const awaitingDeposit = vault && vault.depositPaid === false;
  const pastEnd = vault && vault.isExpired;
  const needs = Boolean(awaitingDeposit || pastEnd);
  useEffect(() => { if (vault) report(vaultAddress, needs); }, [vault ? needs : undefined]);
  if (!vault) return null;

  const deadline = vault.deadline != null ? Number(vault.deadline) : undefined;
  const status = awaitingDeposit
    ? { text: "Waiting for deposit", tone: "wait" }
    : pastEnd
    ? { text: "Past end date: close it", tone: "act" }
    : { text: "Active", tone: "ok" };

  return (
    <details className={`ld-loan status-${status.tone}`}>
      <summary className="ld-loan-row">
        <span className="mono" data-label="Borrower">{shortAddress(vault.borrower)}</span>
        <span className="mono" data-label="Loan">{formatTokenAmount(vault.principal, vault.decimals)} {vault.symbol}</span>
        <span data-label="Rate">{vault.aprBps != null ? `${Number(vault.aprBps) / 100}% a year` : "—"}</span>
        <span data-label="Ends">{deadline ? endsIn(deadline) : "—"}</span>
        <span><span className={`ld-chip ${status.tone}`}>{status.text}</span></span>
        <span className="ld-loan-chev" aria-hidden="true">&#9662;</span>
      </summary>
      <div className="ld-loan-body">
        <VaultStatement vault={vault} />
        <LenderProtection vault={vault} />
        <VaultActions vault={vault} role="lender" onDone={() => { refetch(); onClosed?.(); }} />
      </div>
    </details>
  );
}

/** "in 3 days", "in 5 hours", "2 days ago" from a unix time. */
function endsIn(unix) {
  const secs = unix - Math.floor(Date.now() / 1000);
  const abs = Math.abs(secs);
  const unit = abs >= 86400 ? [Math.round(abs / 86400), "day"] : abs >= 3600 ? [Math.round(abs / 3600), "hour"] : [Math.max(1, Math.round(abs / 60)), "minute"];
  const text = `${unit[0]} ${unit[1]}${unit[0] === 1 ? "" : "s"}`;
  return secs >= 0 ? `in ${text}` : `${text} ago`;
}

function AssetSwitcher({ assets, chainId, value, onChange }) {
  if (assets.length === 0) {
    return <p className="note" style={{ fontSize: 13, margin: 0 }}>No currencies approved yet.</p>;
  }
  return (
    <div className="ld-seg" role="group" aria-label="Currency">
      {assets.map((asset) => (
        <button
          key={asset}
          type="button"
          className={`ld-seg-btn${asset === value ? " active" : ""}`}
          aria-pressed={asset === value}
          onClick={() => onChange(asset)}
        >
          {symbolForToken(chainId, asset)}
        </button>
      ))}
    </div>
  );
}

function EmptyState({ message }) {
  return (
    <div className="card" style={{ textAlign: "center", padding: "26px 22px", marginTop: 32 }}>
      <p className="note" style={{ fontSize: 14, margin: 0 }}>{message}</p>
    </div>
  );
}
