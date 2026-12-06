import { cloneElement, useId } from "react";
import { IconCheck, IconCoins, IconRefresh, IconExternalLink, IconAlertTriangle } from "@tabler/icons-react";
import { usePublicClient } from "wagmi";
import { PLAN_CHAIN_ID, PLAN_CASH, PLAN_ASSETS, PLAN_FEEDS, PLAN_TEST_TOKEN_ABI, PLAN_TEST_FEED_ABI, etherscanTx } from "../../config/purchasePlan.js";
import { usePlanNow } from "../../hooks/usePurchasePlan.js";
import { ContactButton } from "../ContactDialog.jsx";
import { InfoTip } from "../InfoTip.jsx";
import { fmtCash, fmtAsset, duration, claimWords } from "./planFormat.jsx";

/**
 * Pieces shared by the Purchase Plan Lend and Buy pages (December 2026):
 * the test wallet panel, the identity line, a form field, and the status of
 * the last transaction.
 */

const MINT_AMOUNT = 5_000n * 10n ** BigInt(PLAN_CASH.decimals);

/**
 * The test wallet: balances, and the two test-only helpers.
 *
 * "Get test tokens" mints 5,000 tUSDC to the connected wallet: the test token
 * lets anyone mint. "Refresh test prices" re-sets each stand-in price feed at
 * its current price, which only renews its time: the ETH price is refused
 * once it is 2 hours old, and then no plan can start or be sold.
 */
export function TestWallet({ address, wallet, feedUpdatedAt, tx }) {
  const now = usePlanNow();
  const client = usePublicClient({ chainId: PLAN_CHAIN_ID });
  const asset = PLAN_ASSETS[0];
  const stale = PLAN_FEEDS.some((f, i) => feedUpdatedAt[i] !== undefined && now - Number(feedUpdatedAt[i]) > f.maxAge);
  const oldest = Math.max(...PLAN_FEEDS.map((f, i) => (feedUpdatedAt[i] !== undefined ? now - Number(feedUpdatedAt[i]) : 0)));
  const noEth = wallet.eth !== undefined && wallet.eth === 0n;

  // Each feed is re-set at its own current answer, read at the moment of
  // sending, so the price is unchanged and only its time is renewed.
  async function refreshPrices() {
    for (const f of PLAN_FEEDS) {
      const answer = await client.readContract({ address: f.address, abi: PLAN_TEST_FEED_ABI, functionName: "answer" });
      const ok = await tx.run("prices", {
        address: f.address, abi: PLAN_TEST_FEED_ABI, functionName: "setAnswer", args: [answer],
      });
      if (!ok) return;
    }
  }

  return (
    <section className="pp-wallet" aria-label="Your test wallet">
      <div className="pp-wallet-figs">
        <div>
          <p className="pp-wallet-label">{PLAN_CASH.symbol}</p>
          <p className="pp-wallet-value">{fmtCash(wallet.cash)}</p>
        </div>
        <div>
          <p className="pp-wallet-label">{asset.symbol}</p>
          <p className="pp-wallet-value">{fmtAsset(wallet.assetBalance, asset)}</p>
        </div>
        <div>
          <p className="pp-wallet-label">
            Sepolia ETH{" "}
            <InfoTip label="Sepolia ETH">
              Every transaction on Sepolia pays a small network fee in Sepolia ETH, which has no value.
              Demo access includes some. Test tokens below are free.
            </InfoTip>
          </p>
          <p className={`pp-wallet-value${noEth ? " bad" : ""}`}>
            {wallet.eth !== undefined
              ? (Number(wallet.eth / 10n ** 12n) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 4 })
              : "—"}
          </p>
        </div>
        <div>
          <p className="pp-wallet-label">Test prices</p>
          <p className={`pp-wallet-value${stale ? " bad" : ""}`}>
            {feedUpdatedAt.some((t) => t === undefined) ? "—" : stale ? "Too old" : `Set ${duration(oldest)} ago`}
          </p>
        </div>
      </div>

      <div className="pp-wallet-actions">
        <button
          type="button"
          className="btn btn-auto"
          disabled={Boolean(tx.busy) || noEth}
          onClick={() => tx.run("mint", {
            address: PLAN_CASH.address, abi: PLAN_TEST_TOKEN_ABI, functionName: "mint", args: [address, MINT_AMOUNT],
          })}
        >
          <IconCoins size={17} aria-hidden="true" />
          {tx.busy === "mint" ? "Getting test tokens…" : `Get ${fmtCash(MINT_AMOUNT, 0)}`}
        </button>
        <button
          type="button"
          className={`btn btn-auto${stale ? " btn-primary" : ""}`}
          disabled={Boolean(tx.busy) || noEth}
          onClick={refreshPrices}
        >
          <IconRefresh size={17} aria-hidden="true" />
          {tx.busy === "prices" ? "Refreshing…" : "Refresh test prices"}
        </button>
        <InfoTip label="About the test helpers">
          Test tokens and prices only. The test {PLAN_CASH.symbol} lets anyone mint it, and the stand-in price
          feeds let anyone set them; refreshing re-sets each at its current price, so only its time changes.
          The ETH price is refused once it is 2 hours old, and then no plan can start or be sold. Refreshing
          takes {PLAN_FEEDS.length} transactions. A real deployment has none of this.
        </InfoTip>
      </div>

      {noEth && (
        <p className="pp-wallet-note bad">
          <IconAlertTriangle size={16} aria-hidden="true" />
          This wallet has no Sepolia ETH for network fees. Request demo access and we'll send some.
        </p>
      )}
      <TxNote tx={tx} keys={["mint", "prices"]} />
    </section>
  );
}

