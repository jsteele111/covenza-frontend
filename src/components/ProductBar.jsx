import { Link, NavLink, useLocation } from "react-router-dom";
import { useAccount } from "wagmi";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { IconLayoutGrid } from "@tabler/icons-react";

/**
 * The product bar (December 2026).
 *
 * Lend, Borrow and Dashboard belong to the Trading Vault, not to the whole
 * site: once the Purchase Plan demo arrives, a site-wide "Lend" would be
 * ambiguous. So the main header carries only site-wide links, and each
 * product's pages carry this bar underneath it, naming the product and its
 * pages: the dashboard first (the overview, no wallet needed), then the order
 * a loan happens, a lender offers and a borrower takes it. History follows
 * once a wallet is connected.
 *
 * The wallet button sits here too, at the right of the bar: each product
 * runs on its own test network, so the wallet is connected for a product,
 * not for the whole site, and the Demo Homepage leads with choosing a
 * product rather than with "connect".
 *
 * The Purchase Plan will get its own bar, listed in PRODUCT_PAGES.
 */
const PRODUCT_PAGES = {
  trading: {
    name: "Trading Vault",
    network: "Robinhood Chain testnet",
    paths: ["/lender", "/borrower", "/dashboard", "/history"],
    links: [
      { to: "/dashboard", label: "Dashboard" },
      { to: "/lender", label: "Lend" },
      { to: "/borrower", label: "Borrow" },
    ],
  },
};

export function ProductBar() {
  const { pathname } = useLocation();
  const { isConnected } = useAccount();
  const product = Object.values(PRODUCT_PAGES).find((p) => p.paths.includes(pathname));
  if (!product) return null;

  const links = isConnected ? [...product.links, { to: "/history", label: "History" }] : product.links;

  return (
    <div className="product-bar">
      <div className="page">
        <div className="pb-product">
          <span className="pb-name">{product.name}</span>
          <span className="pb-chip">
            <span className="pb-dot" aria-hidden="true" />
            Live demo · {product.network}
          </span>
        </div>

        <nav className="pb-nav" aria-label={`${product.name} pages`}>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} className={({ isActive }) => `pb-link${isActive ? " active" : ""}`}>
              {l.label}
            </NavLink>
          ))}
        </nav>

        <div className="pb-actions">
          <Link to="/app" className="pb-switch">
            <IconLayoutGrid size={15} aria-hidden="true" /> All products
          </Link>
          <ConnectButton
            showBalance={false}
            chainStatus={{ smallScreen: "none", largeScreen: "icon" }}
            accountStatus={{ smallScreen: "avatar", largeScreen: "full" }}
          />
        </div>
      </div>
    </div>
  );
}
