package com.example.engine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PointF
import android.graphics.RectF
import com.example.R
import com.example.model.ComparisonEngineMode
import com.example.model.ComparisonResult
import com.example.model.EngineMetrics
import com.example.model.FaceFeatures
import com.example.model.PersonPairKey
import com.example.model.TraitCategory
import com.example.model.TraitScore
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceContour
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.face.FaceLandmark
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

data class FaceAnalysisOutput(
    val autoCropRectNorm: RectF,
    val features: FaceFeatures
)

/**
 * Strictly offline face analyzer combining:
 * 1. Bundled ML Kit Face Detection (crop box + landmarks + contours)
 * 2. Bundled LiteRT ArcFace MobileNetV2 (MS1M, UINT8, 512-d L2-normalized embedding)
 * 3. Lightweight geometric contour ratios + 128-d HOG-style gradient baseline
 */
class OfflineFaceEngine(private val context: Context) {

    companion object {
        /**
         * Smooth monotonic mapping from ArcFace L2-normalized cosine similarity (-1..1)
         * to a human-readable 1..99% score for educational comparison:
         *   cos <= -0.05 -> ~9%
         *   cos =  0.15  -> ~31%
         *   cos =  0.35  -> ~58%  (typical ArcFace same-person threshold zone)
         *   cos =  0.55  -> ~79%
         *   cos >= 0.78  -> ~95%
         */
        internal fun calibrateArcFaceCosineToPercent(cosSim: Float): Int {
            val c = cosSim.coerceIn(-1f, 1f)
            val pct = when {
                c <= 0.0f -> 10f + c * 15f
                c <= 0.35f -> 10f + (c / 0.35f) * 48f
                c <= 0.65f -> 58f + ((c - 0.35f) / 0.30f) * 32f
                else -> 90f + ((c - 0.65f) / 0.25f) * 9f
            }
            return pct.roundToInt().coerceIn(1, 99)
        }
    }

    private val detector by lazy {
        val options = FaceDetectorOptions.Builder()
            .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
            .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
            .setContourMode(FaceDetectorOptions.CONTOUR_MODE_ALL)
            .setMinFaceSize(0.10f)
            .build()
        FaceDetection.getClient(options)
    }

    private val arcFaceEmbedder = ArcFaceEmbedder(context)

    suspend fun analyzeBitmap(bitmap: Bitmap): FaceAnalysisOutput? = withContext(Dispatchers.Default) {
        val image = InputImage.fromBitmap(bitmap, 0)
        val faces = detectFaces(image)
        if (faces.isEmpty()) return@withContext null

        // Select the most prominent foreground face by bounding box area
        val primaryFace = faces.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() }
            ?: return@withContext null

        val autoCrop = ImageDecoderUtil.computeHeadAndShouldersCropNorm(
            primaryFace.boundingBox,
            bitmap.width,
            bitmap.height
        )

        val fiveLandmarks = extractFiveArcFaceLandmarks(primaryFace)
        val arcOutput = arcFaceEmbedder.computeEmbedding(
            source = bitmap,
            faceBox = primaryFace.boundingBox,
            fiveLandmarks = fiveLandmarks
        )

