package com.example.fastcash.data.security

import android.content.Context
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.example.fastcash.BuildConfig

object BiometricGateHelper {

    private const val AUTHENTICATORS =
        BiometricManager.Authenticators.BIOMETRIC_STRONG or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL

    fun shouldRequirePrompt(isSyntheticStaging: Boolean, hasBiometricSupport: Boolean): Boolean =
        !isSyntheticStaging && hasBiometricSupport

    fun canAuthenticate(context: Context): Boolean {
        val manager = BiometricManager.from(context)
        return manager.canAuthenticate(AUTHENTICATORS) == BiometricManager.BIOMETRIC_SUCCESS
    }

    fun authenticateForWithdrawal(
        activity: FragmentActivity,
        language: String,
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ) {
        val hasSupport = canAuthenticate(activity)
        if (!shouldRequirePrompt(BuildConfig.SYNTHETIC_STAGING, hasSupport)) {
            onSuccess()
            return
        }

        val executor = ContextCompat.getMainExecutor(activity)
        val prompt = BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    onSuccess()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    val cancelled = errorCode == BiometricPrompt.ERROR_USER_CANCELED ||
                        errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
                        errorCode == BiometricPrompt.ERROR_CANCELED
                    if (cancelled) {
                        val msg = when (language) {
                            "si" -> "ජෛවමිතික තහවුරු කිරීම අවලංගු කරන ලදී."
                            "ta" -> "உயிரியல் அடையாள சரிபார்ப்பு ரத்து செய்யப்பட்டது."
                            else -> "Biometric confirmation cancelled."
                        }
                        onError(msg)
                    } else {
                        onError(errString.toString())
                    }
                }
            }
        )

        val title = when (language) {
            "si" -> "මුදල් ආපසු ගැනීම තහවුරු කරන්න"
            "ta" -> "பணம் எடுப்பதை உறுதிப்படுத்துக"
            else -> "Confirm Withdrawal"
        }
        val subtitle = when (language) {
            "si" -> "ඉල්ලීම යැවීමට ඔබේ අනන්‍යතාවය තහවුරු කරන්න"
            "ta" -> "கோரிக்கையை அனுப்ப உங்கள் அடையாளத்தை உறுதிப்படுத்தவும்"
            else -> "Verify your identity to submit this withdrawal"
        }

        val promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setAllowedAuthenticators(AUTHENTICATORS)
            .build()

        prompt.authenticate(promptInfo)
    }
}
