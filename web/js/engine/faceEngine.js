/**
 * Browser port of OfflineFaceEngine.kt
 * Combines:
 * 1. MediaPipe FaceLandmarker (478 facial landmarks + transformation matrix for pose)
 * 2. Bundled ONNX EdgeFace-S (edgeface_s_gamma_05, Idiap, 512-d FP32)
 * 3. Geometric contour ratios + 128-d aligned HOG-style gradient descriptor
 */

import { ArcFaceEmbedder, EMBEDDING_DIM } from './arcFaceEmbedder.js?v=2.1.0';
import {
  clamp,
  computeHeadAndShouldersCropNorm,
  createDetectionFallbackCanvas,
  createThumbnailDataUrl,
  cropRegionCanvas,
  renderCroppedPortrait,
  rotateCanvas,
} from './imageUtil.js?v=2.1.0';

function releaseCanvas(canvas) {
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

const MEDIAPIPE_CDN_ESM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs';
const MEDIAPIPE_WASM_DIR = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const FACE_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const FACE_DETECTOR_FULL_RANGE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_full_range/float16/1/blaze_face_full_range.tflite';
const MAX_GROUP_FACES = 12;

// Canonical MediaPipe FaceMesh landmark groups matching ML Kit contours
const IDX = {
  FACE_OVAL: [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152,
    148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
  ],
  LEFT_EYE: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  RIGHT_EYE: [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398],
  LEFT_BROW_TOP: [70, 63, 105, 66, 107],
  RIGHT_BROW_TOP: [336, 296, 334, 293, 300],
  NOSE_BRIDGE: [168, 6, 197, 195, 5, 4],
  NOSE_BOTTOM: [98, 97, 2, 326, 327],
  NOSE_TIP: 1,
  UPPER_LIP_TOP: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291],
  UPPER_LIP_BOTTOM: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308],
  LOWER_LIP_TOP: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308],
  LOWER_LIP_BOTTOM: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291],
  MOUTH_LEFT: 61,
  MOUTH_RIGHT: 291,
};

export const TRAIT_LABELS = {
  FACE_SHAPE: 'Форма обличчя',
  EYES_BROWS: 'Очі й брови',
  NOSE: 'Ніс',
  LIPS: 'Губи',
  JAW: 'Щелепа й підборіддя',
};

const TRAIT_GENITIVE = {
  FACE_SHAPE: 'овалу обличчя',
  EYES_BROWS: 'очей і брів',
  NOSE: 'носа',
  LIPS: 'губ',
  JAW: 'лінії щелепи',
};

/**
 * Stricter cosine-to-percent calibration tuned for WebFace-trained 512-d embeddings (EdgeFace-S):
 * - Imposters (different people): typically <= 0.25 (5–20%); similar-looking strangers 0.28–0.38 (24–37%)
 * - Borderline / relatives: 0.40–0.55 (40–70%)
 * - Same person: 0.55–0.72+ (70–90%), clear frontal pairs 0.72–0.92+ (90–99%)
 */
export function calibrateArcFaceCosineToPercent(cosSim) {
  const c = clamp(cosSim, -1, 1);
  let pct;
  if (c <= 0.0) {
    pct = 5 + c * 4;
  } else if (c <= 0.25) {
    pct = 5 + (c / 0.25) * 15;
  } else if (c <= 0.4) {
    pct = 20 + ((c - 0.25) / 0.15) * 20;
  } else if (c <= 0.55) {
    pct = 40 + ((c - 0.4) / 0.15) * 30;
  } else if (c <= 0.72) {
    pct = 70 + ((c - 0.55) / 0.17) * 20;
  } else {
    pct = 90 + ((c - 0.72) / 0.2) * 9;
  }
  return clamp(Math.round(pct), 1, 99);
}

export class WebFaceEngine {
  constructor() {
    this.visionModule = null;
    this.fileset = null;
    this.landmarker = null;
    this.sensitiveLandmarker = null;
    this.fullRangeDetector = null;
    this.initPromise = null;
    this.sensitiveInitPromise = null;
    this.detectorInitPromise = null;
    this.lastDetectorError = null;
    this.arcFace = new ArcFaceEmbedder();
    this.detectorReady = false;
  }

  async ensureDetector(onStatus) {
    if (this.landmarker) return this.landmarker;
    if (this.initPromise) return this.initPromise;

    onStatus?.('Завантажуємо детектор обличчя…');
    this.initPromise = (async () => {
      const vision = await import(/* @vite-ignore */ MEDIAPIPE_CDN_ESM);
      this.visionModule = vision;
      const { FilesetResolver, FaceLandmarker } = vision;
      this.fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_DIR);
      this.landmarker = await createLandmarkerWithCpuFirst(FaceLandmarker, this.fileset, 0.48, MAX_GROUP_FACES);
      this.detectorReady = true;
      this.lastDetectorError = null;
      return this.landmarker;
    })();

