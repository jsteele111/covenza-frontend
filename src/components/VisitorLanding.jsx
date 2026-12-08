import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useChainId, useReadContract, useReadContracts } from "wagmi";
import { IconArrowRight, IconChartLine, IconBuildingBank, IconUserCheck, IconCheck, IconAlertTriangle } from "@tabler/icons-react";
import { ASSET_REGISTRY_ABI, INSURANCE_POOL_ABI } from "../config/abis.js";
import { getContractsForChain, isPlaceholder } from "../config/contracts.js";
import { useTierLimits, formatDuration } from "../hooks/useTierLimits.js";
import { AuditBadge } from "./Trust.jsx";
import { InfoTip } from "./InfoTip.jsx";
import { ContactButton } from "./ContactDialog.jsx";
import "../demo-home.css";

/**
 * The testnet demo home, at /app (December 2026, second design).
 *
 * One flow, for a partner seeing Covenza for the first time:
 *   1. choose a product (three equal cards, each marked live or coming);
 *   2. choose how to try it (as a lender, as a borrower, or just the numbers);
 *   3. request demo access: lending or borrowing needs a test wallet with test
 *      tokens and an identity check, which Covenza sets up for the partner.
 *
 * The cards are tabs: choosing one shows that product's panel underneath.
 * The Trading Vault is live here; the Purchase Plan and Carry + panels say
 * what will be possible, so the page is honest about what exists today.
 *
 * Plain English first; the technical detail is in the ⓘ bubbles. Words used
 * on screen (the contracts keep their own names): lending offer (mandate),
 * protection reserve and protection fee (insurance pool and premium),
 * approved (whitelisted), identity check (attestation).
 *
 * Kept: the live worked example (every figure read from the contracts,
 * hidden rather than guessed if they cannot be read) and the risk disclosure,
 * which public pages must carry (BRD REG-4). Here it is one quiet line; the
 * product pages carry each product's own "what each side risks" detail.
 */

const PRODUCTS = [
  {
    key: "trading",
    name: "Trading Vault",
    line: "Borrow to trade tokenised stocks and crypto, with a deposit well below the loan.",
    status: { kind: "live", text: "Live demo" },
    art: <ArtTrading />,
  },
  {
    key: "plan",
    name: "Purchase Plan",
    line: "Buy crypto with a down payment and pay the rest in instalments.",
    status: { kind: "live", text: "Live demo · Sepolia" },
    art: <ArtPlan />,
  },
  {
    key: "carry",
    name: "Carry +",
    line: "Borrow one asset to hold a closely matched one and earn the gap between their yields.",
    status: { kind: "live", text: "Walkthrough · live figures" },
    art: <ArtCarry />,
  },
];

