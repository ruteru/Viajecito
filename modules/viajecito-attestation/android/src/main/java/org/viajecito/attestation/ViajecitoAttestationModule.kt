package org.viajecito.attestation

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.spec.ECGenParameterSpec
import java.util.UUID

/**
 * Hardware key attestation: asks the phone's secure hardware (TEE or StrongBox) to make a key and to sign, with a certificate chain that ends in a
 * Google root, a statement that it made that key, for THIS challenge, for THIS app (package and signing certificate), on a device whose bootloader is
 * locked and whose system booted verified. The chain is checked by src/release/androidAttestation.js on the other phone. Nothing is stored: the key is
 * deleted as soon as the chain has been read. Needs Android 8 (API 26) or later.
 */
class ViajecitoAttestationModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ViajecitoAttestation")

    /** The attestation chain for `challengeB64`, as base64 DER certificates, leaf first. */
    AsyncFunction("attest") { challengeB64: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) throw CodedException("ERR_UNSUPPORTED", "Key attestation needs Android 8 or later", null)
      val challenge = Base64.decode(challengeB64, Base64.DEFAULT)
      val alias = "viajecito.attest." + UUID.randomUUID().toString()
      val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      try {
        generate(alias, challenge, strongBox = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P)
      } catch (e: StrongBoxUnavailableException) {
        generate(alias, challenge, strongBox = false) // not every phone has a StrongBox chip: the TEE is the normal case
      }
      try {
        val chain = store.getCertificateChain(alias) ?: throw CodedException("ERR_NO_CHAIN", "The device returned no certificate chain", null)
        chain.map { Base64.encodeToString(it.encoded, Base64.NO_WRAP) }
      } finally {
        store.deleteEntry(alias)
      }
    }
  }

  private fun generate(alias: String, challenge: ByteArray, strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .setAttestationChallenge(challenge)
      .apply { if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setIsStrongBoxBacked(true) }
      .build()
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply { initialize(spec) }.generateKeyPair()
  }
}
