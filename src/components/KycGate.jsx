import { useState } from "react";
import { useChainId, useWriteContract, usePublicClient } from "wagmi";
import { KYC_REGISTRY_ABI } from "../config/abis.js";
import { getContractsForChain, CLAIM_LABELS } from "../config/contracts.js";
import { useAttesters } from "../hooks/useAttesters.js";
import { useEligibility } from "../hooks/useEligibility.js";
import { InfoTip } from "./InfoTip.jsx";
import { ContactButton } from "./ContactDialog.jsx";
import "../lend.css";
import "../borrow.css";

// A local signing service, for development only.
//
// Gated on import.meta.env.DEV as well as the variable, so a production build
// cannot show it whatever the host's environment says. Relying on "unset it in
// production" was not good enough: the variable WAS set on the deployed site,
// pointing at a serverless function that signed attestations against a registry
// on a chain this app no longer supports. Nobody had unset anything, because
// nobody had to remember to until it mattered.
//
// A build-time guard cannot be forgotten. An environment variable can.
const MOCK_VERIFIER_URL = import.meta.env.DEV
  ? (import.meta.env.VITE_VERIFIER_SERVICE_URL || "")
  : "";

/**
 * The eligibility gate, for borrowers and — since October 2026 — lenders.
 *
 * Covenza performs no identity check, issues no attestation, and collects no
 * personal data. It reads evidence that a recognised provider produced
 * independently. That is the whole of the design, and this screen exists to
 * make it legible: an earlier version asked for name, email and jurisdiction
 * and then discarded them, which taught exactly the opposite — that the
 * protocol takes custody of identity.
 *
 * October 2026 (frozen contracts, #7): an attestation now carries CLAIMS —
 * identity verified, sanctions screened, jurisdiction eligible — and an
 * expiry, and the factory requires a set of claims of each side: all three of
 * a borrower by default, sanctions screening of a lender. So "verified" is no
 * longer the question. A wallet admitted once can lapse, or carry fewer claims
 * than its role needs, and this screen says which.
 *
 * December 2026 (partner review): Request demo access first, in one plain
 * sentence, with the checks needed listed underneath. Presenting a provider's
 * check folds away under "Already have an identity check from a provider?",
 * with provider keys behind an info bubble, dates shown as dates, and the
 * Unix-second fields under "Enter the details by hand". Once passed it
 * collapses to one green line. On screen an attestation is an "identity
 * check"; the contracts keep their own names.
 *
 * @param role "borrower" | "lender"
 */
