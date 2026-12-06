import { useState, useEffect, useRef } from "react";
import { useAccount, useChainId, useReadContract, useReadContracts, useWriteContract, useWaitForTransactionReceipt, usePublicClient } from "wagmi";
import { parseUnits, formatUnits } from "viem";
import { ERC20_ABI, ASSET_REGISTRY_ABI, VAULT_LENS_ABI } from "../config/abis.js";
import { getContractsForChain, isPlaceholder, symbolForToken } from "../config/contracts.js";
import { useLatestVault } from "../hooks/useLatestVault.js";
import { useVaultSelection } from "../hooks/useVaultSelection.js";
import { useSwapPreflight, explainTokenRefusal } from "../hooks/useSwapPreflight.js";
import { useVaultData } from "../hooks/useVaultData.js";
import { useVaultAction } from "../hooks/useVaultAction.js";
import { useHeldAssets } from "../hooks/useHeldAssets.js";
import { useExposureBudget } from "../hooks/useExposureBudget.js";
import { BorrowerLoanSummary } from "./LoanPanels.jsx";
import { useEligibility } from "../hooks/useEligibility.js";
import { useAttesters } from "../hooks/useAttesters.js";
import { useChainNow } from "../hooks/useChainNow.js";
import { VaultStatement } from "./VaultStatement.jsx";
import { VaultActions } from "./VaultActions.jsx";
import { MandateBoard } from "./MandateBoard.jsx";
import { ActionButton } from "./ActionButton.jsx";
import { KycGate } from "./KycGate.jsx";
import { UnclaimedBanner } from "./HistoryPage.jsx";
import { Link } from "react-router-dom";
import { formatTokenAmount } from "../utils/format.js";
import { InfoTip } from "./InfoTip.jsx";
import "../lend.css";
import "../borrow.css";

// abis.js already exports pre-parsed ABIs — do not re-wrap in parseAbi().
const erc20Abi = ERC20_ABI;
const assetRegistryAbi = ASSET_REGISTRY_ABI;

const FEE_LABELS = { 100: "0.01%", 500: "0.05%", 3000: "0.3%", 10000: "1%" };

