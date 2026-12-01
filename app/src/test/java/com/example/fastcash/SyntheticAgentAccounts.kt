package com.example.fastcash

import com.example.fastcash.data.model.AgentDestinationAccount

/** Synthetic fixture values only; never load the bundled operational accounts in tests. */
internal object SyntheticAgentAccounts {
    val accounts = listOf(
        AgentDestinationAccount(id = "pb_walasmulla", bankName = "People's Bank",
            accountHolder = "Test Beneficiary", accountNumber = "900000000000001", method = "Bank transfer"),
        AgentDestinationAccount(id = "ipay_1", bankName = "iPay Wallet",
            accountHolder = "Test Wallet", accountNumber = "0000000003", method = "iPay wallet")
    )
}
