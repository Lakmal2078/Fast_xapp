package com.example.fastcash.ui.viewmodel

import android.util.Log
import com.example.fastcash.BuildConfig
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.fastcash.data.model.AdminReviewPolicy
import com.example.fastcash.data.model.AdminQueueKind
import com.example.fastcash.data.model.AdminQueuePage
import com.example.fastcash.data.model.AgentDestinationAccount
import com.example.fastcash.data.model.AgentStatusEstimator
import com.example.fastcash.data.model.AgentStatusSnapshot
import com.example.fastcash.data.model.DefaultAgentAccounts
import com.example.fastcash.data.model.FirestoreAppConfig
import com.example.fastcash.data.model.PaymentConfigSnapshot
import com.example.fastcash.data.model.PaymentDetailsUnconfirmedException
import com.example.fastcash.data.model.paymentDetailsUnconfirmedMessage
import com.example.fastcash.data.model.sharePaymentAccounts
import com.example.fastcash.data.model.FirestoreNotification
import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.data.model.FirestoreUserProfile
import com.example.fastcash.data.model.SavedBankPreset
import com.example.fastcash.data.model.TransactionEntity
import com.example.fastcash.data.model.TransactionHistoryEntity
import com.example.fastcash.data.model.TransactionHistoryPage
import com.example.fastcash.data.model.TransactionStatus
import com.example.fastcash.data.model.TransactionType
import com.example.fastcash.data.remote.AgentStatusDto
import com.example.fastcash.data.remote.FcmTokenRequest
import com.example.fastcash.data.remote.NetworkClient
import com.example.fastcash.data.repository.FirestoreFastCashRepository
import com.example.fastcash.data.repository.TransactionHistoryRepository
import com.example.fastcash.data.repository.TransactionTemplate
import com.example.fastcash.data.repository.TransactionTemplateStore
import com.example.fastcash.data.security.WithdrawalFailureMessage
import com.example.fastcash.ui.components.DepositWhatsAppDetails
import com.example.fastcash.ui.components.DuplicateReceiptChecker
import com.example.fastcash.ui.components.ProcessedSlip
import com.example.fastcash.ui.components.SlipOcrResult
import com.example.fastcash.ui.components.TransactionHistoryFilter
import com.example.fastcash.ui.components.WithdrawalWhatsAppDetails
import com.google.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

enum class ScreenDestination {
    HOME,
    DEPOSIT,
    WITHDRAW,
    TRACK,
    ADMIN,
    SUPPORT
}

data class LocalizedContent(
    val heroKicker: String,
    val heroTitle: String,
    val heroText: String,
    val deposit: String,
    val withdraw: String,
    val track: String,
    val live: String,
    val secure: String,
    val steps: List<String>,
    val support: String,
    val responsible: String
)

fun localizedContentFor(lang: String): LocalizedContent = when (lang) {
    "si" -> LocalizedContent(
        heroKicker = "නිල නියෝජිත මෙහෙයුම් // ශ්‍රී ලංකාව",
        heroTitle = "විශ්වාසය වගේ වේගයෙන් මුදල් ගමන් කරයි.",
        heroText = "ඔබගේ 1xBet wallet එක සහ Fast Cash නියෝජිතයන් අතර පැහැදිලි, track කළ හැකි මාර්ගයක්. ඉල්ලීම යෙදුමෙන් යවා එහි තත්ත්වය බලන්න.",
        deposit = "Deposit ආරම්භ කරන්න",
        withdraw = "Withdrawal ඉල්ලන්න",
        track = "Request track කරන්න",
        live = "නියෝජිතයන් online",
        secure = "ආරක්ෂාව මුලින්",
        steps = listOf("ගිණුම තෝරා මුදල් දමන්න", "ඉල්ලීම යෙදුමෙන් යවන්න", "MobCash තහවුරු කිරීම බලන්න"),
        support = "මිනිස් සහායක් අවශ්‍යද? සේවා වේලාවන්හි WhatsApp සහාය ඇත.",
        responsible = "වයස 18+ සඳහා පමණි. සූදුව විනෝදාස්වාදයක් පමණක් විය යුතුය. ණයට ගත් මුදල් භාවිතා නොකරන්න."
    )
    "ta" -> LocalizedContent(
        heroKicker = "அதிகாரப்பூர்வ முகவர் சேவை // இலங்கை",
        heroTitle = "நம்பிக்கையின் வேகத்தில் பணம் நகரும்.",
        heroText = "உங்கள் 1xBet wallet மற்றும் Fast Cash முகவர்களுக்கு இடையில் தெளிவான, track செய்யக்கூடிய பாலம்.",
        deposit = "Deposit தொடங்கு",
        withdraw = "Withdrawal கேள்",
        track = "Request track செய்",
        live = "முகவர்கள் online",
        secure = "பாதுகாப்பு முதலில்",
        steps = listOf("கணக்கை தேர்ந்தெடுத்து அனுப்பு", "செயலியில் கோரிக்கையைச் சமர்ப்பி", "MobCash நிலையைப் பார்"),
        support = "மனித உதவி வேண்டுமா? சேவை நேரத்தில் WhatsApp உதவி உள்ளது.",
        responsible = "18+ மட்டும். சூதாட்டம் பொழுதுபோக்காக இருக்க வேண்டும். கடன் பணத்தை பயன்படுத்த வேண்டாம்."
    )
    else -> LocalizedContent(
        heroKicker = "OFFICIAL AGENT OPERATIONS // SRI LANKA",
        heroTitle = "Your money moves at the speed of trust.",
        heroText = "A clear, trackable bridge between your 1xBet wallet and Fast Cash agents. Copy bank details, submit your request in the app, and receive MobCash confirmations.",
        deposit = "Start a deposit",
        withdraw = "Request withdrawal",
        track = "Track request",
        live = "AGENTS ONLINE",
        secure = "Protected by design",
        steps = listOf("Copy bank or iPay details", "Submit in the app", "Get live MobCash app alert"),
        support = "Need a human? WhatsApp support is available during service hours.",
        responsible = "18+ only. Gambling should be entertainment. Never use borrowed money, and stop if it stops being fun."
    )
}