function tryParseUnits(value, decimals) {
  if (!value || decimals === undefined || decimals === null) return undefined;
  try {
    const parsed = parseUnits(value, decimals);
    return parsed > 0n ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The borrower's view: eligibility, the mandate board, and one vault at a time.
 *
 * October 2026 — brought up to the contracts frozen for audit:
 *
 *   - Eligibility, not "verified". The factory checks isEligible(wallet,
 *     requiredBorrowerClaims) at every origination, and an attestation now
 *     expires and carries claims. A wallet admitted once can lapse; the gate
 *     reads the same question the factory asks.
 *   - No yield venue. Removed from the contracts before the audit (E-1).
 *   - The protocol names the pool. A swap must go through the pool the
 *     registry approved for the pair (KRAIT-003, item 20), and an open
 *     position keeps the pool it was bought through. The fee-tier picker is
 *     gone: it could only ever offer one tier the vault would accept.
 *   - The TWAP quote comes from VaultLens, which took over quoteSwapOut when
 *     the vault ran short of bytecode room.
 *   - Swap-back is bounded by what the vault RECORDED buying (heldAmount),
 *     not by its token balance, and is never filled below the TWAP less the
 *     tolerance whatever minimum is entered (KRAIT-001).
 *   - Settlement, in-kind settlement, cancellation and claims are in
 *     VaultActions, shared with the lender view.
 *
 *   minAmountOut on a swap is still the borrower's own slippage protection,
 *   enforced on-chain; the lens provides the TWAP reference and the vault's own
 *   acceptance floor so it is not a guess.
 *
 * December 2026 (partner review), stage 1: a heading and a three-step tracker
 * (identity check, choose an offer, manage your loan) on every state, the new
 * identity check (KycGate) and offers board (MandateBoard), and the borrower's
 * own risk panel (BRD REG-4). Stage 2 redoes managing a loan.
 */
export function BorrowerTab() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const publicClient = usePublicClient();

  const elig = useEligibility(address, "borrower");

  const { allVaults, refetch: refetchVaultList } = useLatestVault(address, "borrower");
  // Open loans only: closed ones are on the History page (26 October 2026).
  const {
    vaults: vaultList,
    loaded: vaultsLoaded,
    selected: latestVaultAddress,
    select: selectVault,
    refetch: refetchVaultStatuses,
  } = useVaultSelection(allVaults, { activeOnly: true });
  const hasClosedLoans = allVaults.length > vaultList.length;

  // When the loan on screen closes, it leaves this page for History. Say so,
  // rather than letting it silently vanish under the borrower's cursor.
  const [justClosed, setJustClosed] = useState(false);
  const shownVault = useRef(null);
  useEffect(() => {
    if (shownVault.current && !latestVaultAddress && vaultsLoaded) setJustClosed(true);
    if (latestVaultAddress) setJustClosed(false);
    shownVault.current = latestVaultAddress;
  }, [latestVaultAddress, vaultsLoaded]);

  const { vault, refetch: refetchVaultData } = useVaultData(latestVaultAddress);
  const { heldAssets, refetch: refetchHeldAssets } = useHeldAssets(
    latestVaultAddress,
    vault?.heldAssetCount || 0
  );

  // --- Deposit: approve (raw ERC20 write) then payDeposit (vault write) ---
  const [depositApproving, setDepositApproving] = useState(false);
  const { writeContract: writeApprove, data: approveHash, isPending: approvePending, error: approveError, reset: resetApprove } = useWriteContract();
  const { isLoading: approveConfirming, data: approveReceipt } = useWaitForTransactionReceipt({ hash: approveHash });
  const approveSuccess = approveReceipt?.status === "success";

  const { data: depositAllowance, refetch: refetchDepositAllowance } = useReadContract({
    address: vault?.asset,
    abi: erc20Abi,
    functionName: "allowance",
    args: [address, latestVaultAddress],
    query: { enabled: Boolean(vault?.asset) && Boolean(address) && Boolean(latestVaultAddress) },
  });

  const depositAction = useVaultAction();

  useEffect(() => {
    if (approveSuccess) {
      refetchDepositAllowance();
      setDepositApproving(false);
      resetApprove();
    }
  }, [approveSuccess]);

  useEffect(() => {
    if (depositAction.isSuccess) {
      refetchVaultData();
      depositAction.reset();
    }
  }, [depositAction.isSuccess]);

  // --- Directional swap ---
  const [swapAsset, setSwapAsset] = useState("");
  const [swapAmountIn, setSwapAmountIn] = useState("");
  const [swapMinOut, setSwapMinOut] = useState("");
  // December 2026: the "least you'll accept" is filled in with the vault's own
  // floor until the borrower types their own figure (decision of 6 Dec 2026).
  const [minOutTouched, setMinOutTouched] = useState(false);
  // Invest · Sell · Close the loan. null: the default for the loan's state.
  const [loanTab, setLoanTab] = useState(null);
  // The tracker's steps 2 and 3 are links on the manage-your-loan screen:
  // step 2 opens "Take another loan", step 3 goes to "Your loans".
  const [anotherOpen, setAnotherOpen] = useState(false);
  const anotherRef = useRef(null);
  const loansRef = useRef(null);
  function scrollTo(ref) {
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    setTimeout(() => ref.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }), 0);
  }
  function openAnother() { setAnotherOpen(true); scrollTo(anotherRef); }
  function goToLoans() { setAnotherOpen(false); scrollTo(loansRef); }
  const swapAction = useVaultAction();

  const { data: whitelistedAssets } = useReadContract({
    address: contracts.assetRegistry,
    abi: assetRegistryAbi,
    functionName: "getWhitelistedAssets",
    query: { enabled: !isPlaceholder(contracts.assetRegistry) },
  });

  const swapTargets = (whitelistedAssets || []).filter(
    (a) => vault && a.toLowerCase() !== vault.asset.toLowerCase()
  );

  // Per destination: the riskiest tier it has held since this loan began, and
  // the pool the registry approves for it against the loan asset. Both are
  // known from the asset and the vault alone, so a destination that can never
  // be used is marked the moment the selector renders.
  //
  // The tier read is highestTierSince, not tierOf, because that is what the
  // vault checks: re-tagging an asset safer must not admit it to a loan whose
  // lender agreed a ceiling against its old tier.
  const PER_TARGET = 2;
  const { data: targetResults } = useReadContracts({
    contracts: swapTargets.flatMap((a) => [
      {
        address: contracts.assetRegistry,
        abi: assetRegistryAbi,
        functionName: "highestTierSince",
        args: [a, BigInt(vault?.originatedAt ?? 0)],
      },
      {
        address: contracts.assetRegistry,
        abi: assetRegistryAbi,
        functionName: "poolFeeTier",
        args: [a, vault?.asset],
      },
    ]),
    query: {
      enabled: swapTargets.length > 0 && !isPlaceholder(contracts.assetRegistry) && vault?.originatedAt !== undefined,
    },
  });

  const heldByAddress = new Map(heldAssets.map((h) => [h.address.toLowerCase(), h]));

  const targetInfo = new Map(
    swapTargets.map((a, i) => {
      const tier = targetResults?.[i * PER_TARGET]?.result;
      const registryFee = targetResults?.[i * PER_TARGET + 1]?.result;
      // An open position keeps the pool it was bought through.
      const held = heldByAddress.get(a.toLowerCase());
      const fee = held?.feeTier ?? (registryFee != null ? Number(registryFee) : undefined);
      let reason = null;
      if (tier !== undefined && vault?.maxTier !== undefined && Number(tier) > Number(vault.maxTier)) {
        reason = "tier";
      } else if (fee === 0) {
        reason = "pool";
      }
      return [a.toLowerCase(), { fee, reason }];
    })
  );

  const unavailableTargets = new Map(
    [...targetInfo.entries()].filter(([, v]) => v.reason).map(([k, v]) => [k, v.reason])
  );

  // Never leave a forbidden asset selected — it would be the one destination
  // the borrower cannot use, sitting there as the default.
  useEffect(() => {
    if (swapAsset && unavailableTargets.has(swapAsset.toLowerCase())) {
      const firstAllowed = swapTargets.find((a) => !unavailableTargets.has(a.toLowerCase()));
      setSwapAsset(firstAllowed || "");
    }
  }, [swapAsset, targetResults]);

  const swapTargetsKey = swapTargets.join("|");
  useEffect(() => {
    if (!swapAsset && swapTargets.length > 0) {
      const firstAllowed = swapTargets.find((a) => !unavailableTargets.has(a.toLowerCase()));
      if (firstAllowed) setSwapAsset(firstAllowed);
    }
  }, [swapTargetsKey, swapAsset, targetResults]);

  const swapFee = swapAsset ? targetInfo.get(swapAsset.toLowerCase())?.fee : undefined;

  const { data: swapAssetDecimals } = useReadContract({
    address: swapAsset,
    abi: erc20Abi,
    functionName: "decimals",
    query: { enabled: Boolean(swapAsset) },
  });

  useEffect(() => {
    if (swapAction.isSuccess) {
      refetchVaultData();
      refetchHeldAssets();
      setSwapAmountIn("");
      setSwapMinOut("");
      swapAction.reset();
    }
  }, [swapAction.isSuccess]);

  // --- Swap quote and pre-flight ---
  //
  // Declared HERE, above the early returns, because hooks may not be
  // conditional and several of those returns fire before a vault exists.
  const parsedSwapIn = tryParseUnits(swapAmountIn, vault?.decimals);

  // The shared exposure budget across holdings (audit M-07), and the room it
  // leaves for the asset being bought. Before this, the form found out only
  // from a refused swap.
  const budget = useExposureBudget(vault, heldAssets, swapAsset || undefined);
  const budgetRoom =
    budget.ready && budget.roomForTarget !== undefined && vault
      ? (budget.roomForTarget < vault.investableRemaining ? budget.roomForTarget : vault.investableRemaining)
      : undefined;

  const { data: swapQuote } = useReadContract({
    address: contracts.vaultLens,
    abi: VAULT_LENS_ABI,
    functionName: "quoteSwapOut",
    args: [latestVaultAddress, swapAsset, parsedSwapIn ?? 0n, swapFee ?? 0],
    query: {
      enabled:
        !isPlaceholder(contracts.vaultLens) &&
        Boolean(latestVaultAddress && swapAsset && parsedSwapIn && swapFee),
    },
  });

  const quoteOk = swapQuote?.[0] === true;
  const twapOut = swapQuote?.[1];
  const floorOut = swapQuote?.[2];

  // Clear the minimum when the trade it was quoted for changes. A minimum
  // output is only meaningful against the amount and asset it was derived from.
  useEffect(() => {
    setSwapMinOut("");
    setMinOutTouched(false);
  }, [swapAmountIn, swapAsset]);
  // Pre-fill with the least the vault itself accepts. The vault refuses any
  // worse price regardless, so this loosens nothing; it saves the borrower
  // working out a figure.
  useEffect(() => {
    if (!minOutTouched && quoteOk && floorOut !== undefined && swapAssetDecimals !== undefined) {
      setSwapMinOut(formatUnits(floorOut, swapAssetDecimals));
    }
  }, [floorOut, quoteOk, swapAssetDecimals, minOutTouched]);
  const parsedSwapMinOut = tryParseUnits(swapMinOut, swapAssetDecimals);

  const swapInputsValid = Boolean(
    vault && !vault.isSettled && !vault.isExpired && vault.depositPaid && swapAsset && swapFee &&
    parsedSwapIn !== undefined && parsedSwapMinOut !== undefined &&
    parsedSwapIn <= vault.investableRemaining
  );

  // The form's own checks cover only what the client can see. The vault also
  // enforces the TWAP window, pool history depth, entry impact, the tier
  // ceiling, the exposure cap and exitability — none knowable from the inputs.
  const swapPreflight = useSwapPreflight({
    vaultAddress: latestVaultAddress,
    enabled: swapInputsValid,
    functionName: "swap",
    args: [swapAsset, parsedSwapIn, parsedSwapMinOut, swapFee],
  });

  if (!isConnected) {
    return <EmptyState message="Connect the borrower wallet to view your vault." />;
  }

  if (!elig.ready) {
    return <EmptyState message="Covenza is not deployed on this network yet." />;
  }

  if (elig.error) {
    return <EmptyState message={`Eligibility check failed: ${elig.error.shortMessage || elig.error.message}`} />;
  }

  if (elig.eligible === undefined) {
    return <EmptyState message="Checking this wallet's identity check…" />;
  }

  if (!vaultsLoaded) {
    return <EmptyState message="Loading your loans..." />;
  }

  // An ineligible wallet still sees its OPEN loans — a lapsed attestation
  // stops new borrowing, not repayment, and hiding a live loan behind the gate
  // would hide its deadline. Only a wallet with nothing open is stopped here.
  if (!elig.eligible && vaultList.length === 0) {
    return (
      <div className="br">
        <BorrowHeader current={1} />
        <UnclaimedBanner address={address} />
        <KycGate address={address} role="borrower" onEligible={elig.refetch} />
        {hasClosedLoans && <HistoryLink />}
        <BorrowerRisks />
      </div>
    );
  }

  const onFilled = () => { refetchVaultList(); refetchVaultStatuses(); };

  // No open loan is not a dead end: lenders publish terms and the borrower
  // fills them.
  if (!vault) {
    return (
      <div className="br">
        <BorrowHeader current={2} done={[1]} />
        {justClosed && (
          <div className="notice-bar" role="status" style={{ borderColor: "rgba(134,173,145,0.45)", background: "rgba(134,173,145,0.08)" }}>
            <span>Your loan has closed. Its outcome, and anything waiting to be claimed, is in loan history.</span>
            <Link to="/history" className="btn btn-auto" style={{ padding: "7px 14px" }}>View it</Link>
          </div>
        )}
        <UnclaimedBanner address={address} />
        <EligibleBadge elig={elig} />
        <section className="br-section" aria-labelledby="br-offers-title">
          <div className="br-section-head">
            <div>
              <p className="ld-section-kicker">Step 2</p>
              <h2 id="br-offers-title" className="ld-section-title">Choose an offer</h2>
              <p className="br-section-sub">
                Lenders post the terms they'll accept. Pick one, choose how much, how long and your
                deposit, and the loan opens in one step. Cheapest first.
              </p>
            </div>
            {hasClosedLoans && !justClosed && <HistoryLink />}
          </div>
          <MandateBoard onFilled={onFilled} />
        </section>
        <BorrowerRisks />
      </div>
    );
  }

  const canAct = !vault.isSettled && !vault.isExpired;

  // --- Deposit ---
  //
  // payDeposit pulls the deposit AND the insurance premium in a single
  // transfer, so an approval covering only the deposit reverts. Mandate fills
  // pay both in the fill itself; this is for a loan a lender originated
  // directly.
  const depositTotal = vault.depositPlusPremium ?? vault.requiredDeposit;

  const needsDepositApproval =
    !vault.depositPaid && (depositAllowance === undefined || depositAllowance < depositTotal);
  const depositDisabled = vault.isSettled || vault.depositPaid || vault.isExpired;
  const depositReason = vault.isSettled
    ? "This loan is already closed."
    : vault.depositPaid
    ? "The deposit is already paid."
    : vault.isExpired
    ? "The loan's end date has passed."
    : null;

  async function approveDeposit() {
    setDepositApproving(true);
    try {
      const fees = await publicClient.estimateFeesPerGas();
      writeApprove({
        address: vault.asset,
        abi: erc20Abi,
        functionName: "approve",
        args: [latestVaultAddress, depositTotal],
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
    } catch {
      setDepositApproving(false);
    }
  }

  // --- Swap ---
  const swapChecking = swapInputsValid && swapPreflight.status === "checking";
  const swapDisabled = !swapInputsValid || swapPreflight.status === "would-revert" || swapChecking;
  const swapDisabledReason = !vault.depositPaid
    ? "Pay the deposit before investing."
    : !canAct
    ? "This loan is closed or past its end date."
    : !swapAsset
    ? "No asset is available to buy with this loan."
    : !swapFee
    ? "There's no approved pool for this asset yet."
    : parsedSwapIn === undefined
    ? "Enter the amount to spend."
    : parsedSwapMinOut === undefined
    ? "Enter the least you'll accept."
    : parsedSwapIn > vault.investableRemaining
    ? `That's more than the loan has left to invest (${formatTokenAmount(vault.investableRemaining, vault.decimals)} ${vault.symbol}).`
    : budget.blocked
    ? "A holding cannot be priced right now, so the vault accepts no new purchases until it reprices or is sold. Selling is always allowed."
    : budgetRoom !== undefined && parsedSwapIn > budgetRoom
    ? `That is more than this loan's investment limit allows in ${symbolForToken(chainId, swapAsset)}: at most about ${formatTokenAmount(budgetRoom, vault.decimals)} ${vault.symbol} more.`
    : swapChecking
    ? "Checking with the contracts…"
    : swapPreflight.status === "would-revert"
    ? explainSwapRefusal(swapPreflight.reason, parsedSwapMinOut, floorOut, swapAssetDecimals)
    : null;

  const hasTierBlocked = [...unavailableTargets.values()].includes("tier");
  const hasPoolBlocked = [...unavailableTargets.values()].includes("pool");

  const targetSymbol = symbolForToken(chainId, swapAsset) || "—";
  const onLoanDone = () => { refetchVaultData(); refetchVaultList(); refetchVaultStatuses(); refetchHeldAssets(); };
  const tab = loanTab ?? (canAct ? "invest" : "close");

  return (
    <div className="br br-loan">
      <BorrowHeader
        current={anotherOpen ? 2 : 3}
        done={[1]}
        links={anotherOpen ? { 3: goToLoans } : { 2: openAnother }}
      />
      <UnclaimedBanner address={address} />
      {/* December 2026: a borrower with an open loan can still take another
          (the contracts allow several), so the offers are here too. Before,
          they appeared only when no loan was open. */}
      {elig.eligible && (
        <details
          className="br-another"
          ref={anotherRef}
          open={anotherOpen}
          onToggle={(e) => setAnotherOpen(e.currentTarget.open)}
        >
          <summary>
            <span className="br-another-title">Take another loan</span>
            <span className="br-another-sub">See the open lending offers. A new loan opens in its own vault, separate from this one.</span>
          </summary>
          <div className="br-another-body">
            <MandateBoard onFilled={onFilled} />
          </div>
        </details>
      )}

      {!elig.eligible && (
        <div className="ld-hint bad" style={{ margin: 0, padding: "14px 18px", border: "1px solid var(--brick)", borderRadius: "var(--radius-sm)" }}>
          {elig.reason} Your open loans are unaffected and can be repaid and closed as normal; a new loan
          needs a current identity check.
        </div>
      )}

      {/* Your loans: one card each when there is more than one to choose from. */}
      <div ref={loansRef} className="br-anchor" />
      {vaultList.length > 1 && (
        <section className="br-section" aria-labelledby="br-loans-title" style={{ gap: 12 }}>
          <h2 id="br-loans-title" className="ld-section-title">Your loans ({vaultList.length})</h2>
          <div className="br-picker" role="tablist" aria-label="Your loans">
            {vaultList.map((v) => (
              <LoanPickerCard
                key={v.address}
                vaultAddress={v.address}
                active={v.address === latestVaultAddress}
                onSelect={() => { selectVault(v.address); setLoanTab(null); }}
              />
            ))}
          </div>
        </section>
      )}

      <section className="br-loanbox" aria-labelledby="br-loan-title">
        <h2 id="br-loan-title" className="cv-sr">Your loan</h2>
        <BorrowerLoanSummary vault={vault} budget={budget} />

        {/* --- Deposit (only for a loan a lender opened for you directly) ---
            payDeposit pulls the deposit AND the protection fee in a single
            transfer, so an approval covering only the deposit reverts. Taking
            an offer pays both in the same step; this is for a loan a lender
            opened for you directly. */}
        {!vault.isSettled && !vault.depositPaid && (
          <div className="br-deposit">
            <p className="ld-subtitle" style={{ marginBottom: 6 }}>Pay your deposit to start the loan</p>
            <p className="ld-hint" style={{ marginTop: 0 }}>
              The lender has opened this loan for you. It starts once you pay; until then nothing can be
              invested.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, margin: "6px 0 14px", maxWidth: 520 }}>
              <CostRow
                label="Deposit (returned when the loan closes, less any loss)"
                value={`${formatTokenAmount(vault.requiredDeposit, vault.decimals)} ${vault.symbol}`}
              />
              {vault.insurancePremium > 0n && (
                <>
                  <CostRow
                    label="Protection fee (not refunded)"
                    value={`${formatTokenAmount(vault.insurancePremium, vault.decimals)} ${vault.symbol}`}
                  />
                  <CostRow
                    label="You pay now"
                    value={`${formatTokenAmount(depositTotal, vault.decimals)} ${vault.symbol}`}
                    emphasis
                  />
                </>
              )}
            </div>
            <div style={{ maxWidth: 360 }}>
              <ActionButton
                label={needsDepositApproval ? `Approve ${vault.symbol}` : "Pay deposit"}
                primary={!depositDisabled}
                disabled={depositDisabled}
                disabledReason={depositReason}
                loading={needsDepositApproval ? (approvePending || approveConfirming) && depositApproving : depositAction.isPending || depositAction.isConfirming}
                onClick={needsDepositApproval ? approveDeposit : () => depositAction.call(latestVaultAddress, "payDeposit")}
              />
            </div>
            {(approveError || depositAction.error) && (
              <p className="ld-hint bad">
                {approveError?.shortMessage || approveError?.message || depositAction.error?.shortMessage || depositAction.error?.message}
              </p>
            )}
          </div>
        )}

        {/* --- Invest · Sell · Close the loan --- */}
        <div className="br-tabs" role="tablist" aria-label="What to do with this loan">
          {[
            ["invest", "Invest"],
            ["sell", `Sell${heldAssets.length ? ` (${heldAssets.length})` : ""}`],
            ["close", "Close the loan"],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`br-tab-${key}`}
              aria-selected={tab === key}
              aria-controls={`br-panel-${key}`}
              className={`br-tab${tab === key ? " active" : ""}`}
              onClick={() => setLoanTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="br-panel" role="tabpanel" id={`br-panel-${tab}`} aria-labelledby={`br-tab-${tab}`}>
          {tab === "invest" && (
            !canAct ? (
              <p className="ld-hint" style={{ margin: 0 }}>
                This loan is past its end date, so nothing more can be bought. Close it from "Close the loan".
              </p>
            ) : !vault.depositPaid ? (
              <p className="ld-hint" style={{ margin: 0 }}>Pay the deposit above first; then you can invest the loan.</p>
            ) : swapTargets.length === 0 ? (
              <p className="ld-hint" style={{ margin: 0 }}>No other assets are approved yet.</p>
            ) : (
              <div className="br-invest">
                <div className="ld-field">
                  <span className="ld-field-label">
                    Buy{" "}
                    <InfoTip label="Which assets you can buy">
                      Only approved assets, up to the riskiest level the lender allowed for this loan
                      ({vault.maxTierLabel}). Crossed-out assets are riskier than that, or have no approved
                      pool against {vault.symbol} yet. An asset counts at the riskiest level it has had
                      since this loan began.
                    </InfoTip>
                  </span>
                  <AssetSwitcher
                    assets={swapTargets}
                    chainId={chainId}
                    value={swapAsset}
                    onChange={setSwapAsset}
                    unavailable={unavailableTargets}
                  />
                  {(hasTierBlocked || hasPoolBlocked) && (
                    <p className="ld-hint" style={{ margin: "6px 0 0" }}>
                      {hasTierBlocked && `Crossed-out assets are riskier than this loan allows (${vault.maxTierLabel}). `}
                      {hasPoolBlocked && `Some have no approved pool against ${vault.symbol} yet.`}
                    </p>
                  )}
                </div>

                <InvestmentLimit vault={vault} budget={budget} budgetRoom={budgetRoom} targetSymbol={targetSymbol} onUseMax={(v) => setSwapAmountIn(v)} />

                <div className="ld-row3">
                  <div className="ld-field">
                    <label className="ld-field-label" htmlFor="br-spend">Amount to spend ({vault.symbol})</label>
                    <input id="br-spend" value={swapAmountIn} onChange={(e) => setSwapAmountIn(e.target.value)} className="input" placeholder="0.0" inputMode="decimal" />
                  </div>
                  <div className="ld-field">
                    <span className="ld-field-label">
                      <label htmlFor="br-least">Least you'll accept ({targetSymbol})</label>{" "}
                      <InfoTip label="The least you'll accept">
                        Filled in with the least this vault itself accepts: the recent average market price
                        {swapFee ? ` from the ${FEE_LABELS[swapFee] || `${swapFee / 10000}%`} pool approved for this pair` : ""}, less a
                        small tolerance. The vault refuses any worse price whatever you enter, so a lower
                        figure loosens nothing; a higher one only makes it stricter.
                      </InfoTip>
                    </span>
                    <input
                      id="br-least"
                      value={swapMinOut}
                      onChange={(e) => { setSwapMinOut(e.target.value); setMinOutTouched(true); }}
                      className="input"
                      placeholder="0.0"
                      inputMode="decimal"
                    />
                  </div>
                </div>
                {quoteOk && swapAssetDecimals !== undefined && (
                  <p className="ld-hint" style={{ margin: 0 }}>
                    At the average market price you'd get about {formatTokenAmount(twapOut, swapAssetDecimals)} {targetSymbol}.
                  </p>
                )}
                {parsedSwapIn && swapQuote && !quoteOk && (
                  <p className="ld-hint bad" style={{ margin: 0 }}>
                    The approved pool can't be priced right now (too little recent price history), so the
                    purchase would be refused. Try again shortly.
                  </p>
                )}

                <div style={{ maxWidth: 360, marginTop: 4 }}>
                  <ActionButton
                    label={`Buy ${targetSymbol}`}
                    primary={!swapDisabled}
                    disabled={swapDisabled}
                    disabledReason={swapDisabledReason}
                    loading={swapAction.isPending || swapAction.isConfirming}
                    onClick={() => swapAction.call(latestVaultAddress, "swap", [swapAsset, parsedSwapIn, parsedSwapMinOut, swapFee])}
                  />
                </div>
                {swapAction.error && <p className="ld-hint bad">{swapAction.error.shortMessage || swapAction.error.message}</p>}
              </div>
            )
          )}

          {tab === "sell" && (
            heldAssets.length === 0 ? (
              <p className="ld-hint" style={{ margin: 0 }}>
                You don't hold anything yet. Assets you buy appear here to sell back to {vault.symbol}.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <p className="ld-hint" style={{ margin: 0 }}>
                  Anything still held when the loan closes is sold back to {vault.symbol} automatically, near
                  the average market price. You can sell earlier here.
                </p>
                {heldAssets.map((held) => (
                  <SwapBackRow
                    key={held.address}
                    vaultAddress={latestVaultAddress}
                    held={held}
                    loanSymbol={vault.symbol}
                    loanDecimals={vault.decimals}
                    onDone={() => {
                      refetchVaultData();
                      refetchHeldAssets();
                    }}
                  />
                ))}
              </div>
            )
          )}

          {tab === "close" && (
            /* --- Close, close by handing over assets, cancel, claim --- */
            <VaultActions vault={vault} role="borrower" onDone={onLoanDone} />
          )}
        </div>

        <details className="br-statement">
          <summary>Full loan statement</summary>
          <div style={{ marginTop: 14 }}>
            <VaultStatement vault={vault} />
          </div>
        </details>
      </section>

      <BorrowerRisks />
    </div>
  );
}

/** One of the borrower's loans, as a card to choose it by. */
function LoanPickerCard({ vaultAddress, active, onSelect }) {
  const { vault } = useVaultData(vaultAddress);
  const chainNow = useChainNow(60);
  if (!vault) return null;
  const awaiting = vault.depositPaid === false;
  const past = vault.isExpired;
  const tone = awaiting ? "wait" : past ? "act" : "ok";
  const deadline = vault.deadline != null ? Number(vault.deadline) : undefined;
  const left = deadline !== undefined && chainNow !== undefined ? deadline - chainNow : undefined;
  const ends = left === undefined ? "—" : left <= 0 ? "Past end date: close it" : `Ends in ${spanText(left)}`;
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onSelect} className={`br-pick status-${tone}${active ? " active" : ""}`}>
      <span className="br-pick-amt mono">{formatTokenAmount(vault.principal, vault.decimals)} {vault.symbol}</span>
      <span className="br-pick-sub">
        {vault.aprBps != null ? `${Number(vault.aprBps) / 100}% a year` : "—"} · {awaiting ? "Waiting for your deposit" : ends}
      </span>
    </button>
  );
}

