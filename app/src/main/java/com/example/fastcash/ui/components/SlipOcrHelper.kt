package com.example.fastcash.ui.components

import android.graphics.BitmapFactory
import android.util.Log
import com.example.fastcash.data.model.AgentDestinationAccount
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

data class SlipOcrResult(
    val detectedAmount: Long? = null,
    val detectedAccount: AgentDestinationAccount? = null,
    val detectedMethod: String? = null,
    val detectedReference: String? = null,
    val transactionDate: String? = null,
    val paymentStatus: String? = null,
    val transferType: String? = null,
    val sender: String? = null,
    val senderBank: String? = null,
    val senderAccount: String? = null,
    val recipientBank: String? = null,
    val recipientAccount: String? = null,
    val recipientName: String? = null,
    val remarks: String? = null
) {
    val hasAnyMatch: Boolean
        get() = detectedAmount != null || detectedAccount != null || detectedMethod != null || detectedReference != null ||
            transactionDate != null || paymentStatus != null || sender != null || recipientName != null
}

object SlipOcrHelper {
    private const val TAG = "SlipOcrHelper"

    private val CURRENCY_LINE_KEYWORDS = listOf(
        "lkr", "rs", "amount", "transfer", "total", "paid", "sent", "value", "deposit", "credit"
    )
    private val REFERENCE_PATTERNS = listOf(
        Regex("""\b(FT[A-Z0-9]{5,18})\b""", RegexOption.IGNORE_CASE),
        Regex("""\bTRANSACTION\s+ID\s*[:#-]?\s*([A-Z0-9-]{5,24})\b""", RegexOption.IGNORE_CASE),
        Regex("""\b(?:REF(?:ERENCE)?|TRX|TXN|SLIP|TRACE|RECEIPT)\s*(?:NO|ID|#|:|-)?\s*[:#-]?\s*([A-Z0-9-]{5,24})\b""", RegexOption.IGNORE_CASE)
    )
    private val AMOUNT_PATTERN = Regex(
        """(?i)(?:(?:LKR|Rs\.?)\s*)?(\d{1,3}(?:,\d{3})+|\d{4,6})(?:\.(\d{2}))?\b"""
    )

    private val KNOWN_SLIP_LABELS = setOf(
        "transaction summary",
        "transaction date & time", "transaction date and time",
        "date & time", "date and time", "date/time",
        "transaction date", "transfer date", "tran date", "txn date", "payment date", "value date", "created on", "timestamp",
        "transaction time", "tran time", "txn time", "date", "time",
        "transaction id", "reference no", "reference", "trx id", "txn id",
        "transaction type", "type",
        "from", "sender name", "sender's name", "sender", "from bank", "sender bank", "sender's bank", "from account", "sender account",
        "to", "to bank", "beneficiary bank", "recipient bank", "to account", "beneficiary account", "recipient account", "account no",
        "recipient", "recipient name", "beneficiary name", "account holder",
        "remarks", "remark", "description", "narration",
        "amount", "transfer amount", "transaction amount", "total amount", "total", "fee", "charges",
        "transaction status", "status"
    )
    private val DATE_TIME_REGEX = Regex(
        """\b((?:\d{4}[-/.]\d{2}[-/.]\d{2}|\d{1,2}[-/. ]\d{1,2}[-/. ]\d{2,4}|\d{1,2}[-/ ][A-Za-z]{3,9}[-/ ]\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{2,4})(?:\s*,?\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)?)\b""",
        RegexOption.IGNORE_CASE
    )
    private val TIME_ONLY_REGEX = Regex("""\b(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\b""", RegexOption.IGNORE_CASE)

