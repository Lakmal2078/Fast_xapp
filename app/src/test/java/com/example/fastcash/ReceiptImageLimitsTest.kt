package com.example.fastcash

import com.example.fastcash.ui.components.ReceiptImageLimits
import org.junit.Assert.*
import org.junit.Test

class ReceiptImageLimitsTest {
    @Test fun storedImagesAreBoundedBeforeAllocation() {
        assertTrue(ReceiptImageLimits.validStoredDimensions(2048,2048))
        assertFalse(ReceiptImageLimits.validStoredDimensions(2049,1))
        assertFalse(ReceiptImageLimits.validStoredDimensions(-1,1))
        assertFalse(ReceiptImageLimits.validStoredDimensions(Int.MAX_VALUE,Int.MAX_VALUE))
    }
    @Test fun selectedImagesHavePixelAndDimensionBounds() {
        assertTrue(ReceiptImageLimits.validPickedDimensions(8000,8000))
        assertFalse(ReceiptImageLimits.validPickedDimensions(8001,8000))
        assertFalse(ReceiptImageLimits.validPickedDimensions(16385,1))
        assertFalse(ReceiptImageLimits.validPickedDimensions(0,1))
        assertFalse(ReceiptImageLimits.validPickedDimensions(Int.MAX_VALUE,Int.MAX_VALUE))
    }
}
