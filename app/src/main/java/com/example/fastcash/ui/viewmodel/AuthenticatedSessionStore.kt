package com.example.fastcash.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner

/** Retain the active session across rotation, but never retain a signed-out user's ViewModels. */
internal class AuthenticatedSessionStore : ViewModel(), ViewModelStoreOwner {
    private var currentUid: String? = null
    private var store = ViewModelStore()
    override val viewModelStore: ViewModelStore get() = store

    fun switchUser(uid: String?) {
        if (uid == currentUid) return
        store.clear()
        store = ViewModelStore()
        currentUid = uid
    }

    override fun onCleared() {
        store.clear()
        super.onCleared()
    }
}
