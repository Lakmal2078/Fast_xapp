package com.example.fastcash

import com.example.fastcash.data.model.AgentStatusEstimator
import com.example.fastcash.ui.viewmodel.localizedContentFor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalizationCompletenessTest {

    @Test
    fun localizedContentSupportsSinhalaEnglishAndTamilWithoutBlankFields() {
        for (lang in listOf("si", "en", "ta")) {
            val content = localizedContentFor(lang)
            assertTrue("$lang heroKicker blank", content.heroKicker.isNotBlank())
            assertTrue("$lang heroTitle blank", content.heroTitle.isNotBlank())
            assertTrue("$lang heroText blank", content.heroText.isNotBlank())
            assertTrue("$lang deposit blank", content.deposit.isNotBlank())
            assertTrue("$lang withdraw blank", content.withdraw.isNotBlank())
            assertTrue("$lang track blank", content.track.isNotBlank())
            assertTrue("$lang live blank", content.live.isNotBlank())
            assertTrue("$lang secure blank", content.secure.isNotBlank())
            assertEquals("$lang steps count", 3, content.steps.size)
            assertTrue("$lang support blank", content.support.isNotBlank())
            assertTrue("$lang responsible blank", content.responsible.isNotBlank())
        }

        val si = localizedContentFor("si")
        val ta = localizedContentFor("ta")
        val en = localizedContentFor("en")
        assertTrue(si.heroTitle != en.heroTitle)
        assertTrue(ta.heroTitle != en.heroTitle)
        assertTrue(ta.heroTitle != si.heroTitle)

        val taAgent = AgentStatusEstimator.compute(emptyList(), "ta")
        assertTrue(taAgent.statusText.isNotBlank())
        assertTrue(taAgent.etaText.isNotBlank())
    }
}
