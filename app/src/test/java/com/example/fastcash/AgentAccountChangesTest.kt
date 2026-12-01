package com.example.fastcash
import com.example.fastcash.data.model.*
import org.junit.Assert.*
import org.junit.Test

class AgentAccountChangesTest {
    private fun account(id: String) = AgentDestinationAccount(id, "Synthetic Bank", "", "Synthetic Holder", "000000", "Bank transfer")
    @Test fun addPreservesExistingAccounts() {
        val a=account("a"); val b=account("b"); val c=account("c")
        assertEquals(listOf(a,b,c), AgentAccountChanges.apply(listOf(a,b),c,null,null))
    }
    @Test fun editRequiresUnchangedOriginal() {
        val a=account("a"); val b=account("b"); val updated=a.copy(bankName="Updated")
        assertEquals(listOf(updated,b),AgentAccountChanges.apply(listOf(a,b),updated,null,a))
        assertThrows(IllegalArgumentException::class.java) { AgentAccountChanges.apply(listOf(updated,b),a,null,a) }
    }
    @Test fun deleteRetainsOtherAccountsAndRejectsLast() {
        val a=account("a"); val b=account("b")
        assertEquals(listOf(b),AgentAccountChanges.apply(listOf(a,b),null,"a",a))
        assertThrows(IllegalArgumentException::class.java) { AgentAccountChanges.apply(listOf(a),null,"a",a) }
    }
    @Test fun rejectDuplicateAndOverLimit() {
        val a=account("a")
        val duplicate = assertThrows(IllegalArgumentException::class.java) {
            AgentAccountChanges.apply(listOf(a,a),a,null,a)
        }
        assertTrue(duplicate.message.orEmpty().contains("Duplicate destination IDs"))
        val overLimit = assertThrows(IllegalArgumentException::class.java) {
            AgentAccountChanges.apply((1..20).map { account("a"+it) },a,null,null)
        }
        assertTrue(overLimit.message.orEmpty().contains("Between 1 and 20"))
    }
}
