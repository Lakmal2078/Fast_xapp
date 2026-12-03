package com.example.fastcash

import com.example.fastcash.data.security.BiometricGateHelper
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BiometricGatePolicyTest {

    @Test
    fun skipsPromptInSyntheticStagingOrWithoutHardwareSupport() {
        assertFalse(BiometricGateHelper.shouldRequirePrompt(isSyntheticStaging = true, hasBiometricSupport = true))
        assertFalse(BiometricGateHelper.shouldRequirePrompt(isSyntheticStaging = true, hasBiometricSupport = false))
        assertFalse(BiometricGateHelper.shouldRequirePrompt(isSyntheticStaging = false, hasBiometricSupport = false))
    }

    @Test
    fun requiresPromptWhenNotStagingAndBiometricSupported() {
        assertTrue(BiometricGateHelper.shouldRequirePrompt(isSyntheticStaging = false, hasBiometricSupport = true))
    }
}
