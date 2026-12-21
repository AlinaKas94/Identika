package com.example.model

import android.graphics.Bitmap
import android.graphics.RectF
import android.net.Uri
import androidx.compose.runtime.Immutable

enum class ThemeMode {
    SYSTEM,
    LIGHT,
    DARK
}

enum class CardThemeMode {
    LIGHT,
    DARK
}

enum class ComparisonEngineMode {
    ARCFACE,
    GEOMETRY_HOG
}

enum class TraitCategory {
    FACE_SHAPE,
    EYES_BROWS,
    NOSE,
    LIPS,
    JAW
}

@Immutable
data class CropAdjustment(
    val scale: Float = 1f,
    val offsetX: Float = 0f, // Normalized relative to crop width (-1..1)
    val offsetY: Float = 0f  // Normalized relative to crop height (-1..1)
) {
    val isDefault: Boolean get() = scale == 1f && offsetX == 0f && offsetY == 0f
}

/**
 * Extracted strictly on-device:
 * - ArcFace 512-d L2-normalized embedding (LiteRT INT8/UINT8 MobileNetV2, MS1M)
 * - Bundled ML Kit Face Detection contour & landmark ratios
 * - Normalized grayscale gradient descriptor (HOG-style 128-d baseline)
 */
data class FaceFeatures(
    val faceShapeVector: FloatArray,
    val eyesBrowsVector: FloatArray,
    val noseVector: FloatArray,
    val lipsVector: FloatArray,
    val jawVector: FloatArray,
    val appearanceDescriptor: FloatArray,
    val headEulerAngleX: Float,
    val headEulerAngleY: Float,
    val headEulerAngleZ: Float,
    val arcFaceEmbedding: FloatArray? = null,
    val arcFaceInferenceMs: Long? = null,
    val arcFaceUsedFivePoint: Boolean = false
) {
    val hasStrongTurn: Boolean
        get() = kotlin.math.abs(headEulerAngleY) > 22f || kotlin.math.abs(headEulerAngleX) > 20f

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is FaceFeatures) return false
        return faceShapeVector.contentEquals(other.faceShapeVector) &&
            eyesBrowsVector.contentEquals(other.eyesBrowsVector) &&
            noseVector.contentEquals(other.noseVector) &&
            lipsVector.contentEquals(other.lipsVector) &&
            jawVector.contentEquals(other.jawVector) &&
            appearanceDescriptor.contentEquals(other.appearanceDescriptor) &&
            headEulerAngleX == other.headEulerAngleX &&
            headEulerAngleY == other.headEulerAngleY &&
            headEulerAngleZ == other.headEulerAngleZ &&
            (arcFaceEmbedding?.contentEquals(other.arcFaceEmbedding) ?: (other.arcFaceEmbedding == null)) &&
            arcFaceInferenceMs == other.arcFaceInferenceMs &&
            arcFaceUsedFivePoint == other.arcFaceUsedFivePoint
    }

    override fun hashCode(): Int {
        var result = faceShapeVector.contentHashCode()
        result = 31 * result + eyesBrowsVector.contentHashCode()
        result = 31 * result + noseVector.contentHashCode()
        result = 31 * result + lipsVector.contentHashCode()
        result = 31 * result + jawVector.contentHashCode()
        result = 31 * result + appearanceDescriptor.contentHashCode()
        result = 31 * result + headEulerAngleX.hashCode()
        result = 31 * result + headEulerAngleY.hashCode()
        result = 31 * result + headEulerAngleZ.hashCode()
        result = 31 * result + (arcFaceEmbedding?.contentHashCode() ?: 0)
        result = 31 * result + (arcFaceInferenceMs?.hashCode() ?: 0)
        result = 31 * result + arcFaceUsedFivePoint.hashCode()
        return result
    }
}

sealed interface PersonStatus {
    data object Analyzing : PersonStatus
    data object Ready : PersonStatus
    data object NoFaceFound : PersonStatus
    data object DecodeError : PersonStatus
}