@OptIn(ExperimentalCoroutinesApi::class)
class FastCashViewModel(
    private val repository: FirestoreFastCashRepository,
    val currentUserId: String,
    val currentUserName: String?,
    private val isEmailVerified: Boolean,
    private val historyRepository: TransactionHistoryRepository? = null,
    private val templateStore: TransactionTemplateStore? = null
) : ViewModel() {

    val syncError = MutableStateFlow<String?>(null)

    // Navigation & Global UI State
    val currentScreen = MutableStateFlow(ScreenDestination.HOME)
    val selectedLanguage = MutableStateFlow("si")
    val isNotificationsSheetOpen = MutableStateFlow(false)
    val isAdmin = MutableStateFlow(false)
    val isAdminMode = MutableStateFlow(false)

    val adminConfigSaving = MutableStateFlow(false)
    val adminConfigError = MutableStateFlow<String?>(null)

    // Firestore App Config
    val paymentConfig: StateFlow<PaymentConfigSnapshot> = repository.observeAppConfig()
        .catch { error ->
            val firestoreError = unwrapFirestoreError(error)
            if (firestoreError == null && error is CancellationException) throw error
            Log.w(TAG, "Error observing app config")
            adminConfigError.value = configError(error)
            emit(PaymentConfigSnapshot())
        }
        // Keep metadata current for action-time checks even when no payment screen is collecting.
        .stateIn(viewModelScope, SharingStarted.Eagerly, PaymentConfigSnapshot())

    val appConfig: StateFlow<FirestoreAppConfig> = paymentConfig
        .map { it.config }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), FirestoreAppConfig())

    // Payment destinations are explicit server data, never built-in defaults.
    val agentAccounts: StateFlow<List<AgentDestinationAccount>> =
        paymentConfig.sharePaymentAccounts(viewModelScope, STOP_TIMEOUT_MILLIS)
    val selectedAgentAccount = MutableStateFlow<AgentDestinationAccount?>(null)

    // Staging-only growing realtime windows. Never imply loaded rows are a complete history.
    val playerWindowSize = MutableStateFlow(50L)
    val adminWindowSize = MutableStateFlow(100L)
    fun loadMorePlayerTransactions() { playerWindowSize.value = (playerWindowSize.value + 50L).coerceAtMost(500L) }
    fun loadMoreAdminTransactions() { adminWindowSize.value = (adminWindowSize.value + 100L).coerceAtMost(500L) }

    // Staging history browser holds at most one server page, not a realtime snapshot.
    val historyPage = MutableStateFlow<TransactionHistoryPage?>(null)
    val historyLoading = MutableStateFlow(false)
    val historyError = MutableStateFlow<String?>(null)
    private var historyJob: Job? = null

    fun openHistoryPage(next: Boolean = false) {
        if (!BuildConfig.TRANSACTION_WINDOW_ENABLED || historyLoading.value) return
        val cursor = if (next) historyPage.value?.next ?: return else null
        historyLoading.value = true
        historyError.value = null
        historyJob = viewModelScope.launch {
            try {
                historyPage.value = repository.loadPlayerHistoryPage(currentUserId, cursor)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                historyError.value = "History unavailable. Retry or return to live history."
            } finally {
                historyLoading.value = false
            }
        }
    }

    fun closeHistoryPage() {
        historyJob?.cancel()
        historyPage.value = null
        historyError.value = null
        historyLoading.value = false
    }

    // Player Transactions (scoped by userId)
    val playerFirestoreTransactions: StateFlow<List<FirestoreTransaction>> =
        playerWindowSize.flatMapLatest { size ->
            repository.observePlayerTransactions(currentUserId, size.takeIf { BuildConfig.TRANSACTION_WINDOW_ENABLED })
        }
            .catch { error ->
                val firestoreError = unwrapFirestoreError(error)
                if (firestoreError == null && error is CancellationException) throw error
                Log.w(TAG, "Error observing player transactions")
                syncError.value = "Failed to sync transactions."
                emit(emptyList())
            }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val allTransactions: StateFlow<List<TransactionEntity>> = playerFirestoreTransactions
        .map { list -> list.map { it.toEntity() } }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    // Live Agent Status & Estimated Processing Time
    private val serverAgentStatus = MutableStateFlow<AgentStatusDto?>(null)

    val agentStatus: StateFlow<AgentStatusSnapshot> = combine(
        playerFirestoreTransactions,
        selectedLanguage,
        serverAgentStatus
    ) { txs, lang, dto ->
        AgentStatusEstimator.compute(
            transactions = txs,
            language = lang,
            serverOnline = dto?.online ?: true,
            serverBaseMinutes = dto?.estimatedMinutes ?: 6
        )
    }.stateIn(
        viewModelScope,
        SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
        AgentStatusEstimator.compute(emptyList(), "si")
    )

    fun refreshServerAgentStatus() {
        if (BuildConfig.SYNTHETIC_STAGING) return
        viewModelScope.launch {
            runCatching {
                val response = NetworkClient.publicApi().getAgentStatus()
                if (response.isSuccessful) {
                    serverAgentStatus.value = response.body()
                }
            }
        }
    }

    fun syncFcmToken(token: String, apiKey: String? = null) {
        if (BuildConfig.SYNTHETIC_STAGING || token.isBlank() || apiKey.isNullOrBlank()) return
        viewModelScope.launch {
            runCatching {
                NetworkClient.authenticated(apiKey).registerFcmToken(FcmTokenRequest(token = token))
            }
        }
    }

    val savedTemplates = MutableStateFlow<List<TransactionTemplate>>(emptyList())

    fun saveCurrentTemplate(type: String) {
        val store = templateStore ?: return
        val (rawAmount, playerId, method) = if (type.equals("DEPOSIT", ignoreCase = true)) {
            Triple(depositAmount.value, depositPlayerId.value, depositPaymentMethod.value)
        } else {
            Triple(withdrawAmount.value, withdrawPlayerId.value, withdrawBank.value.ifBlank { "Bank payout" })
        }
        val amount = rawAmount.trim().toLongOrNull() ?: return
        if (amount <= 0L || playerId.isBlank()) return
        savedTemplates.value = store.saveTemplate(
            userId = currentUserId,
            type = type,
            playerId = playerId,
            amount = amount,
            paymentMethod = method
        )
    }

    fun applyTemplate(template: TransactionTemplate) {
        if (template.type.equals("DEPOSIT", ignoreCase = true)) {
            depositAmount.value = template.amount.toString()
            depositPlayerId.value = template.playerId
            depositPaymentMethod.value = template.paymentMethod
        } else {
            withdrawAmount.value = template.amount.toString()
            withdrawPlayerId.value = template.playerId
            if (template.paymentMethod.isNotBlank() && template.paymentMethod != "Bank payout") {
                withdrawBank.value = template.paymentMethod
            }
        }
    }

    fun deleteTemplate(id: String) {
        val store = templateStore ?: return
        savedTemplates.value = store.deleteTemplate(currentUserId, id)
    }

    // Live Firestore History Search & Filter
    val historyTypeFilter = MutableStateFlow<String?>(null)
    val historyStatusFilter = MutableStateFlow<String?>(null)
    val historySearchQuery = MutableStateFlow("")

    val filteredPlayerTransactions: StateFlow<List<FirestoreTransaction>> = combine(
        playerFirestoreTransactions,
        historyTypeFilter,
        historyStatusFilter,
        historySearchQuery
    ) { txs, type, status, query ->
        TransactionHistoryFilter.filter(txs, type, status, query)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val localHistoryFilterType = MutableStateFlow<TransactionType?>(null)
    val localHistorySearchQuery = MutableStateFlow("")

    val localTransactionHistory: StateFlow<List<TransactionHistoryEntity>> =
        combine(localHistoryFilterType, localHistorySearchQuery) { type, query -> type to query }
            .flatMapLatest { (type, query) ->
                historyRepository?.observeFilteredHistory(currentUserId, type, query)
                    ?: flowOf(emptyList())
            }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    fun setLocalHistoryFilterType(type: TransactionType?) {
        localHistoryFilterType.value = type
    }

    val adminQueuePage = MutableStateFlow<AdminQueuePage?>(null)
    val adminQueueLoading = MutableStateFlow(false)
    val adminQueueError = MutableStateFlow<String?>(null)
    private var adminQueueJob: Job? = null
    private var adminQueueGeneration = 0L

    fun openAdminQueue(kind: AdminQueueKind, next: Boolean = false) {
        if (!BuildConfig.TRANSACTION_WINDOW_ENABLED || !isAdmin.value || adminQueueLoading.value) return
        val cursor = if (next) adminQueuePage.value?.takeIf { it.kind == kind }?.next ?: return else null
        val generation = ++adminQueueGeneration
        adminQueuePage.value = null
        adminQueueLoading.value = true
        adminQueueError.value = null
        adminStatusFilter.value = "ALL"
        adminQueueJob = viewModelScope.launch {
            try {
                val page = repository.loadAdminQueuePage(kind, cursor)
                if (generation == adminQueueGeneration && isAdmin.value) adminQueuePage.value = page
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                if (generation == adminQueueGeneration) adminQueueError.value = "Server queue unavailable. Retry from first page."
            } finally {
                if (generation == adminQueueGeneration) adminQueueLoading.value = false
            }
        }
    }

    fun closeAdminQueue() {
        ++adminQueueGeneration
        adminQueueJob?.cancel()
        adminQueuePage.value = null
        adminQueueLoading.value = false
        adminQueueError.value = null
    }

    // Admin Transactions (only observed when verified as admin)
    val adminFirestoreTransactions: StateFlow<List<FirestoreTransaction>> =
        combine(isAdmin, adminWindowSize) { admin, size -> admin to size }
        .flatMapLatest { (admin, size) ->
            if (!admin) {
                flowOf(emptyList())
            } else {
                repository.observeAllTransactionsForAdmin(size.takeIf { BuildConfig.TRANSACTION_WINDOW_ENABLED })
                    .catch { error ->
                        val firestoreError = unwrapFirestoreError(error)
                        if (firestoreError == null && error is CancellationException) throw error
                        Log.w(TAG, "Error observing admin queue")
                        emit(emptyList())
                    }
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS, replayExpirationMillis = 0), emptyList())

    // Player Notifications (real-time from Firestore)
    val allNotifications: StateFlow<List<FirestoreNotification>> =
        repository.observeNotifications(currentUserId)
            .catch { error ->
                val firestoreError = unwrapFirestoreError(error)
                if (firestoreError == null && error is CancellationException) throw error
                Log.w(TAG, "Error observing notifications")
                emit(emptyList())
            }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val unreadNotificationsCount: StateFlow<Int> = allNotifications
        .map { list -> list.count { !it.read } }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), 0)

    val latestUnreadAgentAlert: StateFlow<FirestoreNotification?> = allNotifications
        .map { list ->
            list.firstOrNull { !it.read && it.type != "SUBMITTED" }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), null)

    val userProfile: StateFlow<FirestoreUserProfile?> =
        repository.observeUserProfile(currentUserId)
            .catch { error ->
                val firestoreError = unwrapFirestoreError(error)
                if (firestoreError == null && error is CancellationException) throw error
                Log.w(TAG, "Error observing user profile")
                emit(null)
            }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), null)

    val savedPlayerIds: StateFlow<List<String>> = userProfile
        .map { prof ->
            val ids = prof?.savedPlayerIds.orEmpty().toMutableList()
            val primary = prof?.playerId?.trim().orEmpty()
            if (primary.length >= 4 && primary !in ids) {
                ids.add(0, primary)
            }
            ids.distinct().take(10)
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val savedBankPresets: StateFlow<List<SavedBankPreset>> = userProfile
        .map { it?.savedBankPresets.orEmpty() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    // Language Content
    val content: StateFlow<LocalizedContent> = selectedLanguage.map { lang ->
        localizedContentFor(lang)
    }.stateIn(
        viewModelScope,
        SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
        localizedContentFor("si")
    )

    // Deposit State
    val depositAmount = MutableStateFlow("")
    val depositPlayerId = MutableStateFlow("")
    val depositPaymentMethod = MutableStateFlow("Bank transfer")
    val depositReceiptRef = MutableStateFlow("")
    val depositSlipBase64 = MutableStateFlow<String?>(null)
    val depositSlipSizeKb = MutableStateFlow<Int?>(null)
    val depositSlipSha256 = MutableStateFlow<String?>(null)
    val depositOcrSummary = MutableStateFlow<String?>(null)
    val depositOcrMatched = MutableStateFlow(false)
    val depositIsProcessingSlip = MutableStateFlow(false)
    val depositIsSubmitting = MutableStateFlow(false)
    val depositSuccessRef = MutableStateFlow<String?>(null)
    val depositError = MutableStateFlow<String?>(null)
    val depositOcrSender = MutableStateFlow<String?>(null)
    val depositOcrDateTime = MutableStateFlow<String?>(null)
    val lastDepositSlipJpegBytes = MutableStateFlow<ByteArray?>(null)
    val duplicateSlipWarning: StateFlow<String?> = combine(
        depositSlipSha256,
        depositReceiptRef,
        playerFirestoreTransactions,
        selectedLanguage
    ) { sha, ref, txs, lang ->
        DuplicateReceiptChecker.findDuplicate(sha, ref, txs, lang)?.matchReason
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), null)
    val lastDepositWhatsAppDetails = MutableStateFlow<DepositWhatsAppDetails?>(null)
    val pendingDepositWhatsAppLaunch = MutableStateFlow<DepositWhatsAppDetails?>(null)
    val isSavingPreset = MutableStateFlow(false)

    // Withdrawal State
    val withdrawAmount = MutableStateFlow("")
    val withdrawPlayerId = MutableStateFlow("")
    val withdrawSecurityCode = MutableStateFlow("")
    val withdrawBank = MutableStateFlow("Bank of Ceylon (BOC)")
    val withdrawAccountNumber = MutableStateFlow("")
    val withdrawAccountName = MutableStateFlow("")
    val withdrawContactNumber = MutableStateFlow("")
    val withdrawIsSubmitting = MutableStateFlow(false)
    val withdrawSuccessRef = MutableStateFlow<String?>(null)
    val withdrawError = MutableStateFlow<String?>(null)
    val lastWithdrawalWhatsAppDetails = MutableStateFlow<WithdrawalWhatsAppDetails?>(null)
    val pendingWithdrawalWhatsAppLaunch = MutableStateFlow<WithdrawalWhatsAppDetails?>(null)

    // Tracking State
    val trackSearchQuery = MutableStateFlow("")
    val trackedResult = MutableStateFlow<FirestoreTransaction?>(null)
    val isTrackSearched = MutableStateFlow(false)
    val trackingMessage = MutableStateFlow<String?>(null)
    private var searchJob: Job? = null

    // Profile State
    val profileName = MutableStateFlow("")
    val profilePlayerId = MutableStateFlow("")
    val isSavingProfile = MutableStateFlow(false)
    val profileMessage = MutableStateFlow<String?>(null)

    // Admin State
    val adminSearchQuery = MutableStateFlow("")
    val adminStatusFilter = MutableStateFlow("ALL")
    val selectedAdminTx = MutableStateFlow<FirestoreTransaction?>(null)
    val adminAgentNote = MutableStateFlow("")
    val adminRejectionReason = MutableStateFlow("")
    val adminActionError = MutableStateFlow<String?>(null)
    val isUpdatingAdminTx = MutableStateFlow(false)

    val adminWhatsapp = MutableStateFlow("+94765865387")
    val adminMinAmount = MutableStateFlow("1000")
    val adminMaxAmount = MutableStateFlow("500000")
    val adminPromoCode = MutableStateFlow("VGSL")
    val adminAgentAccounts = MutableStateFlow(DefaultAgentAccounts.accounts)

    init {
        savedTemplates.value = templateStore?.loadTemplates(currentUserId).orEmpty()
        refreshServerAgentStatus()
        viewModelScope.launch {
            repository.observeAdminMembership(currentUserId).collect { verified ->
                if (verified != isAdmin.value) {
                    isAdmin.value = verified
                    isAdminMode.value = verified
                }
                if (!verified) {
                    closeAdminQueue()
                    selectedAdminTx.value = null
                    adminAgentNote.value = ""
                    adminRejectionReason.value = ""
                    if (currentScreen.value == ScreenDestination.ADMIN) {
                        currentScreen.value = ScreenDestination.HOME
                    }
                }
            }
        }
        viewModelScope.launch {
            userProfile.collect { prof ->
                if (prof != null) {
                    if (profileName.value.isBlank()) profileName.value = prof.name
                    if (profilePlayerId.value.isBlank()) {
                        profilePlayerId.value = prof.playerId
                        if (depositPlayerId.value.isBlank()) depositPlayerId.value = prof.playerId
                        if (withdrawPlayerId.value.isBlank()) withdrawPlayerId.value = prof.playerId
                    }
                }
            }
        }
        viewModelScope.launch {
            appConfig.collect { cfg ->
                adminWhatsapp.value = cfg.whatsappNumber
                adminMinAmount.value = cfg.minTransaction.toString()
                adminMaxAmount.value = cfg.maxTransaction.toString()
                adminPromoCode.value = cfg.promoCode
                val effective = cfg.effectiveAgentAccounts()
                adminAgentAccounts.value = effective
            }
        }
        viewModelScope.launch {
            paymentConfig.collect { snap ->
                val accounts = snap.paymentAccounts
                if (accounts.isNotEmpty() && (selectedAgentAccount.value == null || selectedAgentAccount.value !in accounts)) {
                    selectedAgentAccount.value = accounts.first()
                    depositPaymentMethod.value = accounts.first().method
                }
            }
        }
        if (historyRepository != null) {
            viewModelScope.launch {
                playerFirestoreTransactions.collect { list ->
                    if (list.isNotEmpty()) {
                        runCatching {
                            historyRepository.cacheFirestoreTransactions(currentUserId, list)
                        }
                    }
                }
            }
        }
    }

    fun setLanguage(lang: String) {
        selectedLanguage.value = lang
    }

    fun navigateTo(screen: ScreenDestination) {
        if (screen == ScreenDestination.ADMIN && !isAdmin.value) return
        currentScreen.value = screen
    }

    fun toggleAdminMode() {
        if (!isAdmin.value) return
        val next = !isAdminMode.value
        isAdminMode.value = next
        if (next) {
            currentScreen.value = ScreenDestination.ADMIN
        } else if (currentScreen.value == ScreenDestination.ADMIN) {
            currentScreen.value = ScreenDestination.HOME
        }
    }

    fun canUsePaymentAccount(account: AgentDestinationAccount): Boolean =
        paymentConfig.value.allowsPayment(account)

    fun selectAgentAccount(account: AgentDestinationAccount) {
        if (!canUsePaymentAccount(account)) {
            depositError.value = paymentDetailsUnconfirmedMessage(selectedLanguage.value)
            return
        }
        selectedAgentAccount.value = account
        depositPaymentMethod.value = account.method
    }

    fun setProcessedSlip(slip: ProcessedSlip, ocrResult: SlipOcrResult? = null) {
        depositSlipBase64.value = slip.base64
        depositSlipSizeKb.value = slip.sizeKb
        depositSlipSha256.value = runCatching { DuplicateReceiptChecker.sha256Hex(slip.jpegBytes) }.getOrNull()
        lastDepositSlipJpegBytes.value = slip.jpegBytes
        depositError.value = null

        if (ocrResult != null) {
            ocrResult.detectedAccount?.let { selectAgentAccount(it) }
                ?: ocrResult.detectedMethod?.let { depositPaymentMethod.value = it }
            ocrResult.detectedAmount?.let { depositAmount.value = it.toString() }
            ocrResult.detectedReference?.let { depositReceiptRef.value = it }
            depositOcrSender.value = ocrResult.sender
            depositOcrDateTime.value = ocrResult.transactionDate

            val detectedParts = buildList {
                ocrResult.detectedAmount?.let { add("LKR $it") }
                ocrResult.detectedAccount?.let { add(it.bankName) }
                    ?: ocrResult.detectedMethod?.let { add(it) }
                ocrResult.detectedReference?.let { add("Ref $it") }
                ocrResult.transactionDate?.let { add(it) }
            }
            if (detectedParts.isNotEmpty()) {
                depositOcrMatched.value = true
                depositOcrSummary.value = if (selectedLanguage.value == "si") {
                    "ස්ලිප් එකෙන් Auto-fill කළා: ${detectedParts.joinToString(" · ")}"
                } else {
                    "Auto-filled from slip: ${detectedParts.joinToString(" · ")}"
                }
            } else {
                depositOcrMatched.value = false
                depositOcrSummary.value = if (selectedLanguage.value == "si") {
                    "ස්ලිප් එක අමුණා ඇත. මුදල සහ ගිණුම පරීක්ෂා කරන්න."
                } else {
                    "Slip attached. Please verify amount & bank details below."
                }
            }
        } else {
            depositOcrMatched.value = false
            depositOcrSummary.value = null
            depositOcrSender.value = null
            depositOcrDateTime.value = null
        }
    }

    fun clearSelectedSlip(clearBytes: Boolean = true) {
        depositSlipBase64.value = null
        depositSlipSizeKb.value = null
        depositSlipSha256.value = null
        depositOcrSummary.value = null
        depositOcrMatched.value = false
        depositReceiptRef.value = ""
        depositOcrSender.value = null
        depositOcrDateTime.value = null
        if (clearBytes) {
            lastDepositSlipJpegBytes.value = null
        }
    }

    fun submitDeposit() {
        if (depositIsSubmitting.value || depositIsProcessingSlip.value) return
        val confirmed = paymentConfig.value
        val destination = selectedAgentAccount.value
        if (!confirmed.allowsPayment(destination)) {
            depositError.value = paymentDetailsUnconfirmedMessage(selectedLanguage.value)
            return
        }
        val slipBase64 = depositSlipBase64.value
        if (slipBase64.isNullOrBlank()) {
            depositError.value = if (selectedLanguage.value == "si") {
                "කරුණාකර බැංකු ස්ලිප් ෆොටෝ එක upload කරන්න."
            } else {
                "Please upload your deposit slip photo before submitting."
            }
            return
        }
        val amount = depositAmount.value.trim().toLongOrNull()
        val limits = confirmed.config
        val minAmt = limits.minTransaction
        val maxAmt = limits.maxTransaction
        if (amount == null || amount < minAmt || amount > maxAmt) {
            depositError.value = if (selectedLanguage.value == "si") {
                "මුදල රු. $minAmt සහ $maxAmt අතර විය යුතුයි."
            } else {
                "Amount must be between LKR $minAmt and $maxAmt"
            }
            return
        }
        val cleanPlayerId = depositPlayerId.value.trim()
        if (cleanPlayerId.length < 4) {
            depositError.value = if (selectedLanguage.value == "si") {
                "වලංගු ක්‍රීඩක අංකයක් ඇතුළත් කරන්න."
            } else {
                "Please enter a valid 1xBet Player ID"
            }
            return
        }

        val method = depositPaymentMethod.value
        val receipt = depositReceiptRef.value.trim().ifBlank { null }

        depositIsSubmitting.value = true
        depositError.value = null
        viewModelScope.launch {
            val result = repository.createDeposit(
                amount = amount,
                playerId = cleanPlayerId,
                paymentMethod = method,
                destination = destination,
                receiptKey = receipt,
                slipImageBase64 = slipBase64
            )
            result.fold(
                onSuccess = { ref ->
                    if (cleanPlayerId !in savedPlayerIds.value) {
                        savePlayerIdPreset(cleanPlayerId)
                    }
                    val details = DepositWhatsAppDetails(
                        reference = ref,
                        amount = amount,
                        playerId = cleanPlayerId,
                        paymentMethod = method,
                        agentAccountLabel = destination?.displayLabel,
                        agentAccountNumber = destination?.accountNumber,
                        receiptRef = receipt,
                        senderName = depositOcrSender.value,
                        slipDateTime = depositOcrDateTime.value
                    )
                    lastDepositWhatsAppDetails.value = details
                    pendingDepositWhatsAppLaunch.value = details
                    depositSuccessRef.value = ref
                    depositAmount.value = ""
                    depositReceiptRef.value = ""
                    clearSelectedSlip(clearBytes = false)
                },
                onFailure = { e ->
                    val code = unwrapFirestoreError(e)?.code
                    val isIo = generateSequence(e) { it.cause }.any { it is java.io.IOException }
                    val detailCode = code?.name ?: e::class.java.simpleName
                    Log.e(TAG, "Deposit submission failed ($detailCode)")
                    val si = selectedLanguage.value == "si"
                    depositError.value = when {
                        e is PaymentDetailsUnconfirmedException ->
                            paymentDetailsUnconfirmedMessage(selectedLanguage.value)
                        code == FirebaseFirestoreException.Code.UNAUTHENTICATED ->
                            if (si) "පිවිසුම කල් ඉකුත් වී ඇත. කරුණාකර නැවත Google ගිණුමෙන් පිවිසෙන්න."
                            else "Session expired. Please sign in again and retry."
                        code == FirebaseFirestoreException.Code.PERMISSION_DENIED ->
                            if (si) "අවසර දෝෂයකි. කරුණාකර නැවත පිවිස උත්සාහ කරන්න."
                            else "Permission denied. Please sign in again and retry."
                        isIo || code == FirebaseFirestoreException.Code.UNAVAILABLE ||
                            code == FirebaseFirestoreException.Code.DEADLINE_EXCEEDED ||
                            code == FirebaseFirestoreException.Code.ABORTED ->
                            if (si) "අන්තර්ජාල සම්බන්ධතාව පරීක්ෂා කර නැවත උත්සාහ කරන්න."
                            else "Network error. Check your connection and retry."
                        code == FirebaseFirestoreException.Code.INVALID_ARGUMENT || e is IllegalArgumentException ->
                            if (si) "මුදල, ක්‍රීඩක අංකය හෝ ස්ලිප් ෆොටෝ එක පරීක්ෂා කර නැවත උත්සාහ කරන්න."
                            else "Check amount, player ID, or slip image and retry."
                        si ->
                            "තැන්පතු ඉල්ලීම යැවීමට නොහැකි විය. නැවත උත්සාහ කරන්න ($detailCode)."
                        else -> "Failed to submit deposit request ($detailCode). Retry or contact support."
                    }
                }
            )
            depositIsSubmitting.value = false
        }
    }

    fun consumePendingDepositWhatsApp() {
        pendingDepositWhatsAppLaunch.value = null
    }

    fun resetDepositSuccess() {
        depositSuccessRef.value?.let {
            repository.acknowledgeSubmission(currentUserId, "DEPOSIT", it)
        }
        depositSuccessRef.value = null
        lastDepositWhatsAppDetails.value = null
        pendingDepositWhatsAppLaunch.value = null
        lastDepositSlipJpegBytes.value = null
    }

    fun submitWithdrawal() {
        if (withdrawIsSubmitting.value) return
        val amount = withdrawAmount.value.trim().toLongOrNull()
        val limits = appConfig.value
        val minAmt = limits.minTransaction
        val maxAmt = limits.maxTransaction
        if (amount == null || amount < minAmt || amount > maxAmt) {
            withdrawError.value = if (selectedLanguage.value == "si") {
                "මුදල රු. $minAmt සහ $maxAmt අතර විය යුතුයි."
            } else {
                "Amount must be between LKR $minAmt and $maxAmt"
            }
            return
        }
        val cleanPlayerId = withdrawPlayerId.value.trim()
        if (cleanPlayerId.length < 4) {
            withdrawError.value = if (selectedLanguage.value == "si") {
                "වලංගු ක්‍රීඩක අංකයක් ඇතුළත් කරන්න."
            } else {
                "Please enter a valid 1xBet Player ID"
            }
            return
        }
        val cleanCode = withdrawSecurityCode.value.trim()
        if (cleanCode.isBlank()) {
            withdrawError.value = if (selectedLanguage.value == "si") {
                "1xBet Cash මුදල් ලබාගැනීමේ ආරක්ෂක කේතය ඇතුළත් කරන්න."
            } else {
                "Please enter the 1xBet Cash withdrawal security code"
            }
            return
        }
        val cleanAccount = withdrawAccountNumber.value.trim()
        if (cleanAccount.length < 6) {
            withdrawError.value = if (selectedLanguage.value == "si") {
                "වලංගු බැංකු ගිණුම් අංකයක් ඇතුළත් කරන්න."
            } else {
                "Please enter a valid bank account number"
            }
            return
        }
        val cleanAccountName = withdrawAccountName.value.trim()
        if (cleanAccountName.length < 2) {
            withdrawError.value = if (selectedLanguage.value == "si") {
                "බැංකු ගිණුම් හිමියාගේ නම ඇතුළත් කරන්න."
            } else {
                "Please enter the bank account holder name"
            }
            return
        }
        val bankName = withdrawBank.value
        val contact = withdrawContactNumber.value.trim()

        withdrawIsSubmitting.value = true
        withdrawError.value = null
        viewModelScope.launch {
            val result = repository.createWithdrawal(
                amount = amount,
                playerId = cleanPlayerId,
                securityCode = cleanCode,
                bank = bankName,
                accountNumber = cleanAccount,
                accountName = cleanAccountName,
                contactNumber = contact
            )
            result.fold(
                onSuccess = { ref ->
                    if (cleanPlayerId !in savedPlayerIds.value) {
                        savePlayerIdPreset(cleanPlayerId)
                    }
                    if (savedBankPresets.value.none {
                            it.bank.equals(bankName, ignoreCase = true) && it.accountNumber == cleanAccount
                        }
                    ) {
                        saveBankPresetInternal(bankName, cleanAccount, cleanAccountName, contact.ifBlank { null })
                    }
                    val details = WithdrawalWhatsAppDetails(
                        reference = ref,
                        amount = amount,
                        playerId = cleanPlayerId,
                        securityCode = cleanCode,
                        bank = bankName,
                        accountNumber = cleanAccount,
                        accountName = cleanAccountName,
                        contactNumber = contact.ifBlank { null }
                    )
                    lastWithdrawalWhatsAppDetails.value = details
                    pendingWithdrawalWhatsAppLaunch.value = details
                    withdrawSuccessRef.value = ref
                    withdrawAmount.value = ""
                    withdrawSecurityCode.value = ""
                    withdrawAccountNumber.value = ""
                    withdrawAccountName.value = ""
                    withdrawContactNumber.value = ""
                },
                onFailure = { e ->
                    withdrawError.value = WithdrawalFailureMessage.text(e, selectedLanguage.value == "si")
                }
            )
            withdrawIsSubmitting.value = false
        }
    }

    fun consumePendingWithdrawalWhatsApp() {
        pendingWithdrawalWhatsAppLaunch.value = null
    }

    fun savePlayerIdPreset(rawPlayerId: String) {
        val cleanId = rawPlayerId.trim()
        if (cleanId.length < 4) return
        viewModelScope.launch {
            isSavingPreset.value = true
            repository.savePlayerIdPreset(
                userId = currentUserId,
                defaultName = profileName.value.ifBlank { currentUserName ?: "Player" },
                newPlayerId = cleanId
            )
            isSavingPreset.value = false
        }
    }

    fun removePlayerIdPreset(playerIdToRemove: String) {
        viewModelScope.launch {
            repository.removePlayerIdPreset(currentUserId, playerIdToRemove)
        }
    }

    fun saveCurrentBankPreset() {
        val cleanAccount = withdrawAccountNumber.value.trim()
        val cleanAccountName = withdrawAccountName.value.trim().ifBlank { null }
        val bankName = withdrawBank.value.trim()
        val contact = withdrawContactNumber.value.trim().ifBlank { null }
        if (bankName.isBlank() || cleanAccount.length < 6) {
            withdrawError.value = if (selectedLanguage.value == "si") {
                "සුරැකීමට පෙර වලංගු බැංකු ගිණුම් අංකයක් ඇතුළත් කරන්න."
            } else {
                "Enter a valid bank account number (min 6 digits) before saving."
            }
            return
        }
        withdrawError.value = null
        saveBankPresetInternal(bankName, cleanAccount, cleanAccountName, contact)
    }

    private fun saveBankPresetInternal(bankName: String, accountNumber: String, accountName: String?, contact: String?) {
        viewModelScope.launch {
            isSavingPreset.value = true
            repository.saveBankPreset(
                userId = currentUserId,
                defaultName = profileName.value.ifBlank { currentUserName ?: "Player" },
                defaultPlayerId = profilePlayerId.value.ifBlank { withdrawPlayerId.value.ifBlank { depositPlayerId.value } },
                bank = bankName,
                accountNumber = accountNumber,
                accountName = accountName,
                contactNumber = contact
            )
            isSavingPreset.value = false
        }
    }

    fun removeBankPreset(presetId: String) {
        viewModelScope.launch {
            repository.removeBankPreset(currentUserId, presetId)
        }
    }

    fun applyBankPreset(preset: SavedBankPreset) {
        withdrawBank.value = preset.bank
        withdrawAccountNumber.value = preset.accountNumber
        preset.accountName?.let { withdrawAccountName.value = it }
        preset.contactNumber?.let { withdrawContactNumber.value = it }
        withdrawError.value = null
    }

    fun resetWithdrawalSuccess() {
        withdrawSuccessRef.value?.let {
            repository.acknowledgeSubmission(currentUserId, "WITHDRAWAL", it)
        }
        withdrawSuccessRef.value = null
        lastWithdrawalWhatsAppDetails.value = null
        pendingWithdrawalWhatsAppLaunch.value = null
    }

    fun trackTransaction(ref: String) {
        val clean = ref.trim()
        if (clean.isBlank()) return
        trackSearchQuery.value = clean
        searchJob?.cancel()
        trackedResult.value = null
        isTrackSearched.value = false
        trackingMessage.value = if (selectedLanguage.value == "si") "සොයමින්…" else "Searching…"

        searchJob = viewModelScope.launch {
            val result = repository.findTransactionByReference(currentUserId, isAdmin.value, clean)
            result.fold(
                onSuccess = { tx ->
                    trackedResult.value = tx
                    isTrackSearched.value = true
                    trackingMessage.value = null
                },
                onFailure = { e ->
                    trackingMessage.value = "Unable to fetch transaction status."
                }
            )
        }
    }

    fun saveProfile() {
        if (profileName.value.isBlank() || profilePlayerId.value.trim().length < 4) return
        isSavingProfile.value = true
        profileMessage.value = null
        viewModelScope.launch {
            val result = repository.saveUserProfile(
                userId = currentUserId,
                name = profileName.value.trim(),
                playerId = profilePlayerId.value.trim()
            )
            result.fold(
                onSuccess = {
                    profileMessage.value = "Profile saved!"
                    if (depositPlayerId.value.isBlank()) depositPlayerId.value = profilePlayerId.value.trim()
                    if (withdrawPlayerId.value.isBlank()) withdrawPlayerId.value = profilePlayerId.value.trim()
                },
                onFailure = { e ->
                    profileMessage.value = "Failed to save profile"
                }
            )
            isSavingProfile.value = false
        }
    }

    suspend fun loadReceipt(tx: FirestoreTransaction): String? = try {
        repository.loadReceipt(tx)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    fun openAdminReview(tx: FirestoreTransaction) {
        if (!isAdmin.value) return
        selectedAdminTx.value = tx
        adminRejectionReason.value = tx.rejectionReason ?: ""
        adminAgentNote.value = tx.agentNote ?: if (tx.type == "DEPOSIT") {
            "MobCash මගින් 1xBet ගිණුමට (ID: ${tx.playerId}) මුදල් එක් කළා."
        } else {
            "ඔබගේ ${tx.bank ?: "බැංකු"} ගිණුමට මුදල් බැර කළා."
        }
        adminActionError.value = null
    }

    fun updateTransactionStatus(
        tx: FirestoreTransaction,
        status: TransactionStatus,
        agentNote: String? = null,
        rejectionReason: String? = null
    ) {
        if (isUpdatingAdminTx.value) return
        if (!isAdmin.value || !AdminReviewPolicy.allows(tx, status)) {
            adminActionError.value = "Review action unavailable. Refresh the request or use the authorized backend."
            return
        }
        isUpdatingAdminTx.value = true
        adminActionError.value = null
        viewModelScope.launch {
            val result = repository.updateTransactionAndNotifyPlayer(
                tx = tx,
                newStatus = status,
                agentNote = agentNote,
                rejectionReason = rejectionReason
            )
            result.fold(
                onSuccess = {
                    selectedAdminTx.value = null
                    adminRejectionReason.value = ""
                    adminAgentNote.value = ""
                    adminQueuePage.value?.kind?.let { openAdminQueue(it) }
                },
                onFailure = { e ->
                    adminActionError.value = "Failed to update transaction"
                }
            )
            isUpdatingAdminTx.value = false
        }
    }

    private fun configError(error: Throwable): String {
        val code = unwrapFirestoreError(error)?.code?.name
        return when (code) {
            "PERMISSION_DENIED" -> "Firebase permission denied. Verify admin UID and deployed Firestore rules."
            "UNAUTHENTICATED" -> "Sign in again."
            "UNAVAILABLE", "DEADLINE_EXCEEDED", "ABORTED" -> "Could not confirm save. Check connection, refresh and retry."
            else -> "Settings not confirmed. Check account details, limits, or concurrent edits and retry."
        }
    }

    private fun saveConfigOperation(onComplete: (Boolean) -> Unit, operation: suspend () -> Result<Unit>) {
        if (adminConfigSaving.value) return
        if (!isAdmin.value) {
            adminConfigError.value = "Admin permission required."
            onComplete(false)
            return
        }
        adminConfigSaving.value = true
        adminConfigError.value = null
        viewModelScope.launch {
            try {
                val result = operation()
                result.onFailure { adminConfigError.value = configError(it) }
                onComplete(result.isSuccess)
            } finally { adminConfigSaving.value = false }
        }
    }

    fun saveAdminSettings(onComplete: (Boolean) -> Unit) {
        val min = adminMinAmount.value.trim().toLongOrNull()
        val max = adminMaxAmount.value.trim().toLongOrNull()
        if (min == null || max == null || min !in 1000L..500000L || max !in min..500000L) {
            adminConfigError.value = "Limits must satisfy LKR 1,000 ≤ minimum ≤ maximum ≤ 500,000."
            onComplete(false)
            return
        }
        val wa = adminWhatsapp.value.trim()
        val promo = adminPromoCode.value.trim()
        saveConfigOperation(onComplete) { repository.saveAppConfig(wa, min, max, promo) }
    }

    fun saveAdminAgentAccount(account: AgentDestinationAccount, expected: AgentDestinationAccount?, onComplete: (Boolean) -> Unit) =
        saveConfigOperation(onComplete) { repository.changeAgentAccount(account, null, expected) }

    fun deleteAdminAgentAccount(account: AgentDestinationAccount, onComplete: (Boolean) -> Unit) =
        saveConfigOperation(onComplete) { repository.changeAgentAccount(null, account.id, account) }

    fun markNotificationAsRead(id: String) {
        viewModelScope.launch {
            repository.markNotificationAsRead(currentUserId, id)
        }
    }

    fun markAllNotificationsAsRead() {
        val unreadIds = allNotifications.value.filter { !it.read }.map { it.id }
        viewModelScope.launch {
            repository.markAllNotificationsAsRead(currentUserId, unreadIds)
        }
    }

    private fun unwrapFirestoreError(error: Throwable): FirebaseFirestoreException? =
        generateSequence(error) { it.cause }
            .filterIsInstance<FirebaseFirestoreException>()
            .firstOrNull()

    private companion object {
        const val TAG = "FastCashVM"
        const val STOP_TIMEOUT_MILLIS = 5000L
    }
}
