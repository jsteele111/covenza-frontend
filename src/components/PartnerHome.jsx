import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import "../partner-home.css";

/**
 * The partner home at covenza.xyz/ (December 2026).
 *
 * A page for partners — banks, brokers and fintechs — not a launch page for
 * lenders and borrowers. The working app is the testnet demo behind /app.
 * Wording: "Covenza Website Partner Home - Copy v2.md" (agreed 5 Dec 2026).
 *
 * Rules kept here on purpose:
 *   - no changing figures (rates, sizes, caps): they go stale on a home page;
 *   - "low-collateral", never "uncollateralised" or "trustless";
 *   - "protection reserve" for every product;
 *   - the audit line is exactly "Audited by Zealynx — fixes under
 *     verification, final report pending";
 *   - the warnings and the audit line never move; all motion is decorative
 *     and switched off for visitors who ask for reduced motion.
 */

const EMAIL = "jamie@covenza.xyz";
const CONTACT = `mailto:${EMAIL}`;
const GITHUB_URL = "https://github.com/jsteele111/covenza-backend";
const X_URL = "https://x.com/CovenzaProtocol";
const AUDIT_LINE = "Audited by Zealynx — fixes under verification, final report pending";

export function PartnerHome() {
  return (
    <div className="ph">
      <div className="ph-topline" role="note">
        Every product shown runs on test networks with test tokens. No real funds.
      </div>

      <div className="ph-wrap">
        <header className="ph-header">
          <a href="#top" className="ph-brand" aria-label="Covenza home">
            <span aria-hidden="true">&#9670;</span> Covenza
          </a>
          <nav className="ph-nav" aria-label="Main">
            <a href="#products" className="ph-navlink">Products</a>
            <a href="#partners" className="ph-navlink">For partners</a>
            <a href="#security" className="ph-navlink">Security</a>
            <Link to="/app" className="ph-navlink">Testnet demo</Link>
            <TalkToUs small />
          </nav>
        </header>

        <main id="top">
          <Hero />
          <ProofBand />
          <WhyItWorks />
          <Products />
          <ForPartners />
          <Security />

          <section className="ph-close" id="demo" aria-labelledby="ph-demo-title">
            <div className="ph-close-text">
              <h2 id="ph-demo-title">See it working</h2>
              <p className="ph-dim">
                Take a real loan through the testnet demo, or tell us what your customers need.
              </p>
            </div>
            <div className="ph-buttons">
              <Link to="/app" className="ph-btn">Open the testnet demo</Link>
              <TalkToUs />
            </div>
          </section>
        </main>

        <footer className="ph-footer">
          <div>
            <span className="ph-serif" style={{ color: "var(--ph-parch)" }}>Covenza</span> · low-collateral
            lending infrastructure
          </div>
          <nav className="ph-footer-links" aria-label="Footer">
            <a href={CONTACT}>jamie@covenza.xyz</a>
            <a href={X_URL} target="_blank" rel="noopener noreferrer">X @CovenzaProtocol</a>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
          </nav>
        </footer>
      </div>
    </div>
  );
}

