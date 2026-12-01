package com.example.fastcash

import androidx.lifecycle.ViewModel
import com.example.fastcash.ui.viewmodel.AuthenticatedSessionStore
import org.junit.Assert.*
import org.junit.Test

class AuthenticatedSessionStoreTest {
    private class Probe : ViewModel() {
        var cleared = false
        override fun onCleared() { cleared = true }
    }

    @Test fun sameUidRetainsSessionButSignOutClearsIt() {
        val sessions = AuthenticatedSessionStore()
        sessions.switchUser("TEST_USER_A")
        val probe = Probe()
        sessions.viewModelStore.put("probe", probe)
        sessions.switchUser("TEST_USER_A")
        assertSame(probe, sessions.viewModelStore["probe"])
        assertFalse(probe.cleared)
        sessions.switchUser(null)
        assertTrue(probe.cleared)
        sessions.switchUser("TEST_USER_A")
        assertNull(sessions.viewModelStore["probe"])
    }

    @Test fun switchingAccountsDisposesOldSession() {
        val sessions = AuthenticatedSessionStore()
        sessions.switchUser("TEST_USER_A")
        val probe = Probe()
        sessions.viewModelStore.put("probe", probe)
        sessions.switchUser("TEST_USER_B")
        assertTrue(probe.cleared)
        assertNull(sessions.viewModelStore["probe"])
    }
}
