/**
 * Votes, the final ruling, and what happens after it. Nothing here moves money: a ruling can only
 *  1. be shown to anybody as a signed document, and
 *  2. be recorded in the debtor's reputation (docs/REPUTATION.md), where anybody who is about to take a trip with that account can see it.
 *     The creditor's signed receipt shows it was paid.
 * That is the whole enforcement story: reputation, kept by every phone, with no central ban list and nobody who can suspend an account.
 */
import { Reader, Writer, concat, fromHex, toHex, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';

export const OUTCOME = { CLAIMANT: 1, RESPONDENT: 2, SPLIT: 3 };
const VOTE = utf8('viajecito/vote/v1');
const RECEIPT = utf8('viajecito/receipt/v1');

/** An arbiter's signed vote. `awardPesos` is what the claimant is awarded (0 when the respondent wins). */
export function buildVote({ arbiter, disputeId, outcome, awardPesos }) {
  const body = new Writer()
    .u8(1)
    .raw(fromHex(disputeId))
    .u8(outcome)
    .u32(awardPesos)
    .raw(arbiter.pub)
    .finish();
  return concat(body, sign(arbiter, concat(VOTE, hash(body))));
}

export function parseVote(bytes) {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== 1) return null;
    const v = {
      disputeId: toHex(r.raw(8)),
      outcome: r.u8(),
      awardPesos: r.u32(),
      arbiter: toHex(r.raw(32)),
    };
    const end = r.i;
    const sig = r.raw(64);
    r.end();
    if (!Object.values(OUTCOME).includes(v.outcome)) return null;
    return verify(fromHex(v.arbiter), concat(VOTE, hash(bytes.slice(0, end))), sig) ? v : null;
  } catch {
    return null;
  }
}

/**
 * A ruling needs a strict majority of the PANEL to sign the very same outcome and award.
 * Votes from non-panel keys, other disputes, duplicates and forgeries count for nothing.
 * @returns {{final:{outcome:number, awardPesos:number, signers:string[]}} | {final:null, reason:string}}
 */
export function tally({ votes, panel, disputeId }) {
  const need = Math.floor(panel.length / 2) + 1;
  const byDecision = new Map();
  const seen = new Set();
  for (const raw of votes) {
    const v = parseVote(raw);
    if (!v || v.disputeId !== disputeId || !panel.includes(v.arbiter) || seen.has(v.arbiter))
      continue;
    seen.add(v.arbiter);
    const key = `${v.outcome}:${v.awardPesos}`;
    byDecision.set(key, [...(byDecision.get(key) ?? []), v]);
  }
  for (const [, list] of byDecision) {
    if (list.length >= need) {
      return {
        final: {
          outcome: list[0].outcome,
          awardPesos: list[0].awardPesos,
          signers: list.map((x) => x.arbiter),
        },
      };
    }
  }
  return { final: null, reason: seen.size < need ? 'NOT_ENOUGH_VOTES' : 'NO_MAJORITY' };
}

/**
 * Who owes what to whom after a final ruling. `claim` is the parsed claim (see claim.js).
 * @returns {{debtor:string, creditor:string, amountPesos:number} | null} null when nobody owes anything
 */
export function debtFrom(final, claim) {
  if (!final || final.awardPesos <= 0) return null;
  if (final.outcome !== OUTCOME.CLAIMANT && final.outcome !== OUTCOME.SPLIT) return null;
  return {
    debtor: toHex(claim.respondentPub),
    creditor: toHex(claim.claimantPub),
    amountPesos: final.awardPesos,
  };
}

/** The creditor signs "I was paid", so the ruling can be shown as settled without trusting the debtor. */
export function buildReceipt({ creditor, disputeId, debtorPub, amountPesos }) {
  const body = new Writer()
    .u8(1)
    .raw(fromHex(disputeId))
    .raw(debtorPub)
    .u32(amountPesos)
    .raw(creditor.pub)
    .finish();
  return concat(body, sign(creditor, concat(RECEIPT, hash(body))));
}

/** @returns {boolean} true only if the receipt is signed by the creditor of THIS debt and covers the full amount */
export function receiptSettlesDebt(bytes, { disputeId, debt }) {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== 1) return false;
    const id = toHex(r.raw(8));
    const debtor = toHex(r.raw(32));
    const amount = r.u32();
    const creditor = toHex(r.raw(32));
    const end = r.i;
    const sig = r.raw(64);
    r.end();
    return (
      id === disputeId &&
      debtor === debt.debtor &&
      creditor === debt.creditor &&
      amount >= debt.amountPesos &&
      verify(fromHex(creditor), concat(RECEIPT, hash(bytes.slice(0, end))), sig)
    );
  } catch {
    return false;
  }
}
