/**
 * Build admission: a peer proves WHICH build it runs, bound to a fresh challenge so a proof can't be replayed
 * or relayed from somebody else.
 *
 * Two assurance levels, and we are explicit about the difference:
 *
 *  DECLARED  the peer states (versionCode, source hash) and signs the challenge with a session key.
 *            Detects honest forks, corrupted installs and version drift. A MALICIOUS fork can simply declare
 *            an official hash, so this alone is NOT a security boundary.
 *  ATTESTED  additionally the platform vouches for the running app: Android Key Attestation / iOS App Attest
 *            yield a certificate chain naming the app's signing certificate and version, rooted in Google /
 *            Apple, verifiable OFFLINE by any phone. The cert must be one the registry lists as official, so a
 *            modified app (necessarily signed with another key) cannot produce it.
 *
 * Production sets `requireAttestation: true`. The native providers are not implemented yet (SAF-082);
 * until they are, production builds are refused by design, see docs/RELEASES.md.
 */
import { Reader, Writer, concat, equalBytes, toHex, utf8 } from '../p2p/bytes';
import { hash, newIdentity, sign, verify } from '../p2p/crypto';
import { CLASS } from './guard';
import { DEV_NETWORK_ID, NETWORK_ID } from './config';

const PROOF_DOMAIN = utf8('viajecito/proof/v1');
const MAX_EVIDENCE = 16 * 1024; // an Android attestation chain is a few KB

/** Challenge for a link between two neighbours: binds BOTH addresses, defeating relay/man-in-the-middle of proofs. */
export const hopChallenge = (nonce, verifierAddr, proverAddr) =>
  hash(utf8('viajecito/hop/v1'), nonce, utf8(String(verifierAddr)), utf8(String(proverAddr)));

/** Challenge for the two endpoints of a trip, bound to that trip's keys. */
export const e2eChallenge = (label, tripId, riderEphPub, driverEphPub) =>
  hash(utf8(`viajecito/e2e/v1/${label}`), tripId, riderEphPub, driverEphPub);

export const REJECT = {
  SELF_BLOCKED: 1,
  MALFORMED: 2,
  BAD_SIGNATURE: 3,
  UNREGISTERED: 4,
  REVOKED: 5,
  OUTDATED: 6,
  UNVERIFIABLE: 7,
  ATTESTATION_REQUIRED: 8,
  ATTESTATION_UNSUPPORTED: 9,
  ATTESTATION_INVALID: 10,
  CERT_NOT_OFFICIAL: 11,
  WRONG_NETWORK: 12,
};
export const rejectName = (code) =>
  Object.keys(REJECT).find((k) => REJECT[k] === code) ?? 'UNKNOWN';

/** The proof commits to the NETWORK it is made for: a proof made on the development network is worthless on the main one, and the other way round. */
const proofMessage = (networkId, challenge, versionCode, platform, buildHash) =>
  concat(
    PROOF_DOMAIN,
    networkId,
    challenge,
    new Writer().u32(versionCode).u8(platform).finish(),
    buildHash,
  );

/**
 * What a platform attestation must commit to: the install's session key AND the build it claims.
 * (Used as the `challenge` of Android Key Attestation / the clientData hash of iOS App Attest.)
 */
export const attestationChallenge = (sessionPub, buildHash) =>
  hash(utf8('viajecito/attest/v1'), sessionPub, buildHash);

/** Parse a proof without trusting it (used for forensic records). */
export function describeProof(bytes) {
  try {
    const r = new Reader(bytes);
    const p = {
      versionCode: r.u32(),
      platform: r.u8(),
      buildHash: r.raw(32),
      sessionPub: r.raw(32),
      evidence: r.blob(MAX_EVIDENCE),
      sig: r.raw(64),
    };
    r.end();
    return p;
  } catch {
    return null;
  }
}

/** Verify only the signature over a challenge (no registry): enough to attribute a recorded trip to a build. */
export function proofSignatureValid(bytes, challenge, networkId = NETWORK_ID) {
  const p = describeProof(bytes);
  return (
    !!p &&
    verify(
      p.sessionPub,
      proofMessage(networkId, challenge, p.versionCode, p.platform, p.buildHash),
      p.sig,
    )
  );
}

/** What the phone that was refused should tell its user. */
export const WARNING = {
  UNVERIFIED_APP: 'UNVERIFIED_APP',
  UPDATE_REQUIRED: 'UPDATE_REQUIRED',
  NONE: 'NONE',
};
const UNVERIFIED_REASONS = new Set([
  'UNREGISTERED',
  'REVOKED',
  'BAD_SIGNATURE',
  'MALFORMED',
  'WRONG_NETWORK',
  'ATTESTATION_REQUIRED',
  'ATTESTATION_INVALID',
  'CERT_NOT_OFFICIAL',
]);
/**
 * Maps the refusing side's reason to the warning for the refused user. Reasons that describe the OTHER side's
 * limits (SELF_BLOCKED, UNVERIFIABLE, ATTESTATION_UNSUPPORTED) are not the user's fault: no warning.
 */