    try {
      return await this.initPromise;
    } catch (err) {
      this.lastDetectorError = err?.message || String(err);
      this.initPromise = null;
      throw err;
    }
  }

  async ensureSensitiveDetector() {
    if (this.sensitiveLandmarker) return this.sensitiveLandmarker;
    if (this.sensitiveInitPromise) return this.sensitiveInitPromise;
    if (!this.visionModule || !this.fileset) return this.landmarker;

    this.sensitiveInitPromise = (async () => {
      try {
        this.sensitiveLandmarker = await createLandmarkerWithCpuFirst(
          this.visionModule.FaceLandmarker,
          this.fileset,
          0.36,
          MAX_GROUP_FACES
        );
        return this.sensitiveLandmarker;
      } catch {
        return this.landmarker;
      }
    })();

    return this.sensitiveInitPromise;
  }

  async ensureFullRangeDetector() {
    if (this.fullRangeDetector) return this.fullRangeDetector;
    if (this.detectorInitPromise) return this.detectorInitPromise;
    if (!this.visionModule?.FaceDetector || !this.fileset) return null;

    this.detectorInitPromise = (async () => {
      try {
        this.fullRangeDetector = await this.visionModule.FaceDetector.createFromOptions(
          this.fileset,
          {
            baseOptions: {
              modelAssetPath: FACE_DETECTOR_FULL_RANGE_MODEL,
              delegate: 'CPU',
            },
            runningMode: 'IMAGE',
            minDetectionConfidence: 0.5,
            minSuppressionThreshold: 0.3,
          }
        );
        return this.fullRangeDetector;
      } catch (err) {
        console.warn('Full-range FaceDetector unavailable:', err);
        return null;
      }
    })();

    return this.detectorInitPromise;
  }

  resetArcFaceForRetry() {
    this.arcFace.resetForRetry();
  }

  async extractFaceFeatures(canvas, face, onStatus) {
    if (face.features && (face.arcFaceAvailable || this.arcFace.initFailed)) {
      return {
        features: face.features,
        arcFaceAvailable: Boolean(face.arcFaceAvailable),
      };
    }

    const arcOutput = await this.arcFace.computeEmbedding(
      canvas,
      face.box,
      face.fiveLandmarks,
      onStatus
    );
    const features = extractFeatures(canvas, face.box, face.pts, face.pose, arcOutput);
    face.features = features;
    face.arcFaceAvailable = Boolean(arcOutput?.embedding);
    return {
      features,
      arcFaceAvailable: face.arcFaceAvailable,
    };
  }

  async detectFacesWithFullRange(workCanvas, landmarker, sensitiveLandmarker, options = {}) {
    const allowKeypointFallback = options.allowKeypointFallback !== false;
    const w = workCanvas.width;
    const h = workCanvas.height;
    const found = [];

    // Pass A: Direct MediaPipe FaceLandmarker on full image
    try {
      const res = landmarker.detect(workCanvas);
      const lms = res?.faceLandmarks || [];
      for (let i = 0; i < lms.length; i++) {
        const mappedLm = lms[i].map((p) => ({ x: p.x, y: p.y }));
        const box = computeBoundingBox(mappedLm, w, h);
        found.push({
          mappedLm,
          box,
          matrix: res?.facialTransformationMatrixes?.[i] || null,
        });
      }
    } catch (err) {
      console.warn('FaceLandmarker pass error:', err);
    }

    // Pass B: Full-range BlazeFace catches distant/smaller faces in group photos and wide HEIC shots
    const fullDetector = await this.ensureFullRangeDetector();
    if (fullDetector) {
      let detections = [];
      try {
        detections = fullDetector.detect(workCanvas)?.detections || [];
      } catch (err) {
        console.warn('Full-range FaceDetector pass error:', err);
      }

      const cropRunner = sensitiveLandmarker || (await this.ensureSensitiveDetector()) || landmarker;

      for (const det of detections) {
        if (found.length >= MAX_GROUP_FACES) break;
        const bb = det.boundingBox;
        if (!bb || bb.width < 14 || bb.height < 14) continue;

        const detBox = {
          left: clamp(bb.originX, 0, w - 1),
          top: clamp(bb.originY, 0, h - 1),
          width: clamp(bb.width, 1, w - clamp(bb.originX, 0, w - 1)),
          height: clamp(bb.height, 1, h - clamp(bb.originY, 0, h - 1)),
        };

        // Skip if already matched by FaceLandmarker
        if (found.some((existing) => boxIoU(existing.box, detBox) > 0.3 || boxesStronglyOverlap(existing.box, detBox))) {
          continue;
        }

        // Crop padded region around this detected face and run FaceLandmarker on optimal resolution
        let landed = false;
        for (const padRatio of [0.52, 0.35]) {
          const cropped = cropRegionCanvas(workCanvas, detBox, padRatio, 420, 640);
          try {
            const subRes = cropRunner.detect(cropped.canvas);
            const subLm = subRes?.faceLandmarks?.[0];
            if (subLm?.length) {
              const mappedLm = subLm.map((p) => cropped.mapToSource(p.x, p.y));
              const refinedBox = computeBoundingBox(mappedLm, w, h);
              if (!found.some((existing) => boxIoU(existing.box, refinedBox) > 0.35)) {
                found.push({
                  mappedLm,
                  box: refinedBox,
                  matrix: subRes?.facialTransformationMatrixes?.[0] || null,
                });
              }
              landed = true;
              break;
            }
          } catch {
            // Try tighter crop or fallback below
          } finally {
            releaseCanvas(cropped.canvas);
          }
        }

        // If FaceLandmarker still couldn't fit a 478-pt mesh (e.g. sharp profile or tiny crowd face),
        // only allow BlazeFace keypoint fallback when confidence is high and geometry is anatomically plausible.
        const detScore = det.categories?.[0]?.score ?? 0;
        if (
          allowKeypointFallback &&
          !landed &&
          detScore >= 0.72 &&
          det.keypoints?.length >= 4 &&
          isPlausibleFaceKeypoints(detBox, det.keypoints, w, h)
        ) {
          const synth = buildFallbackLandmarksFromDetection(detBox, det.keypoints, w, h);
          if (synth) {
            found.push({
              mappedLm: synth.mappedLm,
              box: detBox,
              matrix: null,
              isKeypointFallback: true,
              fiveLandmarksOverride: synth.fiveLandmarks,
            });
          }
        }
      }
    }

    return found;
  }

  async analyzeCanvas(canvas, onStatus) {
    const landmarker = await this.ensureDetector(onStatus);
    onStatus?.('Знаходимо обличчя на фото…');

    let workingCanvas = canvas;
    let appliedRotationDeg = 0;
    let usedAutoEnhance = false;
    let detectionVariant = 'original';

    let foundFaces = await this.detectFacesWithFullRange(workingCanvas, landmarker, null);

    // If 0 faces on original pass, try enhancement / de-blocking variants
    if (!foundFaces.length) {
      const sensitive = await this.ensureSensitiveDetector();
      const fallbackOrder = ['upscaled_smooth', 'deblock_strong', 'padded_soft'];

      for (const variant of fallbackOrder) {
        onStatus?.('Покращуємо фото та шукаємо обличчя ще раз…');
        await new Promise((r) => setTimeout(r, 0));
        const prepared = createDetectionFallbackCanvas(workingCanvas, variant);
        try {
          const attempt = await this.detectFacesWithFullRange(
            prepared.canvas,
            sensitive || landmarker,
            sensitive,
            { allowKeypointFallback: false }
          );
          if (attempt.length) {
            const pw = workingCanvas.width;
            const ph = workingCanvas.height;
            foundFaces = attempt.map((f) => {
              const mappedLm = f.mappedLm.map((p) => prepared.mapBack(p.x, p.y));
              const box = computeBoundingBox(mappedLm, pw, ph);
              return { ...f, mappedLm, box, fiveLandmarksOverride: null };
            });
            usedAutoEnhance = true;
            detectionVariant = variant;
            break;
          }
        } finally {
          releaseCanvas(prepared.canvas);
        }
      }
    }

    // If still 0 faces (common for HEIC photos with un-applied EXIF rotation), test 90 / 270 / 180 deg!
    if (!foundFaces.length) {
      const sensitive = await this.ensureSensitiveDetector();
      for (const deg of [90, 270, 180]) {
        onStatus?.('Перевіряємо орієнтацію фото…');
        await new Promise((r) => setTimeout(r, 0));
        const rotated = rotateCanvas(canvas, deg);
        const attempt = await this.detectFacesWithFullRange(
          rotated,
          sensitive || landmarker,
          sensitive,
          { allowKeypointFallback: false }
        );
        if (attempt.length) {
          workingCanvas = rotated;
          appliedRotationDeg = deg;
          foundFaces = attempt;
          detectionVariant = `rotated_${deg}`;
          break;
        }
        releaseCanvas(rotated);
      }
    }

    if (!foundFaces.length) return null;

    const w = workingCanvas.width;
    const h = workingCanvas.height;

    // Build all detected face candidates sorted largest-first
    const candidates = foundFaces
      .map((item) => {
        const box = item.box;
        const pts = item.mappedLm.map((p) => ({ x: p.x * w, y: p.y * h }));
        const autoCropRectNorm = computeHeadAndShouldersCropNorm(box, w, h);
        const pose = extractHeadPose(item.matrix);
        const fiveLandmarks = item.fiveLandmarksOverride || extractFiveArcFaceLandmarks(pts);
        const thumbCanvas = renderCroppedPortrait(workingCanvas, faceThumbCropNorm(box, w, h), {
          scale: 1,
          offsetX: 0,
          offsetY: 0,
        });
        const thumbUrl = createThumbnailDataUrl(thumbCanvas);
        releaseCanvas(thumbCanvas);
        return {
          area: box.width * box.height,
          box,
          boxNorm: {
            left: box.left / w,
            top: box.top / h,
            right: (box.left + box.width) / w,
            bottom: (box.top + box.height) / h,
          },
          pts,
          pose,
          fiveLandmarks,
          autoCropRectNorm,
          thumbUrl,
          features: null,
          arcFaceAvailable: null,
        };
      })
      .sort((a, b) => b.area - a.area)
      .slice(0, MAX_GROUP_FACES)
      .map(({ area, ...rest }, idx) => ({ index: idx, ...rest }));

    const primary = candidates[0];
    const { features, arcFaceAvailable } = await this.extractFaceFeatures(
      workingCanvas,
      primary,
      onStatus
    );

    return {
      selectedFaceIndex: 0,
      detectedFaces: candidates,
      autoCropRectNorm: primary.autoCropRectNorm,
      features,
      arcFaceAvailable,
      usedAutoEnhance,
      detectionVariant,
      appliedRotationDeg,
      orientedCanvas: appliedRotationDeg !== 0 ? workingCanvas : null,
    };
  }

  compare(pairKey, first, second, requestedMode) {
    const faceShapeSim = vectorSimilarity(first.faceShapeVector, second.faceShapeVector, 5.2);
    const eyesBrowsSim = vectorSimilarity(first.eyesBrowsVector, second.eyesBrowsVector, 5.5);
    const noseSim = vectorSimilarity(first.noseVector, second.noseVector, 4.8);
    const lipsSim = vectorSimilarity(first.lipsVector, second.lipsVector, 5.2);
    const jawSim = vectorSimilarity(first.jawVector, second.jawVector, 5.0);

    const hogCosine = rawCosine(first.appearanceDescriptor, second.appearanceDescriptor);
    const hogL2 = euclideanDistance(first.appearanceDescriptor, second.appearanceDescriptor);
    const hogAppearancePct = clamp((hogCosine - 0.35) / 0.6, 0.08, 0.99) * 100;

    const faceShapeScore = blendScore(faceShapeSim, hogAppearancePct, 0.78);
    const eyesBrowsScore = blendScore(eyesBrowsSim, hogAppearancePct, 0.7);
    const noseScore = blendScore(noseSim, hogAppearancePct, 0.74);
    const lipsScore = blendScore(lipsSim, hogAppearancePct, 0.76);
    const jawScore = blendScore(jawSim, hogAppearancePct, 0.8);

    const hogOverallPct = clamp(
      Math.round(
        faceShapeScore * 0.22 +
          eyesBrowsScore * 0.24 +
          noseScore * 0.16 +
          lipsScore * 0.16 +
          jawScore * 0.12 +
          hogAppearancePct * 0.1
      ),
      5,
      99
    );

    const embA = first.arcFaceEmbedding;
    const embB = second.arcFaceEmbedding;
    const hasArcFace = Boolean(embA && embB);
    const arcCosine = hasArcFace ? rawCosine(embA, embB) : null;
    const arcL2 = hasArcFace ? euclideanDistance(embA, embB) : null;
    const arcOverallPct = arcCosine !== null ? calibrateArcFaceCosineToPercent(arcCosine) : null;

    const effectiveMode =
      requestedMode === 'ARCFACE' && hasArcFace ? 'ARCFACE' : 'GEOMETRY_HOG';

    const overallPercent =
      effectiveMode === 'ARCFACE' ? (arcOverallPct ?? hogOverallPct) : hogOverallPct;

    const times = [first.arcFaceInferenceMs, second.arcFaceInferenceMs].filter(
      (v) => typeof v === 'number'
    );
    const avgArcMs = times.length
      ? Math.round(times.reduce((s, v) => s + v, 0) / times.length)
      : null;

    const metrics =
      effectiveMode === 'ARCFACE'
        ? {
            mode: 'ARCFACE',
            cosineSimilarity: arcCosine ?? 0,
            l2Distance: arcL2 ?? 0,
            embeddingDims: EMBEDDING_DIM,
            avgInferenceMs: avgArcMs,
            fivePointAligned: Boolean(first.arcFaceUsedFivePoint && second.arcFaceUsedFivePoint),
            ttaUsed: Boolean(first.arcFaceTtaUsed && second.arcFaceTtaUsed),
            alternateModePercent: hogOverallPct,
            alternateModeLabel: 'За рисами',
          }
        : {
            mode: 'GEOMETRY_HOG',
            cosineSimilarity: hogCosine,
            l2Distance: hogL2,
            embeddingDims: first.appearanceDescriptor.length,
            avgInferenceMs: null,
            fivePointAligned: false,
            ttaUsed: false,
            alternateModePercent: arcOverallPct,
            alternateModeLabel: arcOverallPct !== null ? 'EdgeFace-S' : null,
          };

    const traits = [
      {
        category: 'FACE_SHAPE',
        scorePercent: faceShapeScore,
        description: traitNote('FACE_SHAPE', faceShapeScore),
      },
      {
        category: 'EYES_BROWS',
        scorePercent: eyesBrowsScore,
        description: traitNote('EYES_BROWS', eyesBrowsScore),
      },
      {
        category: 'NOSE',
        scorePercent: noseScore,
        description: traitNote('NOSE', noseScore),
      },
      {
        category: 'LIPS',
        scorePercent: lipsScore,
        description: traitNote('LIPS', lipsScore),
      },
      {
        category: 'JAW',
        scorePercent: jawScore,
        description: traitNote('JAW', jawScore),
      },
    ].sort((a, b) => b.scorePercent - a.scorePercent);

    const avgTraitPercent = Math.round(
      traits.reduce((sum, t) => sum + t.scorePercent, 0) / Math.max(1, traits.length)
    );
    const hasEngineDivergence =
      effectiveMode === 'ARCFACE' && Math.abs(overallPercent - avgTraitPercent) >= 22;

    const topOne = traits[0];
    const topTwo = traits[1];
    const topZonesText =
      topOne && topTwo
        ? `${TRAIT_GENITIVE[topOne.category]} (${topOne.scorePercent}%) та ${TRAIT_GENITIVE[topTwo.category]} (${topTwo.scorePercent}%)`
        : '';

    let summary;
    if (effectiveMode === 'ARCFACE' && arcCosine !== null) {
      if (overallPercent >= 85) {
        summary = 'Дуже висока схожість — майже напевно одна й та сама людина.';
      } else if (overallPercent >= 74) {
        summary =
          'Висока схожість: ймовірно одна людина у різному світлі чи ракурсі або дуже близькі родичі.';
      } else if (overallPercent >= 58) {
        summary =
          'Помітна схожість: можливі близькі родичі або одна людина у різному віці чи ракурсі.';
      } else if (overallPercent >= 35) {
        summary = 'Помірна схожість: є окремі спільні риси або близький типаж, але є помітні відмінності.';
      } else {
        summary = hasEngineDivergence
          ? 'За оцінкою нейромоделі, обличчя помітно відрізняються — найімовірніше, це різні люди (навіть за схожих загальних пропорцій).'
          : 'Риси обличчя помітно відрізняються — найімовірніше, це різні люди.';
      }
    } else if (topZonesText) {
      if (overallPercent >= 74) {
        summary = `Високий збіг пропорцій — найбільше у зонах: ${topZonesText}.`;
      } else if (overallPercent >= 58) {
        summary = `Помітний збіг пропорцій — найбільше у зонах: ${topZonesText}.`;
      } else if (overallPercent >= 35) {
        summary = `Схожість помірна; найближчими виявилися зони: ${topZonesText}.`;
      } else {
        summary = `Загалом пропорції помітно відрізняються; найменша різниця у зонах: ${topZonesText}.`;
      }
    } else {
      summary = 'Порівняння виконано за формою та основними рисами обличчя.';
    }

    const verdict =
      overallPercent >= 85
        ? 'Дуже висока схожість'
        : overallPercent >= 74
          ? 'Висока схожість'
          : overallPercent >= 58
            ? 'Помітна схожість'
            : overallPercent >= 35
              ? 'Помірна схожість'
              : 'Невисока схожість';

    const hasStrongTurn = (f) => Math.abs(f.headEulerAngleY) > 22 || Math.abs(f.headEulerAngleX) > 20;
    const poseDiffYaw = Math.abs((first.headEulerAngleY || 0) - (second.headEulerAngleY || 0));
    const poseDiffPitch = Math.abs((first.headEulerAngleX || 0) - (second.headEulerAngleX || 0));
    const hasPoseWarning = hasStrongTurn(first) || hasStrongTurn(second);
    const hasPoseDiffWarning = poseDiffYaw > 24 || poseDiffPitch > 20;
    const qualityHints = buildQualityHints(first.quality, second.quality, {
      hasPoseWarning,
      hasPoseDiffWarning,
      poseDiffYaw: Math.round(poseDiffYaw),
      poseDiffPitch: Math.round(poseDiffPitch),
    });

    return {
      pairKey,
      engineMode: effectiveMode,
      overallPercent,
      avgTraitPercent,
      hasEngineDivergence,
      verdict,
      summary,
      traits,
      hasPoseWarning,
      hasPoseDiffWarning,
      poseDiffYaw: Math.round(poseDiffYaw),
      qualityHints,
      metrics,
    };
  }

  getEngineStatusSummary() {
    const det = this.lastDetectorError
      ? `Помилка детектора (${this.lastDetectorError})`
      : this.detectorReady
        ? this.fullRangeDetector
          ? 'MediaPipe FaceLandmarker + Full-Range готовий'
          : 'MediaPipe FaceLandmarker готовий'
        : 'MediaPipe FaceLandmarker завантажується при першому фото';
    return `${det} · ${this.arcFace.getStatusLabel()}`;
  }
}

