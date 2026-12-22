/**
 * Deployments of the audited TripEscrow contract and the official stablecoin addresses, per chain.
 *
 * EMPTY ON PURPOSE until (1) the contract has an independent audit and (2) the legal review (SAF-099, SAF-105) is done.
 * While a chain has no entry here, stablecoin fares on it are refused (fail closed). These values are part of the source
 * hash, so changing them requires a registry-authorised release: nobody can point the app at a look-alike contract.
 *
 * Fill each token address from the issuer's own official list (for USDC: Circle's published addresses) and double check
 * them against two independent sources before merging. A wrong address here loses people's money.
 */
import { CHAIN, TOKEN } from '../core';

/** EVM chain ids for the protocol's chain codes. */
export const CHAIN_IDS = {
  [CHAIN.BASE]: 8453,
  [CHAIN.ARBITRUM]: 42161,
  [CHAIN.OPTIMISM]: 10,
  [CHAIN.POLYGON]: 137,
};

/** @type {{[chainCode:number]: {contract:string, tokens:{[tokenCode:number]:string}}}} lowercase hex, no 0x */
export const DEPLOYMENTS = {
  // [CHAIN.BASE]: { contract: '...', tokens: { [TOKEN.USDC]: '...' } },
};

export function deploymentFor(chain, deployments = DEPLOYMENTS) {
  const d = deployments[chain];
  if (!d || !CHAIN_IDS[chain] || !/^[0-9a-f]{40}$/.test(d.contract)) return null;
  const tokens = d.tokens ?? {};
  if (Object.values(tokens).some((t) => !/^[0-9a-f]{40}$/.test(t))) return null;
  return { chainId: CHAIN_IDS[chain], contract: d.contract, tokens, chain, token: TOKEN };
}
