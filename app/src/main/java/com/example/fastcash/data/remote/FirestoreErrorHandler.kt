package com.example.fastcash.data.remote

import android.util.Log
import com.google.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

enum class OperationType(val value: String) {
    CREATE("create"),
    UPDATE("update"),
    DELETE("delete"),
    LIST("list"),
    GET("get"),
    WRITE("write"),
}

fun handleFirestoreError(
    exception: Throwable,
    operationType: OperationType,
    path: String?
): String {
    val causes = generateSequence(exception) { it.cause }
    val rootError = causes.firstOrNull { it is FirebaseFirestoreException }
        ?: causes.firstOrNull { it !is CancellationException }
        ?: exception

    // Do not log exception text, document IDs, user identity or transaction fields.
    val errorInfoJson = JSONObject().apply {
        put("errorCode", (rootError as? FirebaseFirestoreException)?.code?.name ?: "UNKNOWN")
        put("operationType", operationType.value)
        put("collection", path?.substringBefore('/')?.takeIf {
            it in setOf("transactions", "users", "app_config", "admins")
        } ?: "unknown")
    }

    val jsonString = errorInfoJson.toString()
    Log.e("FirestoreError", "Firestore Error: $jsonString")
    return jsonString
}
