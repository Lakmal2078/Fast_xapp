package com.example.fastcash.data.security

import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import java.security.interfaces.RSAPublicKey
import java.security.spec.MGF1ParameterSpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

/**
 * Staging primitive only. The recipient public key must come from an authenticated,
 * approved key registry; private keys and decryption must remain off the Android client.
 */
internal object WithdrawalSecretEnvelope {
    const val VERSION = 1
    private val safeId = Regex("[A-Za-z0-9_-]{1,128}")
    private val random = SecureRandom()
    private val encoder = Base64.getUrlEncoder().withoutPadding()

    internal class Sealed(
        val keyId: String,
        val wrappedKey: String,
        val nonce: String,
        val ciphertext: String,
        val version: Int = VERSION
    )

    fun seal(
        code: String,
        ownerUid: String,
        transactionId: String,
        keyId: String,
        recipient: RSAPublicKey
    ): Sealed {
        require(code.isNotBlank() && code.length <= 128) { "Invalid secret length" }
        require(recipient.modulus.bitLength() in setOf(2048, 3072, 4096)) { "Unsupported recipient key size" }
        val aad = associatedData(ownerUid, transactionId, keyId)
        val plaintext = code.toByteArray(StandardCharsets.UTF_8)
        val key = ByteArray(32)
        val nonce = ByteArray(12)
        try {
            random.nextBytes(key)
            random.nextBytes(nonce)
            val aes = Cipher.getInstance("AES/GCM/NoPadding")
            aes.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            aes.updateAAD(aad)
            val ciphertext = aes.doFinal(plaintext)

            val rsa = Cipher.getInstance("RSA/ECB/OAEPPadding")
            rsa.init(Cipher.ENCRYPT_MODE, recipient, oaepParameters())
            val wrappedKey = rsa.doFinal(key)
            return Sealed(
                keyId = keyId,
                wrappedKey = encoder.encodeToString(wrappedKey),
                nonce = encoder.encodeToString(nonce),
                ciphertext = encoder.encodeToString(ciphertext)
            )
        } finally {
            key.fill(0)
            plaintext.fill(0)
        }
    }

    internal fun associatedData(ownerUid: String, transactionId: String, keyId: String): ByteArray {
        require(safeId.matches(ownerUid) && safeId.matches(transactionId) && safeId.matches(keyId)) {
            "Invalid envelope context"
        }
        return "fastcash-withdrawal-v1\n$keyId\n$ownerUid\n$transactionId"
            .toByteArray(StandardCharsets.UTF_8)
    }

    internal fun oaepParameters() = OAEPParameterSpec(
        "SHA-256", "MGF1", MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT
    )
}
