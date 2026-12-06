import { useState } from "react";
import { usePublicClient, useWriteContract } from "wagmi";
import { PLAN_CHAIN_ID } from "../config/purchasePlan.js";

/**
 * Sends one Purchase Plan transaction on Sepolia and follows it to the end
 * (December 2026).
 *
 * `run(key, request)` asks the wallet to sign, waits for Sepolia to include
 * the transaction, and reports where it is: `busy` is the key of the action
 * under way, `hash` its transaction once sent, `done` the key of the last one
 * that went through, `error` the last failure in plain words. The key lets a
 * page show the status beside the button that was pressed.
 *
 * The chain is named on every request, so a wallet on another network is
 * refused by the wallet rather than sending to the wrong place.
 */
export function usePlanTx(onDone) {
  const { writeContractAsync } = useWriteContract();
  const client = usePublicClient({ chainId: PLAN_CHAIN_ID });
  const [state, setState] = useState({ busy: null, hash: null, done: null, doneHash: null, error: null });

  async function run(key, request) {
    setState({ busy: key, hash: null, done: null, doneHash: null, error: null });
    try {
      const hash = await writeContractAsync({ chainId: PLAN_CHAIN_ID, ...request });
      setState((s) => ({ ...s, hash }));
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The transaction was included but reverted, so nothing changed.");
      setState({ busy: null, hash: null, done: key, doneHash: hash, error: null });
      onDone?.(key, receipt);
      return receipt;
    } catch (err) {
      setState({ busy: null, hash: null, done: null, doneHash: null, error: { key, message: txError(err) } });
      return null;
    }
  }

  return { ...state, run };
}

/** A failed transaction, in plain words: the contract's own reason if it gave one. */
export function txError(err) {
  if (!err) return "Something went wrong.";
  const found = typeof err.walk === "function" ? err.walk((e) => e && (e.reason || e.name === "UserRejectedRequestError")) : null;
  if (found?.name === "UserRejectedRequestError" || /rejected|denied/i.test(err.shortMessage || err.message || "")) {
    return "You cancelled it in your wallet. Nothing was sent.";
  }
  if (found?.reason) return `The contract refused it: ${found.reason}.`;
  if (/insufficient funds/i.test(err.message || "")) {
    return "Your wallet doesn't have enough Sepolia ETH to pay the network fee.";
  }
  return err.shortMessage || err.message || "Something went wrong.";
}
