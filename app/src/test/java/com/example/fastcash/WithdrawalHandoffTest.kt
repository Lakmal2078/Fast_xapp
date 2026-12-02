package com.example.fastcash

import com.example.fastcash.ui.components.DepositWhatsAppDetails
import com.example.fastcash.ui.components.WhatsAppHelper
import com.example.fastcash.ui.components.WithdrawalWhatsAppDetails
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WithdrawalHandoffTest {
    @Test fun withdrawalDraftContainsOnlyTheReference() {
        assertEquals(
            "Withdrawal reference: TXN-TEST_ONLY",
            WhatsAppHelper.buildWithdrawalMessage("TXN-TEST_ONLY")
        )
    }

    @Test fun withdrawalMessageIncludesRequiredDetails() {
        val message = WhatsAppHelper.buildWithdrawalMessage(
            WithdrawalWhatsAppDetails(
                reference = "TXN-W123",
                amount = 25000L,
                playerId = "1071114543",
                securityCode = "SEC99",
                bank = "Sampath Bank",
                accountNumber = "105456146706",
                accountName = "Test User",
                contactNumber = "0765865387"
            )
        )
        assertTrue(message.contains("`TXN-W123`"))
        assertTrue(message.contains("`1071114543`"))
        assertTrue(message.contains("`25000` (LKR 25,000)"))
        assertTrue(message.contains("`SEC99`"))
        assertTrue(message.contains("Sampath Bank"))
        assertTrue(message.contains("`105456146706`"))
        assertTrue(message.contains("`Test User`"))
        assertTrue(message.contains("`0765865387`"))
    }

    @Test fun depositMessageIncludesRequiredDetails() {
        val message = WhatsAppHelper.buildDepositMessage(
            DepositWhatsAppDetails(
                reference = "TXN-D456",
                amount = 450000L,
                playerId = "1071114543",
                paymentMethod = "iPay Fund Transfer",
                agentAccountLabel = "People's Bank (Walasmulla Branch) · VGS Lakmal",
                agentAccountNumber = "120200380030196",
                receiptRef = "36538851",
                senderName = "Mahesh Niranjan",
                slipDateTime = "2023-11-08 07:51:36"
            )
        )
        assertTrue(message.contains("`TXN-D456`"))
        assertTrue(message.contains("`1071114543`"))
        assertTrue(message.contains("`450000` (LKR 450,000)"))
        assertTrue(message.contains("`2023-11-08 07:51:36`"))
        assertTrue(message.contains("iPay Fund Transfer"))
        assertTrue(message.contains("`120200380030196`"))
        assertTrue(message.contains("`36538851`"))
        assertTrue(message.contains("Mahesh Niranjan"))
    }

    @Test fun depositMessageOmitsSlipDateTimeWhenUnavailable() {
        val message = WhatsAppHelper.buildDepositMessage(
            DepositWhatsAppDetails(
                reference = "TXN-D789",
                amount = 10000L,
                playerId = "1071114543",
                paymentMethod = "Bank transfer",
                agentAccountLabel = "Sampath Bank",
                agentAccountNumber = "105456146706",
                slipDateTime = null
            )
        )
        assertTrue(!message.contains("Slip Date/Time"))
    }

    @Test fun directChatUrlEncodesFormattedTemplateAndSlipDateTime() {
        val message = WhatsAppHelper.buildDepositMessage(
            DepositWhatsAppDetails(
                reference = "TXN-D456",
                amount = 25000L,
                playerId = "1071114543",
                paymentMethod = "Bank transfer",
                agentAccountLabel = "People's Bank",
                agentAccountNumber = "120200380030196",
                slipDateTime = "02/12/2026 08:15 AM"
            )
        )
        val url = WhatsAppHelper.buildDirectChatUrl("0765865387", message)
        assertTrue(url != null && url.startsWith("https://wa.me/94765865387?text="))
        assertTrue(url!!.contains("TXN-D456"))
        assertTrue(url.contains("02%2F12%2F2026%2008%3A15%20AM"))
    }

    @Test fun normalizesSriLankanWhatsappNumbers() {
        assertEquals("94765865387", WhatsAppHelper.normalizeWhatsAppNumber("+94 76-586 5387"))
        assertEquals("94765865387", WhatsAppHelper.normalizeWhatsAppNumber("0765865387"))
    }
}
