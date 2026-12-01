package com.example.fastcash.stagingauth

import java.security.MessageDigest

internal object SigningGate {
    fun accepts(packageName: String, signatures: List<ByteArray>, expectedSha256: String): Boolean {
        if (packageName != "com.aistudio.fastcash.lkapp.staging" || signatures.size != 1) return false
        val digest = MessageDigest.getInstance("SHA-256").digest(signatures.single())
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
        return digest == expectedSha256
    }
}
