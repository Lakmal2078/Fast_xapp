package com.example.fastcash

import com.example.fastcash.data.security.*
import org.junit.Assert.*
import org.junit.Test

class WithdrawalFailureTest {
    @Test fun missingKeyHasSpecificSafeMessage() {
        val e = WithdrawalFailure(WithdrawalFailureKind.ENCRYPTION_UNAVAILABLE)
        assertEquals("Secure withdrawal service is not configured. Contact support.", WithdrawalFailureMessage.text(e, false))
        assertNotEquals(WithdrawalFailureMessage.text(e, false), WithdrawalFailureMessage.text(e, true))
    }
    @Test fun pendingRequestRetainsOriginalDetails() {
        assertTrue(WithdrawalFailureMessage.text(WithdrawalFailure(WithdrawalFailureKind.PENDING_REQUEST), false).contains("same details"))
    }
    @Test fun unknownErrorDoesNotLeakExceptionText() {
        val text = WithdrawalFailureMessage.text(IllegalStateException("SYNTHETIC_PRIVATE_VALUE"), false)
        assertFalse(text.contains("SYNTHETIC_PRIVATE_VALUE"))
    }
    @Test fun permissionAndNetworkAreDistinguished() {
        assertEquals(WithdrawalFailureKind.PERMISSION, WithdrawalFailureMessage.classifyCode("PERMISSION_DENIED"))
        assertEquals(WithdrawalFailureKind.NETWORK, WithdrawalFailureMessage.classifyCode("UNAVAILABLE"))
    }
}
