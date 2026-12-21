package com.example.engine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PointF
import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import com.google.ai.edge.litert.Accelerator
import com.google.ai.edge.litert.CompiledModel
import com.google.ai.edge.litert.Environment
import com.google.ai.edge.litert.TensorBuffer
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withContext
import java.io.Closeable
import java.util.concurrent.Executors
import kotlin.math.sqrt

data class ArcFaceEmbeddingOutput(
    val embedding: FloatArray,
    val inferenceMs: Long,
    val usedFivePointAlignment: Boolean
)

/**
 * Strictly offline ArcFace MobileNetV2 (MS1M, UINT8 quantized, 512-d) embedder
 * running on Google LiteRT 2.3.0 CompiledModel (CPU accelerator).
 *
 * Verified FlatBuffer tensor specs for `arcface_ms1m_quant.tflite`:
 * - Input [0]:  `input_image`, UINT8, [1, 112, 112, 3], RGB bytes 0..255 (scale ~1/255, zero_point=0)
 * - Output [0]: `Identity`,    UINT8, [1, 512], dequantized with scale=0.043557927, zero_point=127
 */
class ArcFaceEmbedder(private val context: Context) : Closeable {

    companion object {
        private const val TAG = "ArcFaceEmbedder"
        private const val MODEL_ASSET_NAME = "arcface_ms1m_quant.tflite"
        const val INPUT_SIZE = 112
        const val EMBEDDING_DIM = 512
        private const val INPUT_BYTES_COUNT = INPUT_SIZE * INPUT_SIZE * 3

        // Exact output quantization parameters extracted from model FlatBuffer
        private const val OUTPUT_SCALE = 0.04355792701244354f
        private const val OUTPUT_ZERO_POINT = 127

        // Canonical InsightFace / ArcFace 112x112 5-point reference landmarks
        // [leftEye, rightEye, noseTip, mouthLeft, mouthRight]
        private val ARCFACE_REF_POINTS = arrayOf(
            PointF(38.2946f, 51.6963f),
            PointF(73.5318f, 51.5014f),
            PointF(56.0252f, 71.7366f),
            PointF(41.5493f, 92.3655f),
            PointF(70.7299f, 92.2041f)
        )

        private val sharedEnvironment: Environment by lazy { Environment.create() }

        internal fun dequantizeAndNormalize(raw: ByteArray): FloatArray {
            val count = minOf(raw.size, EMBEDDING_DIM)
            val embedding = FloatArray(EMBEDDING_DIM)
            var sumSq = 0.0
            for (i in 0 until count) {
                val uint8 = raw[i].toInt() and 0xFF
                val dequant = (uint8 - OUTPUT_ZERO_POINT) * OUTPUT_SCALE
                embedding[i] = dequant
                sumSq += (dequant * dequant).toDouble()
            }
            val norm = sqrt(sumSq).toFloat()
            if (norm > 1e-6f) {
                val invNorm = 1f / norm
                for (i in embedding.indices) {
                    embedding[i] *= invNorm
                }
            }
            return embedding
        }

        /**
         * Closed-form least-squares 2D similarity transform (Umeyama / Procrustes)
         * mapping 5 detected landmarks onto ArcFace canonical 112x112 target coordinates.
         * Returns null if points are degenerate.
         */
        internal fun estimateSimilarityTransform(
            src: List<PointF>,
            dst: Array<PointF>
        ): Matrix? {
            val n = src.size
            if (n != dst.size || n < 2) return null

            var srcMeanX = 0.0
            var srcMeanY = 0.0
            var dstMeanX = 0.0
            var dstMeanY = 0.0
            for (i in 0 until n) {
                srcMeanX += src[i].x
                srcMeanY += src[i].y
                dstMeanX += dst[i].x
                dstMeanY += dst[i].y
            }
            srcMeanX /= n
            srcMeanY /= n
            dstMeanX /= n
            dstMeanY /= n

            var varSrc = 0.0
            var a = 0.0
            var b = 0.0
            for (i in 0 until n) {
                val sx = src[i].x - srcMeanX
                val sy = src[i].y - srcMeanY
                val dx = dst[i].x - dstMeanX
                val dy = dst[i].y - dstMeanY
                varSrc += sx * sx + sy * sy
                a += sx * dx + sy * dy
                b += sx * dy - sy * dx
            }
            if (varSrc < 1e-4) return null

            val sCos = a / varSrc
            val sSin = b / varSrc
            val tx = dstMeanX - (sCos * srcMeanX - sSin * srcMeanY)
            val ty = dstMeanY - (sSin * srcMeanX + sCos * srcMeanY)

            return Matrix().apply {
                setValues(
                    floatArrayOf(
                        sCos.toFloat(), (-sSin).toFloat(), tx.toFloat(),
                        sSin.toFloat(), sCos.toFloat(), ty.toFloat(),
                        0f, 0f, 1f
                    )
                )
            }
        }
    }

    // LiteRT requires create, run, and close to stay on the same background thread
    private val inferenceExecutor = Executors.newSingleThreadExecutor()
    private val inferenceDispatcher = inferenceExecutor.asCoroutineDispatcher()

