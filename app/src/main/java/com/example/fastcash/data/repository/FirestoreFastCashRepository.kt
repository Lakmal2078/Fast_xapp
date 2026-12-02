package com.example.fastcash.data.repository

import android.content.Context
import com.example.fastcash.R
import com.example.fastcash.BuildConfig
import com.example.fastcash.data.security.WithdrawalSecretEnvelope
import com.example.fastcash.data.security.WithdrawalFailure
import com.example.fastcash.data.security.WithdrawalFailureKind
import com.example.fastcash.data.storage.ReceiptStorage
import com.example.fastcash.data.storage.WorkerReceiptStore
import com.example.fastcash.data.storage.ReceiptObjectMetadata
import com.example.fastcash.data.storage.PreparedReceipt
import java.security.KeyFactory
import java.security.interfaces.RSAPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import com.example.fastcash.data.model.AdminReviewPolicy
import com.example.fastcash.data.model.AdminQueueKind
import com.example.fastcash.data.model.AdminQueueCursor
import com.example.fastcash.data.model.AdminQueuePage
import com.example.fastcash.data.model.AgentDestinationAccount
import com.example.fastcash.data.model.AgentAccountChanges
import com.example.fastcash.data.model.FirestoreAppConfig
import com.example.fastcash.data.model.PaymentConfigSnapshot
import com.example.fastcash.data.model.PaymentDetailsUnconfirmedException
import com.example.fastcash.data.model.FirestoreNotification
import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.data.model.FirestoreUserProfile
import com.example.fastcash.data.model.SavedBankPreset
import com.example.fastcash.data.model.TransactionStatus
import com.example.fastcash.data.model.TransactionHistoryCursor
import com.example.fastcash.data.model.TransactionHistoryPage
import com.example.fastcash.data.remote.OperationType
import com.example.fastcash.data.remote.handleFirestoreError
import com.google.firebase.Firebase
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.auth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FieldPath
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.MetadataChanges
import com.google.firebase.firestore.Source
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.FirebaseFirestoreSettings
import com.google.firebase.firestore.MemoryCacheSettings
import com.google.firebase.firestore.snapshots
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await
import java.util.UUID

