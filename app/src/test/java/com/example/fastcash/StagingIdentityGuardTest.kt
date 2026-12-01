package com.example.fastcash

import com.example.fastcash.data.security.StagingIdentityGuard
import org.junit.Assert.assertTrue
import org.junit.Test

class StagingIdentityGuardTest {
    private fun validConfig() = StagingIdentityGuard.RuntimeConfig(
        buildType = "stagingTransaction",
        applicationId = "com.aistudio.fastcash.lkapp.staging.tx",
        syntheticStaging = false,
        withdrawalEncryptionEnabled = true,
        receiptStorageMode = "object_storage",
        backendBaseUrl = "https://fastcash-android-staging.example.invalid/",
        privateReceiptBaseUrl = "https://fastcash-android-staging-receipts.example.invalid/",
        firebaseProjectId = "prime-rainfall-481300-s8",
        firestoreDatabaseId = "(default)"
    )

    @Test
    fun `valid stagingTransaction config passes`() {
        assertTrue(StagingIdentityGuard.validate(validConfig()).isSuccess)
    }

    @Test
    fun `rejects production applicationId fallback`() {
        val bad = validConfig().copy(applicationId = "com.aistudio.fastcash.lkapp")
        assertTrue(StagingIdentityGuard.validate(bad).isFailure)
    }

    @Test
    fun `rejects production backend URL`() {
        val bad = validConfig().copy(backendBaseUrl = "https://fastcash-backend.lakmal-gamage.workers.dev/")
        assertTrue(StagingIdentityGuard.validate(bad).isFailure)
    }

    @Test
    fun `rejects public staging and preview Worker origins`() {
        for (url in listOf(
            "https://fastcash-android-staging.lakmal-gamage.workers.dev/",
            "https://preview-fastcash.example.WORKERS.DEV:443/",
            "https://preview-fastcash.example.workers.dev./",
            "http://staging.example.invalid/",
            "https://staging.example.invalid/path/"
        )) {
            assertTrue(StagingIdentityGuard.validate(validConfig().copy(backendBaseUrl = url)).isFailure)
            assertTrue(StagingIdentityGuard.validate(validConfig().copy(privateReceiptBaseUrl = url)).isFailure)
        }
    }

    @Test
    fun `rejects disabled withdrawal encryption or firestore_base64 receipt mode`() {
        assertTrue(StagingIdentityGuard.validate(validConfig().copy(withdrawalEncryptionEnabled = false)).isFailure)
        assertTrue(StagingIdentityGuard.validate(validConfig().copy(receiptStorageMode = "firestore_base64")).isFailure)
    }
}
