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
  1: "This mandate is no longer live — it has expired, been cancelled or been fully lent.",
  2: "This mandate is reserved for a specific borrower.",
  3: "The amount is outside the sizes this lender offers.",
  4: "Not enough of this mandate's capacity is left for that amount.",
  5: "The term is outside the range this lender offers.",
  6: "The deposit is below this lender's minimum.",
  7: "Paused by the lender's terms: the protocol's insurance contribution has risen above what this lender agreed to. It fills again once they republish.",
  8: "You cannot borrow from your own mandate.",
  9: "Your wallet is not currently eligible to borrow — check your verification above.",
  10: "The lender's verification has lapsed, so this mandate cannot be filled right now.",
  11: "That term is longer than this risk tier allows.",
  12: "The deposit is below the protocol's minimum for this term and risk tier.",
  13: "The lender's wallet cannot cover this loan right now (principal plus their insurance contribution). Try a smaller amount.",
};

/**
 * The board of live mandates a borrower can fill.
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
    return <EmptyState message="Loading mandates…" />;
  }

  const me = (address || "").toLowerCase();
  const fillable = mandates.filter(
    (m) =>
      m.lender.toLowerCase() !== me &&
      (!m.isTargeted || m.permittedBorrower.toLowerCase() === me)
  );

  if (fillable.length === 0) {
    return (
      <EmptyState message="No live mandates. A lender publishes terms they will accept; once one exists it appears here and can be filled in a single transaction." />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {fillable.map((m) => (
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

  const depositAmount =
    parsedPrincipal !== undefined && Number.isFinite(depositBps) && depositBps >= 0
      ? (parsedPrincipal * BigInt(depositBps)) / 10000n
      : undefined;

  // The deposit percentage AS THE CONTRACT WILL SEE IT. fillMandate recomputes
  // it as deposit * 10000 / principal, which after the rounding above can be a
  // basis point below what was typed — and the APR is priced from that figure.
  const effectiveDepositBps =
    depositAmount !== undefined && parsedPrincipal ? Number((depositAmount * 10000n) / parsedPrincipal) : depositBps;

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
    ? "Enter an amount to borrow."
    : parsedPrincipal > m.remaining
    ? `Only ${formatTokenAmount(m.remaining, m.decimals)} ${m.symbol} of this mandate's capacity is left.`
    : parsedPrincipal > m.fillable
    ? `Only ${formatTokenAmount(m.fillable, m.decimals)} ${m.symbol} is currently fillable.`
    : !sizeValid
    ? "Amount is outside this mandate's bounds."
    : !termValid
    ? "Term is outside this mandate's bounds."
    : !meetsMandate
    ? `Deposit must be at least ${m.minDepositBps / 100}%.`
    : !meetsFloor
    ? `A ${termDays}-day loan at this risk tier requires a ${floorPct}% deposit.`
    : cannotAfford
    ? `Your wallet holds ${formatTokenAmount(myBalance, m.decimals)} ${m.symbol}; this loan needs ${formatTokenAmount(payNow, m.decimals)} (deposit plus insurance premium).`
    : previewCode !== undefined && previewCode !== 0
    ? FILL_REASONS[previewCode] || "The contract would refuse this fill."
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

  return (
    <div style={cardStyle}>
      {/* A button, not a div with an onClick.
          As a div it had no role, no tab stop, no focus ring and no keyboard
          activation — so a keyboard user could not open a mandate, which is to
          say could not borrow at all. It also gave no affordance that the card
          did anything until you clicked it. */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        style={{
          display: "flex", justifyContent: "space-between", alignItems: "center",
          cursor: "pointer", width: "100%", background: "transparent",
          border: "none", padding: 0, textAlign: "left", font: "inherit", color: "inherit",
        }}
      >
        <div>
          <p style={{ fontSize: 13, color: "var(--parch)", margin: "0 0 4px" }}>
            {formatTokenAmount(m.fillable, m.decimals)} {m.symbol}{" "}
            <span style={{ fontSize: 11, color: "var(--parch-dim)" }}>available now</span>
          </p>
          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 2px" }}>
            {formatTokenAmount(m.remaining, m.decimals)} of {formatTokenAmount(m.totalCapacity, m.decimals)}{" "}
            {m.symbol} capacity left · up to {formatTokenAmount(m.maxPrincipal, m.decimals)} per loan
          </p>
          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: 0 }}>
            from {shortAddress(m.lender)} · {m.minTermSeconds / DAY}–{m.maxTermSeconds / DAY} days ·
            min deposit {m.minDepositBps / 100}% · up to {m.maxTierLabel}
          </p>
        </div>
        {/* Priced at the mandate's OWN advertised minimum deposit and shortest
            term — the cheapest terms actually on offer. Showing minAprBps here
            advertised a rate reachable only with a deposit several times the
            stated minimum, which is the headline-rate trick this protocol has
            no business playing. */}
        <span style={{ fontSize: 11, color: "var(--brass)", border: "1px solid var(--brass)", borderRadius: 20, padding: "3px 9px" }}>
          from {(previewMandateApr(m, m.minTermSeconds, m.minDepositBps) / 100).toFixed(2)}% APR
        </span>
      </button>

      {expanded && (
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--hairline)" }}>
          <Row2>
            <Field label={`Borrow (${m.symbol})`}>
              <input value={principal} onChange={(e) => setPrincipal(e.target.value)} className="input" placeholder="0.0" />
            </Field>
            <Field label="Term (days)">
              <input value={termDays} onChange={(e) => setTermDays(e.target.value)} className="input" />
            </Field>
            <Field label="Deposit (%)">
              <input value={depositPct} onChange={(e) => setDepositPct(e.target.value)} className="input" />
            </Field>
          </Row2>

          {/* Both axes are priced, so there is no corner to hunt for. A longer
              term costs more; a larger deposit costs less. */}
          <div style={{ display: "flex", flexDirection: "column", gap: 5, margin: "4px 0 14px" }}>
            <Line label="Rate at these terms" value={apr != null ? `${(apr / 100).toFixed(2)}% APR` : "—"} emphasis />
            {depositAmount !== undefined && (
              <Line label="Deposit you post" value={`${formatTokenAmount(depositAmount, m.decimals)} ${m.symbol}`} />
            )}
            {/* Shown always, not just on failure — the required deposit moves
                with the term the borrower is choosing, and watching it climb
                is the clearest available explanation of why. */}
            {tierFloor !== undefined && tierFloor > 0n && (
              <Line
                label={`Required at ${termDays}d`}
                value={`${formatTokenAmount(tierFloor, m.decimals)} ${m.symbol}${floorPct ? ` (${floorPct}%)` : ""}`}
              />
            )}
            {premium !== undefined && (
              <Line
                label={`Insurance premium (${termDays}d${insuredWindowSeconds ? ` + ${formatDuration(insuredWindowSeconds)} cover after` : ""})`}
                value={`${formatTokenAmount(premium, m.decimals)} ${m.symbol}`}
              />
            )}
            {payNow !== undefined && (
              <Line label="You pay now" value={`${formatTokenAmount(payNow, m.decimals)} ${m.symbol}`} emphasis />
            )}
            {agreedAprBps !== null && (
              <Line label="Most you agree to pay" value={`${(agreedAprBps / 100).toFixed(2)}% APR`} />
            )}
            <Line
              label="Mandate expires"
              value={expiresIn > 0 ? `in ${Math.floor(expiresIn / 3600)}h ${Math.floor((expiresIn % 3600) / 60)}m` : "expired"}
            />
          </div>

          {investRows.length > 0 && (
            <div style={{ background: "var(--ink)", border: "1px solid var(--hairline)", borderRadius: 8, padding: "10px 12px", margin: "0 0 14px" }}>
              <p style={{ fontSize: 12, color: "var(--parch)", margin: "0 0 6px", fontWeight: 600 }}>
                How much of this loan you can invest
              </p>
              {investRows.map((r) => (
                <Line key={r.label} label={`In ${r.label} assets (up to ${r.capPct}%)`} value={`${formatTokenAmount(r.amount, m.decimals)} ${m.symbol}`} />
              ))}
              <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "8px 0 0", lineHeight: 1.5 }}>
                These share one limit: putting some into a riskier tier leaves less room for the
                others. Whatever you do not invest stays in {m.symbol} in the vault, and you still
                pay interest on the full amount borrowed — so borrow only what you plan to use.
              </p>
            </div>
          )}

          <ActionButton
            label={approving ? "Confirm fill" : "Approve and fill"}
            primary={reason === null}
            disabled={reason !== null}
            disabledReason={reason || ""}
            loading={isPending || isConfirming}
            onClick={approving ? confirmFill : fill}
          />

          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "10px 0 0", lineHeight: 1.5 }}>
            Filling moves everything in one transaction — the lender's principal, your
            deposit and the insurance premium. Either all of it settles or none of it does.
          </p>

          {reverted && !error && (
            <p style={{ fontSize: 12, color: "var(--brick)", marginTop: 8 }}>
              The transaction was mined but reverted — nothing moved. The rate may have
              risen above the one you agreed to, the mandate may have filled up, or the
              lender's allowance may have been withdrawn since this quote was read.
            </p>
          )}

          {error && (
            <p style={{ fontSize: 12, color: "var(--brick)", marginTop: 8 }}>
              {error.shortMessage || error.message}
            </p>
          )}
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

function Line({ label, value, emphasis }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
      <span style={{ fontSize: 11, color: "var(--parch-dim)" }}>{label}</span>
      <span className="mono" style={{
        fontSize: emphasis ? 13 : 12,
        color: emphasis ? "var(--brass)" : "var(--parch-dim)",
        fontWeight: emphasis ? 600 : 400,
      }}>
        {value}
      </span>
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

function EmptyState({ message }) {
  return (
    <div style={{ background: "var(--panel)", borderRadius: 10, border: "1px solid var(--hairline)", padding: "24px 20px", textAlign: "center" }}>
      <p style={{ fontSize: 13, color: "var(--parch-dim)", margin: 0, lineHeight: 1.6 }}>{message}</p>
    </div>
  );
}

const cardStyle = {
  background: "var(--panel)",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  padding: "16px 18px",
};

