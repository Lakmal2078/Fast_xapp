package com.example.fastcash.data.storage

import java.security.MessageDigest
import java.util.Base64

internal data class ReceiptObjectMetadata(
    val storagePath: String,
    val sizeBytes: Int,
    val sha256: String,
    val inputSha256: String? = null
)

/**
 * Provider contract for a future authenticated Firebase Storage or R2 adapter.
 * The provider must enforce authorization itself, validate image content,
 * and implement create-if-absent with idempotent same-content retries.
 * No public download URLs or client-supplied authorization assertions.
 */
internal interface PrivateReceiptStore {
    suspend fun putIfAbsent(metadata: ReceiptObjectMetadata, jpeg: ByteArray): ReceiptObjectMetadata
    suspend fun getPrivate(storagePath: String, maxBytes: Int): ByteArray
}

internal sealed interface PreparedReceipt {
    class LegacyInline(val base64: String) : PreparedReceipt
    class PrivateObject(val metadata: ReceiptObjectMetadata) : PreparedReceipt
}

/**
 * Migration-ready component, not connected to the current transaction submission.
 * Private mode must fail closed if storage is unavailable; no inline fallback.
 */
internal class ReceiptStorage(
    private val privateObjectsEnabled: Boolean = false,
    private val store: PrivateReceiptStore? = null
) {
    suspend fun prepare(ownerUid: String, transactionId: String, jpeg: ByteArray): PreparedReceipt {
        validateJpeg(jpeg)
        if (!privateObjectsEnabled) {
            return PreparedReceipt.LegacyInline(Base64.getEncoder().encodeToString(jpeg))
        }
        val provider = checkNotNull(store) { "Private receipt provider is not configured" }
        val copy = jpeg.copyOf()
        try {
            val expected = ReceiptObjectMetadata(
                storagePath = path(ownerUid, transactionId),
                sizeBytes = copy.size,
                sha256 = digest(copy)
            )
            val actual = provider.putIfAbsent(expected, copy)
            check(actual.storagePath == expected.storagePath &&
                actual.sizeBytes in 4..MAX_BYTES && hashPattern.matches(actual.sha256) &&
                (actual.inputSha256?.let { it == expected.sha256 } ?: (actual == expected))
            ) { "Receipt upload verification failed" }
            return PreparedReceipt.PrivateObject(actual.copy(inputSha256 = null))
        } finally {
            copy.fill(0)
        }
    }

    suspend fun load(ownerUid: String, transactionId: String, metadata: ReceiptObjectMetadata): ByteArray {
        val provider = checkNotNull(store) { "Private receipt provider is not configured" }
        require(metadata.storagePath == path(ownerUid, transactionId)) { "Invalid receipt path" }
        require(metadata.sizeBytes in 4..MAX_BYTES && hashPattern.matches(metadata.sha256)) {
            "Invalid receipt metadata"
        }
        val jpeg = provider.getPrivate(metadata.storagePath, metadata.sizeBytes)
        try {
            validateJpeg(jpeg)
            check(jpeg.size == metadata.sizeBytes && digest(jpeg) == metadata.sha256) {
                "Receipt verification failed"
            }
            return jpeg
        } catch (error: Throwable) {
            jpeg.fill(0)
            throw error
        }
    }

    companion object {
        const val MAX_BYTES = 255_000
        private val idPattern = Regex("[A-Za-z0-9_-]{1,128}")
        private val hashPattern = Regex("[0-9a-f]{64}")

        fun path(ownerUid: String, transactionId: String): String {
            require(idPattern.matches(ownerUid) && idPattern.matches(transactionId)) { "Invalid receipt identifier" }
            return "receipts/$ownerUid/$transactionId/slip.jpg"
        }

        private fun validateJpeg(jpeg: ByteArray) {
            require(jpeg.size in 4..MAX_BYTES) { "Receipt size is invalid" }
            // Structural marker check only; the provider must validate the actual image.
            require(jpeg[0] == 0xff.toByte() && jpeg[1] == 0xd8.toByte() &&
                jpeg[jpeg.lastIndex - 1] == 0xff.toByte() && jpeg.last() == 0xd9.toByte()) {
                "Receipt is not JPEG data"
            }
        }

        private fun digest(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }
}