function Hero() {
  return (
    <section className="ph-hero" aria-labelledby="ph-hero-title">
      <div className="ph-hero-text">
        <div className="ph-label">Lending infrastructure for licensed partners</div>
        <h1 id="ph-hero-title">
          Low collateral.
          <br />
          No liquidations.
          <br />
          <em>Nothing leaves the vault.</em>
        </h1>
        <p className="ph-lede">
          Lending products for banks, brokers and fintechs to offer their customers: a deposit well
          below the loan, a fixed term with no margin calls, and the money locked in a vault that can
          only hold approved assets.
        </p>
        <div className="ph-buttons" style={{ paddingTop: 8 }}>
          <TalkToUs />
          <a href="#products" className="ph-btn">See the products</a>
        </div>
      </div>

      <div className="ph-hero-art">
        <svg viewBox="0 0 480 420" aria-hidden="true">
          <defs>
            <radialGradient id="ph-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#d9b866" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#d9b866" stopOpacity="0" />
            </radialGradient>
          </defs>
          <g fill="#f3ebdd" opacity="0.08">
            {[40, 120, 200, 280, 360, 440].map((x) => (
              <g key={x}>
                <circle cx={x} cy="40" r="1.5" />
                <circle cx={x} cy="380" r="1.5" />
              </g>
            ))}
          </g>
          <circle cx="250" cy="210" r="150" fill="url(#ph-glow)" className="ph-pulse" />
          <circle cx="250" cy="210" r="118" fill="none" stroke="#d9b866" strokeWidth="1" className="ph-pulse" style={{ animationDelay: "1s" }} />
          <circle cx="250" cy="210" r="160" fill="none" stroke="#d9b866" strokeWidth="0.8" className="ph-pulse" style={{ animationDelay: "2s" }} />
          <g fill="none" stroke="#d9b866" strokeWidth="1.6" strokeLinecap="round">
            <path d="M0,70 C110,70 130,160 176,178" className="ph-flow" />
            <path d="M0,210 C80,210 120,210 176,210" className="ph-flow" style={{ animationDelay: "0.6s" }} />
            <path d="M0,350 C110,350 130,260 176,242" className="ph-flow" style={{ animationDelay: "1.2s" }} />
            <path d="M0,140 C90,140 140,190 176,196" className="ph-flow" style={{ opacity: 0.5, animationDelay: "0.3s" }} />
            <path d="M0,280 C90,280 140,230 176,226" className="ph-flow" style={{ opacity: 0.5, animationDelay: "0.9s" }} />
          </g>
          <rect x="176" y="136" width="148" height="148" rx="22" fill="#151c18" stroke="#d9b866" strokeWidth="2" />
          <rect x="190" y="150" width="120" height="120" rx="14" fill="none" stroke="rgba(243,235,221,.18)" strokeWidth="1" />
          <g className="ph-spin">
            <circle cx="250" cy="210" r="30" fill="none" stroke="#d9b866" strokeWidth="2" />
            <line x1="250" y1="180" x2="250" y2="192" stroke="#d9b866" strokeWidth="2" />
            <line x1="250" y1="228" x2="250" y2="240" stroke="#d9b866" strokeWidth="2" />
            <line x1="220" y1="210" x2="232" y2="210" stroke="#d9b866" strokeWidth="2" />
            <line x1="268" y1="210" x2="280" y2="210" stroke="#d9b866" strokeWidth="2" />
          </g>
          <circle cx="250" cy="210" r="6" fill="#d9b866" />
          <path d="M324,210 C380,210 400,210 470,210" fill="none" stroke="rgba(243,235,221,.35)" strokeWidth="1.4" strokeDasharray="2 8" />
          <text x="470" y="198" textAnchor="end" fill="#b9b2a3" fontFamily="IBM Plex Mono, monospace" fontSize="11">
            LENDER REPAID FIRST
          </text>
        </svg>
      </div>
    </section>
  );
}

const PROOF = [
  {
    title: "Deposit below the loan",
    line: "Sized to the risk, not to the full amount borrowed.",
    icon: (
      <>
        <rect x="3" y="6" width="26" height="20" rx="3" />
        <rect x="7" y="17" width="7" height="5" rx="1" fill="#d9b866" />
      </>
    ),
  },
  {
    title: "No liquidations mid-term",
    line: "A fixed term. No margin calls, no forced closure.",
    icon: (
      <>
        <path d="M3,20 L9,14 L14,18 L20,10 L29,16" />
        <line x1="3" y1="26" x2="29" y2="26" strokeDasharray="2 3" />
      </>
    ),
  },
  {
    title: "Protection reserve",
    line: "Stands behind lenders, within limits shown up front.",
    icon: (
      <>
        <path d="M16,3 L27,7 L27,15 C27,22 22,27 16,29 C10,27 5,22 5,15 L5,7 Z" />
        <path d="M11,16 L15,20 L21,12" />
      </>
    ),
  },
  {
    title: "Identity checks on-chain",
    line: "Enforced by the contracts, not just a website.",
    icon: (
      <>
        <rect x="3" y="7" width="26" height="18" rx="3" />
        <circle cx="11" cy="15" r="3" />
        <line x1="17" y1="13" x2="25" y2="13" />
        <line x1="17" y1="18" x2="23" y2="18" />
      </>
    ),
  },
  {
    title: "Audited by Zealynx",
    line: "Fixes under verification, final report pending.",
    icon: (
      <>
        <circle cx="16" cy="13" r="9" />
        <path d="M12,13 L15,16 L20,10" />
        <path d="M10,20 L8,29 L16,25 L24,29 L22,20" />
      </>
    ),
  },
];

