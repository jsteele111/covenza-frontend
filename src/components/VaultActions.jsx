import { useEffect, useState } from "react";
import { useAccount, usePublicClient } from "wagmi";
import { useChainNow } from "../hooks/useChainNow.js";
import { VAULT_ABI } from "../config/abis.js";
import { useVaultAction } from "../hooks/useVaultAction.js";
import { useSwapPreflight, explainTokenRefusal } from "../hooks/useSwapPreflight.js";
import { useHeldClaims } from "../hooks/useVaultData.js";
import { formatTokenAmount } from "../utils/format.js";
import { ActionButton } from "./ActionButton.jsx";

/**
 * Everything a lender or borrower can do to a vault after it is funded:
 * settle, settle in kind, cancel an unfunded loan, and claim a payout the
 * token refused.
 *
 * Shared by both views because the contract does not distinguish them as
 * much as the old UI did. Either party may settle after the deadline; only
 * the borrower may close early; only the lender may settle in kind during its
 * first week; anyone may cancel a loan whose deposit was never paid. Before
 * this, the lender view had no actions at all — a lender whose borrower went
 * quiet had to settle from a script.
 *
 * Each button is enabled only when the contract would accept the call, and
 * the settle buttons are dry-run first (eth_call) so a refusal shows the
 * contract's own reason rather than a wallet's "network fee unavailable".
 *
 * Time comes from the latest block, not the browser clock: the contract
 * compares against block.timestamp, and on a local node that has been
 * fast-forwarded the two disagree by days.
 *
 * December 2026: plain words on screen: close (settle), end date (deadline),
 * close by handing over assets (settle in kind), average market price (TWAP).
 */
export function VaultActions({ vault, role, onDone }) {
  const { address } = useAccount();
  const now = useChainNow(5);

  const settleAction = useVaultAction();
  const inKindAction = useVaultAction();
  const cancelAction = useVaultAction();

  useEffect(() => {
    if (settleAction.isSuccess || inKindAction.isSuccess || cancelAction.isSuccess) {
      onDone?.();
      settleAction.reset();
      inKindAction.reset();
      cancelAction.reset();
    }
  }, [settleAction.isSuccess, inKindAction.isSuccess, cancelAction.isSuccess]);

  if (!vault) return null;

  const deadline = Number(vault.deadline ?? 0);
  const beforeDeadline = now <= deadline;
  const isLender = role === "lender";
  const isBorrower = role === "borrower";

  // --- Settle ---
  //
  // Early close is the borrower's alone and needs the deposit paid. After the
  // deadline either party may settle at any time; keepers wait out the grace
  // period, but that is not this view.
  const canSettleNow =
    !vault.isSettled && vault.depositPaid &&
    (beforeDeadline ? isBorrower : isLender || isBorrower);

  const settleLabel = beforeDeadline ? "Repay and close the loan" : "Close the loan";
  const settleReason = vault.isSettled
    ? "This loan is already closed."
    : !vault.depositPaid
    ? (beforeDeadline ? "The deposit hasn't been paid yet." : "The deposit was never paid, so cancel instead.")
    : beforeDeadline && !isBorrower
    ? "Before the end date, only the borrower can close the loan."
    : null;

  // --- In kind ---
  const showInKind = !vault.isSettled && !beforeDeadline && vault.heldAssetCount > 0 && vault.inKindFrom !== undefined;
  const inKindOpen = showInKind && now >= vault.inKindFrom;
  const inKindOpenToAll = showInKind && now >= vault.inKindOpenToAnyoneFrom;
  const canInKind = inKindOpen && (isLender || inKindOpenToAll);

  // --- Cancel ---
  const canCancel = !vault.isSettled && !vault.depositPaid && now > deadline;

  return (
    <div style={cardStyle}>
      <p style={{ fontSize: 14, fontWeight: 600, color: "var(--parch)", margin: "0 0 6px" }}>
        {vault.isSettled ? "Closed" : "Close the loan"}
      </p>
      {!vault.isSettled && !canCancel && (
        <p style={noteStyle}>
          {beforeDeadline
            ? isBorrower
              ? "Closing sells anything the vault holds, repays the lender the loan plus interest so far, and returns the rest to you."
              : "Before the end date only the borrower can close the loan. After it, you can close it yourself."
            : "The end date has passed. Closing sells anything the vault holds near the average market price; the lender is repaid first and the rest goes to the borrower."}
        </p>
      )}

      {!vault.isSettled && !canCancel && (
        <SettleButton
          vault={vault}
          enabled={canSettleNow}
          label={settleLabel}
          reason={settleReason}
          action={settleAction}
          account={address}
        />
      )}

      {canCancel && (
        <>
          <p style={noteStyle}>
            The end date passed without the deposit being paid, so the loan never started. Cancelling
            returns the money to the lender. Anyone can do it.
          </p>
          <ActionButton
            label="Cancel and return the money"
            primary
            loading={cancelAction.isPending || cancelAction.isConfirming}
            onClick={() => cancelAction.call(vault.address, "cancel")}
          />
          <TxError action={cancelAction} />
        </>
      )}

      {showInKind && (
        <InKindPanel
          vault={vault}
          now={now}
          isLender={isLender}
          inKindOpen={inKindOpen}
          inKindOpenToAll={inKindOpenToAll}
          enabled={canInKind}
          action={inKindAction}
          account={address}
        />
      )}

      {vault.isSettled && <Claims vault={vault} wallet={address} onDone={onDone} />}
    </div>
  );
}

