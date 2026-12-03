package com.example.fastcash

import android.content.SharedPreferences
import com.example.fastcash.data.repository.TransactionTemplateStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TransactionTemplateStoreTest {

    private class InMemorySharedPreferences : SharedPreferences {
        private val data = mutableMapOf<String, Any?>()
        override fun getAll(): MutableMap<String, *> = data.toMutableMap()
        override fun getString(key: String?, defValue: String?): String? = data[key] as? String ?: defValue
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? = defValues
        override fun getInt(key: String?, defValue: Int): Int = data[key] as? Int ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = data[key] as? Long ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = data[key] as? Float ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = data[key] as? Boolean ?: defValue
        override fun contains(key: String?): Boolean = data.containsKey(key)
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            private val pending = mutableMapOf<String, Any?>()
            private var clearAll = false
            override fun putString(key: String?, value: String?) = apply { if (key != null) pending[key] = value }
            override fun putStringSet(key: String?, values: MutableSet<String>?) = apply { if (key != null) pending[key] = values }
            override fun putInt(key: String?, value: Int) = apply { if (key != null) pending[key] = value }
            override fun putLong(key: String?, value: Long) = apply { if (key != null) pending[key] = value }
            override fun putFloat(key: String?, value: Float) = apply { if (key != null) pending[key] = value }
            override fun putBoolean(key: String?, value: Boolean) = apply { if (key != null) pending[key] = value }
            override fun remove(key: String?) = apply { if (key != null) pending[key] = null }
            override fun clear() = apply { clearAll = true }
            override fun commit(): Boolean { apply(); return true }
            override fun apply() {
                if (clearAll) data.clear()
                pending.forEach { (k, v) -> if (v == null) data.remove(k) else data[k] = v }
            }
        }
    }

    @Test
    fun savesUpToFiveDeduplicatesAndDeletes() {
        val prefs = InMemorySharedPreferences()
        val store = TransactionTemplateStore(prefs)

        for (i in 1..6) {
            store.saveTemplate("user1", "DEPOSIT", "1000$i", i * 1000L, "Bank transfer")
        }
        val loaded = store.loadTemplates("user1")
        assertEquals(5, loaded.size)
        assertEquals("10006", loaded.first().playerId)

        // Duplicate moves to front without increasing count
        store.saveTemplate("user1", "deposit", "10002", 2000L, "bank transfer")
        val afterDup = store.loadTemplates("user1")
        assertEquals(5, afterDup.size)
        assertEquals("10002", afterDup.first().playerId)

        // Delete by id
        val removedId = afterDup.first().id
        val afterDelete = store.deleteTemplate("user1", removedId)
        assertEquals(4, afterDelete.size)
        assertTrue(afterDelete.none { it.id == removedId })
    }

    @Test
    fun corruptedJsonReturnsEmptyListSafely() {
        val prefs = InMemorySharedPreferences()
        prefs.edit().putString("templates_user1", "{not valid json!!!").commit()
        val store = TransactionTemplateStore(prefs)
        assertTrue(store.loadTemplates("user1").isEmpty())
    }
}
