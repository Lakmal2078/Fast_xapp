package com.example.fastcash.ui.components

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import androidx.core.content.FileProvider
import com.example.fastcash.data.model.FirestoreTransaction
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object DigitalReceiptHelper {

    fun shareDigitalReceipt(context: Context, tx: FirestoreTransaction): Boolean {
        return runCatching {
            val bitmap = renderReceiptBitmap(tx)
            val receiptsDir = File(context.cacheDir, "receipts").apply { mkdirs() }
            val safeRef = tx.reference.replace(Regex("[^A-Za-z0-9_-]"), "_")
            val file = File(receiptsDir, "receipt_$safeRef.png")
            FileOutputStream(file).use { out ->
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
            }
            bitmap.recycle()

            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                file
            )
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, "Fast Cash Receipt - ${tx.reference}")
                putExtra(
                    Intent.EXTRA_TEXT,
                    "Fast Cash Sri Lanka Receipt\nRef: ${tx.reference}\nAmount: LKR %,d\nStatus: ${tx.status}".format(tx.amount)
                )
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(shareIntent, "Share Digital Receipt")
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(chooser)
            true
        }.getOrDefault(false)
    }

    internal fun renderReceiptBitmap(tx: FirestoreTransaction): Bitmap {
        val width = 900
        val height = 1080
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)

        // Dark cyberpunk card background matching app theme
        canvas.drawColor(Color.parseColor("#0B0E14"))

        val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#00F0FF")
            style = Paint.Style.STROKE
            strokeWidth = 4f
        }
        canvas.drawRect(24f, 24f, width - 24f, height - 24f, borderPaint)

        val kickerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#00F0FF")
            textSize = 24f
            typeface = Typeface.MONOSPACE
        }
        val titlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = 44f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }
        val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#9BA3B4")
            textSize = 24f
            typeface = Typeface.MONOSPACE
        }
        val valuePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = 32f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }
        val amountPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#00F0FF")
            textSize = 52f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        }
        val dividerPaint = Paint().apply {
            color = Color.parseColor("#33FFFFFF")
            strokeWidth = 2f
        }

        var y = 96f
        canvas.drawText("FAST CASH SRI LANKA // DIGITAL RECEIPT", 56f, y, kickerPaint)
        y += 58f
        canvas.drawText(tx.reference, 56f, y, titlePaint)
        y += 42f
        canvas.drawLine(56f, y, width - 56f, y, dividerPaint)

        y += 64f
        canvas.drawText("AMOUNT", 56f, y, labelPaint)
        y += 58f
        canvas.drawText("LKR %,d".format(tx.amount), 56f, y, amountPaint)

        val dateStr = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.getDefault())
            .format(Date(tx.timestampMillis))

        val rows = buildList {
            add("STATUS" to tx.status)
            add("TYPE" to tx.type)
            add("1XBET PLAYER ID" to tx.playerId)
            add("PAYMENT METHOD" to tx.paymentMethod)
            if (!tx.agentAccountLabel.isNullOrBlank()) {
                add("AGENT ACCOUNT" to "${tx.agentAccountLabel} (${tx.agentAccountNumber ?: ""})")
            }
            if (!tx.bank.isNullOrBlank()) {
                add("RECIPIENT BANK" to "${tx.bank} (${tx.accountNumber ?: ""})")
            }
            add("TIMESTAMP" to dateStr)
            if (!tx.agentNote.isNullOrBlank()) {
                add("AGENT NOTE" to tx.agentNote.take(48))
            }
        }

        for ((label, value) in rows) {
            y += 62f
            canvas.drawText(label, 56f, y, labelPaint)
            y += 38f
            canvas.drawText(value, 56f, y, valuePaint)
        }

        canvas.drawLine(56f, height - 110f, width - 56f, height - 110f, dividerPaint)
        canvas.drawText("Verified via Fast Cash Sri Lanka App", 56f, height - 64f, labelPaint)

        return bitmap
    }
}
