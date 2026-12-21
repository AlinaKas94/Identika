/**
 * Browser port of OfflineFaceEngine.kt
 * Combines:
 * 1. MediaPipe FaceLandmarker (478 facial landmarks + transformation matrix for pose)
 * 2. Bundled LiteRT ArcFace MobileNetV2 (512-d L2-normalized embedding)
 * 3. Geometric contour ratios + 128-d aligned HOG-style gradient descriptor
 */

import { ArcFaceEmbedder, EMBEDDING_DIM } from './arcFaceEmbedder.js?v=1.3.0';
import {
  clamp,
  computeHeadAndShouldersCropNorm,
  createDetectionFallbackCanvas,
  createThumbnailDataUrl,
  renderCroppedPortrait,
} from './imageUtil.js?v=1.3.0';

const MEDIAPIPE_CDN_ESM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs';
const MEDIAPIPE_WASM_DIR = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const FACE_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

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
 * Exact calibration curve from OfflineFaceEngine.kt
 */
export function calibrateArcFaceCosineToPercent(cosSim) {
  const c = clamp(cosSim, -1, 1);
  let pct;
  if (c <= 0.0) {
    pct = 10 + c * 15;
  } else if (c <= 0.35) {
    pct = 10 + (c / 0.35) * 48;
  } else if (c <= 0.65) {
    pct = 58 + ((c - 0.35) / 0.3) * 32;
  } else {
    pct = 90 + ((c - 0.65) / 0.25) * 9;
  }
  return clamp(Math.round(pct), 1, 99);
}

export class WebFaceEngine {
  constructor() {
    this.visionModule = null;
    this.fileset = null;
    this.landmarker = null;
    this.sensitiveLandmarker = null;
    this.initPromise = null;
    this.sensitiveInitPromise = null;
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
      this.landmarker = await createLandmarkerWithFallback(FaceLandmarker, this.fileset, 0.45);
      this.detectorReady = true;
      return this.landmarker;
    })();

    try {
      return await this.initPromise;
    } catch (err) {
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
        this.sensitiveLandmarker = await createLandmarkerWithFallback(
          this.visionModule.FaceLandmarker,
          this.fileset,
          0.25
        );
        return this.sensitiveLandmarker;
      } catch {
        return this.landmarker;
      }
    })();

    return this.sensitiveInitPromise;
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

  async analyzeCanvas(canvas, onStatus) {
    const landmarker = await this.ensureDetector(onStatus);
    onStatus?.('Знаходимо обличчя на фото…');

    let res = landmarker.detect(canvas);
    let faces = res?.faceLandmarks || [];
    let mapBack = (nx, ny) => ({ x: nx, y: ny });
    let usedAutoEnhance = false;
    let detectionVariant = 'original';

    if (!faces.length) {
      const sensitive = await this.ensureSensitiveDetector();
      const fallbackOrder = ['upscaled_smooth', 'deblock_strong', 'padded_soft'];

      for (const variant of fallbackOrder) {
        onStatus?.('Покращуємо фото та шукаємо обличчя ще раз…');
        // Yield briefly so the browser can paint the status text
        await new Promise((r) => setTimeout(r, 0));
        const prepared = createDetectionFallbackCanvas(canvas, variant);
        const attempt = (sensitive || landmarker).detect(prepared.canvas);
        if (attempt?.faceLandmarks?.length) {
          res = attempt;
          faces = attempt.faceLandmarks;
          mapBack = prepared.mapBack;
          usedAutoEnhance = true;
          detectionVariant = variant;
          break;
        }
      }
    }

    if (!faces.length) return null;

    const w = canvas.width;
    const h = canvas.height;

    // Build all detected face candidates sorted largest-first, mapped back to canvas pixels
    const candidates = faces
      .map((lm, i) => {
        const mappedLm = lm.map((p) => mapBack(p.x, p.y));
        const box = computeBoundingBox(mappedLm, w, h);
        const pts = mappedLm.map((p) => ({ x: p.x * w, y: p.y * h }));
        const autoCropRectNorm = computeHeadAndShouldersCropNorm(box, w, h);
        const pose = extractHeadPose(res?.facialTransformationMatrixes?.[i]);
        const fiveLandmarks = extractFiveArcFaceLandmarks(pts);
        const thumbCanvas = renderCroppedPortrait(canvas, faceThumbCropNorm(box, w, h), {
          scale: 1,
          offsetX: 0,
          offsetY: 0,
        });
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
          thumbUrl: createThumbnailDataUrl(thumbCanvas),
          features: null,
          arcFaceAvailable: null,
        };
      })
      .sort((a, b) => b.area - a.area)
      .map(({ area, ...rest }, idx) => ({ index: idx, ...rest }));

    const primary = candidates[0];
    const { features, arcFaceAvailable } = await this.extractFaceFeatures(
      canvas,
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
            alternateModePercent: arcOverallPct,
            alternateModeLabel: arcOverallPct !== null ? 'ArcFace' : null,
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
          ? 'За оцінкою ArcFace, обличчя помітно відрізняються — найімовірніше, це різні люди (навіть за схожих загальних пропорцій).'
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

    return {
      pairKey,
      engineMode: effectiveMode,
      overallPercent,
      avgTraitPercent,
      hasEngineDivergence,
      verdict,
      summary,
      traits,
      hasPoseWarning: hasStrongTurn(first) || hasStrongTurn(second),
      metrics,
    };
  }

  getEngineStatusSummary() {
    const det = this.detectorReady ? 'MediaPipe FaceLandmarker готовий' : 'MediaPipe FaceLandmarker завантажується при першому фото';
    return `${det} · ${this.arcFace.getStatusLabel()}`;
  }
}

async function createLandmarkerWithFallback(FaceLandmarker, fileset, minConfidence) {
  const commonOptions = {
    runningMode: 'IMAGE',
    numFaces: 6,
    minFaceDetectionConfidence: minConfidence,
    minFacePresenceConfidence: minConfidence,
    outputFacialTransformationMatrixes: true,
  };
  try {
    return await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: FACE_LANDMARKER_MODEL,
        delegate: 'GPU',
      },
      ...commonOptions,
    });
  } catch {
    return await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: FACE_LANDMARKER_MODEL,
        delegate: 'CPU',
      },
      ...commonOptions,
    });
  }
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
  };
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
