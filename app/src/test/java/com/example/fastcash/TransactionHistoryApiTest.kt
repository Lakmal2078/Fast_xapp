package com.example.fastcash

import com.example.fastcash.data.remote.FastCashApiService
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory

class TransactionHistoryApiTest {
    @Test fun historyRequestsUseTheCursorEndpoint() = runBlocking {
        val urls = mutableListOf<HttpUrl>()
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            urls += request.url
            val json = if (request.url.queryParameter("after") == null) {
                """{"items":[],"nextCursor":"1000:4"}"""
            } else {
                """{"items":[],"nextCursor":null}"""
            }
            Response.Builder()
                .request(request)
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body(json.toResponseBody("application/json".toMediaType()))
                .build()
        }.build()
        val api = Retrofit.Builder()
            .baseUrl("https://example.invalid/")
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(FastCashApiService::class.java)

        val first = requireNotNull(api.getTransactionPage(limit = 100, after = null).body())
        val second = requireNotNull(api.getTransactionPage(limit = 100, after = first.nextCursor).body())

        assertEquals("1000:4", first.nextCursor)
        assertNull(second.nextCursor)
        assertEquals(listOf("/api/transactions/page", "/api/transactions/page"), urls.map { it.encodedPath })
        assertEquals(listOf("100", "100"), urls.map { it.queryParameter("limit") })
        assertEquals(listOf(null, "1000:4"), urls.map { it.queryParameter("after") })
    }
}
