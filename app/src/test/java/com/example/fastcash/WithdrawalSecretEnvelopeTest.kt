package com.example.fastcash

import com.example.fastcash.data.security.WithdrawalSecretEnvelope
import java.security.KeyPairGenerator
import java.security.interfaces.RSAPublicKey
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.*
import org.junit.Test

class WithdrawalSecretEnvelopeTest {
    private val pair by lazy { KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair() }
    private val uid = "TEST_USER"
    private val tx = "TEST_TRANSACTION"
    private val kid = "TEST_KEY_V1"
    private val synthetic = "SYNTHETIC_CODE_ONLY"
    private val decoder = Base64.getUrlDecoder()

    private fun seal() = WithdrawalSecretEnvelope.seal(synthetic, uid, tx, kid, pair.public as RSAPublicKey)

    private fun open(
        envelope: WithdrawalSecretEnvelope.Sealed,
        owner: String = uid,
        transaction: String = tx,
        ciphertext: ByteArray = decoder.decode(envelope.ciphertext),
        privateKey: java.security.PrivateKey = pair.private
    ): String {
        val rsa = Cipher.getInstance("RSA/ECB/OAEPPadding")
        rsa.init(Cipher.DECRYPT_MODE, privateKey, WithdrawalSecretEnvelope.oaepParameters())
        val key = rsa.doFinal(decoder.decode(envelope.wrappedKey))
        try {
            val aes = Cipher.getInstance("AES/GCM/NoPadding")
            aes.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"),
                GCMParameterSpec(128, decoder.decode(envelope.nonce)))
            aes.updateAAD(WithdrawalSecretEnvelope.associatedData(owner, transaction, envelope.keyId))
            return aes.doFinal(ciphertext).decodeToString()
        } finally {
            key.fill(0)
        }
    }

    @Test fun roundTripAndFreshEncryption() {
        val first = seal()
        val second = seal()
        assertEquals(1, first.version)
        assertEquals(synthetic, open(first))
        assertEquals(synthetic, open(second))
        assertNotEquals(first.nonce, second.nonce)
        assertNotEquals(first.ciphertext, second.ciphertext)
        assertNotEquals(first.wrappedKey, second.wrappedKey)
    }

    @Test fun wrongContextIsRejected() {
        val envelope = seal()
        assertThrows(AEADBadTagException::class.java) { open(envelope, owner = "OTHER_USER") }
        assertThrows(AEADBadTagException::class.java) { open(envelope, transaction = "OTHER_TRANSACTION") }
    }

    @Test fun tamperedCiphertextIsRejected() {
        val envelope = seal()
        val tampered = decoder.decode(envelope.ciphertext)
        tampered[0] = (tampered[0].toInt() xor 1).toByte()
        assertThrows(AEADBadTagException::class.java) { open(envelope, ciphertext = tampered) }
    }

    @Test fun rotatedKeyDoesNotDecryptOldEnvelope() {
        val old = seal()
        val rotated = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val next = WithdrawalSecretEnvelope.seal(synthetic, uid, tx, "TEST_KEY_V2", rotated.public as RSAPublicKey)
        assertEquals("TEST_KEY_V2", next.keyId)
        assertEquals(synthetic, open(old))
        assertEquals(synthetic, open(next, privateKey = rotated.private))
        assertThrows(javax.crypto.BadPaddingException::class.java) {
            open(old, privateKey = rotated.private)
        }
    }

    @Test fun invalidInputsAreRejected() {
        val publicKey = pair.public as RSAPublicKey
        assertThrows(IllegalArgumentException::class.java) {
            WithdrawalSecretEnvelope.seal(" ", uid, tx, kid, publicKey)
        }
        assertThrows(IllegalArgumentException::class.java) {
            WithdrawalSecretEnvelope.seal(synthetic, uid, "bad/path", kid, publicKey)
        }
        assertThrows(IllegalArgumentException::class.java) {
            WithdrawalSecretEnvelope.seal("A".repeat(129), uid, tx, kid, publicKey)
        }
    }
}
