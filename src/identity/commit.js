/**
 * A salted Merkle commitment to the identity fields, with SELECTIVE DISCLOSURE.
 *
 * The holder signs only the 32-byte root. The holder can later reveal any subset of the fields (each with its own salt
 * and a short proof) and the receiver can check them against the root WITHOUT learning the other fields: the salts make
 * the hidden fields impossible to guess. Typical use: show name and photo to the driver, keep the document number private.
 */
import { Reader, Writer, equalBytes, toHex, utf8 } from '../p2p/bytes';
import { hash } from '../p2p/crypto';
import { parseCuil } from './cuil';
import { FIELD, FIELD_COUNT, dateWhenAge, normalizeName, validateIdentityInput } from './fields';

const LEAF = utf8('viajecito/id/leaf/v1');
const NODE = utf8('viajecito/id/node/v1');
const SALT = utf8('viajecito/id/salt/v1');
const SALT_BYTES = 16;
const PROOF_LEN = 3; // log2(8)
export const MAX_PHOTO_BYTES = 24 * 1024;

const leafHash = (i, salt, value) => hash(LEAF, Uint8Array.of(i), salt, utf8(value));
const nodeHash = (l, r) => hash(NODE, l, r);
const saltFor = (master, i) => hash(SALT, master, Uint8Array.of(i)).slice(0, SALT_BYTES);

function levels(leaves) {
  const out = [leaves];
  let cur = leaves;
  while (cur.length > 1) {
    const next = [];
    for (let i = 0; i < cur.length; i += 2) next.push(nodeHash(cur[i], cur[i + 1]));
    out.push(next);
    cur = next;
  }
  return out;
}

/** Siblings from the leaf up to the root. */
function proofFor(index, lv) {
  const proof = [];
  for (let k = 0; k < PROOF_LEN; k++) proof.push(lv[k][(index >> k) ^ 1]);
  return proof;
}

function rootFromProof(index, leaf, proof) {
  let h = leaf;
  for (let k = 0; k < PROOF_LEN; k++)
    h = ((index >> k) & 1) === 0 ? nodeHash(h, proof[k]) : nodeHash(proof[k], h);
  return h;
}

/** Root of the commitment for these fields and this master salt (whoever receives a disclosure recomputes it). */
export function credentialRoot(fields, masterSalt) {
  const leaves = fields.map((v, i) => leafHash(i, saltFor(masterSalt, i), v));
  const lv = levels(leaves);
  return lv[lv.length - 1][0];
}

/**
 * @typedef {Object} Credential  what the holder keeps (never leaves the device except as a selective disclosure)
 * @property {string[]} fields  FIELD_COUNT strings, in FIELD order
 * @property {Uint8Array} masterSalt
 * @property {Uint8Array} photo  the verified face photo
 * @property {Uint8Array} root
 */
export function buildCredential(
  { cuil, documentNumber, surname, givenNames, birthDate, sex, photo },
  random,
  todayIso,
) {
  const bad = validateIdentityInput(
    { cuil, documentNumber, surname, givenNames, birthDate, sex },
    todayIso,
  );
  if (bad.length) throw new RangeError(`invalid identity: ${bad.join(',')}`);
  if (!photo || photo.length === 0 || photo.length > MAX_PHOTO_BYTES)
    throw new RangeError('invalid photo');
  const fields = [];
  fields[FIELD.CUIL] = parseCuil(cuil).cuil; // validated above: digits only
  fields[FIELD.DOC_NUMBER] = documentNumber;
  fields[FIELD.SURNAME] = normalizeName(surname);
  fields[FIELD.GIVEN_NAMES] = normalizeName(givenNames);
  fields[FIELD.BIRTH_DATE] = birthDate;
  fields[FIELD.SEX] = sex;
  fields[FIELD.ADULT_FROM] = dateWhenAge(birthDate, 18);
  fields[FIELD.PHOTO_HASH] = toHex(hash(photo));
  const masterSalt = random(32);
  return { fields, masterSalt, photo, root: credentialRoot(fields, masterSalt) };
}

/** Fields shared with a trip counterpart by default: name, "adult from" date and the photo. NOT the document number or birth date. */
export const DEFAULT_DISCLOSURE = [
  FIELD.SURNAME,
  FIELD.GIVEN_NAMES,
  FIELD.ADULT_FROM,
  FIELD.PHOTO_HASH,
];

/** @returns {Uint8Array} the chosen fields with their salts and proofs (+ the photo when its hash is disclosed) */
export function disclose(credential, indexes = DEFAULT_DISCLOSURE) {
  const lv = levels(
    credential.fields.map((v, i) => leafHash(i, saltFor(credential.masterSalt, i), v)),
  );
  const idx = [...new Set(indexes)].sort((a, b) => a - b);
  const w = new Writer().u8(idx.length);
  for (const i of idx) {
    if (!(i >= 0 && i < FIELD_COUNT)) throw new RangeError('bad field index');
    w.u8(i).str(credential.fields[i]).raw(saltFor(credential.masterSalt, i));
    for (const sib of proofFor(i, lv)) w.raw(sib);
  }
  const withPhoto = idx.includes(FIELD.PHOTO_HASH);
  w.u8(withPhoto ? 1 : 0);
  if (withPhoto) w.blob(credential.photo);
  return w.finish();
}

/**
 * Checks every revealed field against ONE root. A single wrong field, salt, proof or photo makes the whole disclosure invalid.
 * @returns {{ok:true, root:Uint8Array, fields:{[index:number]:string}, photo:Uint8Array|null} | {ok:false}}
 */
export function verifyDisclosure(bytes) {
  try {
    const r = new Reader(bytes);
    const n = r.u8();
    if (n < 1 || n > FIELD_COUNT) return { ok: false };
    let root = null;
    const fields = {};
    for (let k = 0; k < n; k++) {
      const i = r.u8();
      const value = r.str(256);
      const salt = r.raw(SALT_BYTES);
      const proof = [r.raw(32), r.raw(32), r.raw(32)];
      if (!(i >= 0 && i < FIELD_COUNT) || fields[i] !== undefined) return { ok: false };
      const rt = rootFromProof(i, leafHash(i, salt, value), proof);
      if (root && !equalBytes(root, rt)) return { ok: false };
      root = rt;
      fields[i] = value;
    }
    const hasPhoto = r.u8() === 1;
    const photo = hasPhoto ? r.blob(MAX_PHOTO_BYTES) : null;
    r.end();
    if (hasPhoto) {
      if (fields[FIELD.PHOTO_HASH] === undefined || fields[FIELD.PHOTO_HASH] !== toHex(hash(photo)))
        return { ok: false };
    }
    return { ok: true, root, fields, photo };
  } catch {
    return { ok: false };
  }
}
