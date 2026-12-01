package com.example.fastcash.data.storage

import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Controlled R2 access through an explicitly configured staging Worker. No public URLs. */
internal class WorkerReceiptStore(
    private val baseUrl: String,
    private val auth: FirebaseAuth
) : PrivateReceiptStore {
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .callTimeout(30, TimeUnit.SECONDS).build()

    private suspend fun request(path: String): Request.Builder {
        require(baseUrl.matches(Regex("https://[A-Za-z0-9.-]+(:[0-9]+)?/")))
        val parts = path.split("/")
        require(parts.size == 4 && parts[0] == "receipts" && parts[3] == "slip.jpg")
        require(path == ReceiptStorage.path(parts[1], parts[2]))
        val user = checkNotNull(auth.currentUser) { "Sign in required" }
        val token = checkNotNull(user.getIdToken(false).await().token) { "Sign in required" }
        check(auth.currentUser?.uid == user.uid) { "Session changed" }
        return Request.Builder().url(baseUrl + "api/private-receipts/" + parts[1] + "/" + parts[2])
            .header("Authorization", "Bearer $token")
    }

    override suspend fun putIfAbsent(metadata: ReceiptObjectMetadata, jpeg: ByteArray): ReceiptObjectMetadata {
        val req = request(metadata.storagePath)
            .header("X-Receipt-Input-SHA256", metadata.sha256)
            .put(jpeg.toRequestBody("image/jpeg".toMediaType()))
            .build()
        return withContext(Dispatchers.IO) {
            client.newCall(req).execute().use { res ->
                check(res.isSuccessful) { "Receipt upload failed" }
                val body = checkNotNull(res.body)
                val source = body.source()
                check(!source.request(4097)) { "Invalid receipt response" }
                val json = JSONObject(source.readUtf8())
                ReceiptObjectMetadata(
                    json.getString("storagePath"),
                    json.getInt("sizeBytes"),
                    json.getString("sha256"),
                    json.optString("inputSha256").takeIf { it.isNotEmpty() }
                )
            }
        }
    }

    override suspend fun getPrivate(storagePath: String, maxBytes: Int): ByteArray {
        require(maxBytes in 4..ReceiptStorage.MAX_BYTES)
        val req = request(storagePath).get().build()
        return withContext(Dispatchers.IO) {
            client.newCall(req).execute().use { res ->
                check(res.isSuccessful && res.header("Content-Type") == "image/jpeg") { "Receipt unavailable" }
                val source = checkNotNull(res.body).source()
                check(!source.request(maxBytes.toLong() + 1)) { "Receipt exceeds size limit" }
                source.readByteArray()
            }
        }
    }
}