function spanText(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  if (d > 0) return `${d} day${d === 1 ? "" : "s"}${h ? ` ${h}h` : ""}`;
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${Math.max(m, 1)}m`;
}

const BORROW_STEPS = ["Identity check", "Choose an offer", "Manage your loan"];

/**
 * The page heading and where the borrower is in the journey.
 *
 * current: the step being shown. done: steps finished (a tick). links: steps
 * that can be jumped to from here, with what to do; on the manage-your-loan
 * screen, step 2 opens "Take another loan" and step 3 goes to "Your loans".
 */
function BorrowHeader({ current, done = [], links = {} }) {
  return (
    <header className="br-head">
      <p className="ld-kicker">Trading Vault · Borrow</p>
      <h1 className="ld-title">Borrow on the Trading Vault</h1>
      <p className="ld-sub">
        Borrow with a deposit well below the loan. The money goes into a vault that can only buy
        approved assets, and nothing is liquidated mid-term.
      </p>
      <ol className="br-tracker" aria-label="Your progress">
        {BORROW_STEPS.map((label, i) => {
          const n = i + 1;
          const state = done.includes(n) ? "done" : n === current ? "now" : links[n] ? "link" : "next";
          const mark = state === "done" ? "\u2713" : n;
          return (
            <li key={label} className={`br-track ${state}`} aria-current={state === "now" ? "step" : undefined}>
              {state === "link" ? (
                <button type="button" className="br-track-btn" onClick={links[n]}>
                  <span className="br-track-n" aria-hidden="true">{mark}</span>
                  {label}
                </button>
              ) : (
                <>
                  <span className="br-track-n" aria-hidden="true">{mark}</span>
                  {label}
                </>
              )}
            </li>
          );
        })}
      </ol>
    </header>
  );
}

/** The borrower's own risk disclosure (BRD REG-4). Never animated. */
function BorrowerRisks() {
  return (
    <section className="ld-risk" aria-labelledby="br-risk-title">
      <h2 id="br-risk-title" className="ld-subtitle">What you risk as a borrower</h2>
      <ul>
        <li>Your deposit takes any loss first, and can be lost entirely.</li>
        <li>The protection fee is paid when the loan opens and is not refunded.</li>
        <li>You pay interest on the full amount borrowed, invested or not.</li>
        <li>If the loan isn't closed in time after its end date, anyone may close it for a small reward, taken from what you get back.</li>
      </ul>
    </section>
  );
}

function SwapBackRow({ vaultAddress, held, loanSymbol, loanDecimals, onDone }) {
  const [amountIn, setAmountIn] = useState("");
  const [minOut, setMinOut] = useState("");
  const { call, isPending, isConfirming, isSuccess, error, reset } = useVaultAction();

  useEffect(() => {
    if (isSuccess) {
      onDone();
      setAmountIn("");
      setMinOut("");
      reset();
    }
  }, [isSuccess]);

  const parsedAmountIn = tryParseUnits(amountIn, held.decimals);
  const parsedMinOut = tryParseUnits(minOut, loanDecimals);

  // `amount` is what the vault recorded buying, capped by what it still holds.
  // Tokens sent to the vault directly are not the borrower's to sell, and the
  // vault refuses more than heldAmount (KRAIT-003).
  const max = held.amount;

  const inputsValid =
    parsedAmountIn !== undefined && parsedMinOut !== undefined && parsedAmountIn <= max;

  const preflight = useSwapPreflight({
    vaultAddress,
    enabled: inputsValid,
    functionName: "swapBack",
    args: [held.address, parsedAmountIn, parsedMinOut],
  });

  const checking = inputsValid && preflight.status === "checking";
  const disabled = !inputsValid || preflight.status === "would-revert" || checking;
  const disabledReason = parsedAmountIn === undefined
    ? "Enter the amount to sell."
    : parsedMinOut === undefined
    ? "Enter the least you'll accept."
    : parsedAmountIn > max
    // The displayed figure is rounded for legibility, so typing what is on
    // screen can exceed the real one by a few wei.
    ? "That's more than the vault holds. Use Sell all for the exact figure."
    : checking
    ? "Checking with the contracts…"
    : preflight.status === "would-revert"
    ? explainSwapBackRefusal(preflight.reason)
    : null;

  const donated = held.balance > held.recorded;

  return (
    <div className="br-hold">
      <div className="br-hold-head">
        <span className="br-hold-sym mono">{held.symbol}</span>
        <span className="note" style={{ fontSize: 13 }}>
          You hold <span className="mono" style={{ color: "var(--parch)" }}>{formatTokenAmount(max, held.decimals)}</span>
          <button type="button" className="ld-link" style={{ marginLeft: 8 }} onClick={() => setAmountIn(formatUnits(max, held.decimals))}>
            Sell all
          </button>
        </span>
      </div>
      {donated && (
        <p className="ld-hint" style={{ marginTop: 0 }}>
          The vault's balance is {formatTokenAmount(held.balance, held.decimals)}; the extra was sent to it
          directly rather than bought, so it isn't counted as yours to sell.
        </p>
      )}
      <div className="ld-row3">
        <div className="ld-field">
          <label className="ld-field-label" htmlFor={`br-sell-${held.address}`}>Amount to sell ({held.symbol})</label>
          <input
            id={`br-sell-${held.address}`}
            value={amountIn}
            onChange={(e) => setAmountIn(e.target.value)}
            className="input"
            placeholder={formatTokenAmount(max, held.decimals)}
            inputMode="decimal"
          />
        </div>
        <div className="ld-field">
          <span className="ld-field-label">
            <label htmlFor={`br-sellmin-${held.address}`}>Least you'll accept ({loanSymbol})</label>{" "}
            <InfoTip label="The least you'll accept">
              The vault never sells for much less than the recent average market price
              {held.feeTier ? ` in the ${FEE_LABELS[held.feeTier] || held.feeTier} pool it was bought through` : ""},
              whatever you enter here; a higher figure only makes it stricter.
            </InfoTip>
          </span>
          <input id={`br-sellmin-${held.address}`} value={minOut} onChange={(e) => setMinOut(e.target.value)} className="input" placeholder="0.0" inputMode="decimal" />
        </div>
      </div>
      <div style={{ maxWidth: 360, marginTop: 4 }}>
        <ActionButton
          label={`Sell for ${loanSymbol}`}
          primary={!disabled}
          disabled={disabled}
          disabledReason={disabledReason}
          loading={isPending || isConfirming}
          onClick={() => call(vaultAddress, "swapBack", [held.address, parsedAmountIn, parsedMinOut])}
        />
      </div>
      {error && <p className="ld-hint bad">{error.shortMessage || error.message}</p>}
    </div>
  );
}

/**
 * @param unavailable  Map of asset address (lowercase) → "tier" | "pool".
 *                     Rendered struck through and unclickable.
 *
 * Marking them here rather than letting them be selected is the point: an
 * asset the vault can never hold should not be selectable, then refused only
 * after the borrower has filled in an amount and a minimum.
 */
function AssetSwitcher({ assets, chainId, value, onChange, unavailable }) {
  return (
    <div className="ld-seg" role="group" aria-label="Asset to buy">
      {assets.map((asset) => {
        const active = asset === value;
        const why = unavailable?.get?.(asset.toLowerCase());
        const blocked = Boolean(why);
        return (
          <button
            key={asset}
            type="button"
            disabled={blocked}
            aria-pressed={active && !blocked}
            title={
              why === "tier"
                ? "Riskier than this loan allows, as agreed with the lender when it began"
                : why === "pool"
                ? "No approved pool against the loan currency yet"
                : undefined
            }
            onClick={() => !blocked && onChange(asset)}
            className={`ld-seg-btn${active && !blocked ? " active" : ""}${blocked ? " blocked" : ""}`}
          >
            {symbolForToken(chainId, asset)}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One line of the borrower's up-front cost. Deposit and premium are shown
 * separately because only one of them comes back.
 */
/** Points to the History page, where closed loans now live. */
function HistoryLink() {
  return (
    <p className="note" style={{ margin: 0, fontSize: 13.5 }}>
      Your closed loans are in <Link to="/history">loan history</Link>.
    </p>
  );
}

function CostRow({ label, value, emphasis }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
      <span style={{ fontSize: 11, color: "var(--parch-dim)" }}>{label}</span>
      <span
        className="mono"
        style={{ fontSize: 12, color: emphasis ? "var(--parch)" : "var(--parch-dim)",
                 fontWeight: emphasis ? 600 : 400 }}
      >
        {value}
      </span>
    </div>
  );
}

function EmptyState({ message }) {
  return (
    <div style={{ background: "var(--panel)", borderRadius: 10, border: "1px solid var(--hairline)", padding: "24px 20px", textAlign: "center" }}>
      <p style={{ fontSize: 13, color: "var(--parch-dim)", margin: 0 }}>{message}</p>
    </div>
  );
}


/**
 * Confirms the wallet may borrow, by whose attestation, and until when.
 *
 * Naming the attester matters more than it looks. Covenza performs no identity
 * check itself — it records that a recognised third party did — so "who
 * admitted this wallet" is the entirety of what verification means. The expiry
 * is shown because an attestation now lapses, and a borrower should see that
 * coming rather than find out from a refused fill.
 */
function EligibleBadge({ elig }) {
  const { live: providers } = useAttesters();
  const issuer = providers.find((p) => p.key.toLowerCase() === (elig.attester || "").toLowerCase());
  const chainNow = useChainNow(60);
  const daysLeft = elig.validUntil ? Math.floor((elig.validUntil - chainNow) / 86400) : null;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        border: "1px solid var(--hairline)",
        borderRadius: 8,
        padding: "9px 13px",
        background: "var(--panel)",
      }}
    >
      <span style={{ color: "var(--sage)", fontSize: 13 }}>&#10003;</span>
      <div>
        <span style={{ fontSize: 13, color: "var(--parch)", fontWeight: 600 }}>Identity check passed: you can borrow</span>
        <span style={{ fontSize: 11, color: daysLeft !== null && daysLeft < 14 ? "var(--brick)" : "var(--parch-dim)" }}>
          {elig.manual ? " · granted by the operator" : issuer ? ` · checked by ${issuer.name}` : ""}
          {daysLeft !== null ? ` · valid ${daysLeft} more day${daysLeft === 1 ? "" : "s"}` : ""}
        </span>
      </div>
    </div>
  );
}

/**
 * Turns the router's refusal into the protocol's own explanation, where the two
 * describe the same thing from different sides.
 *
 * If the borrower's minimum is at or below what the vault itself would accept,
 * no minimum they could set would help: the pool cannot deliver the impact
 * floor at this size. That is a different problem from asking for too much.
 */
function explainSwapRefusal(reason, minOut, floorOut, outDecimals) {
  const tooLittle = /too little received|insufficient output/i.test(reason || "");
  const askingNoMoreThanTheVaultWould =
    minOut !== undefined && floorOut !== undefined && minOut <= floorOut;

  if (tooLittle && askingNoMoreThanTheVaultWould) {
    return (
      "Position too large for this pool's depth — the price moves further than the vault " +
      "permits on entry. Try a smaller amount."
    );
  }

  if (tooLittle && floorOut !== undefined && outDecimals !== undefined) {
    return (
      `Your minimum output is above what this trade returns. The vault accepts down to ` +
      `${formatTokenAmount(floorOut, outDecimals)} — use that figure or lower.`
    );
  }

  if (/too little price history/i.test(reason || "")) {
    return "The approved pool keeps too little price history for the TWAP window, so the vault will not enter it.";
  }

  return reason;
}

function explainSwapBackRefusal(reason) {
  const frozen = explainTokenRefusal(reason);
  if (frozen) return frozen;
  if (/too little received|Received less than minimum/i.test(reason || "")) {
    return "The pool cannot fill this at the TWAP less the tolerance right now. Try a smaller amount, or wait for the price to settle.";
  }
  return reason;
}


/**
 * The loan's investment limit (audit M-07), in plain terms: how much of it
 * the holdings use, and how much more of the chosen asset can be bought.
 */
function InvestmentLimit({ vault, budget, budgetRoom, targetSymbol, onUseMax }) {
  if (!budget.ready || budget.loading) return null;
  const pct = budget.usedBps / 100;
  const capPct = budget.targetCapBps !== undefined ? budget.targetCapBps / 100 : undefined;
  return (
    <div className="br-limit">
      <div className="br-limit-head">
        <span>
          Investment limit used{" "}
          <InfoTip label="The investment limit">
            Everything the vault holds shares one limit, so riskier assets use it up faster; selling frees
            it again.{capPct !== undefined && ` ${targetSymbol}'s risk level allows up to ${capPct}% of the loan on its own.`}
          </InfoTip>
        </span>
        <span className="mono">{pct.toFixed(1)}%</span>
      </div>
      <div className="br-limit-bar" aria-hidden="true">
        <div style={{ width: `${Math.min(100, pct)}%`, background: pct >= 99.5 ? "var(--brick)" : "var(--brass)" }} />
      </div>
      {budgetRoom !== undefined && targetSymbol && (
        <p className="ld-hint" style={{ margin: 0 }}>
          You can spend about{" "}
          <button type="button" className="ld-link" onClick={() => onUseMax(formatUnitsPlain(budgetRoom, vault.decimals))}>
            {formatTokenAmount(budgetRoom, vault.decimals)} {vault.symbol}
          </button>{" "}
          more on {targetSymbol}.
        </p>
      )}
    </div>
  );
}

function formatUnitsPlain(value, decimals) {
  const d = BigInt(decimals ?? 18);
  const whole = value / 10n ** d;
  const frac = (value % 10n ** d).toString().padStart(Number(d), "0").slice(0, 4).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}
