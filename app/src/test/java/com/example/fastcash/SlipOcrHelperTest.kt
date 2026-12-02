package com.example.fastcash

import com.example.fastcash.ui.components.SlipOcrHelper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SlipOcrHelperTest {

    @Test
    fun parsesPeoplesBankSlipWithLkrAmountAndRef() {
        val sampleText = """
            People's Bank Fund Transfer
            Beneficiary Account: 900000000000001
            Beneficiary Name: Test Beneficiary
            Transfer Amount: LKR 25,000.00
            Reference No: FT90000000002
            Date: 28/11/2026 05:15 PM
        """.trimIndent()

        val result = SlipOcrHelper.parseOcrText(
            rawText = sampleText,
            agentAccounts = SyntheticAgentAccounts.accounts,
            minAmount = 1000L,
            maxAmount = 500000L
        )

        assertEquals(25000L, result.detectedAmount)
        assertEquals("pb_walasmulla", result.detectedAccount?.id)
        assertEquals("Bank transfer", result.detectedMethod)
        assertEquals("FT90000000002", result.detectedReference)
    }

    @Test
    fun parsesIpayScreenshotIgnoringPhoneNumberAsAmount() {
        val sampleText = """
            iPay Payment Successful
            Paid To: 0000000003
            Amount: Rs. 5,000.00
            TRX ID: IPAY994812
        """.trimIndent()

        val result = SlipOcrHelper.parseOcrText(
            rawText = sampleText,
            agentAccounts = SyntheticAgentAccounts.accounts,
            minAmount = 1000L,
            maxAmount = 500000L
        )

        assertEquals(5000L, result.detectedAmount)
        assertEquals("ipay_1", result.detectedAccount?.id)
        assertEquals("iPay wallet", result.detectedMethod)
        assertEquals("IPAY994812", result.detectedReference)
    }

    @Test
    fun extractsIpayFundTransferSlipDetails() {
        val sample = """
            Transaction Summary
            Rs.450,000.00
            Transaction Date
            2023-11-08 07:51:36
            Transaction ID
            90000004
            Type
            Fund Transfer
            From
            Test Sender
            LOLC Finance PLC *******0001
            To
            Seylan Bank LTD
            000000000000005
            Recipient
            TEST RECIPIENT
            EXAMPLE
            Remarks
            test remark
            Status
            SUCCESS
            This transaction was performed using iPay
        """.trimIndent()

        val result = SlipOcrHelper.parseOcrText(sample, SyntheticAgentAccounts.accounts, 1000L, 500000L)
        assertEquals(450000L, result.detectedAmount)
        assertNull(result.detectedAccount)
        assertEquals("iPay Fund Transfer", result.detectedMethod)
        assertEquals("90000004", result.detectedReference)
        assertEquals("2023-11-08 07:51:36", result.transactionDate)
        assertEquals("Fund Transfer", result.transferType)
        assertEquals("Test Sender", result.sender)
        assertEquals("LOLC Finance PLC *******0001", result.senderAccount)
        assertEquals("Seylan Bank LTD", result.recipientBank)
        assertEquals("000000000000005", result.recipientAccount)
        assertEquals("TEST RECIPIENT EXAMPLE", result.recipientName)
        assertEquals("test remark", result.remarks)
        assertEquals("SUCCESS", result.paymentStatus)
    }

    @Test
    fun prioritizesBeneficiaryBankOverSenderBank() {
        val sampleText = """
            Sender A/C Details
            Account Number: **3487
            Sender's Name: TEST SENDER
            Sender's Bank: Bank of Ceylon
            Beneficiary A/C Details
            Account No: 999999999999999
            Beneficiary Name: Test Agent
            Beneficiary Bank: People's Bank
            Amount: LKR 37,000.00
        """.trimIndent()

        val result = SlipOcrHelper.parseOcrText(
            rawText = sampleText,
            agentAccounts = SyntheticAgentAccounts.accounts,
            minAmount = 1000L,
            maxAmount = 500000L
        )

        assertEquals(37000L, result.detectedAmount)
        assertEquals("pb_walasmulla", result.detectedAccount?.id)
    }

    @Test
    fun extractsSeparateDateAndTimeLinesAndSenderName() {
        val sampleText = """
            Sender's Name: MS A M S DILEKA
            Sender's Bank: Bank of Ceylon
            Beneficiary Bank: People's Bank
            Date: 02/12/2026
            Time: 08:15 AM
            Amount: LKR 15,000.00
        """.trimIndent()

        val result = SlipOcrHelper.parseOcrText(
            rawText = sampleText,
            agentAccounts = SyntheticAgentAccounts.accounts,
            minAmount = 1000L,
            maxAmount = 500000L
        )

        assertEquals("02/12/2026 08:15 AM", result.transactionDate)
        assertEquals("MS A M S DILEKA", result.sender)
        assertEquals("Bank of Ceylon", result.senderBank)
        assertEquals("pb_walasmulla", result.detectedAccount?.id)
    }

    @Test
    fun extractsUnlabeledDotAndMonthNameDateTimeFormats() {
        val dotSlip = """
            Bank of Ceylon CDM
            02.12.2026 14:30
            Amount: LKR 12,000.00
        """.trimIndent()
        val dotResult = SlipOcrHelper.parseOcrText(dotSlip, SyntheticAgentAccounts.accounts, 1000L, 500000L)
        assertEquals("02.12.2026 14:30", dotResult.transactionDate)

        val monthSlip = """
            Transfer Receipt
            Dec 02, 2026 08:15 AM
            Amount: LKR 20,000.00
        """.trimIndent()
        val monthResult = SlipOcrHelper.parseOcrText(monthSlip, SyntheticAgentAccounts.accounts, 1000L, 500000L)
        assertEquals("Dec 02, 2026 08:15 AM", monthResult.transactionDate)
    }

    @Test
    fun ignoresOutOfRangeAmountsAndEmptyText() {
        val result = SlipOcrHelper.parseOcrText(
            rawText = "Unclear photo\nBalance LKR 250.00",
            agentAccounts = SyntheticAgentAccounts.accounts,
            minAmount = 1000L,
            maxAmount = 500000L
        )

        assertNull(result.detectedAmount)
        assertNull(result.detectedAccount)
    }
}
