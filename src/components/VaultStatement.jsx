import { Seal } from "./Seal.jsx";
import { formatTokenAmount, shortAddress, formatCountdown } from "../utils/format.js";
import { useChainNow } from "../hooks/useChainNow.js";

/**
 * One vault's terms, what it owes now, and — once settled — how it settled.
 *
 * October 2026 (contracts frozen for audit): the yield-position panel is gone
 * with the yield venues (E-1). A settled vault now shows its recorded outcome
 * from the vault's own settled* fields rather than a single severity line, and
 * an in-kind close says so instead of reporting a cash loss that the handed-over
 * assets may have covered (audit I-3).
 *
 * December 2026: plain words on screen: loan statement, protection fee and
 * protection reserve (insurance premium and pool), end date (deadline), closed
 * (settled), % a year (APR).
 */
export function VaultStatement({ vault }) {
  const chainNow = useChainNow();
  if (!vault) {
    return (
      <div style={cardStyle}>
        <p style={{ fontSize: 13, color: "var(--parch-dim)", margin: 0 }}>
          No loan found for this wallet yet.
        </p>
      </div>
    );
  }

  const amount = (value) =>
    value != null ? `${formatTokenAmount(value, vault.decimals)} ${vault.symbol}` : "—";

  // Two figures, because interest accrues on time elapsed and the difference
  // between them is the entire economics of closing early.
  const lenderNow = vault.principal != null && vault.fee != null ? vault.principal + vault.fee : undefined;
  const lenderAtTerm =
    vault.principal != null && vault.fullTermFee != null ? vault.principal + vault.fullTermFee : undefined;

  return (
    <div style={cardStyle}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 16 }}>
        <div>
          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 4px" }}>
            Loan statement · <span style={{ color: "var(--parch)" }}>{vault.symbol}</span>
          </p>
          <p className="mono" style={{ fontSize: 12, color: "var(--parch-dim)", margin: 0 }}>
            {shortAddress(vault.address)}
          </p>
        </div>
        <Seal vault={vault} />
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 14, borderTop: "1px solid var(--hairline)" }}>
        <Row label="Amount borrowed" value={amount(vault.principal)} />
        <Row
          label={vault.depositPaid ? "Deposit paid" : "Deposit required"}
          value={amount(vault.depositPaid ? vault.deposit : vault.requiredDeposit)}
        />
        {vault.insurancePremium > 0n && (
          <Row label="Protection fee" value={amount(vault.insurancePremium)} />
        )}
        <Row label="Riskiest assets allowed" value={vault.maxTierLabel} />
        <Row label="Interest rate" value={vault.aprBps != null ? `${Number(vault.aprBps) / 100}% a year` : "—"} />

        {!vault.isSettled && (
          <>
            <Row label="Interest so far" value={amount(vault.fee)} />
            <Row label="Interest if held to the end date" value={amount(vault.fullTermFee)} />
            {vault.minimumFeeBps > 0 && (
              <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "-4px 0 0", lineHeight: 1.5 }}>
                Interest builds up day by day, with a minimum charge of {vault.minimumFeeBps / 100}% of the
                amount borrowed — so a loan closed early still pays at least that.
              </p>
            )}
            <Row label="Lender is owed if closed now" value={amount(lenderNow)} />
            <Row label="Lender is owed at the end date" value={amount(lenderAtTerm)} />
          </>
        )}
        <Row label="End date" value={vault.isSettled ? "Closed" : formatCountdown(vault.deadline, chainNow)} />
        {!vault.isSettled && vault.insuredUntil !== undefined && (
          <Row
            label="Reserve cover ends"
            value={insuredText(vault.insuredUntil, chainNow)}
          />
        )}
      </div>

      {/* Audit M-06: the premium buys cover for the term plus a window after
          the deadline, so a settlement delayed by a weekend or a market
          closure is still insured. After the window, settlement still pays
          out the vault's own funds, but the insurance pool adds nothing. */}
      {!vault.isSettled && vault.insuredUntil !== undefined && chainNow !== undefined && (
        <p style={{ fontSize: 12, color: chainNow > vault.insuredUntil ? "var(--brick)" : "var(--parch-dim)", margin: "10px 0 0", lineHeight: 1.5 }}>
          {chainNow > vault.insuredUntil
            ? "The covered period has passed. The loan can still be closed, but the protection reserve will no longer cover a shortfall in the lender's principal."
            : `If this loan closes at a loss larger than the deposit, the protection reserve tops up the lender's principal, provided it closes before ${new Date(vault.insuredUntil * 1000).toLocaleString()}.`}
        </p>
      )}

      {vault.isSettled && vault.depositPaid && <Outcome vault={vault} amount={amount} />}

      {!vault.isSettled && vault.heldAssetCount > 0 && (
        <div style={panelStyle}>
          <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: 0, lineHeight: 1.5 }}>
            Holding {vault.heldAssetCount} asset{vault.heldAssetCount > 1 ? "s" : ""} bought with the loan. When
            the loan closes, {vault.heldAssetCount > 1 ? "they are" : "it is"} sold back to {vault.symbol} near the
            recent average market price. If an asset can't be sold at all, the loan can instead be closed by
            handing it over, 7 days after the grace period ends.
          </p>
        </div>
      )}
    </div>
  );
}

