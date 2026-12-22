/**
 * The phone's side of the on-chain escrow (contracts/contracts/TripEscrow.sol): how to find an escrow, how to
 * recognise that it matches the signed fare, and what arbiters sign. Pure functions: talking to a chain (any RPC the
 * user chooses, ideally their own) happens outside, and its answer is checked here before anything is believed.
 */
import { keccak_256 } from '@noble/hashes/sha3.js';
import { concat, fromHex, toHex } from '../p2p/bytes';
import { METHOD } from '../core';
import rulingTypes from '../../contracts/ruling-types.json';

const norm = (a) =>
  String(a ?? '')
    .toLowerCase()
    .replace(/^0x/, '');

/** Mirrors `TripEscrow.escrowId(rider, tripId)` = keccak256(abi.encode(rider, tripId)). */
export function escrowIdOf(riderAddr, chainTripId) {
  return toHex(
    keccak_256(concat(new Uint8Array(12), fromHex(norm(riderAddr)), fromHex(norm(chainTripId)))),
  );
}

/** The driver may collect/accept only a window that is not stretched beyond what was agreed. */
export const CLAIM_WINDOW_TOLERANCE_SECONDS = 3600;
/** The start deadline is itself short (about an hour), so it gets a much tighter tolerance. */
export const START_WINDOW_TOLERANCE_SECONDS = 300;

/**
 * Does the escrow found on chain hold EXACTLY what the two signed for? Fails closed: anything that does not match,
 * is missing or is malformed is a failure. The driver's phone only emits ESCROW_OK (and the ride only starts) on `ok`.
 *
 * @param {{contract:string, chainId:number, status:string, rider:string, driver:string, token:string, amount:number|bigint, panel:string[], claimableAt:number}} onchain
 * @param {object} fare  the agreed, accepted fare from the signed log (payment state `fare`)
 * @param {{chainId:number, contract:string, tokens:{[t:number]:string}} | null} deployment  from deploymentFor()
 */
export function checkEscrowMatchesFare(onchain, fare, deployment) {
  const f = [];
  try {
    if (!fare?.accepted || fare.method !== METHOD.STABLECOIN || !fare.defi || !fare.riderAddr)
      return ['NOT_A_DEFI_FARE'];
    if (!deployment) return ['NO_DEPLOYMENT']; // no audited contract configured for this chain: refuse
    const d = fare.defi;
    if (onchain.chainId !== deployment.chainId) f.push('WRONG_CHAIN');
    if (norm(onchain.contract) !== deployment.contract) f.push('WRONG_CONTRACT'); // a look-alike contract is the classic scam
    if (onchain.status !== 'Locked') f.push('NOT_LOCKED');
    if (norm(onchain.token) !== deployment.tokens[d.token]) f.push('WRONG_TOKEN');
    if (Number(onchain.amount) !== d.tokenMicro) f.push('WRONG_AMOUNT');
    if (norm(onchain.rider) !== fare.riderAddr) f.push('WRONG_RIDER');
    if (norm(onchain.driver) !== d.driverAddr) f.push('WRONG_DRIVER');
    if (
      !Array.isArray(onchain.panel) ||
      onchain.panel.length !== 3 ||
      onchain.panel.some((a, i) => norm(a) !== d.panel[i])
    ) {
      f.push('WRONG_PANEL');
    }
    if (
      !Number.isInteger(onchain.claimableAt) ||
      Math.abs(onchain.claimableAt - d.claimableAt) > CLAIM_WINDOW_TOLERANCE_SECONDS
    ) {
      f.push('WRONG_WINDOW');
    }
    // A shorter start deadline would let the rider cancel under the driver's feet; a longer one would stall the rider's way out.
    if (
      !Number.isInteger(onchain.startBy) ||
      Math.abs(onchain.startBy - d.startBy) > START_WINDOW_TOLERANCE_SECONDS
    ) {
      f.push('WRONG_START_WINDOW');
    }
    return f;
  } catch {
    return ['INVALID_INPUT'];
  }
}

/**
 * EIP-712 data the RIDER's wallet signs when boarding. The driver submits it to `TripEscrow.start`; nobody else can
 * produce it, so a driver cannot fake a start, and without it the rider can cancel after `startBy`.
 */
export function startTypedData({ chainId, contract, id }) {
  return {
    domain: { ...rulingTypes.domain, chainId, verifyingContract: `0x${norm(contract)}` },
    types: rulingTypes.startTypes,
    primaryType: 'Start',
    message: { id: `0x${norm(id)}` },
  };
}

/**
 * EIP-712 typed data an arbiter signs with their EVM wallet to rule on a disputed escrow. The types come from
 * contracts/ruling-types.json, the same file the contract tests use, so phone and contract cannot drift apart.
 */
export function rulingTypedData({ chainId, contract, id, riderAmount, driverAmount }) {
  return {
    domain: { ...rulingTypes.domain, chainId, verifyingContract: `0x${norm(contract)}` },
    types: rulingTypes.types,
    primaryType: 'Ruling',
    message: {
      id: `0x${norm(id)}`,
      riderAmount: String(riderAmount),
      driverAmount: String(driverAmount),
    },
  };
}
