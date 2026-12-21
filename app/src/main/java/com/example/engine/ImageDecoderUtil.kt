package com.example.engine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.media.ExifInterface
import android.net.Uri
import com.example.model.CropAdjustment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

object ImageDecoderUtil {

    private const val MAX_DECODE_DIM = 1600
    const val PORTRAIT_ASPECT = 4f / 5f
    private const val PORTRAIT_OUT_WIDTH = 720
    private const val PORTRAIT_OUT_HEIGHT = 900

    suspend fun decodeOrientedBitmap(context: Context, uri: Uri): Bitmap? =
        withContext(Dispatchers.IO) {
            runCatching {
                val resolver = context.contentResolver

                // 1. Probe bounds
                val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                resolver.openInputStream(uri)?.use { stream ->
                    BitmapFactory.decodeStream(stream, null, boundsOpts)
                }
                if (boundsOpts.outWidth <= 0 || boundsOpts.outHeight <= 0) return@runCatching null

                // 2. Compute safe sample size
                val sampleSize = calculateInSampleSize(
                    boundsOpts.outWidth,
                    boundsOpts.outHeight,
                    MAX_DECODE_DIM,
                    MAX_DECODE_DIM
                )
                val decodeOpts = BitmapFactory.Options().apply {
                    inSampleSize = sampleSize
                    inPreferredConfig = Bitmap.Config.ARGB_8888
                }
                val rawBitmap = resolver.openInputStream(uri)?.use { stream ->
                    BitmapFactory.decodeStream(stream, null, decodeOpts)
                } ?: return@runCatching null

                // 3. Read EXIF orientation
                val orientation = resolver.openInputStream(uri)?.use { stream ->
                    ExifInterface(stream).getAttributeInt(
                        ExifInterface.TAG_ORIENTATION,
                        ExifInterface.ORIENTATION_NORMAL
                    )
                } ?: ExifInterface.ORIENTATION_NORMAL

                applyExifOrientation(rawBitmap, orientation)
            }.getOrNull()
        }

    private fun calculateInSampleSize(
        width: Int,
        height: Int,
        reqWidth: Int,
        reqHeight: Int
    ): Int {
        var inSampleSize = 1
        if (height > reqHeight || width > reqWidth) {
            val halfHeight = height / 2
            val halfWidth = width / 2
            while ((halfHeight / inSampleSize) >= reqHeight && (halfWidth / inSampleSize) >= reqWidth) {
                inSampleSize *= 2
            }
        }
        return inSampleSize
    }

    private fun applyExifOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.postScale(-1f, 1f)
            }
            else -> return bitmap
        }
        val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        if (rotated != bitmap) {
            bitmap.recycle()
        }
        return rotated
    }

    /**
     * Fallback centered 4:5 portrait crop when no face box is available.
     */
    fun defaultPortraitCropNorm(width: Int, height: Int): RectF {
        val imgAspect = width.toFloat() / height.toFloat()
        return if (imgAspect > PORTRAIT_ASPECT) {
            val cropW = (height * PORTRAIT_ASPECT) / width.toFloat()
            val left = (1f - cropW) / 2f
            RectF(left, 0f, left + cropW, 1f)
        } else {
            val cropH = (width / PORTRAIT_ASPECT) / height.toFloat()
            val top = ((1f - cropH) * 0.28f).coerceIn(0f, 1f - cropH)
            RectF(0f, top, 1f, top + cropH)
        }
    }

    /**
     * Computes a neat 4:5 portrait crop around the detected face covering hair/headroom
     * and extending slightly past the shoulders.
     */
    fun computeHeadAndShouldersCropNorm(faceBox: Rect, imgWidth: Int, imgHeight: Int): RectF {
        val fw = faceBox.width().toFloat().coerceAtLeast(1f)
        val fh = faceBox.height().toFloat().coerceAtLeast(1f)
        val fcx = faceBox.exactCenterX()
        val fcy = faceBox.exactCenterY()

        // Vertical span: ~0.58 * fh headroom above top of face box, down to ~1.07 * fh below chin (past shoulders)
        var cropH = fh * 2.65f
        var cropW = cropH * PORTRAIT_ASPECT

        // Ensure crop fits inside the bitmap while keeping exact 4:5 aspect ratio
        if (cropW > imgWidth.toFloat()) {
            cropW = imgWidth.toFloat()
            cropH = cropW / PORTRAIT_ASPECT
        }
        if (cropH > imgHeight.toFloat()) {
            cropH = imgHeight.toFloat()
            cropW = cropH * PORTRAIT_ASPECT
        }

        // Slight downward center shift so shoulders occupy the bottom third cleanly
        val targetCenterY = fcy + fh * 0.26f
        val left = (fcx - cropW / 2f).coerceIn(0f, max(0f, imgWidth - cropW))
        val top = (targetCenterY - cropH / 2f).coerceIn(0f, max(0f, imgHeight - cropH))

        return RectF(
            left / imgWidth.toFloat(),
            top / imgHeight.toFloat(),
            min(1f, (left + cropW) / imgWidth.toFloat()),
            min(1f, (top + cropH) / imgHeight.toFloat())
        )
    }

    /**
     * Renders a crisp 720x900 (4:5) portrait bitmap from sourceBitmap using the normalized
     * base crop rectangle and optional interactive pan/zoom adjustment.
     */
    fun renderCroppedPortrait(
        source: Bitmap,
        baseCropNorm: RectF,
        adjustment: CropAdjustment = CropAdjustment()
    ): Bitmap {
        val w = source.width.toFloat()
        val h = source.height.toFloat()

        val baseLeft = baseCropNorm.left * w
        val baseTop = baseCropNorm.top * h
        val baseWidth = (baseCropNorm.width() * w).coerceAtLeast(1f)
        val baseHeight = (baseCropNorm.height() * h).coerceAtLeast(1f)

        val safeScale = adjustment.scale.coerceIn(0.65f, 3.0f)
        var effW = baseWidth / safeScale
        var effH = baseHeight / safeScale

        if (effW > w) {
            effW = w
            effH = effW / PORTRAIT_ASPECT
        }
        if (effH > h) {
            effH = h
            effW = effH * PORTRAIT_ASPECT
        }

        val cx = baseLeft + baseWidth / 2f - adjustment.offsetX * baseWidth
        val cy = baseTop + baseHeight / 2f - adjustment.offsetY * baseHeight

        val left = (cx - effW / 2f).coerceIn(0f, max(0f, w - effW))
        val top = (cy - effH / 2f).coerceIn(0f, max(0f, h - effH))

        val srcRect = Rect(
            left.roundToInt().coerceIn(0, source.width - 1),
            top.roundToInt().coerceIn(0, source.height - 1),
            (left + effW).roundToInt().coerceIn(1, source.width),
            (top + effH).roundToInt().coerceIn(1, source.height)
        )

        val output = Bitmap.createBitmap(PORTRAIT_OUT_WIDTH, PORTRAIT_OUT_HEIGHT, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        canvas.drawBitmap(source, srcRect, Rect(0, 0, PORTRAIT_OUT_WIDTH, PORTRAIT_OUT_HEIGHT), paint)
        return output
    }

    /**
     * Generates a compact 96x120 (4:5) thumbnail (~45 KB) for mini pair-switcher avatars
     * so chips don't retain references to full 720x900 portraits.
     */
    fun createThumbnail(portrait: Bitmap): Bitmap {
        val thumbW = 96
        val thumbH = 120
        return if (portrait.width == thumbW && portrait.height == thumbH) {
            portrait
        } else {
            Bitmap.createScaledBitmap(portrait, thumbW, thumbH, true)
        }
    }
}
