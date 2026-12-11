package com.example.fastcash.data.remote

import com.example.fastcash.BuildConfig
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

object NetworkClient {
    private val services by lazy { NetworkServices(BuildConfig.BACKEND_BASE_URL) }
    fun publicApi(): FastCashApiService = services.publicApi()
    fun authenticated(accessKey: String): FastCashApiService = services.authenticated(accessKey)
}

// Internal factory permits isolated loopback tests without changing the production URL.
internal class NetworkServices(private val baseUrl: String) {

    // Derived clients share the connection pool and dispatcher, not credentials.
    private val sharedClient by lazy { OkHttpClient.Builder().followRedirects(false).build() }

    private val publicService by lazy {
        val client = sharedClient.newBuilder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(5, TimeUnit.SECONDS)
            .build()
        Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build().create(FastCashApiService::class.java)
    }

    fun publicApi(): FastCashApiService = publicService

    fun authenticated(accessKey: String): FastCashApiService {
        val client = sharedClient.newBuilder()
            .addInterceptor { chain ->
                chain.proceed(chain.request().newBuilder()
                    .header("Authorization", "Bearer $accessKey").build())
            }.build()
        return Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build().create(FastCashApiService::class.java)
    }
}
