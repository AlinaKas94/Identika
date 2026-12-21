package com.example

import android.content.Context
import android.graphics.Bitmap
import android.graphics.PointF
import android.graphics.Rect
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.example.engine.ArcFaceEmbedder
import com.example.engine.CardExporter
import com.example.engine.ImageDecoderUtil
import com.example.engine.OfflineFaceEngine
import com.example.model.CardThemeMode
import com.example.model.ComparisonEngineMode
import com.example.model.ComparisonResult
import com.example.model.PersonPairKey
import com.example.model.PersonPhoto
import com.example.model.PersonStatus
import com.example.model.TraitCategory
import com.example.model.TraitScore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class IdentikaEngineTest {

    @Test
    fun `app name matches Identika`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assertEquals("Identika", context.getString(R.string.app_name))
    }

    @Test
    fun `dequantizeAndNormalize handles zero point and L2 normalization`() {
        val allZeroPoint = ByteArray(ArcFaceEmbedder.EMBEDDING_DIM) { 127.toByte() }
        val zeroVec = ArcFaceEmbedder.dequantizeAndNormalize(allZeroPoint)
        assertEquals(ArcFaceEmbedder.EMBEDDING_DIM, zeroVec.size)
        assertTrue(zeroVec.all { it == 0f })

        val mixed = ByteArray(ArcFaceEmbedder.EMBEDDING_DIM) { idx ->
            when (idx) {
                0 -> 200.toByte() // unsigned > 127 -> positive
                1 -> 54.toByte()  // unsigned < 127 -> negative (same magnitude)
                else -> 127.toByte()
            }
        }
        val vec = ArcFaceEmbedder.dequantizeAndNormalize(mixed)
        assertTrue("Expected positive component for byte 200", vec[0] > 0f)
        assertTrue("Expected negative component for byte 54", vec[1] < 0f)
        assertEquals(abs(vec[0]), abs(vec[1]), 1e-4f)

        var normSq = 0.0
        for (v in vec) normSq += (v * v).toDouble()
        assertEquals(1.0, sqrt(normSq), 1e-4)
    }

    @Test
    fun `estimateSimilarityTransform recovers scale rotation and translation`() {
        val dst = arrayOf(
            PointF(38.2946f, 51.6963f),
            PointF(73.5318f, 51.5014f),
            PointF(56.0252f, 71.7366f),
            PointF(41.5493f, 92.3655f),
            PointF(70.7299f, 92.2041f)
        )

        val scale = 2.5f
        val angleRad = Math.toRadians(18.0)
        val c = cos(angleRad).toFloat()
        val s = sin(angleRad).toFloat()
        val tx = 140f
        val ty = 85f

        val src = dst.map { p ->
            PointF(
                scale * (c * p.x - s * p.y) + tx,
                scale * (s * p.x + c * p.y) + ty
            )
        }

        val matrix = ArcFaceEmbedder.estimateSimilarityTransform(src, dst)
        assertNotNull(matrix)

        for (i in dst.indices) {
            val pts = floatArrayOf(src[i].x, src[i].y)
            matrix!!.mapPoints(pts)
            assertEquals("x mismatch at $i", dst[i].x, pts[0], 0.05f)
            assertEquals("y mismatch at $i", dst[i].y, pts[1], 0.05f)
        }
    }

    @Test
    fun `estimateSimilarityTransform rejects degenerate and mismatched inputs`() {
        val dst = arrayOf(
            PointF(10f, 10f),
            PointF(20f, 10f),
            PointF(15f, 20f)
        )
        val identical = listOf(PointF(5f, 5f), PointF(5f, 5f), PointF(5f, 5f))
        assertNull(ArcFaceEmbedder.estimateSimilarityTransform(identical, dst))

        val tooFew = listOf(PointF(10f, 10f))
        assertNull(ArcFaceEmbedder.estimateSimilarityTransform(tooFew, dst))
    }

    @Test
    fun `calibrateArcFaceCosineToPercent is monotonic and hits anchor points`() {
        assertEquals(10, OfflineFaceEngine.calibrateArcFaceCosineToPercent(0.0f))
        assertEquals(58, OfflineFaceEngine.calibrateArcFaceCosineToPercent(0.35f))
        assertEquals(90, OfflineFaceEngine.calibrateArcFaceCosineToPercent(0.65f))

        val samples = listOf(-1f, -0.5f, -0.05f, 0f, 0.15f, 0.35f, 0.55f, 0.65f, 0.85f, 1f)
        val outputs = samples.map { OfflineFaceEngine.calibrateArcFaceCosineToPercent(it) }
        for (pct in outputs) {
            assertTrue("Out of bounds: $pct", pct in 1..99)
        }
        for (i in 0 until outputs.lastIndex) {
            assertTrue(
                "Expected monotonic non-decreasing: ${outputs[i]} <= ${outputs[i + 1]}",
                outputs[i] <= outputs[i + 1]
            )
        }
    }

    @Test
    fun `portrait crop math stays in bounds and preserves 4 to 5 aspect ratio`() {
        val cases = listOf(
            Triple(1200, 1600, Rect(380, 320, 780, 820)), // portrait
            Triple(1600, 1000, Rect(620, 180, 920, 560)), // landscape
            Triple(1000, 1000, Rect(5, 5, 320, 420)),     // top-left edge touching
            Triple(800, 1200, Rect(450, 720, 795, 1180))  // bottom-right edge touching
        )

        for ((w, h, face) in cases) {
            val crop = ImageDecoderUtil.computeHeadAndShouldersCropNorm(face, w, h)
            assertTrue("left >= 0: $crop", crop.left >= -1e-4f)
            assertTrue("top >= 0: $crop", crop.top >= -1e-4f)
            assertTrue("right <= 1: $crop", crop.right <= 1f + 1e-4f)
            assertTrue("bottom <= 1: $crop", crop.bottom <= 1f + 1e-4f)
            assertTrue("valid width: $crop", crop.width() > 0f)
            assertTrue("valid height: $crop", crop.height() > 0f)

            val aspect = (crop.width() * w) / (crop.height() * h)
            assertEquals("aspect 4:5 for ${w}x$h", ImageDecoderUtil.PORTRAIT_ASPECT, aspect, 0.02f)
        }

        val defaultLandscape = ImageDecoderUtil.defaultPortraitCropNorm(1600, 900)
        val defAspect = (defaultLandscape.width() * 1600f) / (defaultLandscape.height() * 900f)
        assertEquals(ImageDecoderUtil.PORTRAIT_ASPECT, defAspect, 0.01f)
    }

    @Test
    fun `renderHorizontalCard handles long labels and summaries safely`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val portrait = Bitmap.createBitmap(400, 500, Bitmap.Config.ARGB_8888)
        val first = PersonPhoto(
            id = "a",
            uri = Uri.parse("content://test/a"),
            label = "Дуже довгий підпис першої людини який не вміщується",
            croppedPortrait = portrait,
            status = PersonStatus.Ready
        )
        val second = PersonPhoto(
            id = "b",
            uri = Uri.parse("content://test/b"),
            label = "Дуже довгий підпис другої людини який не вміщується",
            croppedPortrait = portrait,
            status = PersonStatus.Ready
        )
        val result = ComparisonResult(
            pairKey = PersonPairKey.of("a", "b"),
            engineMode = ComparisonEngineMode.ARCFACE,
            overallPercent = 82,
            verdict = "Дуже висока схожість обох портретів на зображенні",
            summary = "Це навмисно дуже довгий підсумок порівняння, який перевіряє обрізання тексту з трикрапкою, щоб ніколи не перетинатися з підписом Identika справа внизу картки.",
            traits = listOf(
                TraitScore(TraitCategory.FACE_SHAPE, 84, ""),
                TraitScore(TraitCategory.EYES_BROWS, 81, ""),
                TraitScore(TraitCategory.NOSE, 79, "")
            ),
            hasPoseWarning = false
        )

        val card = CardExporter.renderHorizontalCard(
            context = context,
            first = first,
            second = second,
            result = result,
            cardTheme = CardThemeMode.DARK
        )
        assertEquals(1600, card.width)
        assertEquals(900, card.height)
    }

    @Test
    fun `createThumbnail scales portrait down to compact 96x120`() {
        val portrait = Bitmap.createBitmap(720, 900, Bitmap.Config.ARGB_8888)
        val thumb = ImageDecoderUtil.createThumbnail(portrait)
        assertEquals(96, thumb.width)
        assertEquals(120, thumb.height)
    }

    @Test
    fun `formatTraitBreakdownText includes labels overall score traits and summary`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val result = ComparisonResult(
            pairKey = PersonPairKey.of("a", "b"),
            engineMode = ComparisonEngineMode.ARCFACE,
            overallPercent = 84,
            verdict = "Висока схожість",
            summary = "Обличчя дуже схожі — імовірно, одна й та сама людина.",
            traits = listOf(
                TraitScore(TraitCategory.FACE_SHAPE, 86, "Дуже близькі пропорції овалу"),
                TraitScore(TraitCategory.NOSE, 79, "Близькі пропорції перенісся й крил")
            ),
            hasPoseWarning = false
        )

        val formatted = CardExporter.formatTraitBreakdownText(context, "Олег", "Іван", result)
        assertTrue(formatted.contains("Identika — Олег і Іван"))
        assertTrue(formatted.contains("84%"))
        assertTrue(formatted.contains("ArcFace"))
        assertTrue(formatted.contains("Форма обличчя — 86%"))
        assertTrue(formatted.contains("Ніс — 79%"))
        assertTrue(formatted.contains(result.summary))
    }
}