        val features = extractFeatures(bitmap, primaryFace, arcOutput)
        FaceAnalysisOutput(autoCropRectNorm = autoCrop, features = features)
    }

    private suspend fun detectFaces(image: InputImage): List<Face> =
        suspendCancellableCoroutine { cont ->
            detector.process(image)
                .addOnSuccessListener { faces ->
                    if (cont.isActive) cont.resume(faces)
                }
                .addOnFailureListener {
                    if (cont.isActive) cont.resume(emptyList())
                }
        }

    /**
     * Extracts 5 canonical landmarks ordered for ArcFace alignment:
     * [leftEye, rightEye, noseTip, mouthLeft, mouthRight]
     * Note: ML Kit's LEFT_EYE is the person's anatomical left eye (image right in front camera / normal).
     * We sort eye & mouth pairs by X so they strictly match ArcFace target coords (38.3 < 73.5).
     */
    private fun extractFiveArcFaceLandmarks(face: Face): List<PointF>? {
        val rawEyeA = contourCentroid(face, FaceContour.LEFT_EYE)
            ?: face.getLandmark(FaceLandmark.LEFT_EYE)?.position
        val rawEyeB = contourCentroid(face, FaceContour.RIGHT_EYE)
            ?: face.getLandmark(FaceLandmark.RIGHT_EYE)?.position
        val nose = face.getLandmark(FaceLandmark.NOSE_BASE)?.position
            ?: face.getContour(FaceContour.NOSE_BRIDGE)?.points?.lastOrNull()
        val rawMouthA = face.getLandmark(FaceLandmark.MOUTH_LEFT)?.position
        val rawMouthB = face.getLandmark(FaceLandmark.MOUTH_RIGHT)?.position

        if (rawEyeA == null || rawEyeB == null || nose == null || rawMouthA == null || rawMouthB == null) {
            return null
        }

        val (imgLeftEye, imgRightEye) = if (rawEyeA.x <= rawEyeB.x) rawEyeA to rawEyeB else rawEyeB to rawEyeA
        val (imgLeftMouth, imgRightMouth) = if (rawMouthA.x <= rawMouthB.x) rawMouthA to rawMouthB else rawMouthB to rawMouthA
        return listOf(imgLeftEye, imgRightEye, nose, imgLeftMouth, imgRightMouth)
    }

    fun compare(
        pairKey: PersonPairKey,
        first: FaceFeatures,
        second: FaceFeatures,
        requestedMode: ComparisonEngineMode
    ): ComparisonResult {
        // Compute geometric zone breakdown in both modes
        val faceShapeSim = vectorSimilarity(first.faceShapeVector, second.faceShapeVector, sharpness = 5.2f)
        val eyesBrowsSim = vectorSimilarity(first.eyesBrowsVector, second.eyesBrowsVector, sharpness = 5.5f)
        val noseSim = vectorSimilarity(first.noseVector, second.noseVector, sharpness = 4.8f)
        val lipsSim = vectorSimilarity(first.lipsVector, second.lipsVector, sharpness = 5.2f)
        val jawSim = vectorSimilarity(first.jawVector, second.jawVector, sharpness = 5.0f)

        val hogCosine = rawCosine(first.appearanceDescriptor, second.appearanceDescriptor)
        val hogL2 = euclideanDistance(first.appearanceDescriptor, second.appearanceDescriptor)
        val hogAppearancePct = ((hogCosine - 0.35f) / 0.60f).coerceIn(0.08f, 0.99f) * 100f

        val faceShapeScore = blendScore(faceShapeSim, hogAppearancePct, 0.78f)
        val eyesBrowsScore = blendScore(eyesBrowsSim, hogAppearancePct, 0.70f)
        val noseScore = blendScore(noseSim, hogAppearancePct, 0.74f)
        val lipsScore = blendScore(lipsSim, hogAppearancePct, 0.76f)
        val jawScore = blendScore(jawSim, hogAppearancePct, 0.80f)

        val hogOverallPct = (
            faceShapeScore * 0.22f +
                eyesBrowsScore * 0.24f +
                noseScore * 0.16f +
                lipsScore * 0.16f +
                jawScore * 0.12f +
                hogAppearancePct * 0.10f
            ).roundToInt().coerceIn(5, 99)

        // Compute ArcFace 512-d cosine similarity & L2 distance if available on both faces
        val embA = first.arcFaceEmbedding
        val embB = second.arcFaceEmbedding
        val hasArcFace = embA != null && embB != null
        val arcCosine = if (embA != null && embB != null) rawCosine(embA, embB) else null
        val arcL2 = if (embA != null && embB != null) euclideanDistance(embA, embB) else null
        val arcOverallPct = arcCosine?.let { calibrateArcFaceCosineToPercent(it) }

        val effectiveMode = if (requestedMode == ComparisonEngineMode.ARCFACE && hasArcFace) {
            ComparisonEngineMode.ARCFACE
        } else {
            ComparisonEngineMode.GEOMETRY_HOG
        }

        val overallPercent = when (effectiveMode) {
            ComparisonEngineMode.ARCFACE -> arcOverallPct ?: hogOverallPct
            ComparisonEngineMode.GEOMETRY_HOG -> hogOverallPct
        }

        val avgArcMs = listOfNotNull(first.arcFaceInferenceMs, second.arcFaceInferenceMs)
            .takeIf { it.isNotEmpty() }
            ?.average()
            ?.roundToInt()
            ?.toLong()

        val metrics = when (effectiveMode) {
            ComparisonEngineMode.ARCFACE -> EngineMetrics(
                mode = ComparisonEngineMode.ARCFACE,
                cosineSimilarity = arcCosine ?: 0f,
                l2Distance = arcL2 ?: 0f,
                embeddingDims = ArcFaceEmbedder.EMBEDDING_DIM,
                avgInferenceMs = avgArcMs,
                fivePointAligned = first.arcFaceUsedFivePoint && second.arcFaceUsedFivePoint,
                alternateModePercent = hogOverallPct,
                alternateModeLabel = context.getString(R.string.engine_geometry_hog)
            )
            ComparisonEngineMode.GEOMETRY_HOG -> EngineMetrics(
                mode = ComparisonEngineMode.GEOMETRY_HOG,
                cosineSimilarity = hogCosine,
                l2Distance = hogL2,
                embeddingDims = first.appearanceDescriptor.size,
                avgInferenceMs = null,
                fivePointAligned = false,
                alternateModePercent = arcOverallPct,
                alternateModeLabel = if (arcOverallPct != null) {
                    context.getString(R.string.engine_arcface)
                } else null
            )
        }

        val traits = listOf(
            TraitScore(
                category = TraitCategory.FACE_SHAPE,
                scorePercent = faceShapeScore,
                description = traitNote(TraitCategory.FACE_SHAPE, faceShapeScore)
            ),
            TraitScore(
                category = TraitCategory.EYES_BROWS,
                scorePercent = eyesBrowsScore,
                description = traitNote(TraitCategory.EYES_BROWS, eyesBrowsScore)
            ),
            TraitScore(
                category = TraitCategory.NOSE,
                scorePercent = noseScore,
                description = traitNote(TraitCategory.NOSE, noseScore)
            ),
            TraitScore(
                category = TraitCategory.LIPS,
                scorePercent = lipsScore,
                description = traitNote(TraitCategory.LIPS, lipsScore)
            ),
            TraitScore(
                category = TraitCategory.JAW,
                scorePercent = jawScore,
                description = traitNote(TraitCategory.JAW, jawScore)
            )
        ).sortedByDescending { it.scorePercent }

        val topOne = traits.getOrNull(0)
        val topTwo = traits.getOrNull(1)
        val summary = if (effectiveMode == ComparisonEngineMode.ARCFACE && arcCosine != null) {
            when {
                overallPercent >= 85 -> "Обличчя дуже схожі — майже напевно одна й та сама людина."
                overallPercent >= 58 -> "Помітна або висока схожість: одна людина у різному віці чи ракурсі або близькі родичі."
                overallPercent >= 35 -> "Помірна схожість: є спільні окремі риси або близький типаж."
                else -> "Риси обличчя помітно відрізняються — найімовірніше, це різні люди."
            }
        } else if (topOne != null && topTwo != null) {
            "Найбільше збігів у зонах: ${categoryShortGenitive(topOne.category)} (${topOne.scorePercent}%) та ${categoryShortGenitive(topTwo.category)} (${topTwo.scorePercent}%)."
        } else {
            "Порівняння виконано за формою та основними рисами обличчя."
        }

        val verdict = when {
            overallPercent >= 85 -> context.getString(R.string.verdict_very_high)
            overallPercent >= 74 -> context.getString(R.string.verdict_high)
            overallPercent >= 58 -> context.getString(R.string.verdict_moderate)
            overallPercent >= 35 -> context.getString(R.string.verdict_mild)
            else -> context.getString(R.string.verdict_low)
        }

        return ComparisonResult(
            pairKey = pairKey,
            engineMode = effectiveMode,
            overallPercent = overallPercent,
            verdict = verdict,
            summary = summary,
            traits = traits,
            hasPoseWarning = first.hasStrongTurn || second.hasStrongTurn,
            metrics = metrics
        )
    }

    private fun extractFeatures(
        bitmap: Bitmap,
        face: Face,
        arcOutput: ArcFaceEmbeddingOutput?
    ): FaceFeatures {
        val box = face.boundingBox
        val boxW = box.width().toFloat().coerceAtLeast(1f)
        val boxH = box.height().toFloat().coerceAtLeast(1f)

        val leftEyeCenter = contourCentroid(face, FaceContour.LEFT_EYE)
            ?: face.getLandmark(FaceLandmark.LEFT_EYE)?.position
            ?: PointF(box.left + boxW * 0.34f, box.top + boxH * 0.36f)
        val rightEyeCenter = contourCentroid(face, FaceContour.RIGHT_EYE)
            ?: face.getLandmark(FaceLandmark.RIGHT_EYE)?.position
            ?: PointF(box.left + boxW * 0.66f, box.top + boxH * 0.36f)

        val eyeDx = rightEyeCenter.x - leftEyeCenter.x
        val eyeDy = rightEyeCenter.y - leftEyeCenter.y
        val interOcular = hypot(eyeDx, eyeDy).coerceAtLeast(boxW * 0.15f)
        val rollRad = atan2(eyeDy, eyeDx)
        val eyeMid = PointF(
            (leftEyeCenter.x + rightEyeCenter.x) / 2f,
            (leftEyeCenter.y + rightEyeCenter.y) / 2f
        )

        fun norm(pt: PointF): PointF {
            val dx = pt.x - eyeMid.x
            val dy = pt.y - eyeMid.y
            val cosR = cos(-rollRad)
            val sinR = sin(-rollRad)
            return PointF(
                (dx * cosR - dy * sinR) / interOcular,
                (dx * sinR + dy * cosR) / interOcular
            )
        }

        val oval = face.getContour(FaceContour.FACE)?.points?.map(::norm).orEmpty()
        val leftBrow = face.getContour(FaceContour.LEFT_EYEBROW_TOP)?.points?.map(::norm).orEmpty()
        val rightBrow = face.getContour(FaceContour.RIGHT_EYEBROW_TOP)?.points?.map(::norm).orEmpty()
        val leftEyePts = face.getContour(FaceContour.LEFT_EYE)?.points?.map(::norm).orEmpty()
        val rightEyePts = face.getContour(FaceContour.RIGHT_EYE)?.points?.map(::norm).orEmpty()
        val noseBridge = face.getContour(FaceContour.NOSE_BRIDGE)?.points?.map(::norm).orEmpty()
        val noseBottom = face.getContour(FaceContour.NOSE_BOTTOM)?.points?.map(::norm).orEmpty()
        val upperLipTop = face.getContour(FaceContour.UPPER_LIP_TOP)?.points?.map(::norm).orEmpty()
        val lowerLipBot = face.getContour(FaceContour.LOWER_LIP_BOTTOM)?.points?.map(::norm).orEmpty()
        val upperLipBot = face.getContour(FaceContour.UPPER_LIP_BOTTOM)?.points?.map(::norm).orEmpty()
        val lowerLipTop = face.getContour(FaceContour.LOWER_LIP_TOP)?.points?.map(::norm).orEmpty()

        // 1. Face Shape Vector
        val faceWidth = if (oval.size >= 20) spanX(oval) else boxW / interOcular
        val faceHeight = if (oval.size >= 20) spanY(oval) else boxH / interOcular
        val topHalfWidth = if (oval.size >= 30) {
            val upper = oval.filter { it.y < 0.2f }
            if (upper.size >= 2) spanX(upper) else faceWidth * 0.92f
        } else faceWidth * 0.92f
        val midWidth = if (oval.size >= 30) {
            val mid = oval.filter { it.y in 0.2f..0.85f }
            if (mid.size >= 2) spanX(mid) else faceWidth * 0.88f
        } else faceWidth * 0.88f
        val faceShapeVector = floatArrayOf(
            faceWidth / max(0.5f, faceHeight),
            topHalfWidth / max(0.5f, faceWidth),
            midWidth / max(0.5f, faceWidth),
            faceHeight,
            faceWidth
        )

        // 2. Eyes & Brows Vector
        val leftEyeW = if (leftEyePts.size >= 4) spanX(leftEyePts) else 0.42f
        val rightEyeW = if (rightEyePts.size >= 4) spanX(rightEyePts) else 0.42f
        val leftEyeH = if (leftEyePts.size >= 4) spanY(leftEyePts) else 0.16f
        val rightEyeH = if (rightEyePts.size >= 4) spanY(rightEyePts) else 0.16f
        val avgEyeW = (leftEyeW + rightEyeW) / 2f
        val avgEyeH = (leftEyeH + rightEyeH) / 2f
        val eyeAspect = avgEyeH / max(0.1f, avgEyeW)
        val browOffsetL = if (leftBrow.isNotEmpty()) abs(leftBrow.map { it.y }.average().toFloat()) else 0.28f
        val browOffsetR = if (rightBrow.isNotEmpty()) abs(rightBrow.map { it.y }.average().toFloat()) else 0.28f
        val browArchL = if (leftBrow.size >= 3) spanY(leftBrow) else 0.08f
        val browArchR = if (rightBrow.size >= 3) spanY(rightBrow) else 0.08f
        val browWidth = if (leftBrow.isNotEmpty() && rightBrow.isNotEmpty()) {
            (spanX(leftBrow) + spanX(rightBrow)) / 2f
        } else 0.62f
        val eyesBrowsVector = floatArrayOf(
            avgEyeW,
            eyeAspect * 2.2f,
            (browOffsetL + browOffsetR) / 2f,
            (browArchL + browArchR) / 2f * 2.5f,
            browWidth
        )

        // 3. Nose Vector
        val noseTipY = noseBridge.lastOrNull()?.y
            ?: face.getLandmark(FaceLandmark.NOSE_BASE)?.position?.let { norm(it).y }
            ?: 0.58f
        val noseTopY = noseBridge.firstOrNull()?.y ?: 0.0f
        val noseLength = abs(noseTipY - noseTopY).coerceAtLeast(0.25f)
        val noseWidth = if (noseBottom.size >= 2) spanX(noseBottom) else 0.52f
        val noseBaseY = if (noseBottom.isNotEmpty()) noseBottom.map { it.y }.average().toFloat() else noseTipY
        val noseVector = floatArrayOf(
            noseLength,
            noseWidth,
            noseWidth / max(0.2f, noseLength),
            noseBaseY
        )

        // 4. Lips Vector
        val mouthLeft = face.getLandmark(FaceLandmark.MOUTH_LEFT)?.position?.let(::norm)
        val mouthRight = face.getLandmark(FaceLandmark.MOUTH_RIGHT)?.position?.let(::norm)
        val lipWidth = if (upperLipTop.size >= 3) {
            spanX(upperLipTop)
        } else if (mouthLeft != null && mouthRight != null) {
            hypot(mouthRight.x - mouthLeft.x, mouthRight.y - mouthLeft.y)
        } else 0.85f
        val lipCenterY = if (upperLipTop.isNotEmpty() && lowerLipBot.isNotEmpty()) {
            (upperLipTop.map { it.y }.average().toFloat() + lowerLipBot.map { it.y }.average().toFloat()) / 2f
        } else 1.05f
        val upperThickness = if (upperLipTop.isNotEmpty() && upperLipBot.isNotEmpty()) {
            abs(upperLipBot.map { it.y }.average().toFloat() - upperLipTop.map { it.y }.average().toFloat())
        } else 0.11f
        val lowerThickness = if (lowerLipTop.isNotEmpty() && lowerLipBot.isNotEmpty()) {
            abs(lowerLipBot.map { it.y }.average().toFloat() - lowerLipTop.map { it.y }.average().toFloat())
        } else 0.14f
        val noseToLipDist = abs(lipCenterY - noseBaseY)
        val lipsVector = floatArrayOf(
            lipWidth,
            (upperThickness + lowerThickness) * 3.0f,
            (upperThickness / max(0.05f, lowerThickness)) * 0.6f,
            noseToLipDist,
            lipCenterY
        )

        // 5. Jaw & Chin Vector
        val chinY = oval.maxOfOrNull { it.y } ?: (faceHeight * 0.85f)
        val jawUpperWidth = if (oval.size >= 30) {
            val pts = oval.filter { it.y in 0.7f..1.1f }
            if (pts.size >= 2) spanX(pts) else faceWidth * 0.78f
        } else faceWidth * 0.78f
        val jawLowerWidth = if (oval.size >= 30) {
            val pts = oval.filter { it.y in 1.1f..1.55f }
            if (pts.size >= 2) spanX(pts) else faceWidth * 0.48f
        } else faceWidth * 0.48f
        val lipToChin = abs(chinY - lipCenterY)
        val jawVector = floatArrayOf(
            jawUpperWidth / max(0.4f, faceWidth),
            jawLowerWidth / max(0.3f, jawUpperWidth),
            lipToChin,
            chinY
        )

        // 6. Eye-aligned local grayscale gradient orientation descriptor (4x4 grid x 8 bins = 128 floats)
        val descriptor = computeAlignedGradientDescriptor(bitmap, eyeMid, interOcular, rollRad)

        return FaceFeatures(
            faceShapeVector = faceShapeVector,
            eyesBrowsVector = eyesBrowsVector,
            noseVector = noseVector,
            lipsVector = lipsVector,
            jawVector = jawVector,
            appearanceDescriptor = descriptor,
            headEulerAngleX = face.headEulerAngleX,
            headEulerAngleY = face.headEulerAngleY,
            headEulerAngleZ = face.headEulerAngleZ,
            arcFaceEmbedding = arcOutput?.embedding,
            arcFaceInferenceMs = arcOutput?.inferenceMs,
            arcFaceUsedFivePoint = arcOutput?.usedFivePointAlignment ?: false
        )
    }

    private fun computeAlignedGradientDescriptor(
        source: Bitmap,
        eyeMid: PointF,
        interOcular: Float,
        rollRad: Float
    ): FloatArray {
        val size = 64
        val patch = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(patch)

        val scale = 24f / interOcular.coerceAtLeast(10f)
        val matrix = Matrix().apply {
            postTranslate(-eyeMid.x, -eyeMid.y)
            postRotate((-rollRad * 180.0 / PI).toFloat())
            postScale(scale, scale)
            postTranslate(32f, 22f)
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        canvas.drawBitmap(source, matrix, paint)

        val pixels = IntArray(size * size)
        patch.getPixels(pixels, 0, size, 0, 0, size, size)
        patch.recycle()

        val gray = FloatArray(size * size)
        var sum = 0.0
        for (i in pixels.indices) {
            val c = pixels[i]
            val r = (c shr 16) and 0xFF
            val g = (c shr 8) and 0xFF
            val b = c and 0xFF
            val l = 0.299f * r + 0.587f * g + 0.114f * b
            gray[i] = l
            sum += l
        }
        val mean = (sum / gray.size).toFloat()
        var varSum = 0.0
        for (v in gray) {
            val d = v - mean
            varSum += d * d
        }
        val std = sqrt(varSum / gray.size).toFloat().coerceAtLeast(1f)
        for (i in gray.indices) {
            gray[i] = (gray[i] - mean) / std
        }

        val grid = 4
        val bins = 8
        val cellSize = size / grid
        val descriptor = FloatArray(grid * grid * bins)

        for (y in 1 until size - 1) {
            val row = y * size
            val cy = (y / cellSize).coerceIn(0, grid - 1)
            for (x in 1 until size - 1) {
                val gx = gray[row + x + 1] - gray[row + x - 1]
                val gy = gray[row + size + x] - gray[row - size + x]
                val mag = hypot(gx, gy)
                var angle = atan2(gy, gx)
                if (angle < 0f) angle += PI.toFloat()
                val bin = ((angle / PI.toFloat()) * bins).toInt().coerceIn(0, bins - 1)
                val cx = (x / cellSize).coerceIn(0, grid - 1)
                descriptor[(cy * grid + cx) * bins + bin] += mag
            }
        }

        var normSq = 0.0
        for (v in descriptor) normSq += v * v
        val invNorm = if (normSq > 1e-6) (1.0 / sqrt(normSq)).toFloat() else 1f
        for (i in descriptor.indices) descriptor[i] *= invNorm

        return descriptor
    }

    private fun contourCentroid(face: Face, contourType: Int): PointF? {
        val pts = face.getContour(contourType)?.points ?: return null
        if (pts.isEmpty()) return null
        var sx = 0f
        var sy = 0f
        for (p in pts) {
            sx += p.x
            sy += p.y
        }
        return PointF(sx / pts.size, sy / pts.size)
    }

    private fun spanX(points: List<PointF>): Float =
        (points.maxOf { it.x } - points.minOf { it.x }).coerceAtLeast(0.01f)

    private fun spanY(points: List<PointF>): Float =
        (points.maxOf { it.y } - points.minOf { it.y }).coerceAtLeast(0.01f)

    private fun vectorSimilarity(a: FloatArray, b: FloatArray, sharpness: Float): Float {
        val n = min(a.size, b.size)
        if (n == 0) return 50f
        var distSq = 0.0
        for (i in 0 until n) {
            val d = a[i] - b[i]
            distSq += d * d
        }
        val rms = sqrt(distSq / n).toFloat()
        val sim = exp(-rms * sharpness)
        return (sim * 100f).coerceIn(10f, 99f)
    }

    private fun rawCosine(a: FloatArray, b: FloatArray): Float {
        val n = min(a.size, b.size)
        if (n == 0) return 0f
        var dot = 0.0
        var na = 0.0
        var nb = 0.0
        for (i in 0 until n) {
            dot += a[i] * b[i]
            na += a[i] * a[i]
            nb += b[i] * b[i]
        }
        if (na < 1e-6 || nb < 1e-6) return 0f
        return (dot / (sqrt(na) * sqrt(nb))).toFloat().coerceIn(-1f, 1f)
    }

    private fun euclideanDistance(a: FloatArray, b: FloatArray): Float {
        val n = min(a.size, b.size)
        if (n == 0) return 0f
        var sumSq = 0.0
        for (i in 0 until n) {
            val d = a[i] - b[i]
            sumSq += d * d
        }
        return sqrt(sumSq).toFloat()
    }

    private fun blendScore(geo: Float, appearance: Float, geoWeight: Float): Int =
        (geo * geoWeight + appearance * (1f - geoWeight)).roundToInt().coerceIn(8, 99)

    private fun categoryShortGenitive(category: TraitCategory): String = when (category) {
        TraitCategory.FACE_SHAPE -> "овалу обличчя"
        TraitCategory.EYES_BROWS -> "очей і брів"
        TraitCategory.NOSE -> "носа"
        TraitCategory.LIPS -> "губ"
        TraitCategory.JAW -> "лінії щелепи"
    }

    private fun traitNote(category: TraitCategory, score: Int): String = when (category) {
        TraitCategory.FACE_SHAPE -> when {
            score >= 82 -> "Дуже близькі пропорції овалу"
            score >= 66 -> "Схоже співвідношення висоти й ширини"
            else -> "Помітно різні контури овалу"
        }
        TraitCategory.EYES_BROWS -> when {
            score >= 82 -> "Майже однакова посадка та лінія брів"
            score >= 66 -> "Подібна геометрія очей"
            else -> "Відмінна форма або розріз очей"
        }
        TraitCategory.NOSE -> when {
            score >= 82 -> "Дуже схожі довжина та ширина носа"
            score >= 66 -> "Близькі пропорції перенісся й крил"
            else -> "Різна форма або довжина носа"
        }
        TraitCategory.LIPS -> when {
            score >= 82 -> "Дуже подібні ширина й повнота губ"
            score >= 66 -> "Схожа лінія рота"
            else -> "Помітно різні пропорції губ"
        }
        TraitCategory.JAW -> when {
            score >= 82 -> "Близьке звуження щелепи й підборіддя"
            score >= 66 -> "Подібна нижня третина обличчя"
            else -> "Різний контур щелепи"
        }
    }

    fun close() {
        arcFaceEmbedder.close()
        detector.close()
    }
}
