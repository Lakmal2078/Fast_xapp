package com.example.fastcash.stagingauth

import android.content.pm.PackageManager
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.view.Gravity
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

class LiveAuthActivity : ComponentActivity() {
    private var auth: FirebaseAuth? = null
    @Suppress("DEPRECATION")
    private fun signerMatches(): Boolean = runCatching {
        val info = packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        SigningGate.accepts(packageName, info.signingInfo?.apkContentsSigners.orEmpty().map { it.toByteArray() },
            BuildConfig.EXPECTED_SIGNER_SHA256)
    }.getOrDefault(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(40, 40, 40, 40)
        }
        fun label(res: Int) = TextView(this).apply { setText(res); textSize = 17f }
        layout.addView(label(R.string.heading).apply { textSize = 23f })
        layout.addView(label(R.string.warning))
        val status = label(R.string.blocked)
        layout.addView(status)
        val signIn = Button(this).apply { setText(R.string.sign_in); isEnabled = false }
        val signOut = Button(this).apply { setText(R.string.sign_out); isEnabled = false }
        layout.addView(signIn)
        layout.addView(signOut)
        setContentView(layout)
        if (!signerMatches()) return
        val firebase = runCatching {
            val name = "fastcash-staging-auth-only"
            val options = FirebaseOptions.Builder()
                .setProjectId(getString(R.string.staging_project_id))
                .setApplicationId(getString(R.string.staging_firebase_app_id))
                .setApiKey(getString(R.string.staging_firebase_api_key)).build()
            val app = FirebaseApp.getApps(this).singleOrNull { it.name == name }
                ?: FirebaseApp.initializeApp(this, options, name)
            check(app.options == options && app.options.projectId == "prime-rainfall-481300-s8")
            FirebaseAuth.getInstance(app).also { it.signOut() }
        }.getOrNull() ?: return
        auth = firebase
        val manager = CredentialManager.create(this)
        status.setText(R.string.ready)
        signIn.isEnabled = true
        signIn.setOnClickListener {
            signIn.isEnabled = false
            signOut.isEnabled = false
            status.setText(R.string.working)
            lifecycleScope.launch {
                try {
                    val request = GetCredentialRequest.Builder()
                        .addCredentialOption(GetSignInWithGoogleOption.Builder(
                            serverClientId = getString(R.string.staging_web_oauth_client_id)).build())
                        .build()
                    val credential = manager.getCredential(this@LiveAuthActivity, request).credential
                    check(credential is CustomCredential &&
                        credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL)
                    val token = GoogleIdTokenCredential.createFrom(credential.data).idToken
                    val result = firebase.signInWithCredential(GoogleAuthProvider.getCredential(token, null)).await()
                    check(result.user != null && firebase.app.options.projectId == "prime-rainfall-481300-s8")
                    status.setText(R.string.signed_in)
                    signOut.isEnabled = true
                } catch (e: CancellationException) {
                    firebase.signOut()
                    throw e
                } catch (_: Exception) {
                    firebase.signOut()
                    status.setText(R.string.failed)
                    signIn.isEnabled = true
                }
            }
        }
        signOut.setOnClickListener {
            signOut.isEnabled = false
            firebase.signOut()
            lifecycleScope.launch {
                try { manager.clearCredentialState(ClearCredentialStateRequest()) }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { /* Local Firebase sign-out already completed. */ }
                status.setText(R.string.signed_out)
                signIn.isEnabled = true
            }
        }
    }
    override fun onDestroy() {
        auth?.signOut()
        super.onDestroy()
    }
}
