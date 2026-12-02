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
        fun generateFreshKey(): SecretKey {
            if (prefs.all.isNotEmpty()) {
                prefs.edit().clear().commit()
            }
            return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore").apply {
                init(
                    KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                        .setDigests(KeyProperties.DIGEST_SHA256)
                        .build()
                )
            }.generateKey()
        }

        val existing = runCatching { keyStore.getKey(alias, null) as? SecretKey }.getOrNull()
        val secret = existing ?: generateFreshKey()
        return try {
            Mac.getInstance("HmacSHA256").apply { init(secret) }.doFinal(digestBytes).toHex()
        } catch (_: Exception) {
            runCatching { keyStore.deleteEntry(alias) }
            val regenerated = generateFreshKey()
            Mac.getInstance("HmacSHA256").apply { init(regenerated) }.doFinal(digestBytes).toHex()
        }
    }

    private fun fingerprint(fields: List<Any?>): String {
        val bytes = JSONArray(fields).toString().toByteArray(Charsets.UTF_8)
        val digestBytes = try {
            MessageDigest.getInstance("SHA-256").digest(bytes)
        } finally {
            bytes.fill(0)
        }
        return runCatching { hmacWithKeyStore(digestBytes) }
            .getOrElse { "sha256:" + digestBytes.toHex() }
    }

    fun peek(uid: String, type: String): Request? = synchronized(lock) {
        val stored = prefs.getString(key(uid, type), null) ?: return@synchronized null
        val idPart = stored.substringBefore(':')
        runCatching { Request(UUID.fromString(idPart).toString().uppercase()) }.getOrNull()
    }

    fun matches(uid: String, type: String, fields: List<Any?>): Boolean = synchronized(lock) {
        val stored = prefs.getString(key(uid, type), null) ?: return@synchronized false
        val parts = stored.split(':', limit = 2)
        parts.size == 2 && parts[1] == fingerprint(fields)
    }

    fun existing(uid: String, type: String, fields: List<Any?>): Request? = synchronized(lock) {
        val stored = prefs.getString(key(uid, type), null) ?: return@synchronized null
        val parts = stored.split(':', limit = 2)
        if (parts.size != 2 || parts[1] != fingerprint(fields)) {
            if (type == "WITHDRAWAL") throw WithdrawalFailure(WithdrawalFailureKind.PENDING_REQUEST)
            error("Previous request unresolved; retry the original details or contact support.")
        }
        Request(UUID.fromString(parts[0]).toString().uppercase())
    }

    fun begin(uid: String, type: String, fields: List<Any?>): Request = synchronized(lock) {
        val key = key(uid, type)
        val fingerprint = fingerprint(fields)
        val existing = prefs.getString(key, null)
        if (existing != null) {
            val parts = existing.split(':', limit = 2)
            if (parts.size != 2 || parts[1] != fingerprint) {
                if (type == "WITHDRAWAL") throw WithdrawalFailure(WithdrawalFailureKind.PENDING_REQUEST)
                error("Previous request unresolved; retry the original details or contact support.")
            }
            return@synchronized Request(UUID.fromString(parts[0]).toString().uppercase())
        }
        val request = Request(UUID.randomUUID().toString().uppercase())
        check(prefs.edit().putString(key, request.id + ":" + fingerprint).commit()) {
            "Could not persist request identity"
        }
        request
    }

    fun acknowledge(uid: String, type: String, reference: String) = synchronized(lock) {
        val key = key(uid, type)
        val value = prefs.getString(key, null) ?: return@synchronized
        val storedId = value.substringBefore(':')
        if (runCatching { Request(UUID.fromString(storedId).toString().uppercase()).reference == reference }.getOrDefault(false)) {
            check(prefs.edit().remove(key).commit()) { "Could not acknowledge request" }
        }
    }

    fun clear(uid: String, type: String) = synchronized(lock) {
        prefs.edit().remove(key(uid, type)).commit()
    }

    private companion object { val lock = Any() }
}
