package com.example.fastcash

import com.example.fastcash.ui.components.WhatsAppHelper
import org.junit.Assert.assertEquals
import org.junit.Test

class WithdrawalHandoffTest {
    @Test fun withdrawalDraftContainsOnlyTheReference() {
        assertEquals(
            "Withdrawal reference: TXN-TEST_ONLY",
            WhatsAppHelper.buildWithdrawalMessage("TXN-TEST_ONLY")
        )
    }
}