function ProofBand() {
  return (
    <section className="ph-proof" aria-label="What makes Covenza different">
      {PROOF.map((p, i) => (
        <div className="ph-proof-item" key={p.title}>
          <div className="ph-proof-bar ph-sweep" style={{ animationDelay: `${i * 1.6}s` }} aria-hidden="true" />
          <svg viewBox="0 0 32 32" fill="none" stroke="#d9b866" strokeWidth="1.6" aria-hidden="true">
            {p.icon}
          </svg>
          <div className="ph-proof-title">{p.title}</div>
          <div className="ph-proof-line">{p.line}</div>
        </div>
      ))}
    </section>
  );
}

function WhyItWorks() {
  return (
    <section className="ph-why" aria-labelledby="ph-why-title">
      <svg viewBox="0 0 220 90" aria-hidden="true">
        <rect x="110" y="20" width="56" height="50" rx="10" fill="none" stroke="#d9b866" strokeWidth="1.6" />
        <circle cx="138" cy="45" r="8" fill="none" stroke="#d9b866" strokeWidth="1.6" />
        <rect x="184" y="30" width="30" height="30" rx="6" fill="none" stroke="rgba(243,235,221,.25)" strokeWidth="1.4" strokeDasharray="3 4" />
        <line x1="180" y1="26" x2="218" y2="64" stroke="rgba(243,235,221,.3)" strokeWidth="1.4" />
        <text x="138" y="86" textAnchor="middle" fill="#d9b866" fontFamily="IBM Plex Mono, monospace" fontSize="7">VAULT</text>
        <text x="199" y="86" textAnchor="middle" fill="#9a9384" fontFamily="IBM Plex Mono, monospace" fontSize="7">WALLET</text>
        <circle cx="24" cy="45" r="7" fill="#d9b866" className="ph-dotin" />
      </svg>
      <div className="ph-why-text">
        <div className="ph-label">Why it works</div>
        <h3 id="ph-why-title">The loan goes into a vault, not a wallet</h3>
        <p>
          When a customer borrows, the money never lands in their own wallet. It goes into a locked
          account, a vault, that can only buy the assets the partner has approved. The customer
          decides what to do within those limits, but can't withdraw the loan or send it anywhere
          else. That's why a lender can accept a much smaller deposit.
        </p>
      </div>
    </section>
  );
}

