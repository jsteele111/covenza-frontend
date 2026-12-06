import { parseAbi } from "viem";

import planFactoryAbi from "./abi/PurchasePlanFactory.json";
import planLensAbi from "./abi/PurchasePlanLens.json";
import planVaultAbi from "./abi/PurchasePlanVault.json";
import planSettingsAbi from "./abi/PlanAssetSettings.json";

// -----------------------------------------------------------------------
// The Purchase Plan demo, on Sepolia (December 2026).
//
// Addresses from lending-poc deployed-addresses.json -> sepolia.purchasePlan,
// written by the Sepolia deployment of 3 December 2026 (block 12262341). The
// tokens and price feeds are TEST stand-ins from setup-sepolia-plan-pool.js:
// anyone can mint the tokens or set the feeds, which is what lets a partner
// try the demo without us sending tokens by hand. None of this has any value.
//
// The Purchase Plan contracts (factory, vault, settings, lens, price router,
// swap executor) are NOT AUDITED. The AssetRegistry, InsurancePool and
// KYCRegistry are the audited contracts.
//
// ABIs are copied from the compiler output (artifacts/contracts/<Name>.sol)
// of the same build, as for the Trading Vault (see abis.js).
// -----------------------------------------------------------------------

export const PLAN_CHAIN_ID = 11155111;
export const PLAN_NETWORK_NAME = "Sepolia";
export const PLAN_EXPLORER = "https://sepolia.etherscan.io";

export const PLAN = {
  planFactory:       "0xa329c429F5774514e43F46fff5ec929dCF5704DF",
  planLens:          "0xA54443f299B9a02c2A4900e8BA2BdBfc04A1aca5",
  planAssetSettings: "0x65A3f67A3d11e064317cE9A431398b16e36F1FC9",
  insurancePool:     "0x69eBB2a181dC2bbB418792F4a3cFcc7aFA84Eb61",
  kycRegistry:       "0x29fE0C0B71C814dcFf427C4D8cAeF820c4811dA8",
  assetRegistry:     "0x8DB2d815caD86eABF217205523621603F712aAE5",
  priceRouter:       "0x98e282B343CAF567DEA278c60a7Eb38705F45961",
  swapExecutor:      "0xC56493EA7FE8fF0688CcA79eCe7D4A0f9238beEF",
  vaultImplementation: "0xa8d4bc7916206bE346724Bf7504a8930C8f4e4B7",
  pool:              "0x9B23B5269D8D51B62806b1F21cA5FC6E0AaE9D67",
};

// The loan currency and the asset on offer. Symbols carry the "t" so nobody
// mistakes them for the real tokens.
export const PLAN_CASH = {
  symbol: "tUSDC",
  address: "0xd5f3F5005810369f59e987D31c58ac45C7a0F1b0",
  decimals: 6,
};

export const PLAN_ASSETS = [
  {
    symbol: "tWETH",
    name: "Test wrapped ether",
    address: "0x6166892794FBAE7fC907ceB4578572Ff7B5151A1",
    decimals: 18,
  },
];

// Stand-in price feeds. ETH / USD is refused once it is 2 hours old, so the
// demo offers a button that re-sets each feed at its current price.
export const PLAN_FEEDS = [
  { label: "ETH / USD", address: "0xdF3B2A5E1319b03fB29E6CF5774D54E55f2E221a", maxAge: 7200 },
  { label: "USDC / USD", address: "0x31cF3D11803A94A3aE17B0cD8f2Bc89E7d93D105", maxAge: 86400 },
];

// The plan's states, as PurchasePlanVault.State numbers them.
export const PLAN_STATES = ["None", "Active", "PaidOff", "Sold", "PaidInKind"];

// What happens to a plan when the buyer's identity is revoked
// (PlanAssetSettings.RevokedPolicy), in plain words.
export const REVOKED_POLICY_TEXT = [
  "the plan runs to its end",
  "the lender may sell, and any surplus goes to the buyer",
  "the lender may sell, and any surplus is held until the buyer passes the check again",
];

export const PLAN_FACTORY_ABI = planFactoryAbi;
export const PLAN_LENS_ABI = planLensAbi;
export const PLAN_VAULT_ABI = planVaultAbi;
export const PLAN_SETTINGS_ABI = planSettingsAbi;

// Small read-only pieces of other contracts, written out by hand because only
// these functions are called.
export const PLAN_PRICE_ROUTER_ABI = parseAbi([
  "function quote(address tokenIn, address tokenOut, uint256 amount) view returns (bool ok, uint256 amountOut)",
]);

export const PLAN_REGISTRY_ABI = parseAbi([
  "function twapToleranceBps() view returns (uint256)",
  "function maxEntryImpactBps() view returns (uint256)",
]);

export const PLAN_KYC_ABI = parseAbi([
  "function isEligible(address wallet, uint256 requiredClaims) view returns (bool)",
  "function isVerified(address wallet) view returns (bool)",
]);

// The test tokens and feeds. mint and setAnswer exist only on these test
// stand-ins; a real token has no mint anyone can call.
export const PLAN_TEST_TOKEN_ABI = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
]);

export const PLAN_TEST_FEED_ABI = parseAbi([
  "function answer() view returns (int256)",
  "function updatedAt() view returns (uint256)",
  "function setAnswer(int256 answer)",
]);

export function planAsset(address) {
  return PLAN_ASSETS.find((a) => a.address.toLowerCase() === (address || "").toLowerCase());
}

export function etherscanAddress(address) {
  return `${PLAN_EXPLORER}/address/${address}`;
}

export function etherscanTx(hash) {
  return `${PLAN_EXPLORER}/tx/${hash}`;
}
