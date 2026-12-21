/**
 * Browser port of ImageDecoderUtil.kt
 * Handles EXIF-aware decoding, downscaling to 1600px max side,
 * 4:5 head-and-shoulders portrait cropping, and compact 96x120 thumbnails.
 */

export const MAX_DECODE_DIM = 1600;
export const PORTRAIT_ASPECT = 4 / 5;
export const PORTRAIT_OUT_WIDTH = 720;
export const PORTRAIT_OUT_HEIGHT = 900;
const THUMB_WIDTH = 96;
const THUMB_HEIGHT = 120;

export async function decodeOrientedImage(file) {
  let bitmap = null;
  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
    }
  } catch {
    bitmap = null;
  }

  let source = bitmap;
  let naturalW = bitmap ? bitmap.width : 0;
  let naturalH = bitmap ? bitmap.height : 0;

  if (!source) {
    source = await loadViaImgElement(file);
    naturalW = source.naturalWidth || source.width;
    naturalH = source.naturalHeight || source.height;
  }

  if (!naturalW || !naturalH) {
    if (bitmap?.close) bitmap.close();
    throw new Error('Invalid image dimensions');
  }

  // Scale down large photos cleanly while preserving aspect ratio
  const maxSide = Math.max(naturalW, naturalH);
  const scale = maxSide > MAX_DECODE_DIM ? MAX_DECODE_DIM / maxSide : 1;
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, targetW, targetH);

  if (bitmap?.close) bitmap.close();
  if (source instanceof HTMLImageElement && source.dataset.objectUrl) {
    URL.revokeObjectURL(source.dataset.objectUrl);
  }

  return canvas;
}

function loadViaImgElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.dataset.objectUrl = url;
    img.onload = () => resolve(img);
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export function defaultPortraitCropNorm(width, height) {
  const imgAspect = width / height;
  if (imgAspect > PORTRAIT_ASPECT) {
    const cropW = (height * PORTRAIT_ASPECT) / width;
    const left = (1 - cropW) / 2;
    return { left, top: 0, right: left + cropW, bottom: 1 };
  }
  const cropH = width / PORTRAIT_ASPECT / height;
  const top = clamp((1 - cropH) * 0.28, 0, 1 - cropH);
  return { left: 0, top, right: 1, bottom: top + cropH };
}

export function computeHeadAndShouldersCropNorm(faceBox, imgWidth, imgHeight) {
  const fw = Math.max(1, faceBox.width);
  const fh = Math.max(1, faceBox.height);
  const fcx = faceBox.left + fw / 2;
  const fcy = faceBox.top + fh / 2;

  let cropH = fh * 2.65;
  let cropW = cropH * PORTRAIT_ASPECT;

  if (cropW > imgWidth) {
    cropW = imgWidth;
    cropH = cropW / PORTRAIT_ASPECT;
  }
  if (cropH > imgHeight) {
    cropH = imgHeight;
    cropW = cropH * PORTRAIT_ASPECT;
  }

  const targetCenterY = fcy + fh * 0.26;
  const left = clamp(fcx - cropW / 2, 0, Math.max(0, imgWidth - cropW));
  const top = clamp(targetCenterY - cropH / 2, 0, Math.max(0, imgHeight - cropH));

  return {
    left: left / imgWidth,
    top: top / imgHeight,
    right: Math.min(1, (left + cropW) / imgWidth),
    bottom: Math.min(1, (top + cropH) / imgHeight),
  };
}

export function renderCroppedPortrait(sourceCanvas, baseCropNorm, adjustment = { scale: 1, offsetX: 0, offsetY: 0 }) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;

  const baseLeft = baseCropNorm.left * w;
  const baseTop = baseCropNorm.top * h;
  const baseWidth = Math.max(1, (baseCropNorm.right - baseCropNorm.left) * w);
  const baseHeight = Math.max(1, (baseCropNorm.bottom - baseCropNorm.top) * h);

  const safeScale = clamp(adjustment.scale ?? 1, 0.65, 3.0);
  let effW = baseWidth / safeScale;
  let effH = baseHeight / safeScale;

  if (effW > w) {
    effW = w;
    effH = effW / PORTRAIT_ASPECT;
  }
  if (effH > h) {
    effH = h;
    effW = effH * PORTRAIT_ASPECT;
  }

  const cx = baseLeft + baseWidth / 2 - (adjustment.offsetX ?? 0) * baseWidth;
  const cy = baseTop + baseHeight / 2 - (adjustment.offsetY ?? 0) * baseHeight;

  const left = clamp(cx - effW / 2, 0, Math.max(0, w - effW));
  const top = clamp(cy - effH / 2, 0, Math.max(0, h - effH));

  const sx = clamp(Math.round(left), 0, w - 1);
  const sy = clamp(Math.round(top), 0, h - 1);
  const sw = clamp(Math.round(effW), 1, w - sx);
  const sh = clamp(Math.round(effH), 1, h - sy);

  const output = document.createElement('canvas');
  output.width = PORTRAIT_OUT_WIDTH;
  output.height = PORTRAIT_OUT_HEIGHT;
  const ctx = output.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, PORTRAIT_OUT_WIDTH, PORTRAIT_OUT_HEIGHT);
  return output;
}

export function createThumbnailDataUrl(portraitCanvas) {
  const thumb = document.createElement('canvas');
  thumb.width = THUMB_WIDTH;
  thumb.height = THUMB_HEIGHT;
  const ctx = thumb.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(portraitCanvas, 0, 0, THUMB_WIDTH, THUMB_HEIGHT);
  return thumb.toDataURL('image/jpeg', 0.86);
}

export function clamp(val, minVal, maxVal) {
  return Math.max(minVal, Math.min(maxVal, val));
}
