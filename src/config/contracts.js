// -----------------------------------------------------------------------
// Deployed addresses, per chain.
//
// 25 October 2026: the app was brought up to the contracts frozen for audit
// (tag audit-freeze-2026-10, fef1abc). Those contracts are not ABI-compatible
// with the August testnet stack this file used to point at — mandates gained
// total capacity, attestations carry claims and an expiry, the swap quote
// moved to VaultLens, yield venues are gone — so the old addresses are
// deliberately NOT kept here. Pointing the new interface at the old contracts
// would decode garbage rather than fail loudly.
//
// Robinhood testnet: the audit-remediated stack (covenza-backend c042518,
// deployed from the local-test branch), redeployed 14 November 2026 by
// deploy-robinhood-testnet.js with a 1-hour timelock against the existing
// Uniswap deployment and test tokens, and checked with
// verify-testnet-deploy.js. The October stack (the code frozen for audit) is
// not ABI-compatible with this interface and is no longer referenced. The
// local Hardhat node is filled in for deploy-local.js. A network with
// PLACEHOLDER addresses says "not deployed on this network" rather than
// showing empty data.
// -----------------------------------------------------------------------

const PLACEHOLDER = "0x0000000000000000000000000000000000000000";

const CONTRACTS_BY_CHAIN = {
  // -------------------------------------------------------------------
  // Robinhood Chain Testnet (46630) — the primary target.
  // Redeployed 11 December 2026 from lending-poc local-test f0cdb24: the
  // audited source, including the M-06 fix review (8b7311a).
  //
  // Runs against REAL Uniswap V3. Uniswap is mainnet-only on Robinhood Chain,
  // so the factory and router are deployed from the audited @uniswap/v3-core
  // artifacts by scripts/deploy-uniswap-testnet.js — real bytecode, pools we
  // control.
  //
  // twapWindow is 60s here, not the production 1800: a warmed pool holds only
  // minutes of observation history and a real chain cannot be fast-forwarded.
  // Approved pools must keep more history slots than the window has seconds
  // (audit KRAIT-004); testnet pools are grown to 64, which clears a 60-second
  // window and would NOT clear the production one.
  //
  // WARNING: Robinhood testnet wipes CONTRACT STATE while preserving account
  // balances and block height. A stale address returns empty data rather than
  // failing loudly — useDeploymentHealth checks for code before anything else.
  // -------------------------------------------------------------------
  46630: {
    kycRegistry:   "0x6b85b81D7DCb8aB31B5e8B00d572841800A143Cf",
    assetRegistry: "0xBd8d6bf99BF58f320edb35603d8Ca605D997605E",
    insurancePool: "0x6eb1113b92376DCa93162555d72b3fb186160ACC",
    vaultFactory:  "0x85076a708cfa511115A7455E4cA13dC3874C86c1",
    vaultLens:     "0xd8f2371E45F2560FC9af7D8662264381Fa592FE4",
    treasury:      "0x2e6075b0B10c747357C2Bd58075af5e471f1f5F3",
    tokens: {
      tUSDG: "0x6ce0243a7790347C18805101947Bb10e7A4D427d",
      tWETH: "0x5218C7c2Fde6E8Ae083c32D714F624c69fc383f6",
      // Standard tier, 72h grace. A tokenised equity trades 24/5, so a
      // deadline falling on a Friday evening has no market to settle into
      // until Monday.
      tAAPL: "0x5B25fD2570480067E1f1391f04673163D7B47B6A",
    },

    // Vaults are EIP-1167 clones of this implementation, which is deployed once
    // and never initialised. Recorded because a clone carries no code of its
    // own — point a contract verifier at the implementation, not at a vault.
    vaultImplementation: "0xf33b1de44B8242b73d87586F13363C9eE8793A37",
    uniswapTwapLibrary:  "0xfc3388D7Eab8Ac1Ee0EF65eFb7174Cdd7013f688",
    // Reference only — the app reads uniswapFactory and swapRouter from
    // AssetRegistry on-chain rather than trusting these.
    uniswap: {
      factory: "0xCd5EEAd4bfF7460d4ef15d3B3bE35327505b0Be3",
      router:  "0x4C400720218A2D2a76A925BBae5901A97e376A16",
    },
  },

  // Local Hardhat node (chain id 31337), for testing the interface against
  // the audited contracts (8b7311a, the M-06 fix review) before testnet.
  //
  // Written by lending-poc's scripts/deploy-local.js (local-test branch) run
  // against a FRESH `npx hardhat node`. A fresh node always deploys from the
  // same account in the same order, so these addresses come out identical on
  // every machine and every restart — as long as the node is fresh and the
  // script is the first thing run against it. If they ever differ, copy the
  // "localhost" entry of deployed-addresses.json over these.
  31337: {
    kycRegistry:   "0x70e0bA845a1A0F2DA3359C97E0285013525FFC49",
    assetRegistry: "0x99bbA657f2BbC93c02D617f8bA121cB8Fc104Acf",
    insurancePool: "0x4826533B4897376654Bb4d4AD88B7faFD0C98528",
    vaultFactory:  "0xcbEAF3BDe82155F56486Fb5a1072cb8baAf547cc",
    vaultLens:     "0xFD471836031dc5108809D173A067e8486B9047A3",
    treasury:      "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    tokens: {
      tUSDG: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      tWETH: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
      // Freezable test token: scripts/local-freeze.js halts its transfers.
      tAAPL: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
    },
  },
};

