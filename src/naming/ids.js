/**
 * The three names a person has, and who can see which:
 *  - the ROOT (from the threshold OPRF): stable, secret, never published. The owner and the naming nodes know it.
 *  - the DYNAMIC ID of an epoch: derived from the root, changes every EPOCH_DAYS, is what appears in public checkpoints. Nobody without the
 *    root can link two epochs or work back to the root; the naming nodes, which hold the table of roots, can resolve it.
 *  - the LEDGER ID: the hash of the first key of the ledger. A pseudonym that the ledger's own copies carry; it does not lead to the root or to
 *    the person without the nodes.
 */
import { Writer, utf8 } from '../p2p/bytes';
import { hash } from '../p2p/crypto';

export const EPOCH_DAYS = 7;
export const epochOf = (day) => Math.floor(day / EPOCH_DAYS);

/** What is published in place of a stable id: fresh every epoch. */
export const dynamicId = (root, epoch) =>
  hash(utf8('viajecito/dynid/v1'), root, new Writer().u32(epoch).finish());

/** The name of a ledger, fixed by its first key. */
export const ledgerIdOf = (genesisKey) => hash(utf8('viajecito/ledger/v1'), genesisKey);
