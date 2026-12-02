package com.example.fastcash

import android.content.ActivityNotFoundException
import android.content.ContextWrapper
import android.content.Intent
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.viewModelFactory
import com.example.fastcash.data.repository.FirestoreFastCashRepository
import com.example.fastcash.ui.screens.DepositScreen
import com.example.fastcash.ui.screens.WithdrawScreen
import com.example.fastcash.ui.theme.FastCashTheme
import com.example.fastcash.ui.viewmodel.FastCashViewModel
import com.google.android.gms.tasks.Tasks
import com.google.firebase.firestore.FirebaseFirestore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import java.util.concurrent.TimeUnit

class TransactionHandoffDeviceTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val launches = mutableListOf<Intent>()
    private var availablePackage: String? = null
    private lateinit var firestore: FirebaseFirestore

    @Before fun disableNetwork() {
        firestore = FirebaseFirestore.getInstance()
        Tasks.await(firestore.disableNetwork(), 15, TimeUnit.SECONDS)
    }

    @Test fun withdrawalSharesOnlyTheReferenceAfterATap() {
        availablePackage = "com.whatsapp.w4b"
        showSuccess(withdrawal = true)
        ui.onNodeWithTag("withdraw_done_btn").assertIsDisplayed()
        ui.runOnIdle { assertTrue(launches.isEmpty()) }

        ui.onNodeWithTag("withdraw_whatsapp_btn").performClick()

        ui.runOnIdle {
            assertEquals(listOf("com.whatsapp", "com.whatsapp.w4b"), launches.map { it.`package` })
            val intent = launches.last()
            assertEquals(Intent.ACTION_VIEW, intent.action)
            assertEquals("whatsapp", intent.data?.scheme)
            assertEquals("send", intent.data?.host)
            assertEquals(setOf("phone", "text"), intent.data?.queryParameterNames)
            assertEquals("Withdrawal reference: TXN-DEVICE-TEST", intent.data?.getQueryParameter("text"))
            assertNull(intent.clipData)
            assertNull(intent.extras)
        }
    }

    @Test fun withdrawalRemainsTrackableWhenWhatsAppCannotOpen() {
        showSuccess(withdrawal = true)
        ui.onNodeWithTag("withdraw_whatsapp_btn").performClick()
        ui.onNodeWithText("WhatsApp could not open.", substring = true).assertExists()
        ui.onNodeWithTag("withdraw_done_btn").assertIsDisplayed()
        ui.runOnIdle {
            assertEquals(listOf("com.whatsapp", "com.whatsapp.w4b"), launches.map { it.`package` })
        }
    }

    @Test fun depositConfirmationDoesNotShareAReceipt() {
        showSuccess(withdrawal = false)
        ui.onNodeWithText("Your receipt was saved with your request.", substring = true).assertExists()
        ui.onNodeWithTag("deposit_whatsapp_btn").assertDoesNotExist()
        ui.onNodeWithTag("deposit_done_btn").assertIsDisplayed()
        ui.runOnIdle { assertTrue(launches.isEmpty()) }
    }

    private fun showSuccess(withdrawal: Boolean) {
        ui.runOnUiThread {
            ui.activity.setContent {
                val base = LocalContext.current
                val context = remember(base) {
                    object : ContextWrapper(base) {
                        override fun startActivity(intent: Intent) {
                            launches += intent
                            if (intent.`package` != availablePackage) throw ActivityNotFoundException()
                        }
                    }
                }
                val viewModel: FastCashViewModel = viewModel(
                    key = "device-handoff-test",
                    factory = viewModelFactory {
                        initializer {
                            FastCashViewModel(
                                repository = FirestoreFastCashRepository(firestore, base),
                                currentUserId = "synthetic-device-test",
                                currentUserName = null,
                                isEmailVerified = false
                            ).also {
                                it.setLanguage("en")
                                if (withdrawal) it.withdrawSuccessRef.value = "TXN-DEVICE-TEST"
                                else it.depositSuccessRef.value = "TXN-DEVICE-TEST"
                            }
                        }
                    }
                )
                CompositionLocalProvider(LocalContext provides context) {
                    FastCashTheme {
                        if (withdrawal) WithdrawScreen(viewModel) else DepositScreen(viewModel)
                    }
                }
            }
        }
    }
}