function SettleButton({ vault, enabled, label, reason, action, account }) {
  const preflight = useSwapPreflight({
    vaultAddress: vault.address,
    enabled: enabled && Boolean(account),
    functionName: "settle",
    args: [],
  });

  const blocked = preflight.status === "would-revert";
  // Not offered until the dry run has answered: an enabled button on the
  // strength of a check that has not happened yet is the stale-check bug again.
  const checking = enabled && preflight.status === "checking";
  return (
    <>
      <ActionButton
        label={label}
        primary={enabled && !blocked && !checking}
        disabled={!enabled || blocked || checking}
        disabledReason={
          reason ||
          (checking ? "Checking with the contracts…" : null) ||
          (blocked ? explainSettleRefusal(preflight.reason, vault) : null)
        }
        loading={action.isPending || action.isConfirming}
        onClick={() => action.call(vault.address, "settle")}
      />
      {blocked && enabled && vault.heldAssetCount > 0 && (
        <p style={{ ...noteStyle, marginTop: 8 }}>
          Closing sells every held asset at no worse than the average market price less a small
          tolerance, or not at all. If an asset can't be sold (frozen by its issuer, or too little
          trading), the loan can be closed by handing it over once that opens (shown below after the end date).
        </p>
      )}
      <TxError action={action} />
    </>
  );
}

function InKindPanel({ vault, now, isLender, inKindOpen, inKindOpenToAll, enabled, action, account }) {
  const preflight = useSwapPreflight({
    vaultAddress: vault.address,
    enabled: enabled && Boolean(account),
    functionName: "settleInKind",
    args: [],
  });
  const blocked = preflight.status === "would-revert";
  const checking = enabled && preflight.status === "checking";

  const when = (ts) => new Date(ts * 1000).toLocaleString();
  const reason = !inKindOpen
    ? `Opens ${when(vault.inKindFrom)} (in ${formatSpan(vault.inKindFrom - now)}).`
    : !isLender && !inKindOpenToAll
    ? `Only the lender can use this until ${when(vault.inKindOpenToAnyoneFrom)}.`
    : checking
    ? "Checking with the contracts…"
    : blocked
    ? (/everything sold/i.test(preflight.reason || "")
        ? "Every held asset can be sold right now, so close the loan normally instead."
        : explainTokenRefusal(preflight.reason) || preflight.reason)
    : null;

  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--hairline)" }}>
      <p style={{ fontSize: 13, color: "var(--parch)", margin: "0 0 6px", fontWeight: 600 }}>Close by handing over assets</p>
      <p style={noteStyle}>
        The last resort when a held asset can't be sold. It sells what it can; the lender gets the cash
        first, then each unsold asset at its average market value up to what is still owed, and the rest
        goes to the borrower. The protection reserve pays nothing, and it works only if some asset
        genuinely can't be sold. It opens 7 days after the grace period ends, to the lender alone for
        the first {Math.round(vault.inKindLenderPeriod / 86400)} days.
      </p>
      <ActionButton
        label="Close by handing over assets"
        primary={enabled && !blocked && !checking}
        disabled={!enabled || blocked || checking}
        disabledReason={reason}
        loading={action.isPending || action.isConfirming}
        onClick={() => action.call(vault.address, "settleInKind")}
      />
      <TxError action={action} />
    </div>
  );
}

