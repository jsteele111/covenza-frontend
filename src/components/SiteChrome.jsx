import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import "../site-header.css";
import { IconMenu2, IconX, IconBrandGithub, IconArrowUpRight, IconArrowLeft, IconLayoutGrid } from "@tabler/icons-react";

const GITHUB_URL = "https://github.com/jsteele111/covenza-backend";
const TESTNET_DISMISS_KEY = "covenza.testnetBar.dismissed";

/**
 * The site's navigation.
 *
 * Replaces the old header (logo, a lone Dashboard link, the wallet button) and
 * the role-switcher row beneath it. Lend and Borrow are always listed: anyone
 * may open either, and each page explains its own requirements. Operator is
 * listed only for the wallet that holds the role — the route itself stays
 * open to anyone who types it, because everything it reads is public.
 */
function navItems(roles, connected) {
  // December 2026: the dashboard first (the overview), then the order a loan
  // happens: a lender offers it, a borrower takes it.
  const items = [
    { to: "/dashboard", label: "Dashboard" },
    { to: "/lender", label: "Lend" },
    { to: "/borrower", label: "Borrow" },
  ];
  // History is per wallet, so it is offered once a wallet is connected.
  if (connected) items.push({ to: "/history", label: "History" });
  if (roles.includes("operator")) items.push({ to: "/operator", label: "Operator", siteWide: true });
  return items;
}

/**
 * Slim, dismissible notice that everything here is test money.
 *
 * Remembered per browser so it does not nag on every page; if storage is
 * unavailable (private windows) it simply shows again, which is the safe
 * failure.
 */
