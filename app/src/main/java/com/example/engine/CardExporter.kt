package com.example.engine

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.text.TextPaint
import android.text.TextUtils
import androidx.core.content.FileProvider
import androidx.core.content.res.ResourcesCompat
import com.example.R
import com.example.model.CardThemeMode
import com.example.model.ComparisonEngineMode
import com.example.model.ComparisonResult
import com.example.model.PersonPhoto
import com.example.model.TraitCategory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream

object CardExporter {

    private const val CARD_WIDTH = 1600
    private const val CARD_HEIGHT = 900
    private const val FILE_PROVIDER_SUFFIX = ".fileprovider"

    fun renderHorizontalCard(
        context: Context,
        first: PersonPhoto,
        second: PersonPhoto,
        result: ComparisonResult,
        cardTheme: CardThemeMode
    ): Bitmap {
        val bitmap = Bitmap.createBitmap(CARD_WIDTH, CARD_HEIGHT, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)

        val isDark = cardTheme == CardThemeMode.DARK
        val bgColor = if (isDark) Color.parseColor("#0D0F14") else Color.parseColor("#F7F8FA")
        val surfaceColor = if (isDark) Color.parseColor("#161A23") else Color.parseColor("#FFFFFF")
        val borderColor = if (isDark) Color.parseColor("#252B39") else Color.parseColor("#E4E7EE")
        val textPrimary = if (isDark) Color.parseColor("#F1F3F9") else Color.parseColor("#11131A")
        val textSecondary = if (isDark) Color.parseColor("#98A0B3") else Color.parseColor("#5E6578")
        val indigo = if (isDark) Color.parseColor("#7B8CFF") else Color.parseColor("#4658D8")
        val indigoSoft = if (isDark) Color.parseColor("#1F2544") else Color.parseColor("#EBEEFC")
        val trackColor = if (isDark) Color.parseColor("#262D3D") else Color.parseColor("#E7EAF2")

        val manropeBold = ResourcesCompat.getFont(context, R.font.manrope)?.let {
            Typeface.create(it, Typeface.BOLD)
        } ?: Typeface.DEFAULT_BOLD
        val interRegular = ResourcesCompat.getFont(context, R.font.inter) ?: Typeface.DEFAULT
        val interSemiBold = ResourcesCompat.getFont(context, R.font.inter)?.let {
            Typeface.create(it, Typeface.BOLD)
        } ?: Typeface.DEFAULT_BOLD

        // Outer background
        canvas.drawColor(bgColor)

        // Elevated crisp inner card
        val outerCard = RectF(44f, 44f, CARD_WIDTH - 44f, CARD_HEIGHT - 44f)
        val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = surfaceColor }
        val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = borderColor
            style = Paint.Style.STROKE
            strokeWidth = 2.5f
        }
        canvas.drawRoundRect(outerCard, 36f, 36f, fillPaint)
        canvas.drawRoundRect(outerCard, 36f, 36f, strokePaint)

        // Portraits (4:5 aspect ratio, generously sized left & right)
        val portraitW = 468f
        val portraitH = portraitW / ImageDecoderUtil.PORTRAIT_ASPECT // 585f
        val portraitTop = 104f
        val leftRect = RectF(104f, portraitTop, 104f + portraitW, portraitTop + portraitH)
        val rightRect = RectF(
            CARD_WIDTH - 104f - portraitW,
            portraitTop,
            CARD_WIDTH - 104f,
            portraitTop + portraitH
        )

        drawRoundedPortrait(canvas, first.croppedPortrait, leftRect, borderColor, bgColor)
        drawRoundedPortrait(canvas, second.croppedPortrait, rightRect, borderColor, bgColor)

        // Center similarity gauge
        val cx = CARD_WIDTH / 2f
        val cy = portraitTop + portraitH * 0.44f
        val radius = 108f

        val ringBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = indigoSoft
            style = Paint.Style.FILL
        }
        canvas.drawCircle(cx, cy, radius + 24f, ringBgPaint)

        val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = trackColor
            style = Paint.Style.STROKE
            strokeWidth = 16f
            strokeCap = Paint.Cap.ROUND
        }
        val arcBounds = RectF(cx - radius, cy - radius, cx + radius, cy + radius)
        canvas.drawCircle(cx, cy, radius, trackPaint)

        val progressPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = indigo
            style = Paint.Style.STROKE
            strokeWidth = 16f
            strokeCap = Paint.Cap.ROUND
        }
        val sweep = (result.overallPercent / 100f) * 360f
        canvas.drawArc(arcBounds, -90f, sweep, false, progressPaint)

        // Percentage numeral
        val scorePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = textPrimary
            typeface = manropeBold
            textSize = 66f
            textAlign = Paint.Align.CENTER
            fontFeatureSettings = "tnum"
        }
        val scoreBaseline = cy - (scorePaint.descent() + scorePaint.ascent()) / 2f
        canvas.drawText("${result.overallPercent}%", cx, scoreBaseline, scorePaint)

        // Verdict under gauge
        val verdictPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = indigo
            typeface = interSemiBold
            textSize = 24f
            textAlign = Paint.Align.CENTER
        }
        val centerGapWidth = (rightRect.left - leftRect.right - 24f).coerceAtLeast(100f)
        val safeVerdict = TextUtils.ellipsize(
            result.verdict,
            verdictPaint,
            centerGapWidth,
            TextUtils.TruncateAt.END
        ).toString()
        canvas.drawText(safeVerdict, cx, cy + radius + 68f, verdictPaint)

        // Top 3 trait compact lines centered below verdict
        val topTraits = result.traits.take(3)
        val chipLabelPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = textSecondary
            typeface = interRegular
            textSize = 20f
            textAlign = Paint.Align.CENTER
        }
        var traitY = cy + radius + 114f
        topTraits.forEach { trait ->
            val name = shortTraitName(context, trait.category)
            val line = TextUtils.ellipsize(
                "$name · ${trait.scorePercent}%",
                chipLabelPaint,
                centerGapWidth,
                TextUtils.TruncateAt.END
            ).toString()
            canvas.drawText(line, cx, traitY, chipLabelPaint)
            traitY += 32f
        }

        // Labels under each portrait
        val labelPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = textPrimary
            typeface = manropeBold
            textSize = 28f
            textAlign = Paint.Align.CENTER
        }
        val maxLabelWidth = portraitW - 16f
        val safeFirstLabel = TextUtils.ellipsize(
            first.label,
            labelPaint,
            maxLabelWidth,
            TextUtils.TruncateAt.END
        ).toString()
        val safeSecondLabel = TextUtils.ellipsize(
            second.label,
            labelPaint,
            maxLabelWidth,
            TextUtils.TruncateAt.END
        ).toString()
        canvas.drawText(safeFirstLabel, leftRect.centerX(), leftRect.bottom + 52f, labelPaint)
        canvas.drawText(safeSecondLabel, rightRect.centerX(), rightRect.bottom + 52f, labelPaint)

        // Thin horizontal divider near bottom
        val divY = CARD_HEIGHT - 118f
        val divPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = borderColor
            strokeWidth = 2f
        }
        canvas.drawLine(104f, divY, CARD_WIDTH - 104f, divY, divPaint)

        // Bottom summary + brand
        val brandText = context.getString(R.string.card_brand_footer)
        val brandPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = textSecondary
            typeface = interSemiBold
            textSize = 20f
            textAlign = Paint.Align.RIGHT
        }
        val brandWidth = brandPaint.measureText(brandText)

        val footerSummaryPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = textSecondary
            typeface = interRegular
            textSize = 21f
            textAlign = Paint.Align.LEFT
        }
        val maxSummaryWidth = (CARD_WIDTH - 208f - brandWidth - 28f).coerceAtLeast(160f)
        val safeSummary = TextUtils.ellipsize(
            result.summary,
            footerSummaryPaint,
            maxSummaryWidth,
            TextUtils.TruncateAt.END
        ).toString()
        canvas.drawText(safeSummary, 104f, CARD_HEIGHT - 74f, footerSummaryPaint)
        canvas.drawText(brandText, CARD_WIDTH - 104f, CARD_HEIGHT - 74f, brandPaint)

        return bitmap
    }

    private fun drawRoundedPortrait(
        canvas: Canvas,
        bitmap: Bitmap?,
        rect: RectF,
        borderColor: Int,
        placeholderBg: Int
    ) {
        val corner = 28f
        val clipPath = Path().apply {
            addRoundRect(rect, corner, corner, Path.Direction.CW)
        }
        canvas.save()
        canvas.clipPath(clipPath)
        if (bitmap != null) {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
            val srcRect = centerCropSrcRect(bitmap.width, bitmap.height, rect.width() / rect.height())
            canvas.drawBitmap(bitmap, srcRect, rect, paint)
        } else {
            canvas.drawColor(placeholderBg)
        }
        canvas.restore()

        val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = borderColor
            style = Paint.Style.STROKE
            strokeWidth = 2.5f
        }
        canvas.drawRoundRect(rect, corner, corner, strokePaint)
    }

    private fun centerCropSrcRect(srcW: Int, srcH: Int, targetAspect: Float): Rect {
        val srcAspect = srcW.toFloat() / srcH.toFloat()
        return if (srcAspect > targetAspect) {
            val newW = (srcH * targetAspect).toInt()
            val left = (srcW - newW) / 2
            Rect(left, 0, left + newW, srcH)
        } else {
            val newH = (srcW / targetAspect).toInt()
            val top = (srcH - newH) / 2
            Rect(0, top, srcW, top + newH)
        }
    }

    private fun shortTraitName(context: Context, category: TraitCategory): String = when (category) {
        TraitCategory.FACE_SHAPE -> context.getString(R.string.trait_face_shape)
        TraitCategory.EYES_BROWS -> context.getString(R.string.trait_eyes_brows)
        TraitCategory.NOSE -> context.getString(R.string.trait_nose)
        TraitCategory.LIPS -> context.getString(R.string.trait_lips)
        TraitCategory.JAW -> context.getString(R.string.trait_jaw)
    }

    suspend fun copyCardToClipboard(
        context: Context,
        cardBitmap: Bitmap
    ): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val uri = writeCardToCache(context, cardBitmap)
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = ClipData.newUri(context.contentResolver, "Порівняння портретів", uri)
            clipboard.setPrimaryClip(clip)
            true
        }.getOrDefault(false)
    }

    internal fun formatTraitBreakdownText(
        context: Context,
        firstLabel: String,
        secondLabel: String,
        result: ComparisonResult
    ): String {
        val methodLabel = when (result.engineMode) {
            ComparisonEngineMode.ARCFACE -> context.getString(R.string.engine_arcface)
            ComparisonEngineMode.GEOMETRY_HOG -> context.getString(R.string.engine_geometry_hog)
        }
        return buildString {
            append(context.getString(R.string.app_name))
            append(" — ")
            append(firstLabel)
            append(" і ")
            append(secondLabel)
            append('\n')
            append(context.getString(R.string.metric_similarity))
            append(": ")
            append(result.overallPercent)
            append("% (")
            append(result.verdict)
            append(" · ")
            append(methodLabel)
            append(")\n\n")
            result.traits.forEach { trait ->
                val name = shortTraitName(context, trait.category)
                append("• ")
                append(name)
                append(" — ")
                append(trait.scorePercent)
                append("% (")
                append(trait.description)
                append(")\n")
            }
            if (result.summary.isNotBlank()) {
                append('\n')
                append(result.summary)
            }
        }.trimEnd()
    }

    fun copyTraitsTextToClipboard(
        context: Context,
        firstLabel: String,
        secondLabel: String,
        result: ComparisonResult
    ): Boolean = runCatching {
        val text = formatTraitBreakdownText(context, firstLabel, secondLabel, result)
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = ClipData.newPlainText(context.getString(R.string.section_traits), text)
        clipboard.setPrimaryClip(clip)
        true
    }.getOrDefault(false)

    suspend fun shareCard(
        context: Context,
        cardBitmap: Bitmap,
        result: ComparisonResult
    ): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val uri = writeCardToCache(context, cardBitmap)
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(
                    Intent.EXTRA_TEXT,
                    "Схожість: ${result.overallPercent}% — ${result.verdict}"
                )
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(shareIntent, context.getString(R.string.action_share_card))
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(chooser)
            true
        }.getOrDefault(false)
    }

    suspend fun saveCardToGallery(
        context: Context,
        cardBitmap: Bitmap
    ): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val fileName = "identika_${System.currentTimeMillis()}.png"
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(
                        MediaStore.Images.Media.RELATIVE_PATH,
                        "${Environment.DIRECTORY_PICTURES}/Identika"
                    )
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
            }

            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: return@runCatching false

            resolver.openOutputStream(uri)?.use { out ->
                cardBitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
            } ?: return@runCatching false

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            }
            true
        }.getOrDefault(false)
    }

    private fun writeCardToCache(context: Context, cardBitmap: Bitmap): Uri {
        val dir = File(context.cacheDir, "cards").apply { mkdirs() }
        // Clean old cards to keep cache tiny
        dir.listFiles()?.forEach { old ->
            if (System.currentTimeMillis() - old.lastModified() > 1000L * 60 * 15) {
                old.delete()
            }
        }
        val file = File(dir, "comparison_${System.currentTimeMillis()}.png")
        FileOutputStream(file).use { out ->
            cardBitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        }
        return FileProvider.getUriForFile(
            context,
            "${context.packageName}$FILE_PROVIDER_SUFFIX",
            file
        )
    }
}
