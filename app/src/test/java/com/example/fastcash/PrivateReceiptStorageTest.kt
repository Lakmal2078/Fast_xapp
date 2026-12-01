package com.example.fastcash

import com.example.fastcash.data.storage.PreparedReceipt
import com.example.fastcash.data.storage.PrivateReceiptStore
import com.example.fastcash.data.storage.ReceiptObjectMetadata
import com.example.fastcash.data.storage.ReceiptStorage
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class PrivateReceiptStorageTest {
    private val uid = "TEST_USER"
    private val tx = "TEST_TRANSACTION"
    // Synthetic marker bytes, not a real image or receipt.
    private val jpeg = byteArrayOf(0xff.toByte(), 0xd8.toByte(), 1, 2, 0xff.toByte(), 0xd9.toByte())

    private class FakeStore : PrivateReceiptStore {
        var writes = 0
        var reads = 0
        var data: ByteArray? = null
        var mismatch = false

        override suspend fun putIfAbsent(metadata: ReceiptObjectMetadata, jpeg: ByteArray): ReceiptObjectMetadata {
            writes++
            data = jpeg.copyOf()
            return if (mismatch) metadata.copy(sizeBytes = metadata.sizeBytes + 1) else metadata
        }

        override suspend fun getPrivate(storagePath: String, maxBytes: Int): ByteArray {
            reads++
            return checkNotNull(data).copyOf()
        }
    }

    @Test fun defaultModeDoesNotCallStorage() = runBlocking {
        val store = FakeStore()
        val prepared = ReceiptStorage(store = store).prepare(uid, tx, jpeg)
        assertTrue(prepared is PreparedReceipt.LegacyInline)
        assertEquals(0, store.writes)
    }

    @Test fun privateModeReturnsOnlyVerifiedMetadata() = runBlocking {
        val store = FakeStore()
        val storage = ReceiptStorage(true, store)
        val prepared = storage.prepare(uid, tx, jpeg) as PreparedReceipt.PrivateObject
        assertEquals("receipts/TEST_USER/TEST_TRANSACTION/slip.jpg", prepared.metadata.storagePath)
        assertEquals(jpeg.size, prepared.metadata.sizeBytes)
        assertEquals(64, prepared.metadata.sha256.length)
        assertArrayEquals(jpeg, storage.load(uid, tx, prepared.metadata))
    }

    @Test fun preparedReceiptUsesStoredDigestAndVerifiesInputDigest() = runBlocking {
        val stored = jpeg.copyOf().apply { this[2] = 9 }
        val storedDigest = java.security.MessageDigest.getInstance("SHA-256")
            .digest(stored).joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val store = object : PrivateReceiptStore {
            override suspend fun putIfAbsent(metadata: ReceiptObjectMetadata, jpeg: ByteArray) =
                metadata.copy(sha256 = storedDigest, inputSha256 = metadata.sha256)

            override suspend fun getPrivate(storagePath: String, maxBytes: Int) = stored.copyOf()
        }
        val storage = ReceiptStorage(true, store)
        val prepared = storage.prepare(uid, tx, jpeg) as PreparedReceipt.PrivateObject
        assertEquals(storedDigest, prepared.metadata.sha256)
        assertNull(prepared.metadata.inputSha256)
        assertArrayEquals(stored, storage.load(uid, tx, prepared.metadata))
    }

    @Test fun missingProviderAndUploadMismatchFailClosed() {
        assertThrows(IllegalStateException::class.java) {
            runBlocking { ReceiptStorage(true).prepare(uid, tx, jpeg) }
        }
        assertThrows(IllegalStateException::class.java) {
            runBlocking { ReceiptStorage(true, FakeStore().apply { mismatch = true }).prepare(uid, tx, jpeg) }
        }
    }

    @Test fun mismatchedPathAndTamperedObjectAreRejected() = runBlocking {
        val store = FakeStore()
        val storage = ReceiptStorage(true, store)
        val prepared = storage.prepare(uid, tx, jpeg) as PreparedReceipt.PrivateObject
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { storage.load("OTHER_USER", tx, prepared.metadata) }
        }
        assertEquals(0, store.reads)
        store.data!![2] = 99
        assertThrows(IllegalStateException::class.java) {
            runBlocking { storage.load(uid, tx, prepared.metadata) }
        }
        Unit
    }

    @Test fun malformedIdentifiersAndInvalidSizeAreRejected() {
        assertThrows(IllegalArgumentException::class.java) { ReceiptStorage.path(uid, "../bad") }
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { ReceiptStorage().prepare(uid, tx, ByteArray(ReceiptStorage.MAX_BYTES + 1)) }
        }
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { ReceiptStorage().prepare(uid, tx, byteArrayOf(1, 2, 3, 4)) }
        }
    }
}
