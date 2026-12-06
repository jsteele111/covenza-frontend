import { useChainId, useReadContracts } from "wagmi";
import { INSURANCE_POOL_ABI } from "../config/abis.js";
import { getContractsForChain } from "../config/contracts.js";
import { formatTokenAmount, formatCountdown } from "../utils/format.js";
import { useChainNow } from "../hooks/useChainNow.js";

/**
 * Stage C (November 2026): the two summaries a demo audience needs before
 * the full statement — what the borrower owes and risks, and how the
 * lender's principal is protected. Both read only figures the vault and the
 * insurance pool already publish; neither estimates a payout.
 *
 * December 2026: plain words on screen (protection reserve for the insurance
 * pool, end date for the deadline, close for settle).
 */

/** The borrower's open loan in four numbers. */
export function BorrowerLoanSummary({ vault, budget }) {
  const chainNow = useChainNow();
  if (!vault || vault.isSettled) return null;
  const amt = (v) => (v != null ? `${formatTokenAmount(v, vault.decimals)} ${vault.symbol}` : "—");
  const owed = vault.principal != null && vault.fullTermFee != null ? vault.principal + vault.fullTermFee : undefined;
  const left = formatCountdown(vault.deadline, chainNow);

  return (
    <div>
      <p style={{ fontSize: 14, fontWeight: 600, margin: "0 0 10px" }}>Your loan at a glance</p>
      <div className="kpi-grid">
        <Tile label="Borrowed" value={amt(vault.principal)} sub={`at ${vault.aprBps != null ? Number(vault.aprBps) / 100 : "—"}% a year`} />
        <Tile label="Due to the lender" value={amt(owed)} sub="the loan plus interest, at the end date" />
        <Tile label="Time left" value={left === "Expired" ? "Due now" : left.replace(" remaining", "")} sub={left === "Expired" ? "close the loan now" : "until the end date"} />
        <Tile
          label="Your deposit at risk"
          value={amt(vault.depositPaid ? vault.deposit : vault.requiredDeposit)}
          sub={budget?.ready && !budget.loading ? `${(budget.usedBps / 100).toFixed(0)}% of your investment limit used` : "takes any loss first"}
        />
      </div>
    </div>
  );
}

/**
 * For the lender: the order in which their principal is protected on this
 * loan, with the amounts that apply to it now. The pool pays the lesser of
 * drawCapBps of principal and maxDrawShareBps of its reserve in this asset,
 * and only on a settlement inside the insured window.
 */
export function LenderProtection({ vault }) {
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const chainNow = useChainNow();
  const enabled = Boolean(vault?.asset && contracts?.insurancePool) && !vault?.isSettled;
  const { data } = useReadContracts({
    contracts: [
      { address: contracts?.insurancePool, abi: INSURANCE_POOL_ABI, functionName: "drawCapBps" },
      { address: contracts?.insurancePool, abi: INSURANCE_POOL_ABI, functionName: "maxDrawShareBps" },
      { address: contracts?.insurancePool, abi: INSURANCE_POOL_ABI, functionName: "reserveOf", args: [vault?.asset] },
    ],
    query: { enabled, refetchInterval: 30000 },
  });
  if (!enabled || !vault.principal) return null;

  const capBps = data?.[0]?.result;
  const shareBps = data?.[1]?.result;
  const reserve = data?.[2]?.result;
  const byPrincipal = capBps !== undefined ? (vault.principal * capBps) / 10000n : undefined;
  const byReserve = shareBps !== undefined && reserve !== undefined ? (reserve * shareBps) / 10000n : undefined;
  const cover = byPrincipal !== undefined && byReserve !== undefined
    ? (byPrincipal < byReserve ? byPrincipal : byReserve) : undefined;
  const amt = (v) => (v != null ? `${formatTokenAmount(v, vault.decimals)} ${vault.symbol}` : "—");
  const lapsed = vault.insuredUntil !== undefined && chainNow !== undefined && chainNow > vault.insuredUntil;
  const until = vault.insuredUntil !== undefined ? new Date(vault.insuredUntil * 1000).toLocaleString() : undefined;

  return (
    <div className="card" style={{ padding: "16px 18px" }}>
      <p style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px" }}>How your money is protected</p>
      <p className="note" style={{ fontSize: 12.5, margin: "0 0 12px" }}>
        You are owed {amt(vault.principal != null && vault.fullTermFee != null ? vault.principal + vault.fullTermFee : undefined)} at
        the end date. If the loan closes at a loss, it is absorbed in this order.
      </p>
      <div className="layers">
        <div className="layer">
          <span className="n">01 · BORROWER'S DEPOSIT</span>
          <p className="amt" style={{ marginTop: 6 }}>{amt(vault.depositPaid ? vault.deposit : vault.requiredDeposit)}</p>
          <p>Takes the first loss, in full.</p>
        </div>
        <div className="layer">
          <span className="n">02 · PROTECTION RESERVE</span>
          <p className="amt" style={{ marginTop: 6 }}>{lapsed ? "Expired" : cover !== undefined ? `up to ${amt(cover)}` : "—"}</p>
          <p>
            {lapsed
              ? "The covered period has passed; the reserve no longer pays on this loan."
              : `Tops up your principal if the loan closes by ${until ?? "the end of its covered period"}.`}
          </p>
        </div>
        <div className="layer">
          <span className="n">03 · YOU</span>
          <p className="amt" style={{ marginTop: 6 }}>Beyond both</p>
          <p>Interest is not covered, only principal.</p>
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, sub }) {
  return (
    <div className="kpi">
      <p className="label">{label}</p>
      <p className="value" style={{ fontSize: "clamp(17px, 2.4vw, 21px)" }}>{value}</p>
      {sub && <p className="sub">{sub}</p>}
    </div>
  );
}