export function TestnetBar() {
  const [hidden, setHidden] = useState(() => {
    try {
      return window.localStorage.getItem(TESTNET_DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const { pathname } = useLocation();
  const onPlan = pathname.startsWith("/plan");
  const onCarry = pathname === "/carry";

  if (hidden) return null;

  function dismiss() {
    setHidden(true);
    try {
      window.localStorage.setItem(TESTNET_DISMISS_KEY, "1");
    } catch {
      /* not persisted; hidden for this visit only */
    }
  }

  return (
    <div className="testnet-bar" role="note">
      <div className="page">
        <p>
          {/* December 2026: the audit line belongs to the Trading Vault; the
              Purchase Plan contracts are not audited, so its pages say so. */}
          {onCarry ? (
            <>
              <strong>Testnet walkthrough.</strong> Carry + runs on Sepolia with test tokens of no value, on the
              Trading Vault's contracts; its own settings have not been audited.{" "}
            </>
          ) : onPlan ? (
            <>
              <strong>Testnet demo.</strong> The Purchase Plan runs on Sepolia with test tokens of no
              value. Its contracts are in build and not audited.{" "}
            </>
          ) : (
            <>
              <strong>Testnet demo.</strong> Runs on Robinhood Chain testnet with test tokens of no value.
              Audited by Zealynx — fixes under verification, final report pending.{" "}
            </>
          )}
          <Link to="/" style={{ color: "var(--brass-hi)", whiteSpace: "nowrap" }}>
            Back to Covenza home
          </Link>
        </p>
        <button type="button" className="icon-btn" onClick={dismiss} aria-label="Dismiss testnet notice">
          <IconX size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function SiteHeader({ roles, connected }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const items = navItems(roles, connected);
  const toggleRef = useRef(null);
  // Stable, so the drawer's open-effect does not re-run on every render.
  const close = useCallback(() => setOpen(false), []);

  // Any navigation closes the menu.
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  return (
    <>
      <header className="site-header">
        <div className="page">
          <Link to="/app" className="brand" aria-label="Covenza testnet demo home">
            <span className="brand-mark" aria-hidden="true">&#9670;</span>
            <span className="brand-name">Covenza</span>
          </Link>

          {/* December 2026: Lend, Borrow and Dashboard moved to the product
              bar under this header (ProductBar.jsx); the header keeps only
              site-wide links. The phone menu still lists everything. */}
          <nav className="desktop-nav" aria-label="Main">
            {/* December 2026: the Demo Homepage as a clear button, not a tag. */}
            <NavLink
              to="/app"
              end
              className={({ isActive }) => `nav-demo${isActive ? " active" : ""}`}
            >
              <IconLayoutGrid size={16} aria-hidden="true" /> Demo Homepage
            </NavLink>
            {items.filter((item) => item.siteWide).map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
              >
                {item.label}
              </NavLink>
            ))}
            {/* December 2026: the way back from the demo to the partner home. */}
            <Link to="/" className="nav-link nav-home">
              <IconArrowLeft size={15} aria-hidden="true" /> Covenza home
            </Link>
          </nav>

          <div className="header-actions">
            {/* December 2026: the wallet button lives in each product's bar
                (ProductBar.jsx), next to the product and network it connects
                to. The header keeps it only on the operator page, which is
                not a product page. */}
            {location.pathname === "/operator" && (
              <ConnectButton
                showBalance={false}
                chainStatus={{ smallScreen: "none", largeScreen: "icon" }}
                accountStatus={{ smallScreen: "avatar", largeScreen: "full" }}
              />
            )}
            <button
              ref={toggleRef}
              type="button"
              className="icon-btn hamburger"
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              aria-controls="site-drawer"
              onClick={() => setOpen((v) => !v)}
            >
              <IconMenu2 size={22} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <Drawer open={open} onClose={close} items={items} returnFocusTo={toggleRef} />
    </>
  );
}

/**
 * The phone menu. A modal panel from the right: focus moves into it on open,
 * Tab cycles within it, Escape or a tap outside closes it, focus returns to
 * the menu button, and the page behind does not scroll while it is open.
 */
function Drawer({ open, onClose, items, returnFocusTo }) {
  const panelRef = useRef(null);
  const closeRef = useRef(null);

  useEffect(() => {
    if (!open) return;

    document.body.classList.add("no-scroll");
    closeRef.current?.focus();
    const toggle = returnFocusTo.current;

    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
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
      toggle?.focus();
    };
  }, [open, onClose, returnFocusTo]);

  return (
    <>
      <div className={`drawer-backdrop${open ? " open" : ""}`} onClick={onClose} aria-hidden="true" />
      <div
        id="site-drawer"
        ref={panelRef}
        className={`drawer${open ? " open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
      >
        <div className="drawer-head">
          <span className="brand">
            <span className="brand-mark" aria-hidden="true">&#9670;</span>
            <span className="brand-name">Covenza</span>
          </span>
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Close menu">
            <IconX size={22} aria-hidden="true" />
          </button>
        </div>

        <nav className="drawer-nav" aria-label="Main">
          <div className="drawer-section-label">Navigate</div>
          <NavLink to="/app" end className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
            Demo Homepage
          </NavLink>
          <div className="drawer-section-label">Trading Vault</div>
          {items.filter((item) => !item.siteWide).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              {item.label}
            </NavLink>
          ))}
          <div className="drawer-section-label">Purchase Plan</div>
          <NavLink to="/plan" end className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
            Overview
          </NavLink>
          <NavLink to="/plan/lend" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
            Lend
          </NavLink>
          <NavLink to="/plan/buy" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
            Buy
          </NavLink>
          <div className="drawer-section-label">Carry +</div>
          <NavLink to="/carry" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
            Walkthrough
          </NavLink>
          {items.some((item) => item.siteWide) && <div className="drawer-section-label">Admin</div>}
          {items.filter((item) => item.siteWide).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="drawer-foot">
          <Link to="/" className="nav-link">Covenza for partners</Link>
          <p className="note" style={{ margin: 0 }}>
            Test networks only (Robinhood Chain testnet; Sepolia for the Purchase Plan and Carry +). Test tokens
            only — nothing here involves real money. Trading Vault: audited by
            Zealynx — fixes under verification, final report pending. Purchase Plan: in build, not
            audited.
          </p>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn"
          >
            <IconBrandGithub size={16} aria-hidden="true" /> Source on GitHub
            <IconArrowUpRight size={14} aria-hidden="true" />
          </a>
        </div>
      </div>
    </>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="page">
        <div>
          <Link to="/app" className="brand" style={{ marginBottom: 8 }}>
            <span className="brand-mark" aria-hidden="true">&#9670;</span>
            <span className="brand-name" style={{ fontSize: 17 }}>Covenza</span>
          </Link>
          <p style={{ margin: "8px 0 0", maxWidth: "46ch", lineHeight: 1.6 }}>
            Fixed-term, low-collateral, non-liquidating lending. Built on Robinhood Chain.
            Testnet only. Audited by Zealynx — fixes under verification, final report pending.
          </p>
        </div>
        <nav className="footer-links" aria-label="Footer">
          <Link to="/">Covenza for partners</Link>
          <Link to="/dashboard">Dashboard</Link>
          <Link to="/lender">Lend</Link>
          <Link to="/borrower">Borrow</Link>
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
        </nav>
      </div>
    </footer>
  );
}