export function KycGate({ address, role = "borrower", onEligible }) {
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();

  const { live: providers, legacy, isLoading: loadingProviders } = useAttesters();
  const elig = useEligibility(address, role);

  const [form, setForm] = useState({ claims: "", validUntil: "", deadline: "", signature: "" });
  const [status, setStatus] = useState("idle");
  const [errorMessage, setErrorMessage] = useState(null);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // Providers commonly hand over the whole attestation as one JSON object.
  // Pasting that into the signature box fills every field.
  function onSignaturePaste(e) {
    const text = e.clipboardData?.getData("text") || "";
    if (!text.trim().startsWith("{")) return;
    try {
      const a = JSON.parse(text);
      if (a.signature) {
        e.preventDefault();
        setForm({
          claims: String(a.claims ?? ""),
          validUntil: String(a.validUntil ?? ""),
          deadline: String(a.deadline ?? a.expiry ?? ""),
          signature: a.signature,
        });
      }
    } catch { /* not JSON; paste as typed */ }
  }

  async function present(a) {
    setErrorMessage(null);
    setStatus("submitting");
    try {
      const fees = await publicClient.estimateFeesPerGas();
      const hash = await writeContractAsync({
        address: contracts.kycRegistry,
        abi: KYC_REGISTRY_ABI,
        functionName: "verifyWithSignature",
        args: [address, BigInt(a.claims), BigInt(a.validUntil), BigInt(a.deadline), a.signature],
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The transaction was mined but reverted.");
      elig.refetch();
      onEligible?.();
      setStatus("idle");
      setForm({ claims: "", validUntil: "", deadline: "", signature: "" });
    } catch (err) {
      setErrorMessage(err.shortMessage || err.message || "Something went wrong.");
      setStatus("error");
    }
  }

  // Development only: fetches an attestation from the local mock signer, then
  // presents it down exactly the same path a real one would take.
  async function useMockProvider() {
    setErrorMessage(null);
    setStatus("requesting");
    try {
      const res = await fetch(`${MOCK_VERIFIER_URL}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ borrowerAddress: address }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification request failed.");
      await present({
        claims: data.claims,
        validUntil: data.validUntil,
        deadline: data.deadline ?? data.expiry,
        signature: data.signature,
      });
    } catch (err) {
      setErrorMessage(err.shortMessage || err.message || "Something went wrong.");
      setStatus("error");
    }
  }

  const roleWord = role === "lender" ? "lend" : "borrow";

  if (!elig.ready) {
    return (
      <div className="card">
        <p className="note" style={{ fontSize: 13.5, margin: 0 }}>
          The identity registry is not deployed on this network.
        </p>
      </div>
    );
  }

  if (elig.eligible === undefined) {
    return (
      <div className="card">
        <p className="note" style={{ fontSize: 13.5, margin: 0 }}>Checking this wallet's identity check…</p>
      </div>
    );
  }

  if (elig.eligible) {
    if (elig.notRequired) return null;
    const issuer = providers.find((p) => p.key.toLowerCase() === (elig.attester || "").toLowerCase());
    return (
      <div className="kg-passed">
        <span className="kg-tick" aria-hidden="true">&#10003;</span>
        <span>
          <strong>Identity check passed</strong>
          {" · "}valid until {new Date(elig.validUntil * 1000).toLocaleDateString()}{" "}
          <InfoTip label="Your identity check">
            {elig.manual ? "Granted by the operator. " : issuer ? `Checked by ${issuer.name}. ` : ""}
            Recorded on chain: {claimText(elig.claims)}. Only which checks passed, who did them and
            until when are recorded, never who you are.
          </InfoTip>
        </span>
      </div>
    );
  }

  const busy = status === "requesting" || status === "submitting";
  const canPresent =
    form.signature.trim().length > 0 && Number(form.claims) > 0 &&
    Number(form.validUntil) > 0 && Number(form.deadline) > 0 && !busy;
  const asDate = (v) => (Number(v) > 0 ? new Date(Number(v) * 1000).toLocaleString() : "—");

  return (
    <section className="kg" aria-labelledby="kg-title">
      <div className="kg-top">
        <div className="kg-top-text">
          <h2 id="kg-title" className="kg-title">This wallet needs an identity check to {roleWord}</h2>
          {elig.reason && <p className="ld-hint bad" style={{ margin: 0 }}>{elig.reason}</p>}
          <p className="kg-text">
            Every lender and borrower must pass one, and the contracts enforce it. Covenza never sees
            your name or documents: a recognised provider checks you and confirms it for this wallet.
            In the demo, we set this up for you.
          </p>
          <div className="kg-claims" aria-label="Checks needed">
            <span className="kg-claims-label">Needed to {roleWord}:</span>
            <ClaimList claims={elig.claims} required={elig.requiredClaims} showMissing />
          </div>
        </div>
        <ContactButton
          label="Request demo access"
          buttonClassName="btn btn-primary btn-auto"
          kicker="Demo access"
          title="Request demo access"
          text="Tell us which product you'd like to try. We'll set up a test wallet with test tokens and the identity check, and walk you through it."
          subject="Covenza demo access"
        />
      </div>

      <details className="kg-have">
        <summary>Already have an identity check from a provider?</summary>
        <div className="kg-have-body">
          {/* --- Where to go --- */}
          <p className="kg-section">Recognised providers</p>
          {loadingProviders && <p className="ld-hint">Loading…</p>}
          {legacy && (
            <p className="ld-hint">
              The registry deployed here predates recognised providers, so there is no list to show.
              Redeploy the identity registry to use this.
            </p>
          )}
          {!legacy && !loadingProviders && providers.length === 0 && (
            <p className="ld-hint bad">
              This deployment recognises no identity providers yet, so no wallet can be admitted this
              way. The operator sets the list.
            </p>
          )}
          <div className="kg-providers">
            {providers.map((p) => (
              <div key={p.key} className="kg-provider">
                <span className="kg-provider-name">
                  {p.name}{" "}
                  <InfoTip label={`${p.name}'s signing key`}>
                    <span className="mono" style={{ wordBreak: "break-all" }}>{p.key}</span>
                  </InfoTip>
                </span>
                {p.url ? (
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="kg-provider-link">
                    Get checked &rarr;
                  </a>
                ) : (
                  <span className="note" style={{ fontSize: 12.5 }}>No link published</span>
                )}
              </div>
            ))}
          </div>

          {/* --- Presenting the result --- */}
          <p className="kg-section">Submit your check</p>
          <p className="ld-hint" style={{ marginTop: 0 }}>
            Paste what your provider gave you; pasting the whole JSON fills everything in. The contracts
            check it was signed by a recognised provider for this wallet ({shortAddr(address)}); one for a
            different wallet, from an unrecognised provider or past its deadline is refused. A fresh check
            renews an expired one.
          </p>
          <div className="ld-field">
            <label className="ld-field-label" htmlFor="kg-sig">What your provider gave you</label>
            <input
              id="kg-sig"
              value={form.signature}
              onChange={set("signature")}
              onPaste={onSignaturePaste}
              placeholder="0x… or the provider's JSON"
              className="input"
              disabled={busy}
            />
          </div>
          {(form.claims || form.validUntil || form.deadline) && (
            <div className="kg-preview">
              <span>Checks: <strong>{claimText(Number(form.claims) || 0) || "—"}</strong></span>
              <span>Valid until: <strong>{asDate(form.validUntil)}</strong></span>
              <span>Submit by: <strong>{asDate(form.deadline)}</strong></span>
            </div>
          )}

          <details className="kg-manual">
            <summary>Enter the details by hand</summary>
            <div className="ld-row3" style={{ marginTop: 10 }}>
              <div className="ld-field">
                <label className="ld-field-label" htmlFor="kg-claims">Checks (number)</label>
                <input id="kg-claims" value={form.claims} onChange={set("claims")} placeholder="7" className="input" disabled={busy} />
              </div>
              <div className="ld-field">
                <label className="ld-field-label" htmlFor="kg-valid">Valid until (Unix seconds)</label>
                <input id="kg-valid" value={form.validUntil} onChange={set("validUntil")} placeholder="1800000000" className="input" disabled={busy} />
              </div>
              <div className="ld-field">
                <label className="ld-field-label" htmlFor="kg-deadline">Submit by (Unix seconds)</label>
                <input id="kg-deadline" value={form.deadline} onChange={set("deadline")} placeholder="1785640000" className="input" disabled={busy} />
              </div>
            </div>
          </details>

          <div style={{ maxWidth: 320, marginTop: 12 }}>
            <button
              onClick={() => present({ ...form, signature: form.signature.trim() })}
              disabled={!canPresent}
              className={`btn${canPresent ? " btn-primary" : ""}`}
            >
              {status === "submitting" ? "Confirming on-chain…" : "Submit identity check"}
            </button>
          </div>

          {/* --- Development stand-in --- */}
          {MOCK_VERIFIER_URL && (
            <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--hairline)" }}>
              <p className="ld-hint bad" style={{ marginTop: 0 }}>
                Development stand-in: a signer will issue a check for all three claims without checking
                anything. No documents are examined and no identity is established.
              </p>
              {/* Named because it is not otherwise visible which service answers,
                  and a verifier configured for another chain reports on a registry
                  the app is not using. That cost an hour to find. */}
              <p className="mono" style={{ fontSize: 12, color: "var(--parch-dim)", margin: "0 0 8px" }}>
                {MOCK_VERIFIER_URL}
              </p>
              <button onClick={useMockProvider} disabled={busy} className="btn btn-auto">
                {status === "requesting" ? "Requesting…" : "Issue a simulated check"}
              </button>
            </div>
          )}

          {errorMessage && <p className="ld-hint bad" style={{ marginTop: 12 }}>{errorMessage}</p>}
        </div>
      </details>
    </section>
  );
}

/** "identity verified, sanctions screened" from the claims bitmask. */
function claimText(claims) {
  return [1, 2, 4].filter((b) => claims & b).map((b) => CLAIM_LABELS[b]).join(", ");
}

function shortAddr(a) {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";
}

/** The checks a role needs, ticked where this wallet already has them. */
function ClaimList({ claims, required, showMissing }) {
  if (required === undefined) return null;
  const bits = [1, 2, 4].filter((b) => required & b);
  return (
    <ul className="kg-claim-list">
      {bits.map((b) => {
        const has = (claims & b) !== 0;
        if (!showMissing && !has) return null;
        return (
          <li key={b} className={has ? "has" : "missing"}>
            <span aria-hidden="true">{has ? "✓" : "✗"}</span> {CLAIM_LABELS[b]}
            <span className="cv-sr">{has ? " (passed)" : " (missing)"}</span>
          </li>
        );
      })}
    </ul>
  );
}
