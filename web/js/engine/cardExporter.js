/**
 * Browser port of CardExporter.kt
 * Renders the 1600x900 (16:9) horizontal comparison card onto Canvas2D
 * and supports clipboard image copy, PNG download, Web Share API, and text copy.
 */

import { PORTRAIT_ASPECT } from './imageUtil.js?v=1.5.0';
import { TRAIT_LABELS } from './faceEngine.js?v=1.5.0';

export const CARD_WIDTH = 1600;
export const CARD_HEIGHT = 900;

let fontsReadyPromise = null;

export async function ensureCardFontsLoaded() {
  if (!document?.fonts?.ready) return;
  if (!fontsReadyPromise) {
    fontsReadyPromise = Promise.allSettled([
      document.fonts.load('700 66px "Manrope"'),
      document.fonts.load('700 28px "Manrope"'),
      document.fonts.load('400 21px "Inter"'),
      document.fonts.load('700 24px "Inter"'),
      document.fonts.ready,
    ]);
  }
  await Promise.race([fontsReadyPromise, new Promise((r) => setTimeout(r, 1500))]);
}

export function renderHorizontalCard(canvas, first, second, result, cardTheme) {
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');

  const isDark = cardTheme === 'DARK';
  const bgColor = isDark ? '#0D0F14' : '#F7F8FA';
  const surfaceColor = isDark ? '#161A23' : '#FFFFFF';
  const borderColor = isDark ? '#252B39' : '#E4E7EE';
  const textPrimary = isDark ? '#F1F3F9' : '#11131A';
  const textSecondary = isDark ? '#98A0B3' : '#5E6578';
  const indigo = isDark ? '#7B8CFF' : '#4658D8';
  const indigoSoft = isDark ? '#1F2544' : '#EBEEFC';
  const trackColor = isDark ? '#262D3D' : '#E7EAF2';

  // Outer background
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Elevated crisp inner card
  drawRoundRect(ctx, 44, 44, CARD_WIDTH - 88, CARD_HEIGHT - 88, 36);
  ctx.fillStyle = surfaceColor;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  // Portraits (4:5 aspect ratio)
  const portraitW = 468;
  const portraitH = portraitW / PORTRAIT_ASPECT; // 585
  const portraitTop = 104;
  const leftRect = { x: 104, y: portraitTop, w: portraitW, h: portraitH };
  const rightRect = {
    x: CARD_WIDTH - 104 - portraitW,
    y: portraitTop,
    w: portraitW,
    h: portraitH,
  };

  drawRoundedPortrait(ctx, first.croppedCanvas, leftRect, borderColor, bgColor);
  drawRoundedPortrait(ctx, second.croppedCanvas, rightRect, borderColor, bgColor);

  // Center similarity gauge
  const cx = CARD_WIDTH / 2;
  const cy = portraitTop + portraitH * 0.44;
  const radius = 108;

  ctx.beginPath();
  ctx.arc(cx, cy, radius + 24, 0, Math.PI * 2);
  ctx.fillStyle = indigoSoft;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.lineWidth = 16;
  ctx.strokeStyle = trackColor;
  ctx.lineCap = 'round';
  ctx.stroke();

  const sweep = (result.overallPercent / 100) * Math.PI * 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + sweep);
  ctx.lineWidth = 16;
  ctx.strokeStyle = indigo;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Percentage numeral
  ctx.fillStyle = textPrimary;
  ctx.font = '700 66px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${result.overallPercent}%`, cx, cy + 2);

  // Verdict under gauge
  const centerGapWidth = Math.max(100, rightRect.x - (leftRect.x + leftRect.w) - 24);
  ctx.fillStyle = indigo;
  ctx.font = '700 24px "Inter", system-ui, sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(truncateText(ctx, result.verdict, centerGapWidth), cx, cy + radius + 68);

  // Top 3 traits centered below verdict
  let traitY = cy + radius + 108;
  if (result.engineMode === 'ARCFACE') {
    ctx.fillStyle = textSecondary;
    ctx.font = '600 16px "Inter", system-ui, sans-serif';
    ctx.fillText('Пропорції зон', cx, traitY - 12);
    traitY += 16;
  }
  ctx.fillStyle = textSecondary;
  ctx.font = '400 20px "Inter", system-ui, sans-serif';
  result.traits.slice(0, 3).forEach((trait) => {
    const label = `${TRAIT_LABELS[trait.category]} · ${trait.scorePercent}%`;
    ctx.fillText(truncateText(ctx, label, centerGapWidth), cx, traitY);
    traitY += 32;
  });

  // Labels under each portrait
  ctx.fillStyle = textPrimary;
  ctx.font = '700 28px "Manrope", system-ui, sans-serif';
  const maxLabelW = portraitW - 16;
  ctx.fillText(
    truncateText(ctx, first.label, maxLabelW),
    leftRect.x + leftRect.w / 2,
    leftRect.y + leftRect.h + 52
  );
  ctx.fillText(
    truncateText(ctx, second.label, maxLabelW),
    rightRect.x + rightRect.w / 2,
    rightRect.y + rightRect.h + 52
  );

  // Bottom divider
  const divY = CARD_HEIGHT - 118;
  ctx.beginPath();
  ctx.moveTo(104, divY);
  ctx.lineTo(CARD_WIDTH - 104, divY);
  ctx.lineWidth = 2;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  // Footer brand & summary
  const brandText = 'Identika';
  ctx.font = '700 20px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = textSecondary;
  const brandWidth = ctx.measureText(brandText).width;
  ctx.fillText(brandText, CARD_WIDTH - 104, CARD_HEIGHT - 74);

  const maxSummaryW = Math.max(160, CARD_WIDTH - 208 - brandWidth - 28);
  ctx.font = '400 21px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = textSecondary;
  ctx.fillText(truncateText(ctx, result.summary, maxSummaryW), 104, CARD_HEIGHT - 74);

  return canvas;
}

function drawRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawRoundedPortrait(ctx, imgCanvas, rect, borderColor, placeholderBg) {
  const corner = 28;
  ctx.save();
  drawRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, corner);
  ctx.clip();

  if (imgCanvas) {
    const targetAspect = rect.w / rect.h;
    const srcAspect = imgCanvas.width / imgCanvas.height;
    let sx = 0;
    let sy = 0;
    let sw = imgCanvas.width;
    let sh = imgCanvas.height;
    if (srcAspect > targetAspect) {
      sw = imgCanvas.height * targetAspect;
      sx = (imgCanvas.width - sw) / 2;
    } else {
      sh = imgCanvas.width / targetAspect;
      sy = (imgCanvas.height - sh) / 2;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(imgCanvas, sx, sy, sw, sh, rect.x, rect.y, rect.w, rect.h);
  } else {
    ctx.fillStyle = placeholderBg;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  ctx.restore();

  drawRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, corner);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = borderColor;
  ctx.stroke();
}

function truncateText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  let trimmed = text;
  while (trimmed.length > 0 && ctx.measureText(trimmed + ellipsis).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed + ellipsis;
}

export function canvasToBlob(canvas) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png', 1.0);
  });
}

export async function copyCardImageToClipboard(canvas) {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      return false;
    }
    const blobPromise = canvasToBlob(canvas).then((blob) => {
      if (!blob) throw new Error('PNG encoding failed');
      return blob;
    });
    try {
      // Safari/iOS requires passing the Promise directly to keep user gesture activation
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
      return true;
    } catch {
      const blob = await blobPromise;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return true;
    }
  } catch {
    return false;
  }
}

export async function downloadCardPng(canvas) {
  try {
    const blob = await canvasToBlob(canvas);
    if (!blob) return false;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `identika_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export async function shareCardImage(canvas, result) {
  try {
    const blob = await canvasToBlob(canvas);
    if (!blob) return false;
    const file = new File([blob], `identika_${Date.now()}.png`, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: 'Identika',
        text: `Схожість: ${result.overallPercent}% — ${result.verdict}`,
        files: [file],
      });
      return true;
    }
    return false;
  } catch (err) {
    if (err?.name === 'AbortError') return true;
    return false;
  }
}

export function formatTraitBreakdownText(firstLabel, secondLabel, result) {
  const methodLabel = result.engineMode === 'ARCFACE' ? 'ArcFace' : 'За рисами';
  const breakdownHeader =
    result.engineMode === 'ARCFACE'
      ? 'Пропорції зон (MediaPipe + HOG):'
      : 'Розбір за рисами:';
  const lines = [
    `Identika — ${firstLabel} і ${secondLabel}`,
    `Схожість: ${result.overallPercent}% (${result.verdict} · ${methodLabel})`,
    '',
    breakdownHeader,
    ...result.traits.map(
      (t) => `• ${TRAIT_LABELS[t.category]} — ${t.scorePercent}% (${t.description})`
    ),
  ];
  if (result.summary) {
    lines.push('', result.summary);
  }
  return lines.join('\n');
}

export async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