function Products() {
  return (
    <section id="products" aria-labelledby="ph-products-title">
      <div className="ph-section-head">
        <div className="ph-label">The products</div>
        <h2 id="ph-products-title">One vault design, three products</h2>
        <p>
          Each product is the same contained vault, set up for a different need. A partner offers the
          ones that suit its customers.
        </p>
      </div>

      <div className="ph-products">
        <article className="ph-product">
          <div className="ph-product-art">
            <svg viewBox="0 0 240 120" aria-hidden="true">
              <g fill="#d9b866">
                {[
                  [20, 40, 70, 0],
                  [58, 60, 50, 0.4],
                  [96, 30, 80, 0.8],
                  [134, 50, 60, 1.2],
                  [172, 20, 90, 1.6],
                ].map(([x, y, h, d]) => (
                  <rect key={x} x={x} y={y} width="18" height={h} rx="3" className="ph-grow" style={{ animationDelay: `${d}s` }} />
                ))}
              </g>
              <rect x="6" y="8" width="228" height="108" rx="14" fill="none" stroke="rgba(243,235,221,.25)" strokeWidth="1.4" />
            </svg>
          </div>
          <div className="ph-product-body">
            <div className="ph-product-kind">Borrow to trade</div>
            <h3>Trading Vault</h3>
            <p>
              Borrow to trade tokenised stocks and crypto, with a deposit well below the loan. The
              vault holds only approved assets, within set limits.
            </p>
            <div className="ph-badge ph-badge-audit">{AUDIT_LINE}</div>
          </div>
        </article>

        <article className="ph-product">
          <div className="ph-product-art">
            <svg viewBox="0 0 240 120" aria-hidden="true">
              <g className="ph-sway">
                <path d="M10,46 C60,36 110,40 160,34 C190,30 215,32 230,30" fill="none" stroke="#d9b866" strokeWidth="2" />
                <path d="M10,84 C60,80 110,82 160,78 C190,76 215,78 230,76" fill="none" stroke="rgba(243,235,221,.55)" strokeWidth="2" />
                <path
                  d="M10,46 C60,36 110,40 160,34 C190,30 215,32 230,30 L230,76 C215,78 190,76 160,78 C110,82 60,80 10,84 Z"
                  fill="rgba(217,184,102,.12)"
                />
              </g>
              <text x="120" y="64" textAnchor="middle" fill="#d9b866" fontFamily="IBM Plex Mono, monospace" fontSize="11">
                YIELD GAP
              </text>
            </svg>
          </div>
          <div className="ph-product-body">
            <div className="ph-product-kind">Borrow to earn</div>
            <h3>Carry +</h3>
            <p>
              Borrow one asset to hold a closely matched one, such as ETH into staked ETH, and earn
              the gap between their yields.
            </p>
            <div className="ph-badge">Testnet only · not audited</div>
          </div>
        </article>

        <article className="ph-product">
          <div className="ph-product-art">
            <svg viewBox="0 0 240 120" aria-hidden="true">
              <line x1="30" y1="60" x2="210" y2="60" stroke="rgba(243,235,221,.25)" strokeWidth="2" />
              <circle cx="30" cy="60" r="16" fill="#d9b866" />
              <g fill="none" stroke="#d9b866" strokeWidth="2">
                <circle cx="90" cy="60" r="16" />
                <circle cx="150" cy="60" r="16" />
                <circle cx="210" cy="60" r="16" />
              </g>
              <circle cx="90" cy="60" r="16" fill="#d9b866" className="ph-tick" style={{ animationDelay: "0.5s" }} />
              <circle cx="150" cy="60" r="16" fill="#d9b866" className="ph-tick" style={{ animationDelay: "1.5s" }} />
              <circle cx="210" cy="60" r="16" fill="#d9b866" className="ph-tick" style={{ animationDelay: "2.5s" }} />
              <g fill="#b9b2a3" fontFamily="IBM Plex Mono, monospace" fontSize="10" textAnchor="middle">
                <text x="30" y="98">DOWN</text>
                <text x="90" y="98">1</text>
                <text x="150" y="98">2</text>
                <text x="210" y="98">3</text>
              </g>
            </svg>
          </div>
          <div className="ph-product-body">
            <div className="ph-product-kind">Buy now, pay in instalments</div>
            <h3>Purchase Plan</h3>
            <p>
              Buy crypto with a down payment and pay the rest in instalments. The asset is delivered
              once the plan is paid.
            </p>
            <div className="ph-badge">In build · not audited</div>
          </div>
        </article>
      </div>
    </section>
  );
}

const STEPS = [
  {
    title: "You onboard and check customers",
    text: "Under your licence and brand. Identity checks are enforced in the contracts, not just on a website.",
  },
  {
    title: "A lender offers terms",
    text: "Rate, sizes and total capacity. The money stays with the lender until a customer takes them.",
  },
  {
    title: "A customer takes them",
    text: "The loan and the customer's own money go into a new vault together, in one step: all of it, or none of it.",
  },
  {
    title: "It closes on schedule",
    text: "The lender is repaid first. If anything goes wrong, the customer's deposit absorbs the loss, then the protection reserve.",
  },
];