class FirestoreFastCashRepository(
    private val db: FirebaseFirestore,
    context: Context,
    private val auth: FirebaseAuth = Firebase.auth
) {
    constructor(context: Context) : this(
        configuredFirestore(context.applicationContext.getString(R.string.firestore_database_id)),
        context.applicationContext
    )

    private val pending = PendingFinancialRequestStore(
        context.applicationContext,
        context.getString(R.string.firestore_database_id)
    )

    fun acknowledgeSubmission(uid: String, type: String, reference: String): Boolean =
        auth.currentUser?.uid == uid && runCatching {
            pending.acknowledge(uid, type, reference)
        }.isSuccess

    private suspend fun previouslySubmitted(uid: String, reference: String, documentId: String): Boolean {
        val matches = try {
            db.collection("transactions")
                .whereEqualTo("userId", uid)
                .whereEqualTo("reference", reference)
                .limit(2).get(Source.SERVER).await().documents
        } catch (e: FirebaseFirestoreException) {
            if (e.code != FirebaseFirestoreException.Code.FAILED_PRECONDITION) throw e
            db.collection("transactions")
                .whereEqualTo("userId", uid)
                .get(Source.SERVER).await().documents
                .filter { it.getString("reference") == reference }
        }
        check(auth.currentUser?.uid == uid) { "Session changed" }
        check(matches.size <= 1) { "Ambiguous transaction reference" }
        if (matches.isEmpty()) return false
        check(matches.single().id == documentId) { "Transaction reference conflict" }
        return true
    }

    private fun transactionWindow(query: Query, limit: Long?): Query =
        if (limit == null) query else query.orderBy("createdAt", Query.Direction.DESCENDING)
            .limit(limit.coerceIn(1L, 500L))

    private fun requireUserId(): String =
        auth.currentUser?.uid
            ?: throw IllegalStateException("User must be signed in with Google before accessing Firestore.")

    // Cached membership is not proof of current privilege. Fail closed on offline/error.
    fun observeAdminMembership(userId: String): Flow<Boolean> = flow {
        val uid = requireUserId()
        check(uid == userId) { "Signed-in user mismatch" }
        emit(false)
        val currentUser = auth.currentUser
        if (currentUser != null &&
            currentUser.uid == uid &&
            currentUser.isEmailVerified &&
            currentUser.email.equals(OWNER_ADMIN_EMAIL, ignoreCase = true)
        ) {
            runCatching {
                val adminRef = db.collection("admins").document(uid)
                val existing = adminRef.get(Source.SERVER).await()
                if (!existing.exists()) {
                    adminRef.set(
                        mapOf(
                            "role" to "admin",
                            "email" to OWNER_ADMIN_EMAIL,
                            "createdAt" to FieldValue.serverTimestamp()
                        )
                    ).await()
                }
            }
        }
        emitAll(
            db.collection("admins").document(uid)
                .snapshots(MetadataChanges.INCLUDE)
                .map { snapshot ->
                    auth.currentUser?.uid == uid && snapshot.exists() &&
                        !snapshot.metadata.isFromCache && !snapshot.metadata.hasPendingWrites()
                }
        )
    }.catch { error ->
        if (error is CancellationException) throw error
        emit(false)
    }

    private suspend fun resolveOrBeginRequest(
        uid: String,
        type: String,
        fields: List<Any?>
    ): Pair<PendingFinancialRequestStore.Request, Boolean> {
        val existing = pending.peek(uid, type)
        if (existing != null) {
            if (pending.matches(uid, type, fields)) {
                return existing to previouslySubmitted(uid, existing.reference, existing.id)
            }
            if (previouslySubmitted(uid, existing.reference, existing.id)) {
                pending.acknowledge(uid, type, existing.reference)
            } else {
                pending.clear(uid, type)
            }
        }
        return pending.begin(uid, type, fields) to false
    }

    private fun isTransientFirestoreError(error: Throwable): Boolean {
        val code = generateSequence(error) { it.cause }
            .filterIsInstance<FirebaseFirestoreException>()
            .firstOrNull()?.code
        return code == FirebaseFirestoreException.Code.UNAVAILABLE ||
            code == FirebaseFirestoreException.Code.DEADLINE_EXCEEDED
    }

    fun observePlayerTransactions(userId: String, limit: Long? = null): Flow<List<FirestoreTransaction>> = flow {
        val uid = requireUserId()
        check(uid == userId) { "Signed-in user mismatch" }
        val path = "transactions"
        emitAll(
            transactionWindow(db.collection(path).whereEqualTo("userId", uid), limit)
                .snapshots()
                .map { snapshot ->
                    snapshot.toObjects(
                        FirestoreTransaction::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    val firestoreError = generateSequence(error) { it.cause }
                        .filterIsInstance<FirebaseFirestoreException>()
                        .firstOrNull()
                    if (firestoreError == null && error is CancellationException) throw error
                    val exceptionToLog = firestoreError ?: (error as? Exception)
                    if (exceptionToLog != null && auth.currentUser?.uid == uid) {
                        handleFirestoreError(exceptionToLog, OperationType.LIST, path)
                    }
                    throw error
                }
        )
    }

    /** Server-only, owner-scoped history. Separate from the moving realtime window. */
    suspend fun loadPlayerHistoryPage(
        userId: String, after: TransactionHistoryCursor? = null, pageSize: Int = 50
    ): TransactionHistoryPage {
        val uid = requireUserId()
        check(uid == userId && (after == null || after.ownerUid == uid)) { "Session mismatch" }
        require(pageSize in 1..100)
        var query = db.collection("transactions").whereEqualTo("userId", uid)
            .orderBy("createdAt", Query.Direction.DESCENDING)
            .orderBy(FieldPath.documentId(), Query.Direction.DESCENDING)
        if (after != null) {
            require(after.documentId.isNotBlank() && '/' !in after.documentId)
            query = query.startAfter(after.createdAt, after.documentId)
        }
        val snapshot = query.limit(pageSize.toLong() + 1).get(Source.SERVER).await()
        check(auth.currentUser?.uid == uid && !snapshot.metadata.isFromCache &&
            !snapshot.metadata.hasPendingWrites()) { "History unavailable" }
        val rows = snapshot.documents.take(pageSize).map { doc ->
            val item = checkNotNull(doc.toObject(FirestoreTransaction::class.java))
            check(item.userId == uid && item.id == doc.id && item.createdAt != null) { "History unavailable" }
            item
        }
        val next = rows.lastOrNull()?.takeIf { snapshot.size() > pageSize }?.let {
            TransactionHistoryCursor(uid, checkNotNull(it.createdAt), it.id)
        }
        return TransactionHistoryPage(rows, next)
    }

    /** A server-confirmed page, never a claim that the entire queue is loaded. */
    suspend fun loadAdminQueuePage(
        kind: AdminQueueKind, after: AdminQueueCursor? = null, pageSize: Int = 50
    ): AdminQueuePage {
        val uid = requireUserId()
        require(pageSize in 1..100)
        require(after == null || (after.adminUid == uid && after.kind == kind &&
            after.documentId.isNotBlank() && '/' !in after.documentId))
        suspend fun confirmMembership() {
            val member = db.collection("admins").document(uid).get(Source.SERVER).await()
            check(auth.currentUser?.uid == uid && member.exists() &&
                !member.metadata.isFromCache && !member.metadata.hasPendingWrites()) { "Queue unavailable" }
        }
        confirmMembership()
        val direction = if (kind == AdminQueueKind.ALL) Query.Direction.DESCENDING else Query.Direction.ASCENDING
        var query: Query = db.collection("transactions")
        if (kind != AdminQueueKind.ALL) query = query.whereEqualTo("status", kind.name)
        query = query.orderBy("createdAt", direction).orderBy(FieldPath.documentId(), direction)
        if (after != null) query = query.startAfter(after.createdAt, after.documentId)
        val snapshot = query.limit(pageSize.toLong() + 1).get(Source.SERVER).await()
        check(!snapshot.metadata.isFromCache && !snapshot.metadata.hasPendingWrites()) { "Queue unavailable" }
        val rows = snapshot.documents.take(pageSize).map { doc ->
            val row = checkNotNull(doc.toObject(FirestoreTransaction::class.java))
            check(row.id == doc.id && row.createdAt != null &&
                (kind == AdminQueueKind.ALL || row.status == kind.name)) { "Queue unavailable" }
            row
        }
        confirmMembership()
        val next = rows.lastOrNull()?.takeIf { snapshot.size() > pageSize }?.let {
            AdminQueueCursor(uid, kind, checkNotNull(it.createdAt), it.id)
        }
        return AdminQueuePage(kind, rows, next)
    }

    fun observeAllTransactionsForAdmin(limit: Long? = null): Flow<List<FirestoreTransaction>> = flow {
        val uid = requireUserId()
        val path = "transactions"
        emitAll(
            transactionWindow(db.collection(path), limit)
                .snapshots(MetadataChanges.INCLUDE)
                .map { snapshot ->
                    if (snapshot.metadata.isFromCache || auth.currentUser?.uid != uid) {
                        emptyList()
                    } else snapshot.toObjects(
                        FirestoreTransaction::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    val firestoreError = generateSequence(error) { it.cause }
                        .filterIsInstance<FirebaseFirestoreException>()
                        .firstOrNull()
                    if (firestoreError == null && error is CancellationException) throw error
                    val exceptionToLog = firestoreError ?: (error as? Exception)
                    if (exceptionToLog != null && auth.currentUser?.uid == uid) {
                        handleFirestoreError(exceptionToLog, OperationType.LIST, path)
                    }
                    throw error
                }
        )
    }

    fun observeNotifications(userId: String): Flow<List<FirestoreNotification>> = flow {
        val uid = requireUserId()
        check(uid == userId) { "Signed-in user mismatch" }
        val path = "users/$uid/notifications"
        emitAll(
            db.collection("users").document(uid).collection("notifications")
                .snapshots()
                .map { snapshot ->
                    snapshot.toObjects(
                        FirestoreNotification::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    val firestoreError = generateSequence(error) { it.cause }
                        .filterIsInstance<FirebaseFirestoreException>()
                        .firstOrNull()
                    if (firestoreError == null && error is CancellationException) throw error
                    val exceptionToLog = firestoreError ?: (error as? Exception)
                    if (exceptionToLog != null && auth.currentUser?.uid == uid) {
                        handleFirestoreError(exceptionToLog, OperationType.LIST, path)
                    }
                    throw error
                }
        )
    }

    fun observeUserProfile(userId: String): Flow<FirestoreUserProfile?> = flow {
        val uid = requireUserId()
        check(uid == userId) { "Signed-in user mismatch" }
        val path = "users/$uid"
        emitAll(
            db.collection("users").document(uid)
                .snapshots()
                .map { snapshot ->
                    if (snapshot.exists()) {
                        snapshot.toObject(
                            FirestoreUserProfile::class.java,
                            DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                        )
                    } else {
                        null
                    }
                }
                .catch { error ->
                    val firestoreError = generateSequence(error) { it.cause }
                        .filterIsInstance<FirebaseFirestoreException>()
                        .firstOrNull()
                    if (firestoreError == null && error is CancellationException) throw error
                    val exceptionToLog = firestoreError ?: (error as? Exception)
                    if (exceptionToLog != null && auth.currentUser?.uid == uid) {
                        handleFirestoreError(exceptionToLog, OperationType.GET, path)
                    }
                    throw error
                }
        )
    }

    fun observeAppConfig(): Flow<PaymentConfigSnapshot> = flow {
        val uid = requireUserId()
        emitAll(
            db.collection("app_config").document("settings")
                .snapshots(MetadataChanges.INCLUDE)
                .map { snapshot ->
                    check(auth.currentUser?.uid == uid) { "Session changed" }
                    val config = if (snapshot.exists()) requireNotNull(snapshot.toObject(
                        FirestoreAppConfig::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.NONE
                    )) else FirestoreAppConfig()
                    PaymentConfigSnapshot.fromSnapshot(config, snapshot.metadata.isFromCache, snapshot.metadata.hasPendingWrites())
                }
        )
    }

    private suspend fun validateCurrentAmount(uid: String, amount: Long, destination: AgentDestinationAccount? = null) {
        val snapshot = try {
            db.collection("app_config").document("settings").get(Source.SERVER).await()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            if (destination != null) throw PaymentDetailsUnconfirmedException()
            throw error
        }
        check(auth.currentUser?.uid == uid) { "Session changed" }
        if (destination != null) {
            val config = if (snapshot.exists()) snapshot.toObject(FirestoreAppConfig::class.java) else FirestoreAppConfig()
            if (config == null || !PaymentConfigSnapshot.fromSnapshot(config, snapshot.metadata.isFromCache,
                    snapshot.metadata.hasPendingWrites()).allowsPayment(destination)) {
                throw PaymentDetailsUnconfirmedException()
            }
        }
        val min = if (snapshot.exists()) requireNotNull(snapshot.getLong("minTransaction")) else 1000L
        val max = if (snapshot.exists()) requireNotNull(snapshot.getLong("maxTransaction")) else 500000L
        require(min in 1000L..500000L && max in min..500000L) { "Invalid transaction limits; contact support" }
        require(amount in min..max) { "Amount must be between LKR $min and $max" }
    }

    suspend fun createDeposit(
        amount: Long,
        playerId: String,
        paymentMethod: String,
        destination: AgentDestinationAccount?,
        receiptKey: String?,
        slipImageBase64: String? = null
    ): Result<String> {
        var docPath = "transactions"
        return try {
            val user = auth.currentUser
                ?: throw IllegalStateException("User must be signed in with Google before submitting.")
            val uid = user.uid
            require(amount in 1000L..500000L) { "Amount must be between LKR 1,000 and 500,000" }
            require(playerId.trim().length in 4..64) { "Invalid 1xBet Player ID" }
            require(paymentMethod.trim().length in 1..64) { "Invalid payment method" }
            val cleanSlip = slipImageBase64?.takeIf { it.isNotBlank() }
                ?: throw IllegalArgumentException("Deposit slip photo is required")
            require(cleanSlip.length <= 350000) { "Slip image exceeds allowed size" }

            if (destination == null) throw PaymentDetailsUnconfirmedException()
            validateCurrentAmount(uid, amount, destination)
            val requestFields = listOf(
                amount, playerId.trim(), paymentMethod.trim(), destination.displayLabel,
                destination.accountNumber, receiptKey?.trim(), cleanSlip
            )
            val (request, alreadySubmitted) = resolveOrBeginRequest(uid, "DEPOSIT", requestFields)
            val reference = request.reference
            if (alreadySubmitted) {
                pending.acknowledge(uid, "DEPOSIT", reference)
                return Result.success(reference)
            }
            val txDoc = db.collection("transactions").document(request.id)
            docPath = txDoc.path

            val objectMode = when {
                BuildConfig.BUILD_TYPE == "stagingTransaction" -> true
                BuildConfig.RECEIPT_STORAGE_MODE == "object_storage" -> {
                    docPath = "receipt_policy/active"
                    val policy = db.collection("receipt_policy").document("active").get(Source.SERVER).await()
                    docPath = txDoc.path
                    policy.exists() && policy.getBoolean("enabled") == true
                }
                else -> false
            }
            val receipt = if (objectMode) {
                val jpeg = Base64.getDecoder().decode(cleanSlip)
                try {
                    val store = WorkerReceiptStore(BuildConfig.PRIVATE_RECEIPT_BASE_URL, auth)
                    (ReceiptStorage(true, store).prepare(uid, txDoc.id, jpeg) as PreparedReceipt.PrivateObject).metadata
                } finally { jpeg.fill(0) }
            } else null
            check(auth.currentUser?.uid == uid) { "Session changed" }

            val payload = mapOf(
                "userId" to uid,
                "userEmail" to user.email?.take(160)?.takeIf { it.isNotBlank() },
                "userName" to user.displayName?.take(120)?.takeIf { it.isNotBlank() },
                "reference" to reference,
                "type" to "DEPOSIT",
                "status" to "PENDING",
                "amount" to amount,
                "playerId" to playerId.trim(),
                "paymentMethod" to paymentMethod.trim(),
                "agentAccountLabel" to destination.displayLabel.take(140),
                "agentAccountNumber" to destination.accountNumber.take(64),
                "receiptKey" to receiptKey?.trim()?.take(128)?.takeIf { it.isNotBlank() },
                "slipImageBase64" to if (objectMode) null else cleanSlip,
                "receiptStoragePath" to receipt?.storagePath,
                "receiptSha256" to receipt?.sha256,
                "receiptSizeBytes" to receipt?.sizeBytes,
                "receiptMimeType" to if (objectMode) "image/jpeg" else null,
                "receiptUploadedAt" to if (objectMode) FieldValue.serverTimestamp() else null,
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            ).filterValues { it != null } as Map<String, Any>

            val notifDoc = db.collection("users").document(uid)
                .collection("notifications").document(request.id)
            val notifPayload = mapOf(
                "title" to "Deposit Request Sent",
                "message" to "$reference · LKR $amount submitted. Track your request in the app.",
                "type" to "SUBMITTED",
                "transactionRef" to reference,
                "read" to false,
                "createdAt" to FieldValue.serverTimestamp()
            )
            db.batch().set(txDoc, payload).set(notifDoc, notifPayload).commit().await()
            pending.acknowledge(uid, "DEPOSIT", reference)

            Result.success(reference)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!isTransientFirestoreError(e)) {
                auth.currentUser?.uid?.let { runCatching { pending.clear(it, "DEPOSIT") } }
            }
            handleFirestoreError(e, OperationType.CREATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun createWithdrawal(
        amount: Long,
        playerId: String,
        securityCode: String,
        bank: String,
        accountNumber: String,
        accountName: String,
        contactNumber: String
    ): Result<String> {
        var docPath = "transactions"
        return try {
            val user = auth.currentUser
                ?: throw IllegalStateException("User must be signed in with Google before submitting.")
            val uid = user.uid
            require(amount in 1000L..500000L) { "Amount must be between LKR 1,000 and 500,000" }
            require(playerId.trim().length in 4..64) { "Invalid 1xBet Player ID" }
            require(securityCode.trim().length in 1..128) { "Security code is required" }
            require(bank.trim().length in 1..100) { "Bank is required" }
            require(accountNumber.trim().length in 6..64) { "Valid bank account number is required" }
            require(accountName.trim().length in 2..120) { "Account holder name is required" }

            validateCurrentAmount(uid, amount)
            val requestFields = listOf(
                amount, playerId.trim(), bank.trim(), accountNumber.trim(),
                accountName.trim(), contactNumber.trim(), securityCode.trim()
            )
            val (request, alreadySubmitted) = resolveOrBeginRequest(uid, "WITHDRAWAL", requestFields)
            val reference = request.reference
            if (alreadySubmitted) {
                pending.acknowledge(uid, "WITHDRAWAL", reference)
                return Result.success(reference)
            }

            val keyConfig = if (BuildConfig.WITHDRAWAL_CODE_ENCRYPTION_ENABLED) {
                docPath = "withdrawal_keys/active"
                db.collection("withdrawal_keys").document("active").get(Source.SERVER).await()
            } else null
            if (keyConfig != null && keyConfig.exists() && keyConfig.getBoolean("enabled") != true) {
                throw WithdrawalFailure(WithdrawalFailureKind.ENCRYPTION_UNAVAILABLE)
            }
            val useEncryptedEnvelope = keyConfig != null && keyConfig.exists() && keyConfig.getBoolean("enabled") == true

            val txDoc = db.collection("transactions").document(request.id)
            docPath = txDoc.path
            var sealedEnvelope: WithdrawalSecretEnvelope.Sealed? = null

            if (useEncryptedEnvelope) {
                val keyId: String
                val recipient: RSAPublicKey
                try {
                    keyId = requireNotNull(keyConfig!!.getString("keyId"))
                    require(Regex("[A-Za-z0-9_-]{1,128}").matches(keyId))
                    val publicKey = requireNotNull(keyConfig.getString("publicKeySpki"))
                    require(publicKey.length in 1..2048)
                    recipient = KeyFactory.getInstance("RSA").generatePublic(
                        X509EncodedKeySpec(Base64.getDecoder().decode(publicKey))
                    ) as RSAPublicKey
                    require(recipient.modulus.bitLength() in setOf(2048, 3072, 4096))
                } catch (_: Exception) {
                    throw WithdrawalFailure(WithdrawalFailureKind.ENCRYPTION_UNAVAILABLE)
                }
                sealedEnvelope = try {
                    WithdrawalSecretEnvelope.seal(securityCode.trim(), uid, txDoc.id, keyId, recipient)
                } catch (_: Exception) {
                    throw WithdrawalFailure(WithdrawalFailureKind.ENCRYPTION_UNAVAILABLE)
                }
            }
            check(auth.currentUser?.uid == uid) { "Session changed" }

            val payload = mapOf(
                "userId" to uid,
                "userEmail" to user.email?.take(160)?.takeIf { it.isNotBlank() },
                "userName" to user.displayName?.take(120)?.takeIf { it.isNotBlank() },
                "reference" to reference,
                "type" to "WITHDRAWAL",
                "status" to "PENDING",
                "amount" to amount,
                "playerId" to playerId.trim(),
                "paymentMethod" to "Bank payout",
                "encryptedWithdrawal" to if (useEncryptedEnvelope) true else null,
                "securityCode" to if (useEncryptedEnvelope) null else securityCode.trim().take(128),
                "bank" to bank.trim(),
                "accountNumber" to accountNumber.trim(),
                "accountName" to accountName.trim(),
                "contactNumber" to contactNumber.trim().take(32).takeIf { it.isNotBlank() },
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            ).filterValues { it != null } as Map<String, Any>

            val notifDoc = db.collection("users").document(uid)
                .collection("notifications").document(request.id)
            val notifPayload = mapOf(
                "title" to "Withdrawal Request Sent",
                "message" to "$reference · LKR $amount submitted to $bank.",
                "type" to "SUBMITTED",
                "transactionRef" to reference,
                "read" to false,
                "createdAt" to FieldValue.serverTimestamp()
            )
            val batch = db.batch().set(txDoc, payload).set(notifDoc, notifPayload)
            sealedEnvelope?.let { envelope ->
                batch.set(txDoc.collection("private").document("withdrawal"), mapOf(
                    "version" to envelope.version,
                    "keyId" to envelope.keyId,
                    "wrappedKey" to envelope.wrappedKey,
                    "nonce" to envelope.nonce,
                    "ciphertext" to envelope.ciphertext,
                    "createdAt" to FieldValue.serverTimestamp()
                ))
            }
            batch.commit().await()
            pending.acknowledge(uid, "WITHDRAWAL", reference)

            Result.success(reference)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!isTransientFirestoreError(e)) {
                auth.currentUser?.uid?.let { runCatching { pending.clear(it, "WITHDRAWAL") } }
            }
            handleFirestoreError(e, OperationType.CREATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun loadReceipt(tx: FirestoreTransaction): String? {
        val uid = requireUserId()
        if (tx.receiptStoragePath == null) return tx.slipImageBase64
        val size = requireNotNull(tx.receiptSizeBytes)
        require(size in 4..ReceiptStorage.MAX_BYTES.toLong())
        val metadata = ReceiptObjectMetadata(tx.receiptStoragePath, size.toInt(), requireNotNull(tx.receiptSha256))
        val store = WorkerReceiptStore(BuildConfig.PRIVATE_RECEIPT_BASE_URL, auth)
        val bytes = ReceiptStorage(true, store).load(tx.userId, tx.id, metadata)
        try {
            check(auth.currentUser?.uid == uid) { "Session changed" }
            return Base64.getEncoder().encodeToString(bytes)
        } finally { bytes.fill(0) }
    }

    suspend fun findTransactionByReference(
        userId: String,
        isAdmin: Boolean,
        reference: String
    ): Result<FirestoreTransaction?> {
        val path = "transactions"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            val cleanRef = reference.trim().uppercase()
            val query = if (isAdmin) {
                db.collection(path)
            } else {
                db.collection(path).whereEqualTo("userId", uid)
            }
            val matches = query.whereEqualTo("reference", cleanRef).limit(2).get(Source.SERVER).await()
                .toObjects(FirestoreTransaction::class.java, DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
            check(matches.size <= 1) { "Ambiguous transaction reference" }
            Result.success(matches.singleOrNull())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.LIST, path)
            Result.failure(e)
        }
    }

    suspend fun updateTransactionAndNotifyPlayer(
        tx: FirestoreTransaction,
        newStatus: TransactionStatus,
        agentNote: String? = null,
        rejectionReason: String? = null
    ): Result<Unit> {
        val path = "transactions/${tx.id}"
        return try {
            val actor = requireUserId()
            require(tx.id.isNotBlank()) { "Transaction ID cannot be blank" }
            require(tx.userId.isNotBlank()) { "Transaction owner ID cannot be blank" }

            require(AdminReviewPolicy.allows(tx, newStatus)) { "Review action unavailable" }
            require(newStatus != TransactionStatus.REJECTED || !rejectionReason.isNullOrBlank()) {
                "Rejection reason required"
            }
            val updates = mutableMapOf<String, Any>(
                "status" to newStatus.name,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            agentNote?.trim()?.take(300)?.takeIf { it.isNotBlank() }?.let {
                updates["agentNote"] = it
            }
            rejectionReason?.trim()?.take(300)?.takeIf { it.isNotBlank() }?.let {
                updates["rejectionReason"] = it
            }

            val isDeposit = tx.type == "DEPOSIT"
            val title = when (newStatus) {
                TransactionStatus.COMPLETED ->
                    if (isDeposit) "Deposit Credited via MobCash" else "Withdrawal Payout Sent"
                TransactionStatus.PROCESSING ->
                    if (isDeposit) "Deposit Verifying (MobCash)" else "Withdrawal Processing"
                TransactionStatus.REJECTED -> "Request Rejected"
                TransactionStatus.PENDING -> "Request Updated"
            }

            val detailText = when (newStatus) {
                TransactionStatus.COMPLETED ->
                    agentNote?.takeIf { it.isNotBlank() }
                        ?: if (isDeposit) {
                            "LKR ${tx.amount} has been credited to 1xBet ID ${tx.playerId}."
                        } else {
                            "LKR ${tx.amount} payout marked completed."
                        }
                TransactionStatus.PROCESSING ->
                    agentNote?.takeIf { it.isNotBlank() }
                        ?: "Agent is processing your ${tx.type.lowercase()} of LKR ${tx.amount}."
                TransactionStatus.REJECTED ->
                    rejectionReason?.takeIf { it.isNotBlank() } ?: "Rejected by agent."
                TransactionStatus.PENDING -> "Status returned to pending."
            }

            val notifDoc = db.collection("users").document(tx.userId)
                .collection("notifications").document()
            val notifPayload = mapOf(
                "title" to title,
                "message" to "${tx.reference} · $detailText".take(400),
                "type" to newStatus.name,
                "transactionRef" to tx.reference,
                "read" to false,
                "createdAt" to FieldValue.serverTimestamp()
            )
            val txDoc = db.collection("transactions").document(tx.id)
            val membership = db.collection("admins").document(actor)
            db.runTransaction { transaction ->
                check(auth.currentUser?.uid == actor) { "Session changed" }
                check(transaction.get(membership).exists()) { "Admin authorization required" }
                val current = checkNotNull(transaction.get(txDoc).toObject(FirestoreTransaction::class.java))
                check(current.userId == tx.userId && current.reference == tx.reference &&
                    current.status == tx.status && current.updatedAt == tx.updatedAt) { "Review is stale" }
                check(AdminReviewPolicy.allows(current, newStatus)) { "Review action unavailable" }
                transaction.update(txDoc, updates)
                transaction.set(notifDoc, notifPayload)
                Unit
            }.await()

            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun markNotificationAsRead(userId: String, notificationId: String): Result<Unit> {
        val path = "users/$userId/notifications/$notificationId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            require(notificationId.isNotBlank()) { "Notification ID required" }
            db.collection("users").document(uid)
                .collection("notifications").document(notificationId)
                .update(mapOf("read" to true))
                .await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun markAllNotificationsAsRead(userId: String, unreadIds: List<String>): Result<Unit> {
        val path = "users/$userId/notifications"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            if (unreadIds.isEmpty()) return Result.success(Unit)
            val batch = db.batch()
            unreadIds.forEach { notifId ->
                if (notifId.isNotBlank()) {
                    val ref = db.collection("users").document(uid)
                        .collection("notifications").document(notifId)
                    batch.update(ref, mapOf("read" to true))
                }
            }
            batch.commit().await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun saveUserProfile(userId: String, name: String, playerId: String): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            val cleanName = name.trim().take(100)
            val cleanPlayerId = playerId.trim().take(64)
            require(cleanName.length in 1..100) { "Name must be 1 to 100 characters" }
            require(cleanPlayerId.length in 4..64) { "Player ID must be at least 4 characters" }

            val docRef = db.collection("users").document(uid)
            db.runTransaction { transaction ->
                check(auth.currentUser?.uid == uid) { "Session changed" }
                val snapshot = transaction.get(docRef)
                if (snapshot.exists()) {
                    val existing = snapshot.toObject(FirestoreUserProfile::class.java)
                    val updatedIds = buildUpdatedPlayerIds(existing?.savedPlayerIds.orEmpty(), cleanPlayerId)
                    transaction.update(docRef,
                        mapOf(
                            "name" to cleanName,
                            "playerId" to cleanPlayerId,
                            "savedPlayerIds" to updatedIds,
                            "updatedAt" to FieldValue.serverTimestamp()
                        )
                    )
                } else {
                    transaction.set(docRef,
                        mapOf(
                            "userId" to uid,
                            "name" to cleanName,
                            "playerId" to cleanPlayerId,
                            "savedPlayerIds" to listOf(cleanPlayerId),
                            "savedBankPresets" to emptyList<Map<String, Any>>(),
                            "createdAt" to FieldValue.serverTimestamp(),
                            "updatedAt" to FieldValue.serverTimestamp()
                        )
                    )
                }
                Unit
            }.await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, path)
            Result.failure(e)
        }
    }

    suspend fun savePlayerIdPreset(
        userId: String,
        defaultName: String,
        newPlayerId: String
    ): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            val cleanId = newPlayerId.trim().take(64)
            require(cleanId.length in 4..64) { "Player ID must be at least 4 characters" }
            val fallbackName = defaultName.trim().take(100).ifBlank { "Player" }

            val docRef = db.collection("users").document(uid)
            db.runTransaction { transaction ->
                check(auth.currentUser?.uid == uid) { "Session changed" }
                val snapshot = transaction.get(docRef)
                if (snapshot.exists()) {
                    val existing = snapshot.toObject(FirestoreUserProfile::class.java)
                    val updatedIds = buildUpdatedPlayerIds(existing?.savedPlayerIds.orEmpty(), cleanId)
                    val nextDefaultId = existing?.playerId?.takeIf { it.isNotBlank() } ?: cleanId
                    transaction.update(docRef,
                        mapOf(
                            "playerId" to nextDefaultId,
                            "savedPlayerIds" to updatedIds,
                            "updatedAt" to FieldValue.serverTimestamp()
                        )
                    )
                } else {
                    transaction.set(docRef,
                        mapOf(
                            "userId" to uid,
                            "name" to fallbackName,
                            "playerId" to cleanId,
                            "savedPlayerIds" to listOf(cleanId),
                            "savedBankPresets" to emptyList<Map<String, Any>>(),
                            "createdAt" to FieldValue.serverTimestamp(),
                            "updatedAt" to FieldValue.serverTimestamp()
                        )
                    )
                }
                Unit
            }.await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, path)
            Result.failure(e)
        }
    }

    suspend fun removePlayerIdPreset(userId: String, playerIdToRemove: String): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            val docRef = db.collection("users").document(uid)
            db.runTransaction { transaction ->
                check(auth.currentUser?.uid == uid) { "Session changed" }
                val snapshot = transaction.get(docRef)
                if (!snapshot.exists()) return@runTransaction Unit
                val existing = snapshot.toObject(FirestoreUserProfile::class.java)
                val updatedIds = existing?.savedPlayerIds.orEmpty().filterNot { it == playerIdToRemove }
                transaction.update(docRef,
                    mapOf(
                        "savedPlayerIds" to updatedIds,
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                )
                Unit
            }.await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun saveBankPreset(
        userId: String,
        defaultName: String,
        defaultPlayerId: String,
        bank: String,
        accountNumber: String,
        accountName: String?,
        contactNumber: String?
    ): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            val cleanBank = bank.trim().take(100)
            val cleanAcc = accountNumber.trim().take(64)
            val cleanAccName = accountName?.trim()?.take(120)?.takeIf { it.isNotBlank() }
            val cleanContact = contactNumber?.trim()?.take(32)?.takeIf { it.isNotBlank() }
            require(cleanBank.isNotEmpty()) { "Select a bank first" }
            require(cleanAcc.length >= 6) { "Enter a valid bank account number (at least 6 digits)" }
            val fallbackName = defaultName.trim().take(100).ifBlank { "Player" }
            val fallbackPlayerId = defaultPlayerId.trim().take(64)

            val newPreset = SavedBankPreset(
                id = UUID.randomUUID().toString().replace("-", "").take(12),
                bank = cleanBank,
                accountNumber = cleanAcc,
                accountName = cleanAccName,
                contactNumber = cleanContact
            )

            val docRef = db.collection("users").document(uid)
            db.runTransaction { transaction ->
                check(auth.currentUser?.uid == uid) { "Session changed" }
                val snapshot = transaction.get(docRef)
                if (snapshot.exists()) {
                    val existing = snapshot.toObject(FirestoreUserProfile::class.java)
                    val updatedPresets = buildUpdatedBankPresets(existing?.savedBankPresets.orEmpty(), newPreset)
                    transaction.update(docRef,
                        mapOf(
                            "savedBankPresets" to updatedPresets.map { it.toFirestoreMap() },
                            "updatedAt" to FieldValue.serverTimestamp()
                        )
                    )
                } else {
                    val initialIds = if (fallbackPlayerId.length >= 4) listOf(fallbackPlayerId) else emptyList()
                    transaction.set(docRef,
                        mapOf(
                            "userId" to uid,
                            "name" to fallbackName,
                            "playerId" to fallbackPlayerId,
                            "savedPlayerIds" to initialIds,
                            "savedBankPresets" to listOf(newPreset.toFirestoreMap()),
                            "createdAt" to FieldValue.serverTimestamp(),
                            "updatedAt" to FieldValue.serverTimestamp()
                        )
                    )
                }
                Unit
            }.await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, path)
            Result.failure(e)
        }
    }

    suspend fun removeBankPreset(userId: String, presetId: String): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            val docRef = db.collection("users").document(uid)
            db.runTransaction { transaction ->
                check(auth.currentUser?.uid == uid) { "Session changed" }
                val snapshot = transaction.get(docRef)
                if (!snapshot.exists()) return@runTransaction Unit
                val existing = snapshot.toObject(FirestoreUserProfile::class.java)
                val updatedPresets = existing?.savedBankPresets.orEmpty().filterNot { it.id == presetId }
                transaction.update(docRef,
                    mapOf(
                        "savedBankPresets" to updatedPresets.map { it.toFirestoreMap() },
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                )
                Unit
            }.await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    private fun buildUpdatedPlayerIds(existing: List<String>, newId: String): List<String> =
        (listOf(newId) + existing.filterNot { it == newId }).take(10)

    private fun buildUpdatedBankPresets(
        existing: List<SavedBankPreset>,
        newPreset: SavedBankPreset
    ): List<SavedBankPreset> {
        val deduplicated = existing.filterNot {
            it.bank.equals(newPreset.bank, ignoreCase = true) &&
                it.accountNumber == newPreset.accountNumber
        }
        return (listOf(newPreset) + deduplicated).take(10)
    }

    private fun SavedBankPreset.toFirestoreMap(): Map<String, Any> = mapOf(
        "id" to id,
        "bank" to bank,
        "accountNumber" to accountNumber,
        "accountName" to accountName?.takeIf { it.isNotBlank() },
        "contactNumber" to contactNumber?.takeIf { it.isNotBlank() }
    ).filterValues { it != null } as Map<String, Any>

    private fun destinationFields(acc: AgentDestinationAccount) = mapOf(
        "id" to acc.id, "bankName" to acc.bankName, "branch" to acc.branch,
        "accountHolder" to acc.accountHolder, "accountNumber" to acc.accountNumber, "method" to acc.method
    )

    private fun configFields(cfg: FirestoreAppConfig) = mapOf(
        "whatsappNumber" to cfg.whatsappNumber, "minTransaction" to cfg.minTransaction,
        "maxTransaction" to cfg.maxTransaction, "promoCode" to cfg.promoCode,
        "agentAccounts" to cfg.effectiveAgentAccounts().map(::destinationFields),
        "updatedAt" to FieldValue.serverTimestamp()
    )

    suspend fun saveAppConfig(
        whatsappNumber: String, minTransaction: Long, maxTransaction: Long, promoCode: String
    ): Result<Unit> {
        val path = "app_config/settings"
        return try {
            val uid = requireUserId()
            val cleanWa = whatsappNumber.trim()
            val cleanPromo = promoCode.trim()
            require(cleanWa.length in 8..24 && cleanPromo.length in 1..32) { "Invalid WhatsApp number or promo code" }
            require(minTransaction in 1000L..500000L && maxTransaction in minTransaction..500000L) { "Invalid transaction limits" }
            val ref = db.collection("app_config").document("settings")
            db.runTransaction { tx ->
                check(auth.currentUser?.uid == uid)
                check(tx.get(db.collection("admins").document(uid)).exists()) { "Admin permission required" }
                val snapshot = tx.get(ref)
                val current = if (snapshot.exists()) requireNotNull(snapshot.toObject(FirestoreAppConfig::class.java)) else FirestoreAppConfig()
                val updated = current.copy(whatsappNumber=cleanWa, minTransaction=minTransaction,
                    maxTransaction=maxTransaction, promoCode=cleanPromo)
                if (snapshot.exists()) tx.update(ref, mapOf(
                    "whatsappNumber" to cleanWa, "minTransaction" to minTransaction, "maxTransaction" to maxTransaction,
                    "promoCode" to cleanPromo, "updatedAt" to FieldValue.serverTimestamp()
                )) else tx.set(ref, configFields(updated))
            }.await()
            Result.success(Unit)
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { handleFirestoreError(e, OperationType.WRITE, path); Result.failure(e) }
    }

    suspend fun changeAgentAccount(
        account: AgentDestinationAccount?, removeId: String?, expected: AgentDestinationAccount?
    ): Result<Unit> {
        val path = "app_config/settings"
        return try {
            val uid = requireUserId()
            val ref = db.collection("app_config").document("settings")
            db.runTransaction { tx ->
                check(auth.currentUser?.uid == uid)
                check(tx.get(db.collection("admins").document(uid)).exists()) { "Admin permission required" }
                val snapshot = tx.get(ref)
                val current = if (snapshot.exists()) requireNotNull(snapshot.toObject(FirestoreAppConfig::class.java)) else FirestoreAppConfig()
                val accounts = AgentAccountChanges.apply(current.effectiveAgentAccounts(), account, removeId, expected)
                if (snapshot.exists()) tx.update(ref, mapOf(
                    "agentAccounts" to accounts.map(::destinationFields), "updatedAt" to FieldValue.serverTimestamp()
                )) else tx.set(ref, configFields(current.copy(agentAccounts=accounts)))
            }.await()
            Result.success(Unit)
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { handleFirestoreError(e, OperationType.WRITE, path); Result.failure(e) }
    }

    private companion object {
        const val OWNER_ADMIN_EMAIL = "lakmalsujith25@gmail.com"
    }

}


// Staging-only cache policy. No destructive clearing of prior persisted writes.
internal object FirestoreInstanceFactory {
    private val instances = mutableMapOf<String, FirebaseFirestore>()

    @Synchronized fun get(databaseId: String): FirebaseFirestore =
        instances.getOrPut(databaseId) {
            FirebaseFirestore.getInstance(databaseId).also { db ->
                if (BuildConfig.MEMORY_CACHE_ENABLED) {
                    db.firestoreSettings = FirebaseFirestoreSettings.Builder(db.firestoreSettings)
                        .setLocalCacheSettings(MemoryCacheSettings.newBuilder().build()).build()
                }
            }
        }
}

internal fun configuredFirestore(databaseId: String): FirebaseFirestore = FirestoreInstanceFactory.get(databaseId)