    private var model: CompiledModel? = null
    private val inputs = mutableListOf<TensorBuffer>()
    private val outputs = mutableListOf<TensorBuffer>()
    private var initialized = false
    private var initFailed = false

    private val inputBuffer = ByteArray(INPUT_BYTES_COUNT)
    private val pixelBuffer = IntArray(INPUT_SIZE * INPUT_SIZE)

    suspend fun computeEmbedding(
        source: Bitmap,
        faceBox: Rect,
        fiveLandmarks: List<PointF>?
    ): ArcFaceEmbeddingOutput? = withContext(inferenceDispatcher) {
        if (!ensureInitialized()) return@withContext null

        val alignedResult = alignFace112(source, faceBox, fiveLandmarks)
        val facePatch = alignedResult.bitmap
        val usedAlignment = alignedResult.usedFivePoint

        try {
            packRgbUint8(facePatch)
            val startMs = SystemClock.elapsedRealtime()
            val emb = runInferenceInternal()
            val elapsedMs = (SystemClock.elapsedRealtime() - startMs).coerceAtLeast(1L)
            ArcFaceEmbeddingOutput(
                embedding = emb,
                inferenceMs = elapsedMs,
                usedFivePointAlignment = usedAlignment
            )
        } catch (e: Exception) {
            Log.e(TAG, "ArcFace inference failed", e)
            null
        } finally {
            facePatch.recycle()
        }
    }

    private fun ensureInitialized(): Boolean {
        if (initialized) return true
        if (initFailed) return false
        return try {
            val loaded = CompiledModel.create(
                context.assets,
                MODEL_ASSET_NAME,
                CompiledModel.Options(Accelerator.CPU),
                sharedEnvironment
            )
            model = loaded
            inputs.clear()
            outputs.clear()
            inputs += loaded.createInputBuffers()
            outputs += loaded.createOutputBuffers()
            // Warm-up run on zeroed buffer
            inputs[0].writeInt8(ByteArray(INPUT_BYTES_COUNT))
            loaded.run(inputs, outputs)
            outputs[0].readInt8()
            initialized = true
            true
        } catch (e: Exception) {
            Log.e(TAG, "Failed to initialize LiteRT ArcFace model", e)
            releaseNativeResources()
            initFailed = true
            false
        }
    }

    private fun runInferenceInternal(): FloatArray {
        val m = model ?: error("ArcFace model is not initialized")
        inputs[0].writeInt8(inputBuffer)
        m.run(inputs, outputs)
        val raw = outputs[0].readInt8()
        return dequantizeAndNormalize(raw)
    }

    private fun packRgbUint8(patch: Bitmap) {
        patch.getPixels(pixelBuffer, 0, INPUT_SIZE, 0, 0, INPUT_SIZE, INPUT_SIZE)
        var j = 0
        for (i in pixelBuffer.indices) {
            val px = pixelBuffer[i]
            inputBuffer[j++] = ((px shr 16) and 0xFF).toByte() // R
            inputBuffer[j++] = ((px shr 8) and 0xFF).toByte()  // G
            inputBuffer[j++] = (px and 0xFF).toByte()          // B
        }
    }

    private data class AlignedPatch(val bitmap: Bitmap, val usedFivePoint: Boolean)

    private fun alignFace112(
        source: Bitmap,
        faceBox: Rect,
        fiveLandmarks: List<PointF>?
    ): AlignedPatch {
        val out = Bitmap.createBitmap(INPUT_SIZE, INPUT_SIZE, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

        // Ensure source is software-readable (not HARDWARE config)
        val safeSource = if (source.config == Bitmap.Config.HARDWARE) {
            source.copy(Bitmap.Config.ARGB_8888, false)
        } else source

        val similarityMatrix = if (fiveLandmarks != null && fiveLandmarks.size == 5) {
            estimateSimilarityTransform(fiveLandmarks, ARCFACE_REF_POINTS)
        } else null

        val usedFivePoint = similarityMatrix != null
        if (similarityMatrix != null) {
            canvas.drawBitmap(safeSource, similarityMatrix, paint)
        } else {
            // Graceful fallback: square center-crop around face bounding box
            val cx = faceBox.exactCenterX()
            val cy = faceBox.exactCenterY()
            val side = maxOf(faceBox.width(), faceBox.height()).toFloat().coerceAtLeast(1f) * 1.15f
            val scale = INPUT_SIZE / side
            val fallbackMatrix = Matrix().apply {
                postTranslate(-cx, -cy)
                postScale(scale, scale)
                postTranslate(INPUT_SIZE / 2f, INPUT_SIZE / 2f)
            }
            canvas.drawBitmap(safeSource, fallbackMatrix, paint)
        }

        if (safeSource !== source) {
            safeSource.recycle()
        }
        return AlignedPatch(out, usedFivePoint)
    }

    private fun releaseNativeResources() {
        (inputs + outputs).forEach { runCatching { it.close() } }
        inputs.clear()
        outputs.clear()
        runCatching { model?.close() }
        model = null
        initialized = false
    }

    override fun close() {
        inferenceExecutor.execute {
            releaseNativeResources()
        }
        inferenceExecutor.shutdown()
    }
}
