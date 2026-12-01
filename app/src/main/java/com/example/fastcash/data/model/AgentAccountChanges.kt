package com.example.fastcash.data.model

internal object AgentAccountChanges {
    fun apply(current: List<AgentDestinationAccount>, account: AgentDestinationAccount?, removeId: String?, expected: AgentDestinationAccount?): List<AgentDestinationAccount> {
        require(current.map { it.id }.distinct().size == current.size) { "Duplicate destination IDs. Contact support." }
        val id = account?.id ?: requireNotNull(removeId)
        val actual = current.firstOrNull { it.id == id }
        require(actual == expected) { "Account changed on another device. Reopen and retry." }
        val next = if (account == null) current.filterNot { it.id == id } else {
            require(account.id.matches(Regex("[A-Za-z0-9_-]{1,64}")) &&
                account.bankName.length in 1..100 && account.accountHolder.length in 1..120 &&
                account.accountNumber.length in 1..64 && account.branch.length <= 100 &&
                account.method in setOf("Bank transfer", "iPay wallet")) { "Invalid bank account details." }
            if (actual == null) current + account else current.map { if (it.id == id) account else it }
        }
        require(next.size in 1..20) { "Between 1 and 20 destination accounts are required." }
        return next
    }
}