/**
 * Payouts the token refused at settlement (audit M-1). A blacklisted
 * recipient, or a held token frozen by its issuer, does not block anyone
 * else: the amount waits in the vault under owed(token, recipient) until the
 * recipient can receive it.
 */
function Claims({ vault, wallet, onDone }) {
  const publicClient = usePublicClient();
  const [heldTokens, setHeldTokens] = useState([]);

  // In-kind handovers are found from the vault's own events: once settled it
  // no longer lists what it held.
  useEffect(() => {
    if (!vault.settledInKind || !publicClient) return;
    let cancelled = false;
    publicClient
      .getContractEvents({ address: vault.address, abi: VAULT_ABI, eventName: "InKindAllocated", fromBlock: 0n })
      .then((logs) => {
        if (!cancelled) setHeldTokens([...new Set(logs.map((l) => l.args.token))]);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [vault.address, vault.settledInKind, publicClient]);

  const { claims: heldClaims, refetch } = useHeldClaims(vault.address, heldTokens, wallet);
  const claimAction = useVaultAction();

  useEffect(() => {
    if (claimAction.isSuccess) {
      refetch();
      onDone?.();
      claimAction.reset();
    }
  }, [claimAction.isSuccess]);

  const all = [
    ...(vault.owedToMe > 0n
      ? [{ token: vault.asset, symbol: vault.symbol, amount: vault.owedToMe, decimals: vault.decimals }]
      : []),
    ...heldClaims,
  ];

  if (all.length === 0) {
    return (
      <p style={{ ...noteStyle, margin: 0 }}>
        Nothing is waiting to be claimed by this wallet.
      </p>
    );
  }

  return (
    <div>
      <p style={noteStyle}>
        The token wouldn't pay this wallet when the loan closed (a blocked address, or an asset frozen by
        its issuer), so your share is held in the vault for you. You can claim it once the token lets it
        move; until then the claim is refused and nothing is lost.
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {all.map((c) => (
          <div key={c.token} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            <span className="mono" style={{ fontSize: 13, color: "var(--parch)" }}>
              {formatTokenAmount(c.amount, c.decimals)} {c.symbol}
            </span>
            <ActionButton
              label={`Claim ${c.symbol}`}
              primary
              loading={claimAction.isPending || claimAction.isConfirming}
              onClick={() => claimAction.call(vault.address, "claim", [c.token])}
            />
          </div>
        ))}
      </div>
      <TxError action={claimAction} />
    </div>
  );
}

function TxError({ action }) {
  if (action.error) {
    const raw = action.error.shortMessage || action.error.message || "";
    // A claim of a still-frozen token is refused by the token itself; say so,
    // and that nothing is lost by trying.
    if (/\bSTF\b|Token is frozen|Token transfer failed/i.test(raw)) {
      return (
        <p style={errorStyle}>
          The token is still refusing transfers (frozen by its issuer). Your claim is unchanged and can be
          made once it moves again.
        </p>
      );
    }
    return <p style={errorStyle}>{raw}</p>;
  }
  if (action.reverted) {
    return <p style={errorStyle}>The transaction went through but was refused by the contracts. Nothing changed.</p>;
  }
  return null;
}

/** The contract's reasons, said in terms of what the reader can do. */
function explainSettleRefusal(reason, vault) {
  const frozen = explainTokenRefusal(reason);
  if (frozen) {
    const opens = vault?.inKindFrom
      ? ` If it stays that way, the loan can be closed by handing over assets from ${new Date(vault.inKindFrom * 1000).toLocaleString()}.`
      : "";
    return frozen + opens;
  }
  if (/Grace period: only lender or borrower/i.test(reason || "")) return "During the grace period only the lender or borrower can close the loan.";
  if (/Chain recovering from an outage/i.test(reason || "")) return "The network had an outage; keepers wait out the recovery period.";
  if (/Received less than minimum|Too little received/i.test(reason || "")) {
    return "A held asset can't be sold near the average market price right now.";
  }
  if (/Cannot close early at a loss/i.test(reason || "")) return "Closing early needs the vault to cover the loan plus interest; it doesn't right now.";
  return reason;
}

function formatSpan(seconds) {
  if (seconds <= 0) return "now";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(m, 1)}m`;
}

const cardStyle = {
  background: "var(--panel)",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  padding: "18px 20px",
};

const noteStyle = { fontSize: 12, color: "var(--parch-dim)", margin: "0 0 12px", lineHeight: 1.5 };
const errorStyle = { fontSize: 12, color: "var(--brick)", marginTop: 10 };
