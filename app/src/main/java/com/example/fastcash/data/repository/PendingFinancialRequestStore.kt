package com.example.fastcash.data.repository

import android.content.Context
import com.example.fastcash.data.security.WithdrawalFailure
import com.example.fastcash.data.security.WithdrawalFailureKind
import com.google.firebase.FirebaseApp
import org.json.JSONArray
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import java.util.UUID

/** Persists only the operation ID and a form digest, never a withdrawal security code. */
internal class PendingFinancialRequestStore(context: Context, databaseId: String) {
    private val prefs = context.getSharedPreferences("pending_financial_requests_v1", Context.MODE_PRIVATE)
    private val scope = FirebaseApp.getInstance().options.projectId + ":" + databaseId

    data class Request(val id: String) {
        val reference: String get() = "TXN-" + id.uppercase()
    }

    private fun key(uid: String, type: String) = "$scope:$uid:$type"

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private fun hmacWithKeyStore(digestBytes: ByteArray): String {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val alias = "fastcash_pending_request_hmac_v1"
        val secret = (keyStore.getKey(alias, null) as SecretKey?) ?: run {
            // A new key would make an unresolved request look like a different form.
            check(prefs.all.values.none { it is String && keyedFingerprint.matches(it.substringAfter(':', "")) }) {
                "Pending request key is unavailable"
            }
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore").apply {
                init(
                    KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                        .setDigests(KeyProperties.DIGEST_SHA256)
                        .build()
                )
            }.generateKey()
        }
        return Mac.getInstance("HmacSHA256").apply { init(secret) }.doFinal(digestBytes).toHex()
    }

    private fun formDigest(fields: List<Any?>): ByteArray {
        val bytes = JSONArray(fields).toString().toByteArray(Charsets.UTF_8)
        return try {
            MessageDigest.getInstance("SHA-256").digest(bytes)
        } finally {
            bytes.fill(0)
        }
    }

    fun peek(uid: String, type: String): Request? = synchronized(lock) {
        val stored = prefs.getString(key(uid, type), null) ?: return@synchronized null
        val idPart = stored.substringBefore(':')
        runCatching { Request(UUID.fromString(idPart).toString().uppercase()) }.getOrNull()
    }

    fun matches(uid: String, type: String, fields: List<Any?>): Boolean = synchronized(lock) {
        val key = key(uid, type)
        val stored = prefs.getString(key, null) ?: return@synchronized false
        val parts = stored.split(':', limit = 2)
        if (parts.size != 2) return@synchronized false
        val digest = formDigest(fields)
        try {
            val fingerprint = hmacWithKeyStore(digest)
            if (parts[1] == fingerprint) return@synchronized true
            // Migrate a matching legacy entry only after obtaining a Keystore HMAC.
            if (parts[1] != "sha256:" + digest.toHex()) return@synchronized false
            persist(key, parts[0], fingerprint)
            true
        } finally {
            digest.fill(0)
        }
    }

    fun begin(uid: String, type: String, fields: List<Any?>): Request = synchronized(lock) {
        val key = key(uid, type)
        val existing = prefs.getString(key, null)
        if (existing != null) {
            if (!matches(uid, type, fields)) {
                if (type == "WITHDRAWAL") throw WithdrawalFailure(WithdrawalFailureKind.PENDING_REQUEST)
                error("Previous request unresolved; retry the original details or contact support.")
            }
            return@synchronized Request(UUID.fromString(existing.substringBefore(':')).toString().uppercase())
        }
        val digest = formDigest(fields)
        try {
            val request = Request(UUID.randomUUID().toString().uppercase())
            persist(key, request.id, hmacWithKeyStore(digest))
            request
        } finally {
            digest.fill(0)
        }
    }

    private fun persist(key: String, id: String, fingerprint: String) {
        check(prefs.edit().putString(key, "$id:$fingerprint").commit()) {
            "Could not persist request identity"
        }
    }

    fun acknowledge(uid: String, type: String, reference: String) = synchronized(lock) {
        val key = key(uid, type)
        val value = prefs.getString(key, null) ?: return@synchronized
        val storedId = value.substringBefore(':')
        if (runCatching { Request(UUID.fromString(storedId).toString().uppercase()).reference == reference }.getOrDefault(false)) {
            check(prefs.edit().remove(key).commit()) { "Could not acknowledge request" }
        }
    }

    private companion object {
        val lock = Any()
        val keyedFingerprint = Regex("[0-9a-f]{64}")
    }
}
