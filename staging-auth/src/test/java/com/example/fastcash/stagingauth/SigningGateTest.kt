package com.example.fastcash.stagingauth

import org.junit.Assert.*
import org.junit.Test
import java.security.MessageDigest

class SigningGateTest {
    @Test fun acceptsOnlyExpectedPackageAndSingleMatchingCertificate() {
        val cert = byteArrayOf(1, 2, 3)
        val digest = MessageDigest.getInstance("SHA-256").digest(cert)
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val pkg = "com.aistudio.fastcash.lkapp.staging"
        assertTrue(SigningGate.accepts(pkg, listOf(cert), digest))
        assertFalse(SigningGate.accepts("com.aistudio.fastcash.lkapp", listOf(cert), digest))
        assertFalse(SigningGate.accepts(pkg, emptyList(), digest))
        assertFalse(SigningGate.accepts(pkg, listOf(cert, cert), digest))
        assertFalse(SigningGate.accepts(pkg, listOf(byteArrayOf(9)), digest))
    }
}