/** Whether this wallet passes the identity check for its role, in one line or one card. */
export function IdentityLine({ eligible, claims, role }) {
  if (eligible === undefined) return null;
  if (eligible) {
    return (
      <p className="pp-id ok">
        <IconCheck size={17} aria-hidden="true" />
        Identity check passed{claims !== undefined && Number(claims) > 0 ? `: ${claimWords(claims)}` : ""}.
      </p>
    );
  }
  const what = role === "lender"
    ? "Lenders need a sanctions screening before a plan can be funded from their wallet. You can still post an offer; buyers can't take it until the check is in place."
    : "Buyers need the full identity check before they can start a plan.";
  return (
    <div className="ld-blocked">
      <div className="ld-blocked-text">
        <p className="ld-subtitle">This wallet hasn't passed the identity check yet</p>
        <p className="ld-hint" style={{ margin: 0 }}>
          {what} Needed: {claims !== undefined ? claimWords(claims) : "—"}. In the demo, we set it up for you.
        </p>
      </div>
      <ContactButton
        label="Request demo access"
        buttonClassName="btn btn-primary btn-auto"
        kicker="Demo access"
        title="Request demo access"
        text="Tell us you'd like to try the Purchase Plan. We'll set up a test wallet on Sepolia with Sepolia ETH for fees and the identity check, and walk you through it."
        subject="Covenza Purchase Plan demo access"
      />
    </div>
  );
}

/** A labelled field; the label is tied to the input it wraps. */
export function Field({ label, info, hint, bad, children }) {
  const id = useId();
  return (
    <div className="ld-field">
      <span className="ld-field-label">
        <label htmlFor={id}>{label}</label> {info}
      </span>
      {cloneElement(children, { id })}
      {hint && <span className={`pp-field-hint${bad ? " bad" : ""}`}>{hint}</span>}
    </div>
  );
}

/**
 * The status of the transaction started by one of `keys`: waiting for the
 * wallet, waiting for Sepolia (with its Etherscan link), done, or why it failed.
 */
export function TxNote({ tx, keys }) {
  const mine = (k) => k && keys.includes(k);
  if (mine(tx.busy)) {
    return (
      <p className="pp-tx">
        {tx.hash ? (
          <>Sent. Waiting for Sepolia to include it (about 15 seconds).{" "}<TxLink hash={tx.hash} /></>
        ) : (
          "Confirm it in your wallet…"
        )}
      </p>
    );
  }
  if (tx.error && mine(tx.error.key)) return <p className="pp-tx bad">{tx.error.message}</p>;
  if (mine(tx.done)) {
    return (
      <p className="pp-tx ok">
        <IconCheck size={16} aria-hidden="true" /> Done. <TxLink hash={tx.doneHash} />
      </p>
    );
  }
  return null;
}

export function TxLink({ hash }) {
  if (!hash) return null;
  return (
    <a className="pp-txlink" href={etherscanTx(hash)} target="_blank" rel="noreferrer">
      See it on Etherscan <IconExternalLink size={14} aria-hidden="true" />
    </a>
  );
}
