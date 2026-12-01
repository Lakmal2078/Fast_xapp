package com.example.fastcash

import com.example.fastcash.ui.components.SlipOcrHelper
import com.example.fastcash.ui.screens.adminCsvCell
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReviewRegressionTest {
    @Test fun csvEscaping() {
        assertEquals("\"a,b\"", adminCsvCell("a,b"))
        assertEquals("\"a\"\"b\"", adminCsvCell("a\"b"))
        for (value in listOf("=1+1", "+1", "-1", "@SUM(A1)", "\ttext", "  =1")) {
            assertTrue(adminCsvCell(value).startsWith("\"'"))
        }
        assertEquals("\"a b\"", adminCsvCell("a\nb"))
    }

    @Test fun extractsLabeledSlipFieldsWithoutInventingAReference() {
        val ocr = SlipOcrHelper.parseOcrText(
            "Amount: Rs. 5,000.00\nStatus: SUCCESS\nRemarks: test",
            SyntheticAgentAccounts.accounts,
            1000L,
            500000L
        )
        assertEquals(5000L, ocr.detectedAmount)
        assertEquals("SUCCESS", ocr.paymentStatus)
        assertEquals("test", ocr.remarks)
        assertNull(ocr.detectedReference)
    }

    @Test fun unlabeledSuccessIsNotStatus() {
        val ocr = SlipOcrHelper.parseOcrText("Payment successful", SyntheticAgentAccounts.accounts, 1000L, 500000L)
        assertNull(ocr.paymentStatus)
    }
}