/** The recorded result of settlement, read from the vault's settled* fields. */
function Outcome({ vault, amount }) {
  const inKind = vault.settledInKind;
  return (
    <div style={panelStyle}>
      <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 10px" }}>
        Outcome — <span style={{ color: severityColor(vault.lossSeverity) }}>{vault.lossSeverityLabel}</span>
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <Row small label={inKind ? "Cash in the vault" : "Vault value at closing"} value={amount(vault.settledTotalReturned)} />
        {vault.settledInsuranceDraw > 0n && <Row small label="Paid by the protection reserve" value={amount(vault.settledInsuranceDraw)} />}
        {vault.settledInsuranceDeferred > 0n && (
          <Row small label="Reserve payment held for the lender" value={amount(vault.settledInsuranceDeferred)} />
        )}
        <Row small label={inKind ? "Lender — cash" : "Lender received"} value={amount(vault.settledLenderPayout)} />
        <Row small label={inKind ? "Borrower — cash" : "Borrower received"} value={amount(vault.settledBorrowerPayout)} />
        <Row small label="Interest charged" value={amount(vault.settledFee)} />
        {vault.settledProtocolFee > 0n && <Row small label="Protocol fee" value={amount(vault.settledProtocolFee)} />}
        {vault.settledReferrerFee > 0n && <Row small label="Referrer fee" value={amount(vault.settledReferrerFee)} />}
        {vault.settledBounty > 0n && <Row small label="Keeper reward" value={amount(vault.settledBounty)} />}
      </div>
      {vault.settledInsuranceDeferred > 0n && (
        <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "10px 0 0", lineHeight: 1.5 }}>
          The token wouldn't let the protection reserve pay the lender at closing, so the reserve is
          holding that amount for them. The lender claims it from the Lend page once the token allows it.
        </p>
      )}
      {inKind && (
        <p style={{ fontSize: 12, color: "var(--parch-dim)", margin: "10px 0 0", lineHeight: 1.5 }}>
          Closed by handing over assets: what the vault couldn't sell was handed over at its average market
          value, to the lender up to what was still owed and the rest to the borrower. Those handovers aren't
          in the cash figures above, so whether the lender was made whole can't be read from them alone.
        </p>
      )}
    </div>
  );
}

function insuredText(until, now) {
  const left = formatCountdown(until, now);
  return left === "Expired" ? "Ended" : left.replace("remaining", "left");
}

function severityColor(severity) {
  if (severity === 2) return "var(--brick)";
  if (severity === 1 || severity === 3) return "var(--slate)";
  return "var(--sage)";
}

function Row({ label, value, small }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
      <span style={{ fontSize: small ? 12 : 13, color: "var(--parch-dim)" }}>{label}</span>
      <span className="mono" style={{ fontSize: small ? 12 : 14, color: "var(--parch)" }}>{value}</span>
    </div>
  );
}

const cardStyle = {
  background: "var(--panel)",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  padding: "18px 20px",
};

const panelStyle = {
  marginTop: 16,
  padding: "12px 14px",
  background: "var(--ink)",
  border: "1px solid var(--hairline)",
  borderRadius: 8,
};