export function warningKind(reason) {
  if (UNVERIFIED_REASONS.has(reason)) return WARNING.UNVERIFIED_APP;
  if (reason === 'OUTDATED') return WARNING.UPDATE_REQUIRED;
  return WARNING.NONE;
}

export class Admission {
  /**
   * @param {Object} o
   * @param {import('./guard').ReleaseGuard} o.guard
   * @param {(n:number)=>Uint8Array} o.random
   * @param {number} o.platform  PLATFORM.ANDROID | PLATFORM.IOS
   * @param {boolean} o.requireAttestation
   * @param {{verify:(a:{platform:number,evidence:Uint8Array,challenge:Uint8Array})=>{ok:boolean,signingCertSha256?:Uint8Array,versionCode?:number}}} [o.attestationVerifier]
   * @param {Uint8Array} [o.evidence]  platform attestation obtained at startup for `attestationChallenge`
   */
  constructor({
    guard,
    random,
    platform,
    requireAttestation,
    attestationVerifier = null,
    evidence = new Uint8Array(0),
  }) {
    Object.assign(this, {
      guard,
      random,
      platform,
      requireAttestation,
      attestationVerifier,
      evidence,
    });
    this.session = newIdentity(random); // fresh per app launch; the attestation (if any) commits to it
    this.cache = new Map();
  }

  /** What the native provider must attest at startup. */
  get challengeForPlatform() {
    return attestationChallenge(this.session.pub, this.guard.build.hash);
  }
  setEvidence(evidence) {
    this.evidence = evidence;
  }

  prove(challenge) {
    const { versionCode, hash: buildHash } = this.guard.build;
    return new Writer()
      .u32(versionCode)
      .u8(this.platform)
      .raw(buildHash)
      .raw(this.session.pub)
      .blob(this.evidence)
      .raw(
        sign(
          this.session,
          proofMessage(this.guard.networkId, challenge, versionCode, this.platform, buildHash),
        ),
      )
      .finish();
  }

  /** @returns {{ok:true, build:{versionCode:number, platform:number, hash:string}, attested:boolean} | {ok:false, reason:string, code:number}} */
  check(proofBytes, challenge) {
    const no = (reason) => ({ ok: false, reason, code: REJECT[reason] });
    if (!this.guard.allowed()) return no('SELF_BLOCKED'); // a blocked app talks to nobody
    const p = describeProof(proofBytes);
    if (!p) return no('MALFORMED');
    const signedFor = (networkId) =>
      verify(
        p.sessionPub,
        proofMessage(networkId, challenge, p.versionCode, p.platform, p.buildHash),
        p.sig,
      );
    if (!signedFor(this.guard.networkId)) {
      // a proof made for the other network (development vs main) can never admit anybody here
      const other = [NETWORK_ID, DEV_NETWORK_ID].find((n) => !equalBytes(n, this.guard.networkId));
      return no(other && signedFor(other) ? 'WRONG_NETWORK' : 'BAD_SIGNATURE');
    }

    const { cls } = this.guard.classify({ versionCode: p.versionCode, hash: p.buildHash });
    if (cls === CLASS.UNREGISTERED) return no('UNREGISTERED');
    if (cls === CLASS.REVOKED) return no('REVOKED');
    if (cls === CLASS.OUTDATED) return no('OUTDATED');
    if (cls === CLASS.UNVERIFIED_NEWER) return no('UNVERIFIABLE'); // we hold an older registry: get a newer one first

    const attested = p.evidence.length > 0;
    if (this.requireAttestation || attested) {
      if (!attested) return no('ATTESTATION_REQUIRED');
      if (!this.attestationVerifier) return no('ATTESTATION_UNSUPPORTED'); // cannot verify ⇒ cannot admit
      const key = toHex(hash(p.evidence, attestationChallenge(p.sessionPub, p.buildHash)));
      let res = this.cache.get(key);
      if (!res) {
        res = this.attestationVerifier.verify({
          platform: p.platform,
          evidence: p.evidence,
          challenge: attestationChallenge(p.sessionPub, p.buildHash),
        });
        if (this.cache.size > 256) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(key, res);
      }
      if (!res?.ok || res.versionCode !== p.versionCode) return no('ATTESTATION_INVALID');
      if (!this.guard.officialCerts(p.platform).some((c) => equalBytes(c, res.signingCertSha256)))
        return no('CERT_NOT_OFFICIAL');
    }
    return {
      ok: true,
      attested,
      build: { versionCode: p.versionCode, platform: p.platform, hash: toHex(p.buildHash) },
    };
  }
}