function ForPartners() {
  return (
    <section id="partners" aria-labelledby="ph-partners-title">
      <div className="ph-section-head">
        <div className="ph-label">For partners</div>
        <h2 id="ph-partners-title">You own the customer. We provide the product.</h2>
      </div>

      <ol className="ph-steps" style={{ listStyle: "none", margin: 0, paddingLeft: 0 }}>
        {STEPS.map((s, i) => (
          <li className="ph-step ph-lit" key={s.title} style={{ animationDelay: `${i * 2}s` }}>
            <div className="ph-step-num">{String(i + 1).padStart(2, "0")}</div>
            <h4>{s.title}</h4>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>

      <div className="ph-roles">
        <div className="ph-role">
          <div className="ph-role-title">The partner provides</div>
          <div className="ph-dim">
            The licence, the customer relationship, identity screening, and the brand customers see.
          </div>
        </div>
        <div className="ph-role">
          <div className="ph-role-title">Covenza provides</div>
          <div className="ph-dim">
            The vault contracts, the lending interface, and the scripts that deploy, check and watch
            each deployment.
          </div>
        </div>
      </div>
    </section>
  );
}

function Security() {
  return (
    <section id="security" className="ph-security" aria-labelledby="ph-security-title">
      <div className="ph-security-text">
        <div className="ph-label">Security</div>
        <h2 id="ph-security-title">Built to be checked</h2>
        <p style={{ fontSize: 17 }}>{AUDIT_LINE}.</p>
        <p className="ph-dim">
          Changes to live settings are announced in advance and wait on a timelock. Admin roles will
          sit with multi-signature wallets, not a single key. The code is public.
        </p>
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 500 }}>
          Read the code on GitHub &rarr;
        </a>
      </div>

      {/* Never animated. */}
      <div className="ph-risk">
        <h3>Both sides can lose money</h3>
        <p>
          Borrowers put their deposit at risk. It absorbs any loss first, and it can be lost
          entirely.
        </p>
        <p>
          Lenders are protected by the borrower's deposit and then by a protection reserve. The
          reserve pays at most a capped amount per loan, and a loss beyond that is the lender's. The
          limits are shown before anyone commits.
        </p>
      </div>
    </section>
  );
}

/**
 * "Talk to us" (December 2026).
 *
 * Was a plain mailto: link, which does nothing on a computer with no email
 * app set up, the usual case for anyone on webmail. It now opens a panel in
 * the middle of the screen, over a dimmed page, with the address to copy, the
 * email-app link for those who have one, and X. Still no form and no backend.
 *
 * Behaves as a proper dialog: focus moves into it, Tab stays inside it,
 * Escape, the close button or a click on the dimmed page closes it, focus
 * returns to the button that opened it, and the page behind does not scroll.
 */
function TalkToUs({ small = false }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const buttonRef = useRef(null);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const opener = buttonRef.current;
    document.body.classList.add("no-scroll");
    closeRef.current?.focus();

    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll("a[href], button:not([disabled])");
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.classList.remove("no-scroll");
      opener?.focus();
    };
  }, [open]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(EMAIL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable: the address is on screen to select by hand */
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`ph-btn ph-btn-primary${small ? " ph-btn-sm" : ""}`}
        style={{ font: "inherit", fontWeight: 600, cursor: "pointer" }}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Talk to us
      </button>
      {open && (
        <div className="ph-modal-backdrop" onClick={() => setOpen(false)}>
          <div
            ref={dialogRef}
            className="ph-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              ref={closeRef}
              type="button"
              className="ph-modal-close"
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
            <div className="ph-modal-mark" aria-hidden="true">&#9670;</div>
            <div className="ph-modal-kicker">Partnership enquiries</div>
            <h2 id={titleId} className="ph-modal-title">Talk to Covenza</h2>
            <p className="ph-modal-text">
              For banks, brokers and fintechs interested in offering Covenza's lending products.
            </p>
            <div className="ph-modal-email">{EMAIL}</div>
            <div className="ph-modal-actions">
              <button type="button" className="ph-modal-btn ph-modal-btn-primary" onClick={copy}>
                {copied ? "Copied" : "Copy email"}
              </button>
              <a href={CONTACT} className="ph-modal-btn">Email us</a>
            </div>
            <div className="ph-modal-foot">
              Prefer X?{" "}
              <a href={X_URL} target="_blank" rel="noopener noreferrer">@CovenzaProtocol</a>
            </div>
            <span className="ph-sr" aria-live="polite">{copied ? "Email address copied" : ""}</span>
          </div>
        </div>
      )}
    </>
  );
}