// Robinhood testnet is the default — it matches the first chain listed in
// wagmi.js, so an unrecognised chain falls back to the same network the app
// opens on rather than silently reading a different deployment's addresses.
const DEFAULT_CHAIN_ID = 46630;

export const CONTRACTS = CONTRACTS_BY_CHAIN[DEFAULT_CHAIN_ID];

export function getContractsForChain(chainId) {
  return CONTRACTS_BY_CHAIN[chainId] || CONTRACTS_BY_CHAIN[DEFAULT_CHAIN_ID];
}

// True if `address` is missing or is the pre-deploy PLACEHOLDER zero
// address — i.e. "this contract hasn't been deployed/filled in yet" as
// distinct from "deployed, and this is a genuine on-chain read failure."
export function isPlaceholder(address) {
  return !address || address.toLowerCase() === PLACEHOLDER;
}

// Reverse lookup: token address -> display symbol, per chain.
export function symbolForToken(chainId, address) {
  const { tokens } = getContractsForChain(chainId);
  const match = Object.entries(tokens).find(
    ([, addr]) => !isPlaceholder(addr) && addr.toLowerCase() === (address || "").toLowerCase()
  );
  return match ? match[0] : `${(address || "").slice(0, 6)}…`;
}

// Token display decimals — used for formatting only (on-chain math always
// uses the contract-reported decimals via ERC20_ABI.decimals()).
export const TOKEN_DECIMALS = {
  WETH: 18, WBTC: 8, USDC: 6, USDT: 6,
  tUSDG: 18, tWETH: 18, // both 18 deliberately, so a Uniswap tick of 0 is true parity
  tAAPL: 18,
};

// Mirrors IdentityClaims in contracts/interfaces/IIdentityAdapter.sol. An
// attestation carries a set of these bits; VaultFactory requires
// requiredBorrowerClaims of a borrower (all three by default) and
// requiredLenderClaims of a lender (sanctions screening by default).
export const IDENTITY_CLAIMS = {
  KYC_PASSED: 1,
  SANCTIONS_CLEAR: 2,
  JURISDICTION_ELIGIBLE: 4,
  ALL: 7,
};

export const CLAIM_LABELS = {
  1: "identity verified",
  2: "sanctions screened",
  4: "jurisdiction eligible",
};

export const ZERO_ADDRESS = PLACEHOLDER;