async function createLandmarkerWithCpuFirst(FaceLandmarker, fileset, minConfidence, numFaces = MAX_GROUP_FACES) {
  const commonOptions = {
    runningMode: 'IMAGE',
    numFaces,
    minFaceDetectionConfidence: minConfidence,
    minFacePresenceConfidence: minConfidence,
    outputFacialTransformationMatrixes: true,
  };
  // CPU delegate avoids silent WebGL black-texture failures on offscreen canvases (especially after HEIC decode)
  try {
    return await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: FACE_LANDMARKER_MODEL,
        delegate: 'CPU',
      },
      ...commonOptions,
    });
  } catch {
    return await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: FACE_LANDMARKER_MODEL,
        delegate: 'GPU',
      },
      ...commonOptions,
    });
  }
}

function boxIoU(a, b) {
  const x1 = Math.max(a.left, b.left);
  const y1 = Math.max(a.top, b.top);
  const x2 = Math.min(a.left + a.width, b.left + b.width);
  const y2 = Math.min(a.top + a.height, b.top + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function boxesStronglyOverlap(a, b) {
  const x1 = Math.max(a.left, b.left);
  const y1 = Math.max(a.top, b.top);
  const x2 = Math.min(a.left + a.width, b.left + b.width);
  const y2 = Math.min(a.top + a.height, b.top + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return false;
  const minArea = Math.min(a.width * a.height, b.width * b.height);
  return minArea > 0 && inter / minArea > 0.55;
}

function isPlausibleFaceKeypoints(detBox, keypoints, imgW, imgH) {
  if (!detBox || detBox.width < 1 || detBox.height < 1 || keypoints.length < 4) return false;
  const aspect = detBox.width / detBox.height;
  if (aspect < 0.55 || aspect > 1.45) return false;

  const toPx = (kp) => {
    if (!kp || typeof kp.x !== 'number' || typeof kp.y !== 'number') return null;
    return { x: kp.x * imgW, y: kp.y * imgH };
  };
  const eyeA = toPx(keypoints[0]);
  const eyeB = toPx(keypoints[1]);
  const nose = toPx(keypoints[2]);
  const mouth = toPx(keypoints[3]);
  if (!eyeA || !eyeB || !nose || !mouth) return false;

  // Core keypoints should fall within a slightly padded bounding box
  const padX = detBox.width * 0.1;
  const padY = detBox.height * 0.1;
  for (const pt of [eyeA, eyeB, nose, mouth]) {
    if (
      pt.x < detBox.left - padX ||
      pt.x > detBox.left + detBox.width + padX ||
      pt.y < detBox.top - padY ||
      pt.y > detBox.top + detBox.height + padY
    ) {
      return false;
    }
  }

  // Inter-eye distance relative to box width
  const eyeDist = Math.hypot(eyeB.x - eyeA.x, eyeB.y - eyeA.y);
  const eyeRatio = eyeDist / detBox.width;
  if (eyeRatio < 0.18 || eyeRatio > 0.75) return false;

  // Nose and mouth must progress downward from the eye midpoint (allows moderate head tilt)
  const eyeMidY = (eyeA.y + eyeB.y) / 2;
  const noseDy = nose.y - eyeMidY;
  const mouthDy = mouth.y - eyeMidY;
  if (noseDy <= detBox.height * 0.04 || mouthDy <= noseDy + detBox.height * 0.03) return false;

  return true;
}

function buildFallbackLandmarksFromDetection(detBox, keypoints, imgW, imgH) {
  // BlazeFace keypoints: [0]=rightEye, [1]=leftEye, [2]=noseTip, [3]=mouthCenter, [4]=rightEar, [5]=leftEar
  const k = (idx, fx, fy) => {
    const kp = keypoints[idx];
    if (kp && typeof kp.x === 'number' && typeof kp.y === 'number') {
      return { x: clamp(kp.x, 0, 1), y: clamp(kp.y, 0, 1) };
    }
    return {
      x: clamp((detBox.left + detBox.width * fx) / imgW, 0, 1),
      y: clamp((detBox.top + detBox.height * fy) / imgH, 0, 1),
    };
  };

  const eyeA = k(0, 0.34, 0.38);
  const eyeB = k(1, 0.66, 0.38);
  const nose = k(2, 0.5, 0.56);
  const mouthC = k(3, 0.5, 0.76);
  const [imgLeftEye, imgRightEye] = eyeA.x <= eyeB.x ? [eyeA, eyeB] : [eyeB, eyeA];
  const mouthHalfSpan = Math.max(detBox.width * 0.16, 4) / imgW;
  const mouthL = { x: clamp(mouthC.x - mouthHalfSpan, 0, 1), y: mouthC.y };
  const mouthR = { x: clamp(mouthC.x + mouthHalfSpan, 0, 1), y: mouthC.y };

  // Build safe 478-point array so downstream geometry extractors never dereference undefined
  const cx = (detBox.left + detBox.width / 2) / imgW;
  const cy = (detBox.top + detBox.height / 2) / imgH;
  const mappedLm = Array.from({ length: 478 }, () => ({ x: cx, y: cy }));
  const setAll = (indices, pt) => {
    for (const i of indices) mappedLm[i] = pt;
  };
  setAll(IDX.LEFT_EYE, imgLeftEye);
  setAll(IDX.RIGHT_EYE, imgRightEye);
  setAll(IDX.NOSE_BRIDGE, nose);
  setAll(IDX.NOSE_BOTTOM, nose);
  mappedLm[IDX.NOSE_TIP] = nose;
  setAll(IDX.UPPER_LIP_TOP, mouthC);
  setAll(IDX.UPPER_LIP_BOTTOM, mouthC);
  setAll(IDX.LOWER_LIP_TOP, mouthC);
  setAll(IDX.LOWER_LIP_BOTTOM, mouthC);
  mappedLm[IDX.MOUTH_LEFT] = mouthL;
  mappedLm[IDX.MOUTH_RIGHT] = mouthR;
  mappedLm[IDX.FACE_OVAL[0]] = { x: cx, y: clamp(detBox.top / imgH, 0, 1) };
  mappedLm[IDX.FACE_OVAL[18]] = { x: cx, y: clamp((detBox.top + detBox.height) / imgH, 0, 1) };
  mappedLm[IDX.FACE_OVAL[8]] = { x: clamp((detBox.left + detBox.width) / imgW, 0, 1), y: cy };
  mappedLm[IDX.FACE_OVAL[28]] = { x: clamp(detBox.left / imgW, 0, 1), y: cy };

  return {
    mappedLm,
    fiveLandmarks: [imgLeftEye, imgRightEye, nose, mouthL, mouthR].map((p) => ({
      x: p.x * imgW,
      y: p.y * imgH,
    })),
  };
}

function computeBoundingBox(landmarks, w, h) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of landmarks) {
    const px = p.x * w;
    const py = p.y * h;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  const left = clamp(minX, 0, w - 1);
  const top = clamp(minY, 0, h - 1);
  const right = clamp(maxX, left + 1, w);
  const bottom = clamp(maxY, top + 1, h);
  return { left, top, width: right - left, height: bottom - top };
}

function faceThumbCropNorm(faceBox, imgWidth, imgHeight) {
  const fw = Math.max(1, faceBox.width);
  const fh = Math.max(1, faceBox.height);
  const fcx = faceBox.left + fw / 2;
  const fcy = faceBox.top + fh / 2;
  let cropH = fh * 1.65;
  let cropW = cropH * 0.8;
  if (cropW > imgWidth) {
    cropW = imgWidth;
    cropH = cropW / 0.8;
  }
  if (cropH > imgHeight) {
    cropH = imgHeight;
    cropW = cropH * 0.8;
  }
  const left = clamp(fcx - cropW / 2, 0, Math.max(0, imgWidth - cropW));
  const top = clamp(fcy - cropH / 2, 0, Math.max(0, imgHeight - cropH));
  return {
    left: left / imgWidth,
    top: top / imgHeight,
    right: Math.min(1, (left + cropW) / imgWidth),
    bottom: Math.min(1, (top + cropH) / imgHeight),
  };
}

function extractHeadPose(matrixObj) {
  const data = matrixObj?.data;
  if (!data || data.length < 16) {
    return { x: 0, y: 0, z: 0 };
  }
  // 4x4 column-major matrix from MediaPipe -> Euler angles in degrees
  const m00 = data[0];
  const m10 = data[1];
  const m20 = data[2];
  const m21 = data[6];
  const m22 = data[10];
  const sy = Math.hypot(m00, m10);
  const radToDeg = 180 / Math.PI;
  const pitch = Math.atan2(m21, m22) * radToDeg;
  const yaw = Math.atan2(-m20, sy) * radToDeg;
  const roll = Math.atan2(m10, m00) * radToDeg;
  return { x: pitch, y: yaw, z: roll };
}

function centroid(pts, indices) {
  if (!indices.length) return null;
  let sx = 0;
  let sy = 0;
  for (const i of indices) {
    sx += pts[i].x;
    sy += pts[i].y;
  }
  return { x: sx / indices.length, y: sy / indices.length };
}

function extractFiveArcFaceLandmarks(pts) {
  const eyeA = centroid(pts, IDX.LEFT_EYE);
  const eyeB = centroid(pts, IDX.RIGHT_EYE);
  const nose = pts[IDX.NOSE_TIP];
  const mouthA = pts[IDX.MOUTH_LEFT];
  const mouthB = pts[IDX.MOUTH_RIGHT];
  if (!eyeA || !eyeB || !nose || !mouthA || !mouthB) return null;

  const [imgLeftEye, imgRightEye] = eyeA.x <= eyeB.x ? [eyeA, eyeB] : [eyeB, eyeA];
  const [imgLeftMouth, imgRightMouth] = mouthA.x <= mouthB.x ? [mouthA, mouthB] : [mouthB, mouthA];
  return [imgLeftEye, imgRightEye, nose, imgLeftMouth, imgRightMouth];
}

function extractFeatures(canvas, box, pts, pose, arcOutput) {
  const boxW = Math.max(1, box.width);
  const boxH = Math.max(1, box.height);

  const eyeA = centroid(pts, IDX.LEFT_EYE) || { x: box.left + boxW * 0.34, y: box.top + boxH * 0.36 };
  const eyeB = centroid(pts, IDX.RIGHT_EYE) || { x: box.left + boxW * 0.66, y: box.top + boxH * 0.36 };
  const [leftEyeCenter, rightEyeCenter] = eyeA.x <= eyeB.x ? [eyeA, eyeB] : [eyeB, eyeA];

  const eyeDx = rightEyeCenter.x - leftEyeCenter.x;
  const eyeDy = rightEyeCenter.y - leftEyeCenter.y;
  const interOcular = Math.max(boxW * 0.15, Math.hypot(eyeDx, eyeDy));
  const rollRad = Math.atan2(eyeDy, eyeDx);
  const eyeMid = {
    x: (leftEyeCenter.x + rightEyeCenter.x) / 2,
    y: (leftEyeCenter.y + rightEyeCenter.y) / 2,
  };

  const cosR = Math.cos(-rollRad);
  const sinR = Math.sin(-rollRad);
  const norm = (pt) => {
    const dx = pt.x - eyeMid.x;
    const dy = pt.y - eyeMid.y;
    return {
      x: (dx * cosR - dy * sinR) / interOcular,
      y: (dx * sinR + dy * cosR) / interOcular,
    };
  };
  const mapIdx = (arr) => arr.map((i) => norm(pts[i]));

  const oval = mapIdx(IDX.FACE_OVAL);
  const leftBrow = mapIdx(IDX.LEFT_BROW_TOP);
  const rightBrow = mapIdx(IDX.RIGHT_BROW_TOP);
  const leftEyePts = mapIdx(IDX.LEFT_EYE);
  const rightEyePts = mapIdx(IDX.RIGHT_EYE);
  const noseBridge = mapIdx(IDX.NOSE_BRIDGE);
  const noseBottom = mapIdx(IDX.NOSE_BOTTOM);
  const upperLipTop = mapIdx(IDX.UPPER_LIP_TOP);
  const upperLipBot = mapIdx(IDX.UPPER_LIP_BOTTOM);
  const lowerLipTop = mapIdx(IDX.LOWER_LIP_TOP);
  const lowerLipBot = mapIdx(IDX.LOWER_LIP_BOTTOM);

  // 1. Face Shape Vector
  const faceWidth = spanX(oval);
  const faceHeight = spanY(oval);
  const upperOval = oval.filter((p) => p.y < 0.2);
  const midOval = oval.filter((p) => p.y >= 0.2 && p.y <= 0.85);
  const topHalfWidth = upperOval.length >= 2 ? spanX(upperOval) : faceWidth * 0.92;
  const midWidth = midOval.length >= 2 ? spanX(midOval) : faceWidth * 0.88;
  const faceShapeVector = [
    faceWidth / Math.max(0.5, faceHeight),
    topHalfWidth / Math.max(0.5, faceWidth),
    midWidth / Math.max(0.5, faceWidth),
    faceHeight,
    faceWidth,
  ];

  // 2. Eyes & Brows Vector
  const avgEyeW = (spanX(leftEyePts) + spanX(rightEyePts)) / 2;
  const avgEyeH = (spanY(leftEyePts) + spanY(rightEyePts)) / 2;
  const eyeAspect = avgEyeH / Math.max(0.1, avgEyeW);
  const browOffsetL = Math.abs(meanY(leftBrow));
  const browOffsetR = Math.abs(meanY(rightBrow));
  const browArchL = spanY(leftBrow);
  const browArchR = spanY(rightBrow);
  const browWidth = (spanX(leftBrow) + spanX(rightBrow)) / 2;
  const eyesBrowsVector = [
    avgEyeW,
    eyeAspect * 2.2,
    (browOffsetL + browOffsetR) / 2,
    ((browArchL + browArchR) / 2) * 2.5,
    browWidth,
  ];

  // 3. Nose Vector
  const noseTipY = noseBridge[noseBridge.length - 1]?.y ?? norm(pts[IDX.NOSE_TIP]).y;
  const noseTopY = noseBridge[0]?.y ?? 0;
  const noseLength = Math.max(0.25, Math.abs(noseTipY - noseTopY));
  const noseWidth = spanX(noseBottom);
  const noseBaseY = meanY(noseBottom);
  const noseVector = [
    noseLength,
    noseWidth,
    noseWidth / Math.max(0.2, noseLength),
    noseBaseY,
  ];

  // 4. Lips Vector
  const lipWidth = spanX(upperLipTop);
  const lipCenterY = (meanY(upperLipTop) + meanY(lowerLipBot)) / 2;
  const upperThickness = Math.abs(meanY(upperLipBot) - meanY(upperLipTop));
  const lowerThickness = Math.abs(meanY(lowerLipBot) - meanY(lowerLipTop));
  const noseToLipDist = Math.abs(lipCenterY - noseBaseY);
  const lipsVector = [
    lipWidth,
    (upperThickness + lowerThickness) * 3.0,
    (upperThickness / Math.max(0.05, lowerThickness)) * 0.6,
    noseToLipDist,
    lipCenterY,
  ];

  // 5. Jaw & Chin Vector
  const chinY = Math.max(...oval.map((p) => p.y));
  const jawUpperPts = oval.filter((p) => p.y >= 0.7 && p.y <= 1.1);
  const jawLowerPts = oval.filter((p) => p.y >= 1.1 && p.y <= 1.55);
  const jawUpperWidth = jawUpperPts.length >= 2 ? spanX(jawUpperPts) : faceWidth * 0.78;
  const jawLowerWidth = jawLowerPts.length >= 2 ? spanX(jawLowerPts) : faceWidth * 0.48;
  const lipToChin = Math.abs(chinY - lipCenterY);
  const jawVector = [
    jawUpperWidth / Math.max(0.4, faceWidth),
    jawLowerWidth / Math.max(0.3, jawUpperWidth),
    lipToChin,
    chinY,
  ];

  // 6. Eye-aligned 64x64 grayscale HOG descriptor (4x4 x 8 = 128 floats)
  const appearanceDescriptor = computeAlignedGradientDescriptor(canvas, eyeMid, interOcular, rollRad);

  // 7. Lightweight face quality assessment (blur, exposure, face resolution)
  const quality = assessFaceQuality(canvas, box);

  return {
    faceShapeVector,
    eyesBrowsVector,
    noseVector,
    lipsVector,
    jawVector,
    appearanceDescriptor,
    headEulerAngleX: pose.x,
    headEulerAngleY: pose.y,
    headEulerAngleZ: pose.z,
    arcFaceEmbedding: arcOutput?.embedding ?? null,
    arcFaceInferenceMs: arcOutput?.inferenceMs ?? null,
    arcFaceUsedFivePoint: arcOutput?.usedFivePointAlignment ?? false,
    arcFaceTtaUsed: arcOutput?.ttaUsed ?? false,
    quality,
  };
}

export function computeQualityMetricsFromRgba(rgba, size, boxWidth, boxHeight) {
  const pixelCount = size * size;
  const gray = new Float32Array(pixelCount);
  let sumLuma = 0;
  let darkPixels = 0;
  let brightPixels = 0;

  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    const l = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    gray[p] = l;
    sumLuma += l;
    if (l < 40) darkPixels++;
    else if (l > 235) brightPixels++;
  }

  const meanLuma = sumLuma / Math.max(1, pixelCount);
  const darkRatio = darkPixels / Math.max(1, pixelCount);
  const brightRatio = brightPixels / Math.max(1, pixelCount);

  // Laplacian variance on interior pixels measures sharpness / focus blur
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < size - 1; y++) {
    const row = y * size;
    for (let x = 1; x < size - 1; x++) {
      const idx = row + x;
      const lap =
        gray[idx - size] + gray[idx + size] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapCount ? lapSum / lapCount : 0;
  const blurScore = lapCount ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;

  const minSide = Math.min(boxWidth || 0, boxHeight || 0);
  const issues = [];
  if (minSide > 0 && minSide < 85) issues.push('LOW_RES');
  if (meanLuma < 62 || darkRatio > 0.55) issues.push('DARK');
  else if (meanLuma > 214 || brightRatio > 0.38) issues.push('OVEREXPOSED');
  if (blurScore < 38) issues.push('BLURRY');

  return {
    width: Math.round(boxWidth || 0),
    height: Math.round(boxHeight || 0),
    meanLuma: Math.round(meanLuma),
    darkRatio,
    brightRatio,
    blurScore: Math.round(blurScore),
    issues,
  };
}

export function assessFaceQuality(sourceCanvas, box) {
  if (!sourceCanvas || !box || box.width < 1 || box.height < 1) return null;
  const size = 96;
  const sx = clamp(Math.floor(box.left), 0, sourceCanvas.width - 1);
  const sy = clamp(Math.floor(box.top), 0, sourceCanvas.height - 1);
  const sw = clamp(Math.round(box.width), 1, sourceCanvas.width - sx);
  const sh = clamp(Math.round(box.height), 1, sourceCanvas.height - sy);

  const patch = document.createElement('canvas');
  patch.width = size;
  patch.height = size;
  const ctx = patch.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, size, size);
  const rgba = ctx.getImageData(0, 0, size, size).data;
  return computeQualityMetricsFromRgba(rgba, size, box.width, box.height);
}

function buildQualityHints(q1, q2, poseInfo) {
  const hints = [];
  const hasIssue = (code) =>
    Boolean(q1?.issues?.includes(code) || q2?.issues?.includes(code));

  if (poseInfo.hasPoseDiffWarning && !poseInfo.hasPoseWarning) {
    if (poseInfo.poseDiffYaw > 24) {
      hints.push(`різні ракурси голови (різниця ~${poseInfo.poseDiffYaw}°)`);
    } else {
      hints.push(`різний нахил голови (різниця ~${poseInfo.poseDiffPitch}°)`);
    }
  }
  if (hasIssue('BLURRY')) hints.push('розмитий кадр');
  if (hasIssue('DARK')) hints.push('темне освітлення обличчя');
  if (hasIssue('OVEREXPOSED')) hints.push('занадто яскраве світло / пересвіт');
  if (hasIssue('LOW_RES')) hints.push('невелика роздільність обличчя');

  return hints.slice(0, 3);
}

function computeAlignedGradientDescriptor(sourceCanvas, eyeMid, interOcular, rollRad) {
  const size = 64;
  const patch = document.createElement('canvas');
  patch.width = size;
  patch.height = size;
  const ctx = patch.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;

  const scale = 24 / Math.max(10, interOcular);
  ctx.translate(32, 22);
  ctx.scale(scale, scale);
  ctx.rotate(-rollRad);
  ctx.translate(-eyeMid.x, -eyeMid.y);
  ctx.drawImage(sourceCanvas, 0, 0);

  const px = ctx.getImageData(0, 0, size, size).data;
  const gray = new Float32Array(size * size);
  let sum = 0;
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    gray[j] = l;
    sum += l;
  }
  const mean = sum / gray.length;
  let varSum = 0;
  for (let i = 0; i < gray.length; i++) {
    const d = gray[i] - mean;
    varSum += d * d;
  }
  const std = Math.max(1, Math.sqrt(varSum / gray.length));
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (gray[i] - mean) / std;
  }

  const grid = 4;
  const bins = 8;
  const cellSize = size / grid;
  const descriptor = new Float32Array(grid * grid * bins);

  for (let y = 1; y < size - 1; y++) {
    const row = y * size;
    const cy = clamp(Math.floor(y / cellSize), 0, grid - 1);
    for (let x = 1; x < size - 1; x++) {
      const gx = gray[row + x + 1] - gray[row + x - 1];
      const gy = gray[row + size + x] - gray[row - size + x];
      const mag = Math.hypot(gx, gy);
      let angle = Math.atan2(gy, gx);
      if (angle < 0) angle += Math.PI;
      const bin = clamp(Math.floor((angle / Math.PI) * bins), 0, bins - 1);
      const cx = clamp(Math.floor(x / cellSize), 0, grid - 1);
      descriptor[(cy * grid + cx) * bins + bin] += mag;
    }
  }

  let normSq = 0;
  for (let i = 0; i < descriptor.length; i++) normSq += descriptor[i] * descriptor[i];
  const invNorm = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 1;
  for (let i = 0; i < descriptor.length; i++) descriptor[i] *= invNorm;

  return descriptor;
}

