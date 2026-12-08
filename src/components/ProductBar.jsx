import { Link, NavLink, useLocation } from "react-router-dom";
import { useAccount, useChainId, useSwitchChain } from "wagmi";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { IconLayoutGrid, IconPlugConnected } from "@tabler/icons-react";
import { robinhoodTestnet } from "../config/wagmi.js";
import { PLAN_CHAIN_ID } from "../config/purchasePlan.js";

/**
 * The product bar (December 2026).
 *
 * Lend, Borrow and Dashboard belong to the Trading Vault, not to the whole
 * site: once the Purchase Plan demo arrived, a site-wide "Lend" would be
 * ambiguous. So the main header carries only site-wide links, and each
 * product's pages carry this bar underneath it, naming the product and its
 * pages: the overview first (no wallet needed), then the order a loan
 * happens, a lender offers and a borrower takes it. History follows once a
 * wallet is connected.
 *
 * The wallet button sits here too, at the right of the bar: each product
 * runs on its own test network, so the wallet is connected for a product,
 * not for the whole site, and the Demo Homepage leads with choosing a
 * product rather than with "connect".
 *
 * Each product names the networks it runs on. A wallet connected to another
 * network is asked to switch (NetworkGate) before a page that reads through
 * the wallet's network shows anything, so a Trading Vault page never reads
 * Sepolia and the reverse. Pages whose reads name their network themselves
 * (the Purchase Plan overview) are listed in `openPaths` and show regardless.
 */
export const PRODUCT_PAGES = {
  trading: {
    name: "Trading Vault",
    network: "Robinhood Chain testnet",
    chainIds: [robinhoodTestnet.id, 31337],
    switchTo: robinhoodTestnet.id,
    paths: ["/lender", "/borrower", "/dashboard", "/history"],
    openPaths: [],
    links: [
      { to: "/dashboard", label: "Dashboard" },
      { to: "/lender", label: "Lend" },
      { to: "/borrower", label: "Borrow" },
    ],
    walletLinks: [{ to: "/history", label: "History" }],
  },
  plan: {
    name: "Purchase Plan",
    network: "Sepolia",
    chainIds: [PLAN_CHAIN_ID],
    switchTo: PLAN_CHAIN_ID,
    paths: ["/plan", "/plan/lend", "/plan/buy"],
    openPaths: ["/plan"],
    links: [
      { to: "/plan", label: "Overview", end: true },
      { to: "/plan/lend", label: "Lend" },
      { to: "/plan/buy", label: "Buy" },
    ],
    walletLinks: [],
  },
  // December 2026: a walkthrough with live figures; nothing to sign, so no
  // wallet button is needed, and its reads name Sepolia themselves.
  carry: {
    name: "Carry +",
    network: "Sepolia",
    chip: "Walkthrough · Sepolia",
    noWallet: true,
    chainIds: [PLAN_CHAIN_ID],
    switchTo: PLAN_CHAIN_ID,
    paths: ["/carry"],
    openPaths: ["/carry"],
    links: [
      { to: "/carry", label: "Walkthrough", end: true },
    ],
    walletLinks: [],
  },
};

export function productForPath(pathname) {
  return Object.values(PRODUCT_PAGES).find((p) => p.paths.includes(pathname));
}

export function ProductBar() {
  const { pathname } = useLocation();
  const { isConnected } = useAccount();
  const product = productForPath(pathname);
  if (!product) return null;

  const links = isConnected ? [...product.links, ...product.walletLinks] : product.links;

  return (
    <div className="product-bar">
      <div className="page">
        <div className="pb-product">
          <span className="pb-name">{product.name}</span>
          <span className="pb-chip">
            <span className="pb-dot" aria-hidden="true" />
            {product.chip || `Live demo · ${product.network}`}
          </span>
        </div>

        <nav className="pb-nav" aria-label={`${product.name} pages`}>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => `pb-link${isActive ? " active" : ""}`}>
              {l.label}
            </NavLink>
          ))}
        </nav>

        <div className="pb-actions">
          <Link to="/app" className="pb-switch">
            <IconLayoutGrid size={15} aria-hidden="true" /> All products
          </Link>
          {!product.noWallet && (
            <ConnectButton
              showBalance={false}
              chainStatus={{ smallScreen: "none", largeScreen: "icon" }}
              accountStatus={{ smallScreen: "avatar", largeScreen: "full" }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Shows the page only once the wallet is on the product's network. With no
 * wallet connected the page shows as usual (each page says what it needs).
 */
export function NetworkGate({ children }) {
  const { pathname } = useLocation();
  const { isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChain, isPending, error } = useSwitchChain();
  const product = productForPath(pathname);

  if (!product || !isConnected || product.openPaths.includes(pathname) || product.chainIds.includes(chainId)) {
    return children;
  }

  return (
    <div className="card" style={{ padding: "32px 34px", margin: "40px auto 0", maxWidth: 680, textAlign: "center" }}>
      <p className="serif" style={{ fontSize: 26, fontWeight: 500, color: "var(--parch)", margin: "0 0 10px" }}>
        Switch your wallet to {product.network}
      </p>
      <p style={{ fontSize: 14.5, color: "var(--parch-dim)", margin: "0 auto 20px", lineHeight: 1.6, maxWidth: "56ch" }}>
        The {product.name} demo runs on {product.network}. Your wallet is on another network, so this
        page would show the wrong figures. Switching only changes the network your wallet uses here.
      </p>
      <button
        type="button"
        className="btn btn-primary btn-auto"
        disabled={isPending}
        onClick={() => switchChain({ chainId: product.switchTo })}
      >
        <IconPlugConnected size={17} aria-hidden="true" />
        {isPending ? "Check your wallet…" : `Switch to ${product.network}`}
      </button>
      {error && (
        <p style={{ fontSize: 13, color: "var(--brick)", margin: "14px 0 0" }}>
          {error.shortMessage || "The wallet did not switch."} You can also switch network in the wallet itself.
        </p>
      )}
    </div>
  );
}