    suspend fun extractDepositDetails(
        jpegBytes: ByteArray,
        agentAccounts: List<AgentDestinationAccount>,
        minAmount: Long,
        maxAmount: Long
    ): SlipOcrResult = withContext(Dispatchers.Default) {
        val bitmap = BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.size)
            ?: return@withContext SlipOcrResult()
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        try {
            val image = InputImage.fromBitmap(bitmap, 0)
            val visionText = recognizer.process(image).await()
            val structuredText = buildVisualRowsText(visionText)
            if (structuredText.isBlank()) {
                return@withContext SlipOcrResult()
            }
            parseOcrText(
                rawText = structuredText,
                agentAccounts = agentAccounts,
                minAmount = minAmount,
                maxAmount = maxAmount
            )
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "On-device slip OCR scan failed")
            SlipOcrResult()
        } finally {
            runCatching { recognizer.close() }
            if (!bitmap.isRecycled) {
                bitmap.recycle()
            }
        }
    }

    /**
     * Reconstructs top-to-bottom, left-to-right visual rows from ML Kit bounding boxes so
     * two-column receipts (e.g., iPay Transaction Summary) keep each label paired with its value.
     */
    private fun buildVisualRowsText(visionText: Text): String {
        val boxedLines = visionText.textBlocks
            .flatMap { it.lines }
            .mapNotNull { line ->
                val box = line.boundingBox ?: return@mapNotNull null
                val clean = line.text.trim()
                if (clean.isEmpty()) null else Triple(box, clean, box.centerY())
            }
        if (boxedLines.isEmpty()) return visionText.text

        val sorted = boxedLines.sortedWith(compareBy({ it.third }, { it.first.left }))
        val rows = mutableListOf<MutableList<Triple<android.graphics.Rect, String, Int>>>()
        for (item in sorted) {
            val lastRow = rows.lastOrNull()
            if (lastRow == null) {
                rows.add(mutableListOf(item))
            } else {
                val refItem = lastRow.first()
                val tolerance = max(min(refItem.first.height(), item.first.height()) * 0.55f, 14f)
                if (abs(item.third - refItem.third) <= tolerance) {
                    lastRow.add(item)
                } else {
                    rows.add(mutableListOf(item))
                }
            }
        }

        return rows.joinToString("\n") { row ->
            val ordered = row.sortedBy { it.first.left }
            if (ordered.size >= 2) {
                val leftText = ordered.first().second.trimEnd(':', '#', '-').trim()
                val rightText = ordered.drop(1).joinToString(" ") { it.second }
                if (leftText.lowercase() in KNOWN_SLIP_LABELS) {
                    "$leftText: $rightText"
                } else {
                    ordered.joinToString(" ") { it.second }
                }
            } else {
                ordered.first().second
            }
        }
    }

    internal fun parseOcrText(
        rawText: String,
        agentAccounts: List<AgentDestinationAccount>,
        minAmount: Long,
        maxAmount: Long
    ): SlipOcrResult {
        val normalizedLower = rawText.lowercase()
        val digitsOnly = rawText.filter { it.isDigit() }

        val transferType = labeledValue(rawText, "transaction type", "type")
        val toBlock = labeledBlock(rawText, "to")
        val recipientBank = labeledValue(rawText, "to bank", "beneficiary bank", "recipient bank")
            ?: toBlock.firstOrNull { line -> line.any(Char::isLetter) }
        val recipientAccount = labeledValue(rawText, "to account", "beneficiary account", "recipient account")
            ?: toBlock.firstOrNull { line -> line.filter(Char::isDigit).length >= 8 && line.none(Char::isLetter) }

        val isBankTransfer = transferType?.contains("fund transfer", ignoreCase = true) == true ||
            recipientBank != null || recipientAccount != null

        val matchedAccount = matchDestinationAccount(
            lowerText = normalizedLower,
            digitsOnly = digitsOnly,
            agentAccounts = agentAccounts,
            isBankTransfer = isBankTransfer,
            recipientBank = recipientBank
        )

        val matchedMethod = when {
            normalizedLower.contains("ipay") && !transferType.isNullOrBlank() -> "iPay $transferType"
            normalizedLower.contains("ipay") && isBankTransfer -> "iPay Fund Transfer"
            matchedAccount != null -> matchedAccount.method
            normalizedLower.contains("ipay") -> "iPay wallet"
            normalizedLower.contains("cdm") || normalizedLower.contains("cash deposit") -> "Cash deposit"
            else -> null
        }

        val matchedAmount = extractBestAmount(
            rawText = rawText,
            agentAccounts = agentAccounts,
            minAmount = minAmount,
            maxAmount = maxAmount
        )

        val matchedReference = extractReference(rawText)

        val fromBlock = labeledBlock(rawText, "from", "sender's name", "sender name", "sender")
        val senderName = fromBlock.firstOrNull()
        val senderDetail = fromBlock.drop(1).joinToString(" ").takeIf { it.isNotBlank() }

        val recipientName = labeledValue(rawText, "recipient name", "beneficiary name", "account holder", "recipient")
        val extractedDateTime = extractDateTime(rawText)

        return SlipOcrResult(
            detectedAmount = matchedAmount,
            detectedAccount = matchedAccount,
            detectedMethod = matchedMethod,
            detectedReference = matchedReference,
            transactionDate = extractedDateTime,
            paymentStatus = labeledValue(rawText, "transaction status", "status"),
            transferType = transferType,
            sender = senderName,
            senderBank = labeledValue(rawText, "from bank", "sender's bank", "sender bank"),
            senderAccount = labeledValue(rawText, "from account", "sender account") ?: senderDetail,
            recipientBank = recipientBank,
            recipientAccount = recipientAccount,
            recipientName = recipientName,
            remarks = labeledValue(rawText, "remarks", "remark", "description", "narration")
        )
    }

    private fun labeledBlock(rawText: String, vararg labels: String): List<String> {
        // Match explicit labels only (inline or multi-line block); never invent transaction details.
        val lines = rawText.lines().map { it.trim() }.filter { it.isNotBlank() }
        for (label in labels) {
            val inlineDelimiterRegex = Regex("(?i)^" + Regex.escape(label) + "\\s*[:#-]\\s*(.+)$")
            val inlineSpaceRegex = Regex("(?i)^" + Regex.escape(label) + "\\s{2,}(.+)$")
            val exactLabelRegex = Regex("(?i)^" + Regex.escape(label) + "\\s*[:#-]?$")
            for (i in lines.indices) {
                val inlineCandidate = (
                    inlineDelimiterRegex.find(lines[i])?.groupValues?.getOrNull(1)
                        ?: inlineSpaceRegex.find(lines[i])?.groupValues?.getOrNull(1)
                    )?.trim()?.take(140)
                if (!inlineCandidate.isNullOrBlank() && inlineCandidate != "-") {
                    val collected = mutableListOf(inlineCandidate)
                    for (j in (i + 1) until minOf(i + 3, lines.size)) {
                        if (isStopLine(lines[j])) break
                        collected.add(lines[j].take(140))
                    }
                    return collected
                }
                if (exactLabelRegex.matches(lines[i])) {
                    val collected = mutableListOf<String>()
                    for (j in (i + 1) until minOf(i + 4, lines.size)) {
                        if (isStopLine(lines[j])) break
                        if (lines[j] != "-") collected.add(lines[j].take(140))
                    }
                    if (collected.isNotEmpty()) return collected
                }
            }
        }
        return emptyList()
    }

    private fun isStopLine(line: String): Boolean {
        val cleaned = line.lowercase().trimEnd(':', '#', '-').trim()
        if (cleaned in KNOWN_SLIP_LABELS) return true
        if (cleaned.startsWith("*this is") || cleaned.startsWith("this transaction") || cleaned.startsWith("generated on")) {
            return true
        }
        // Check if the line begins with "Known Label: value" or "Known Label  value"
        for (known in KNOWN_SLIP_LABELS) {
            if (cleaned.startsWith("$known:") || cleaned.startsWith("$known ") && cleaned.length > known.length + 2) {
                val rest = cleaned.removePrefix(known).trimStart()
                if (rest.startsWith(":") || rest.startsWith("#") || rest.startsWith("-")) return true
            }
        }
        // Any "Field Label: value" line (excluding timestamps like "08:15 AM" or "2023-11-08 07:51:36") starts a new field
        if (Regex("""^[a-z][a-z\s'/-]{1,30}:\s+\S+""").containsMatchIn(cleaned)) {
            return true
        }
        return false
    }

    private fun labeledValue(rawText: String, vararg labels: String): String? =
        labeledBlock(rawText, *labels).joinToString(" ").take(140).ifBlank { null }

    private fun matchDestinationAccount(
        lowerText: String,
        digitsOnly: String,
        agentAccounts: List<AgentDestinationAccount>,
        isBankTransfer: Boolean,
        recipientBank: String? = null
    ): AgentDestinationAccount? {
        // 1. Exact account number match (most reliable)
        agentAccounts.firstOrNull { acc ->
            val cleanNum = acc.accountNumber.filter { it.isDigit() }
            cleanNum.length >= 6 && digitsOnly.contains(cleanNum)
        }?.let { return it }

        // 2. Partial trailing number for iPay numbers (without leading 0)
        agentAccounts.filter { it.method == "iPay wallet" }.firstOrNull { acc ->
            val noLeadingZero = acc.accountNumber.trimStart('0')
            noLeadingZero.length >= 8 && digitsOnly.contains(noLeadingZero)
        }?.let { return it }

        val otherBanks = listOf(
            "seylan", "commercial", "hnb", "hatton", "ndb", "dfcc",
            "nsb", "ntb", "pan asia", "union bank", "amana", "cargills"
        )

        fun matchByBankText(text: String): AgentDestinationAccount? = when {
            text.contains("people") ->
                agentAccounts.firstOrNull { it.id == "pb_walasmulla" }
            text.contains("sampath") ->
                agentAccounts.firstOrNull { it.id == "sampath_neluwa" }
            text.contains("bank of ceylon") || Regex("""\bboc\b""").containsMatchIn(text) ->
                agentAccounts.firstOrNull { it.id == "boc_head_office" }
            else -> null
        }

        // 3. Explicit Beneficiary / To bank takes priority over Sender's bank
        val lowerRecipientBank = recipientBank?.lowercase().orEmpty()
        if (lowerRecipientBank.isNotBlank()) {
            matchByBankText(lowerRecipientBank)?.let { return it }
            if (otherBanks.any { lowerRecipientBank.contains(it) }) return null
        }

        // 4. Fallback bank / account holder keyword heuristics
        val hasOtherBank = otherBanks.any { lowerText.contains(it) }

        return when {
            lowerText.contains("people") || (lowerText.contains("walasmulla") && lowerText.contains("lakmal")) ->
                agentAccounts.firstOrNull { it.id == "pb_walasmulla" }
            lowerText.contains("sampath") || lowerText.contains("neluwa") || lowerText.contains("oshadhi") ->
                agentAccounts.firstOrNull { it.id == "sampath_neluwa" }
            lowerText.contains("bank of ceylon") || Regex("""\bboc\b""").containsMatchIn(lowerText) ->
                agentAccounts.firstOrNull { it.id == "boc_head_office" }
            lowerText.contains("ipay") && !isBankTransfer && !hasOtherBank ->
                agentAccounts.firstOrNull { it.id == "ipay_1" }
            else -> null
        }
    }

    private fun extractBestAmount(
        rawText: String,
        agentAccounts: List<AgentDestinationAccount>,
        minAmount: Long,
        maxAmount: Long
    ): Long? {
        val knownAccountSubstrings = agentAccounts.map { it.accountNumber.filter(Char::isDigit) }
        val scoredCandidates = mutableListOf<Pair<Int, Long>>()

        rawText.lines().forEach { line ->
            val trimmed = line.trim()
            if (trimmed.isBlank()) return@forEach
            val lower = trimmed.lowercase()

            // Skip obvious phone/account/date metadata lines unless they explicitly carry currency
            val hasCurrencyMarker = lower.contains("lkr") || lower.contains("rs")
            if (!hasCurrencyMarker && (lower.contains("a/c") || lower.contains("acc") || lower.contains("date") || lower.contains("time"))) {
                return@forEach
            }

            AMOUNT_PATTERN.findAll(trimmed).forEach { match ->
                val fullMatch = match.value
                val integerPart = match.groupValues[1].replace(",", "")
                val parsed = integerPart.toLongOrNull() ?: return@forEach
                if (parsed !in minAmount..maxAmount) return@forEach

                // Avoid mistaking a fragment of a known bank/iPay number or phone number for an amount
                if (knownAccountSubstrings.any { it.contains(integerPart) && !fullMatch.contains(',') && !fullMatch.contains('.') }) {
                    return@forEach
                }
                if (integerPart.startsWith("07") || integerPart.startsWith("947")) {
                    return@forEach
                }

                var score = 1
                if (fullMatch.contains("lkr", ignoreCase = true) || fullMatch.contains("rs", ignoreCase = true)) {
                    score += 6
                }
                if (match.groupValues[2].isNotEmpty()) {
                    score += 4 // .00 decimals strongly indicate a monetary figure
                }
                if (fullMatch.contains(",")) {
                    score += 2
                }
                if (CURRENCY_LINE_KEYWORDS.any { lower.contains(it) }) {
                    score += 3
                }
                // Round numbers ending in 00 are very common in LKR transfers
                if (parsed % 100L == 0L) {
                    score += 1
                }
                scoredCandidates.add(score to parsed)
            }
        }

        return scoredCandidates.maxByOrNull { it.first }?.second
    }

    private fun extractDateTime(rawText: String): String? {
        val combined = labeledValue(
            rawText,
            "transaction date & time", "transaction date and time",
            "date & time", "date and time", "date/time",
            "transaction date", "transfer date", "tran date", "txn date",
            "payment date", "value date", "created on", "timestamp"
        )
        if (!combined.isNullOrBlank()) {
            // If the labeled date doesn't already include a time, append a separate Time label if present
            if (!TIME_ONLY_REGEX.containsMatchIn(combined)) {
                val timePart = labeledValue(rawText, "time", "transaction time", "tran time")
                if (!timePart.isNullOrBlank()) {
                    return "$combined $timePart".take(140)
                }
            }
            return combined
        }

        val datePart = labeledValue(rawText, "date")
        val timePart = labeledValue(rawText, "time", "transaction time", "tran time")
        if (!datePart.isNullOrBlank() && !timePart.isNullOrBlank() && !TIME_ONLY_REGEX.containsMatchIn(datePart)) {
            return "$datePart $timePart".take(140)
        }
        if (!datePart.isNullOrBlank()) return datePart
        if (!timePart.isNullOrBlank()) return timePart

        // Fallback: unlabeled date (+ optional time) anywhere in the slip
        val candidates = DATE_TIME_REGEX.findAll(rawText).map { it.groupValues[1].trim() }.toList()
        return (candidates.firstOrNull { TIME_ONLY_REGEX.containsMatchIn(it) } ?: candidates.firstOrNull())?.take(140)
    }

    private fun extractReference(rawText: String): String? {
        for (pattern in REFERENCE_PATTERNS) {
            val match = pattern.find(rawText) ?: continue
            val candidate = match.groupValues.getOrNull(1)?.trim()?.take(64)
            if (!candidate.isNullOrBlank() && candidate.any(Char::isDigit)) {
                return candidate.uppercase()
            }
        }
        return null
    }
}
