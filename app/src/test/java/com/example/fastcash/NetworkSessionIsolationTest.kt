package com.example.fastcash

import com.example.fastcash.data.remote.NetworkServices
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class NetworkSessionIsolationTest {
    @Test fun sharedConnectionsNeverShareAuthorizationAndNeverFollowRedirects() = runBlocking {
        // Minimal loopback HTTP/1.1 server, no Android or external network dependency.
        val server = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
        val seen = ConcurrentLinkedQueue<String>()
        val sockets = ConcurrentLinkedQueue<Socket>()
        val connections = AtomicInteger()
        val acceptor = thread(isDaemon = true) {
            try {
                while (!server.isClosed) {
                    val socket = server.accept()
                    sockets.add(socket)
                    connections.incrementAndGet()
                    thread(isDaemon = true) {
                        socket.use { connection ->
                            connection.soTimeout = 10000
                            val input = connection.getInputStream().bufferedReader(Charsets.US_ASCII)
                            val output = connection.getOutputStream()
                            try {
                                while (!connection.isClosed) {
                                    val request = input.readLine() ?: break
                                    var auth = "none"
                                    while (true) {
                                        val header = input.readLine() ?: error("Incomplete test request")
                                        if (header.isEmpty()) break
                                        if (header.startsWith("Authorization:", ignoreCase = true))
                                            auth = header.substringAfter(":").trim()
                                    }
                                    seen.add(if (request.contains("/redirect-target")) "unexpected-redirect" else auth)
                                    val ok = request.startsWith("GET /api/session ")
                                    val body = if (ok) "{\"customerId\":\"synthetic\"}" else ""
                                    val status = if (ok) "200 OK" else "302 Found"
                                    val location = if (ok) "" else "Location: /redirect-target\r\n"
                                    output.write(("HTTP/1.1 $status\r\nContent-Length: ${body.length}\r\n" +
                                        "Content-Type: application/json\r\n${location}Connection: keep-alive\r\n\r\n$body")
                                        .toByteArray(Charsets.US_ASCII))
                                    output.flush()
                                }
                            } catch (_: java.io.IOException) { /* Server cleanup or idle socket. */ }
                        }
                    }
                }
            } catch (_: SocketException) { /* Server closed. */ }
        }
        try {
            val services = NetworkServices("http://127.0.0.1:${server.localPort}/")
            val a = services.authenticated("synthetic-A")
            val b = services.authenticated("synthetic-B")
            val publicApi = services.publicApi()
            assertSame(publicApi, services.publicApi())
            assertEquals(200, a.session().code())
            assertEquals(200, b.session().code())
            assertEquals(302, publicApi.getStatus().code())
            // The sequential requests should reuse one physical connection across clients.
            assertEquals(1, connections.get())
            val calls = listOf(async { a.getStatus().code() }, async { b.getStatus().code() })
            assertEquals(listOf(302,302), calls.awaitAll())
            assertEquals(mapOf("Bearer synthetic-A" to 2, "Bearer synthetic-B" to 2, "none" to 1),
                seen.groupingBy { it }.eachCount())
        } finally {
            server.close()
            sockets.forEach { it.close() }
            acceptor.join(2000)
        }
    }
}