@Immutable
data class PersonPhoto(
    val id: String,
    val uri: Uri,
    val label: String,
    val croppedPortrait: Bitmap? = null,
    val thumbBitmap: Bitmap? = null,
    /** Normalized head-and-shoulders crop rectangle (0..1) inside the decoded source photo. */
    val autoCropRectNorm: RectF? = null,
    val adjustment: CropAdjustment = CropAdjustment(),
    val features: FaceFeatures? = null,
    val status: PersonStatus = PersonStatus.Analyzing
)

@Immutable
data class PersonPairKey(
    val firstId: String,
    val secondId: String
) {
    companion object {
        fun of(a: String, b: String): PersonPairKey =
            if (a <= b) PersonPairKey(a, b) else PersonPairKey(b, a)
    }
}

@Immutable
data class TraitScore(
    val category: TraitCategory,
    val scorePercent: Int,
    val description: String
)

@Immutable
data class EngineMetrics(
    val mode: ComparisonEngineMode,
    val cosineSimilarity: Float,
    val l2Distance: Float,
    val embeddingDims: Int,
    val avgInferenceMs: Long?,
    val fivePointAligned: Boolean,
    val alternateModePercent: Int?,
    val alternateModeLabel: String?
)

@Immutable
data class ComparisonResult(
    val pairKey: PersonPairKey,
    val engineMode: ComparisonEngineMode,
    val overallPercent: Int,
    val verdict: String,
    val summary: String,
    val traits: List<TraitScore>,
    val hasPoseWarning: Boolean,
    val metrics: EngineMetrics? = null
)

@Immutable
data class PairChipItem(
    val pairKey: PersonPairKey,
    val firstIndex: Int,
    val secondIndex: Int,
    val firstLabel: String,
    val secondLabel: String,
    val firstThumb: Bitmap?,
    val secondThumb: Bitmap?,
    val scorePercent: Int?
)

@Immutable
data class ComparisonUiState(
    val persons: List<PersonPhoto> = emptyList(),
    val activePair: PersonPairKey? = null,
    val results: Map<PersonPairKey, ComparisonResult> = emptyMap(),
    val engineMode: ComparisonEngineMode = ComparisonEngineMode.ARCFACE,
    val arcFaceAvailable: Boolean = true,
    val themeMode: ThemeMode = ThemeMode.SYSTEM,
    val cardThemeMode: CardThemeMode = CardThemeMode.LIGHT,
    val isExporting: Boolean = false,
    val showCardPreview: Boolean = false,
    val editingPersonId: String? = null
) {
    val activeFirst: PersonPhoto?
        get() = activePair?.let { pair -> persons.find { it.id == pair.firstId } }
            ?: persons.getOrNull(0)

    val activeSecond: PersonPhoto?
        get() = activePair?.let { pair -> persons.find { it.id == pair.secondId } }
            ?: persons.getOrNull(1)

    val activeResult: ComparisonResult?
        get() {
            val a = activeFirst ?: return null
            val b = activeSecond ?: return null
            return results[PersonPairKey.of(a.id, b.id)]
        }

    val isAnalyzingAny: Boolean
        get() = persons.any { it.status == PersonStatus.Analyzing }

    val pairChips: List<PairChipItem>
        get() {
            if (persons.size < 3) return emptyList()
            val list = mutableListOf<PairChipItem>()
            for (i in 0 until persons.size) {
                for (j in i + 1 until persons.size) {
                    val a = persons[i]
                    val b = persons[j]
                    val key = PersonPairKey.of(a.id, b.id)
                    list.add(
                        PairChipItem(
                            pairKey = key,
                            firstIndex = i + 1,
                            secondIndex = j + 1,
                            firstLabel = a.label,
                            secondLabel = b.label,
                            firstThumb = a.thumbBitmap ?: a.croppedPortrait,
                            secondThumb = b.thumbBitmap ?: b.croppedPortrait,
                            scorePercent = results[key]?.overallPercent
                        )
                    )
                }
            }
            return list
        }
}