export function VisitorLanding() {
  const [selected, setSelected] = useState("trading");
  const tabRefs = useRef([]);

  function onKeyDown(e, i) {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const next = (i + keys[e.key] + PRODUCTS.length) % PRODUCTS.length;
    setSelected(PRODUCTS[next].key);
    tabRefs.current[next]?.focus();
  }

  return (
    <div className="dh">
      <header className="dh-head">
        <div className="dh-head-text">
          <p className="dh-kicker">Testnet demo</p>
          <h1 className="dh-title">Explore Covenza's products</h1>
          <p className="dh-sub">
            See each product working, from the lender's side and the borrower's, with test tokens of no
            value.
          </p>
        </div>
        <ol className="dh-steps" aria-label="How the demo works">
          <li><span className="n">1</span>Choose a product</li>
          <li className="sep" aria-hidden="true">&mdash;</li>
          <li><span className="n">2</span>Choose how to try it</li>
          <li className="sep" aria-hidden="true">&mdash;</li>
          <li><span className="n">3</span>Request demo access</li>
        </ol>
      </header>

      <section aria-labelledby="dh-step1">
        <p className="dh-label" id="dh-step1"><span className="n">01</span> Choose a product</p>
        <div className="dh-products" role="tablist" aria-label="Products">
          {PRODUCTS.map((p, i) => (
            <button
              key={p.key}
              ref={(el) => (tabRefs.current[i] = el)}
              type="button"
              role="tab"
              id={`dh-tab-${p.key}`}
              aria-selected={selected === p.key}
              aria-controls={`dh-panel-${p.key}`}
              tabIndex={selected === p.key ? 0 : -1}
              className="dh-product"
              onClick={() => setSelected(p.key)}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              <span className="dh-product-art" aria-hidden="true">{p.art}</span>
              <span className="dh-product-name">{p.name}</span>
              <span className="dh-product-line">{p.line}</span>
              <span className={`dh-chip ${p.status.kind}`}>
                <span className="dot" aria-hidden="true" />
                {p.status.text}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="dh-step2">
        <p className="dh-label" id="dh-step2"><span className="n">02</span> Choose how to try it</p>
        <div
          className="dh-panel"
          role="tabpanel"
          id={`dh-panel-${selected}`}
          aria-labelledby={`dh-tab-${selected}`}
        >
          {selected === "trading" && <TradingPanel />}
          {selected === "plan" && <PlanPanel />}
          {selected === "carry" && <CarryPanel />}
        </div>
      </section>

      <section aria-labelledby="dh-step3">
        <p className="dh-label" id="dh-step3"><span className="n">03</span> Request demo access</p>
        <div className="dh-access">
          <div className="dh-access-text">
            <p className="dh-access-title">
              We'll set you up to lend and borrow{" "}
              <InfoTip label="What demo access includes">
                A test wallet on Robinhood Chain Testnet (network ID 46630) with test ETH for fees and test
                tokens to lend or borrow, plus the identity check every lender and borrower needs, which the
                contracts enforce. Use it in a browser wallet such as MetaMask. Test tokens have no value
                and cannot be exchanged for real money.
              </InfoTip>
            </p>
            <p className="dh-access-body">
              Lending and borrowing need a test wallet with test tokens and an identity check. Ask us and
              we'll set one up and walk you through it. You can look around and see the live numbers
              without it.
            </p>
          </div>
          <ContactButton
            label="Request demo access"
            buttonClassName="btn btn-primary btn-lg btn-auto"
            kicker="Demo access"
            title="Request demo access"
            text="Tell us which product you'd like to try. We'll set up a test wallet with test tokens and the identity check, and walk you through it."
            subject="Covenza demo access"
          />
        </div>
      </section>

      {/* BRD REG-4: risk of loss to both sides, on every public page. Never animated. */}
      <p className="dh-risk-line">
        <IconAlertTriangle size={17} aria-hidden="true" className="dh-risk-icon" />
        <span>
          <strong>Both lenders and borrowers can lose money.</strong> Borrowers can lose their deposit;
          lenders are protected by it and by the protection reserve, but only up to stated limits. Each
          product shows its risks before anyone commits.
        </span>
      </p>
    </div>
  );
}

/* ---- Product panels ----------------------------------------------------- */

function TradingPanel() {
  return (
    <>
      <div className="dh-panel-head">
        <h2 className="dh-panel-title">Trading Vault</h2>
        <AuditBadge />
      </div>
      <div className="dh-panel-grid">
        <div className="dh-roles">
          <RoleLink
            to="/lender"
            icon={IconBuildingBank}
            title="Try it as a lender"
            body="Offer a loan on your own terms. Your money stays in your wallet until it is taken."
            meta="Demo access"
          />
          <RoleLink
            to="/borrower"
            icon={IconUserCheck}
            title="Try it as a borrower"
            body="Pass the identity check, take an offer, and invest the loan within its limits."
            meta="Demo access"
          />
          <RoleLink
            to="/dashboard"
            icon={IconChartLine}
            title="See the live numbers"
            body="The protection reserve, loans written, and the limits for each kind of asset."
            meta="No wallet"
          />
        </div>
        <HeroExample />
      </div>
    </>
  );
}

function PlanPanel() {
  return (
    <>
      <div className="dh-panel-head">
        <h2 className="dh-panel-title">Purchase Plan</h2>
        <span className="note" style={{ fontSize: 12.5, color: "var(--brass-hi)" }}>In build · not audited</span>
      </div>
      <div className="dh-panel-grid">
        <div className="dh-roles">
          <RoleLink
            to="/plan"
            icon={IconChartLine}
            title="See how it works"
            body="A worked example with live figures, what happens if a payment is missed, and who absorbs a loss."
            meta="No wallet"
          />
          <RoleLink
            to="/plan/lend"
            icon={IconBuildingBank}
            title="Try it as a lender"
            body="Post an offer at your own rate and follow each plan you fund. Your money stays in your wallet until a plan starts."
            meta="Demo access"
          />
          <RoleLink
            to="/plan/buy"
            icon={IconUserCheck}
            title="Try it as a buyer"
            body="Start a plan with a down payment, then pay each instalment or pay it off early."
            meta="Demo access"
          />
        </div>
        <div>
          <ComingList
            title="What you can try"
            items={[
              "Post an offer at your own rate, and follow each plan it funds",
              "Start a plan: see exactly what you pay today and when each instalment is due",
              "Pay instalments or pay off early, and receive the asset at the end",
            ]}
          />
          <div className="dh-aside" style={{ marginTop: 16 }}>
            <strong>Where it stands.</strong> The Purchase Plan contracts run on the Sepolia test network
            and have not been audited. Test tokens only.
          </div>
        </div>
      </div>
    </>
  );
}

function CarryPanel() {
  return (
    <>
      <div className="dh-panel-head">
        <h2 className="dh-panel-title">Carry +</h2>
        <span className="note" style={{ fontSize: 12.5, color: "var(--brass-hi)" }}>Testnet only · Carry + settings not yet audited</span>
      </div>
      <div className="dh-panel-grid">
        <div className="dh-roles">
          <RoleLink
            to="/carry"
            icon={IconChartLine}
            title="Walk through it"
            body="Try your own numbers, see who absorbs a price gap between ETH and staked ETH, and the loan we ran on Sepolia."
            meta="No wallet"
          />
        </div>
        <div>
          <ComingList
            title="What the walkthrough shows"
            items={[
              "A worked example: borrowing ETH to hold staked ETH, and the yield gap earned",
              "How the deposit absorbs a price gap between the two, and when the reserve steps in",
              "How the loan closes, with the lender repaid first",
            ]}
          />
          <div className="dh-aside" style={{ marginTop: 16 }}>
            <strong>Where it stands.</strong> Carry + uses the same vault as the Trading Vault, with its own
            settings, on Sepolia. A hands-on demo is available on request.
          </div>
        </div>
      </div>
    </>
  );
}

function RoleLink({ to, icon: Icon, title, body, meta }) {
  return (
    <Link to={to} className="dh-role">
      <span className="dh-role-icon"><Icon size={20} aria-hidden="true" /></span>
      <span className="dh-role-text">
        <span className="dh-role-title">{title}</span>
        <span className="dh-role-body">{body}</span>
      </span>
      <span className="dh-role-meta">{meta}</span>
      <IconArrowRight className="arrow" size={18} aria-hidden="true" />
    </Link>
  );
}

function ComingList({ title, items }) {
  return (
    <div>
      <p style={{ fontSize: 14, fontWeight: 600, color: "var(--parch)", margin: "0 0 10px" }}>{title}</p>
      <ul className="dh-list">
        {items.map((t) => (
          <li key={t}>
            <IconCheck className="tick" size={17} aria-hidden="true" />
            <span>{t}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---- The live worked example ---------------------------------------------- */

/**
 * A worked example, so a first-time visitor sees what a loan looks like in
 * numbers. Read live from the contracts: the deposit floor for a 7-day Blue
 * chip loan, how much of it can be invested, the fee for the term plus the
 * covered window, and the reserve's cap. Hidden until the figures load (or
 * where the protocol is not deployed), rather than showing numbers that might
 * not match the contracts.
 */
const EX_PRINCIPAL = 100000;
const EX_DAYS = 7;

function HeroExample() {
  const chainId = useChainId();
  const contracts = getContractsForChain(chainId);
  const live = contracts && !isPlaceholder(contracts.assetRegistry) && !isPlaceholder(contracts.insurancePool);
  const { tiers, insuredWindowSeconds } = useTierLimits();
  const { data: floorBps } = useReadContract({
    address: contracts?.assetRegistry, abi: ASSET_REGISTRY_ABI,
    functionName: "minimumDepositBpsForTier", args: [0, BigInt(EX_DAYS * 86400)],
    query: { enabled: Boolean(live) },
  });
  const { data: pool } = useReadContracts({
    contracts: [{ address: contracts?.insurancePool, abi: INSURANCE_POOL_ABI, functionName: "drawCapBps" }],
    query: { enabled: Boolean(live) },
  });
  const blue = tiers[0];
  const drawCap = pool?.[0]?.result;
  if (!live || !blue || floorBps === undefined || insuredWindowSeconds === undefined || drawCap === undefined) {
    return (
      <div className="dh-aside">
        <strong>A worked example appears here</strong> once the page can read the test contracts. If it
        does not appear, the test network may be resetting; the rest of the demo still works.
      </div>
    );
  }

  const n = (x) => Math.round(x).toLocaleString("en-US");
  const deposit = (EX_PRINCIPAL * Number(floorBps)) / 10000;
  const invest = (EX_PRINCIPAL * blue.capBps) / 10000;
  const fee = (EX_PRINCIPAL * blue.premiumBps * (EX_DAYS * 86400 + insuredWindowSeconds)) / (10000 * 365 * 86400);

  return (
    <div className="example-card" aria-label="Example loan" style={{ margin: 0 }}>
      <p className="kicker">Example · live settings</p>
      <h3>Borrow {n(EX_PRINCIPAL)} USDG for {EX_DAYS} days</h3>
      <div className="kv">
        <span>
          Deposit you put down{" "}
          <InfoTip label="The minimum deposit">
            Set by the contracts, not by the lender alone. It rises with the length of the loan (with
            the square root of the term) and with how risky the assets the borrower may buy are. This
            example is for the safest kind (Blue chip): {(Number(floorBps) / 100).toFixed(1)}% for {EX_DAYS} days.
          </InfoTip>
        </span>
        <span>{n(deposit)} USDG</span>
      </div>
      <div className="kv">
        <span>
          Can be invested{" "}
          <InfoTip label="How much can be invested">
            For Blue chip assets, up to {blue.capBps / 100}% of the loan. The limit is shared across
            everything the vault holds, so a riskier asset uses more of it.
          </InfoTip>
        </span>
        <span>up to {n(invest)} USDG</span>
      </div>
      <div className="kv">
        <span>
          Protection fee{" "}
          <InfoTip label="The protection fee">
            Paid by the borrower into the protection reserve when the loan opens, and not refunded. It
            covers the {EX_DAYS} days plus {formatDuration(insuredWindowSeconds)} after the end date,
            the time allowed to close the loan.
          </InfoTip>
        </span>
        <span>{n(fee)} USDG</span>
      </div>
      <div className="kv">
        <span>
          Lender protection, after the deposit{" "}
          <InfoTip label="What the reserve covers">
            If a loan closes at a loss, the borrower's deposit absorbs it first. The protection reserve
            then tops up the lender's principal, up to {Number(drawCap) / 100}% of the loan, and is also
            limited by the size of the reserve itself. Interest is not covered.
          </InfoTip>
        </span>
        <span>up to {Number(drawCap) / 100}% of the loan</span>
      </div>
      <p className="note" style={{ fontSize: 12, margin: "12px 0 0", lineHeight: 1.55 }}>
        Read from the contracts now. Interest is set by each lender's offer.
      </p>
    </div>
  );
}

/* ---- Product art (decorative) ---------------------------------------------- */

function ArtTrading() {
  return (
    <svg viewBox="0 0 120 64">
      <rect x="2" y="4" width="116" height="56" rx="10" fill="none" stroke="rgba(236,231,216,.22)" strokeWidth="1.2" />
      <g fill="#c9a46b">
        <rect x="16" y="28" width="10" height="24" rx="2" />
        <rect x="36" y="36" width="10" height="16" rx="2" />
        <rect x="56" y="20" width="10" height="32" rx="2" />
        <rect x="76" y="30" width="10" height="22" rx="2" />
        <rect x="96" y="14" width="10" height="38" rx="2" />
      </g>
    </svg>
  );
}

function ArtPlan() {
  return (
    <svg viewBox="0 0 120 64">
      <line x1="14" y1="32" x2="106" y2="32" stroke="rgba(236,231,216,.22)" strokeWidth="1.5" />
      <circle cx="14" cy="32" r="9" fill="#c9a46b" />
      <g fill="none" stroke="#c9a46b" strokeWidth="1.5">
        <circle cx="45" cy="32" r="9" />
        <circle cx="76" cy="32" r="9" />
        <circle cx="106" cy="32" r="9" />
      </g>
      <g fill="#9c9686" fontFamily="IBM Plex Mono, monospace" fontSize="8" textAnchor="middle">
        <text x="14" y="56">DOWN</text>
        <text x="45" y="56">1</text>
        <text x="76" y="56">2</text>
        <text x="106" y="56">3</text>
      </g>
    </svg>
  );
}

function ArtCarry() {
  return (
    <svg viewBox="0 0 120 64">
      <path d="M4,24 C34,18 64,20 92,16 C104,14 112,15 116,14 L116,46 C112,47 104,46 92,48 C64,50 34,49 4,52 Z" fill="rgba(184,146,90,.14)" />
      <path d="M4,24 C34,18 64,20 92,16 C104,14 112,15 116,14" fill="none" stroke="#c9a46b" strokeWidth="1.6" />
      <path d="M4,52 C34,49 64,50 92,48 C104,46 112,47 116,46" fill="none" stroke="rgba(236,231,216,.5)" strokeWidth="1.6" />
    </svg>
  );
}
