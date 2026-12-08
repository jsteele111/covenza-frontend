// -----------------------------------------------------------------------
// Carry + on Sepolia (December 2026): the walkthrough's live figures.
//
// Carry + is the Trading Vault's contracts set up for one matched pair:
// borrow WETH, hold wstETH (staked ETH). This is the deployment of
// 24 November 2026 (lending-poc deployed-addresses.json -> sepolia), from
// the same contract version as the Trading Vault in this app (c042518), so
// the ABIs in abis.js read it.
//
// The minimum deposit for the matched-pair tier was raised from 5% to 12.5%
// on 6 December 2026 (Safe transaction 0x828f5429…d7ca), in line with the S6
// decision of 27 November. The tokens are TEST tokens anyone can mint, and the
// pool is our own; nothing here has any value.
// -----------------------------------------------------------------------

export const CARRY_CHAIN_ID = 11155111;
export const CARRY_EXPLORER = "https://sepolia.etherscan.io";

export const CARRY = {
  kycRegistry:   "0x29fE0C0B71C814dcFf427C4D8cAeF820c4811dA8",
  assetRegistry: "0x175CE0Eb10652aeB390977A01329CE7D552fe123",
  insurancePool: "0x78F17f13Ac94d39837fb699AdE42636D9D9C53Ad",
  vaultFactory:  "0xf92CBab67174011f7FA167b2ff33c3572Eb94D54",
  vaultLens:     "0x41bbA16C2024288a4ef37aF0d0a02e241eB4A58D",
  operatorSafe:  "0xb46d1415b7A877FD2f347b942fd9d55d7cc6F2e7",
  pool:          "0xeE02722D2a7c8b6BAF8870527fc824a13e008668",
  poolFeeBps:    1,   // the 0.01% fee tier
};

export const CARRY_LOAN = { symbol: "tWETH", name: "Test wrapped ether", address: "0x0D0352C76cD2caAF54b62F1B0351b1b9f87b45a0", decimals: 18 };
export const CARRY_HELD = { symbol: "twstETH", name: "Test staked ether", address: "0xe570b397f53C2220b71f8dFb7adB95Ceb9D5ce7c", decimals: 18 };

// The rehearsal loan opened by scripts/carry-demo-loan.js.
export const CARRY_DEMO_LOAN = {
  vault: "0x8dBc68Af751a8d0A845a6B4fBE8f43b0E06F15d3",
  openedAt: "2026-11-25T07:17:39.834Z",
};

export function carryAddressLink(address) {
  return `${CARRY_EXPLORER}/address/${address}`;
}
