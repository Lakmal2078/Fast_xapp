package com.example.fastcash.ui.components

internal object ReceiptImageLimits {
    const val MAX_STORED_BASE64_CHARS = 350_000
    const val MAX_STORED_BYTES = 262_500
    fun validStoredDimensions(width: Int, height: Int): Boolean =
        width in 1..2048 && height in 1..2048

    fun validPickedDimensions(width: Int, height: Int): Boolean =
        width in 1..16384 && height in 1..16384 &&
            width.toLong() * height.toLong() <= 64_000_000L
}
