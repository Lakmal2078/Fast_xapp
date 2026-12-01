package com.example.fastcash.data.security

import com.google.firebase.firestore.FirebaseFirestoreException

internal enum class WithdrawalFailureKind {
    ENCRYPTION_UNAVAILABLE, PENDING_REQUEST, PERMISSION, NETWORK, SIGN_IN, INVALID_INPUT, UNKNOWN
}

internal class WithdrawalFailure(val kind: WithdrawalFailureKind) : IllegalStateException(kind.name)

internal object WithdrawalFailureMessage {
    fun classify(error: Throwable): WithdrawalFailureKind {
        for (cause in generateSequence(error) { it.cause }) {
            if (cause is WithdrawalFailure) return cause.kind
            if (cause is FirebaseFirestoreException) return classifyCode(cause.code.name)
        }
        return if (error is IllegalArgumentException) WithdrawalFailureKind.INVALID_INPUT
            else WithdrawalFailureKind.UNKNOWN
    }

    internal fun classifyCode(code: String): WithdrawalFailureKind = when (code) {
        "PERMISSION_DENIED" -> WithdrawalFailureKind.PERMISSION
        "UNAUTHENTICATED" -> WithdrawalFailureKind.SIGN_IN
        "UNAVAILABLE", "DEADLINE_EXCEEDED", "RESOURCE_EXHAUSTED", "ABORTED" -> WithdrawalFailureKind.NETWORK
        "INVALID_ARGUMENT" -> WithdrawalFailureKind.INVALID_INPUT
        else -> WithdrawalFailureKind.UNKNOWN
    }

    fun text(error: Throwable, sinhala: Boolean): String = when (classify(error)) {
        WithdrawalFailureKind.ENCRYPTION_UNAVAILABLE -> if (sinhala)
            "ආරක්ෂිත මුදල් ලබාගැනීමේ සේවාව තවම සූදානම් නැත. සහාය අමතන්න."
            else "Secure withdrawal service is not configured. Contact support."
        WithdrawalFailureKind.PENDING_REQUEST -> if (sinhala)
            "පෙර ඉල්ලීම තහවුරු වී නැත. එම විස්තරම නැවත භාවිත කරන්න හෝ සහාය අමතන්න."
            else "Previous request is unresolved. Retry the same details or contact support."
        WithdrawalFailureKind.PERMISSION -> if (sinhala)
            "ඉල්ලීම සඳහා අවසර නොලැබුණි. සහාය අමතන්න."
            else "Withdrawal request not authorized. Contact support."
        WithdrawalFailureKind.NETWORK -> if (sinhala)
            "සම්බන්ධතාව තහවුරු කළ නොහැක. එම විස්තරම භාවිත කර නැවත උත්සාහ කරන්න."
            else "Connection unavailable. Retry using the same request details."
        WithdrawalFailureKind.SIGN_IN -> if (sinhala)
            "නැවත Google ගිණුමෙන් පිවිසෙන්න." else "Please sign in again."
        WithdrawalFailureKind.INVALID_INPUT -> if (sinhala)
            "මුදල සහ ගිණුම් විස්තර පරීක්ෂා කරන්න." else "Check the amount and account details."
        WithdrawalFailureKind.UNKNOWN -> if (sinhala)
            "ඉල්ලීම තහවුරු කළ නොහැක. එම විස්තරම භාවිත කරන්න හෝ සහාය අමතන්න."
            else "Could not confirm the request. Retry the same details or contact support."
    }
}