function spanX(points) {
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    if (p.x < min) min = p.x;
    if (p.x > max) max = p.x;
  }
  return Math.max(0.01, max - min);
}

function spanY(points) {
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    if (p.y < min) min = p.y;
    if (p.y > max) max = p.y;
  }
  return Math.max(0.01, max - min);
}

function meanY(points) {
  if (!points.length) return 0;
  let s = 0;
  for (const p of points) s += p.y;
  return s / points.length;
}

function vectorSimilarity(a, b, sharpness) {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 50;
  let distSq = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    distSq += d * d;
  }
  const rms = Math.sqrt(distSq / n);
  return clamp(Math.exp(-rms * sharpness) * 100, 10, 99);
}

function rawCosine(a, b) {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na < 1e-6 || nb < 1e-6) return 0;
  return clamp(dot / (Math.sqrt(na) * Math.sqrt(nb)), -1, 1);
}

function euclideanDistance(a, b) {
  const n = Math.min(a.length, b.length);
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    sumSq += d * d;
  }
  return Math.sqrt(sumSq);
}

function blendScore(geo, appearance, geoWeight) {
  return clamp(Math.round(geo * geoWeight + appearance * (1 - geoWeight)), 8, 99);
}

export function traitNote(category, score) {
  switch (category) {
    case 'FACE_SHAPE':
      if (score >= 85) return 'Дуже близькі, майже однакові пропорції овалу';
      if (score >= 68) return 'Схоже співвідношення висоти й ширини';
      if (score >= 48) return 'Частково схожий овал — є відмінності в ширині';
      return 'Помітно різні контури овалу';
    case 'EYES_BROWS':
      if (score >= 85) return 'Майже однакова посадка та лінія брів';
      if (score >= 68) return 'Схожа геометрія очей і брів';
      if (score >= 48) return 'Частково схожа посадка або розріз очей';
      return 'Помітно відмінна форма очей і брів';
    case 'NOSE':
      if (score >= 85) return 'Дуже близькі довжина та ширина носа';
      if (score >= 68) return 'Схожі пропорції перенісся й крил';
      if (score >= 48) return 'Частково схожі пропорції носа';
      return 'Помітно різна форма або довжина носа';
    case 'LIPS':
      if (score >= 85) return 'Дуже близькі ширина й повнота губ';
      if (score >= 68) return 'Схожа лінія та пропорції рота';
      if (score >= 48) return 'Частково схожі ширина або повнота губ';
      return 'Помітно різні пропорції губ';
    case 'JAW':
      if (score >= 85) return 'Дуже близьке звуження щелепи й підборіддя';
      if (score >= 68) return 'Схожа нижня третина обличчя';
      if (score >= 48) return 'Частково схожа лінія щелепи';
      return 'Помітно різний контур щелепи';
    default:
      return '';
  }
}
