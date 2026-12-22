/**
 * Google's Android Key Attestation roots, pinned by the SHA-256 of their SubjectPublicKeyInfo (published at
 * https://android.googleapis.com/attestation/root and https://developer.android.com/privacy-and-security/security-key-attestation).
 * The key is pinned, not the certificate: the RSA root was reissued in 2022 with the same key.
 * Google also publishes a third, post quantum root; it cannot be verified with the primitives used here and is not accepted. Devices whose
 * chain ends there are refused until support is added, so check the roots again when Google rotates them. These are part of the source
 * hash: changing them makes a different build.
 */
export const GOOGLE_ATTESTATION_ROOTS = [
  {
    name: 'Google Hardware Attestation Root (RSA 4096)',
    spkiSha256: 'feb2ea7551ee316ed4bb443c8293b884dbfdea40b603ee3e4f4a897e4580fbae',
  },
  {
    name: 'Key Attestation CA1 (ECDSA P-384, 2025)',
    spkiSha256: '3ee44512a1af2beb39c889490c60ea3f82e43f5d5a5532f5ab9419f676cd07ec',
  },
];
export const GOOGLE_ROOT_HASHES = GOOGLE_ATTESTATION_ROOTS.map((r) => r.spkiSha256);
