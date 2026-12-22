/**
 * Browser port of CardExporter.kt
 * Renders both the 1600x900 (16:9) horizontal and 1080x1440 (3:4) vertical comparison cards
 * onto Canvas2D and supports clipboard image copy, PNG download, Web Share API, and text copy.
 */

import { PORTRAIT_ASPECT } from './imageUtil.js?v=2.1.0';
import { TRAIT_LABELS } from './faceEngine.js?v=2.1.0';

export const CARD_WIDTH = 1600;
export const CARD_HEIGHT = 900;
export const VERTICAL_CARD_WIDTH = 1080;
export const VERTICAL_CARD_HEIGHT = 1440;

let fontsReadyPromise = null;

export async function ensureCardFontsLoaded() {
  if (!document?.fonts?.ready) return;
  if (!fontsReadyPromise) {
    fontsReadyPromise = Promise.allSettled([
      document.fonts.load('700 66px "Manrope"'),
      document.fonts.load('700 46px "Manrope"'),
      document.fonts.load('700 32px "Manrope"'),
      document.fonts.load('700 28px "Manrope"'),
      document.fonts.load('400 21px "Inter"'),
      document.fonts.load('600 21px "Inter"'),
      document.fonts.load('700 24px "Inter"'),
      document.fonts.ready,
    ]);
  }
  await Promise.race([fontsReadyPromise, new Promise((r) => setTimeout(r, 1500))]);
}

function getCardPalette(cardTheme) {
  const isDark = cardTheme === 'DARK';
  return {
    bgColor: isDark ? '#0D0F14' : '#F7F8FA',
    surfaceColor: isDark ? '#161A23' : '#FFFFFF',
    borderColor: isDark ? '#252B39' : '#E4E7EE',
    textPrimary: isDark ? '#F1F3F9' : '#11131A',
    textSecondary: isDark ? '#98A0B3' : '#5E6578',
    indigo: isDark ? '#7B8CFF' : '#4658D8',
    indigoSoft: isDark ? '#1F2544' : '#EBEEFC',
    trackColor: isDark ? '#262D3D' : '#E7EAF2',
    isDark,
  };
}

export function renderComparisonCard(canvas, first, second, result, cardTheme, format = 'VERTICAL') {
  if (format === 'HORIZONTAL') {
    return renderHorizontalCard(canvas, first, second, result, cardTheme);
  }
  return renderVerticalCard(canvas, first, second, result, cardTheme);
}

export function renderHorizontalCard(canvas, first, second, result, cardTheme) {
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  const {
    bgColor,
    surfaceColor,
    borderColor,
    textPrimary,
    textSecondary,
    indigo,
    indigoSoft,
    trackColor,
  } = getCardPalette(cardTheme);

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

  // Footer: summary left, engine label + Identika brand right (matches vertical 3:4 card)
  const methodLabel = result.engineMode === 'ARCFACE' ? 'Нейромодель' : 'За рисами · MediaPipe';
  const brandText = 'Identika';
  const sepText = ' · ';
  ctx.textBaseline = 'alphabetic';

  ctx.font = '700 20px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = indigo;
  const brandWidth = ctx.measureText(brandText).width;
  ctx.fillText(brandText, CARD_WIDTH - 104, CARD_HEIGHT - 74);

  ctx.font = '600 18px "Inter", system-ui, sans-serif';
  ctx.fillStyle = textSecondary;
  const rightMetaText = `${methodLabel}${sepText}`;
  const metaWidth = ctx.measureText(rightMetaText).width;
  ctx.fillText(rightMetaText, CARD_WIDTH - 104 - brandWidth, CARD_HEIGHT - 74);

  const maxSummaryW = Math.max(160, CARD_WIDTH - 208 - brandWidth - metaWidth - 36);
  ctx.font = '400 21px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = textSecondary;
  ctx.fillText(truncateText(ctx, result.summary, maxSummaryW), 104, CARD_HEIGHT - 74);

  return canvas;
}

export function renderVerticalCard(canvas, first, second, result, cardTheme) {
  canvas.width = VERTICAL_CARD_WIDTH;
  canvas.height = VERTICAL_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  const {
    bgColor,
    surfaceColor,
    borderColor,
    textPrimary,
    textSecondary,
    indigo,
    indigoSoft,
    trackColor,
    isDark,
  } = getCardPalette(cardTheme);

  const W = VERTICAL_CARD_WIDTH;
  const H = VERTICAL_CARD_HEIGHT;
  const padX = 88;
  const innerW = W - padX * 2; // 904

  // Outer background
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, W, H);

  // Inner crisp rounded card
  drawRoundRect(ctx, 44, 44, W - 88, H - 88, 36);
  ctx.fillStyle = surfaceColor;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  // Top side-by-side 4:5 portraits (mirrors main app screen)
  const gap = 28;
  const portraitW = (innerW - gap) / 2; // 438
  const portraitH = Math.round(portraitW / PORTRAIT_ASPECT); // 548
  const portraitTop = 88;
  const leftRect = { x: padX, y: portraitTop, w: portraitW, h: portraitH };
  const rightRect = { x: padX + portraitW + gap, y: portraitTop, w: portraitW, h: portraitH };

  drawRoundedPortrait(ctx, first.croppedCanvas, leftRect, borderColor, bgColor);
  drawRoundedPortrait(ctx, second.croppedCanvas, rightRect, borderColor, bgColor);

  // Overlapping central similarity % ring badge
  const cx = W / 2;
  const cy = portraitTop + portraitH / 2;
  const outerR = 84;
  const ringR = 69;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.fillStyle = surfaceColor;
  ctx.shadowColor = isDark ? 'rgba(0, 0, 0, 0.5)' : 'rgba(17, 19, 26, 0.14)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
  ctx.lineWidth = 11;
  ctx.strokeStyle = trackColor;
  ctx.lineCap = 'round';
  ctx.stroke();

  const sweep = (Math.max(0, Math.min(100, result.overallPercent)) / 100) * Math.PI * 2;
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + sweep);
  ctx.lineWidth = 11;
  ctx.strokeStyle = indigo;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Percentage numeral + small "%" inside overlapping ring
  const pctStr = String(result.overallPercent);
  ctx.font = '700 46px "Manrope", system-ui, sans-serif';
  const numW = ctx.measureText(pctStr).width;
  ctx.font = '700 20px "Inter", system-ui, sans-serif';
  const unitW = ctx.measureText('%').width;
  const startX = cx - (numW + unitW + 2) / 2;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = textPrimary;
  ctx.font = '700 46px "Manrope", system-ui, sans-serif';
  ctx.fillText(pctStr, startX, cy + 2);
  ctx.fillStyle = textSecondary;
  ctx.font = '700 20px "Inter", system-ui, sans-serif';
  ctx.fillText('%', startX + numW + 2, cy + 9);

  // Portrait labels centered below each photo
  ctx.fillStyle = textPrimary;
  ctx.font = '700 26px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const maxLabelW = portraitW - 16;
  ctx.fillText(
    truncateText(ctx, first.label, maxLabelW),
    leftRect.x + leftRect.w / 2,
    portraitTop + portraitH + 44
  );
  ctx.fillText(
    truncateText(ctx, second.label, maxLabelW),
    rightRect.x + rightRect.w / 2,
    portraitTop + portraitH + 44
  );

  // Top divider
  ctx.beginPath();
  ctx.moveTo(padX, 712);
  ctx.lineTo(W - padX, 712);
  ctx.lineWidth = 2;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  // Verdict header row + right score pill
  const pillW = 108;
  const pillH = 50;
  const pillX = W - padX - pillW;
  const pillY = 740;
  drawRoundRect(ctx, pillX, pillY, pillW, pillH, 25);
  ctx.fillStyle = indigoSoft;
  ctx.fill();

  ctx.fillStyle = indigo;
  ctx.font = '700 26px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${result.overallPercent}%`, pillX + pillW / 2, pillY + pillH / 2 + 1);

  const maxVerdictW = innerW - pillW - 24;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = textPrimary;
  ctx.font = '700 32px "Manrope", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, result.verdict, maxVerdictW), padX, 764);

  const subtitle =
    result.engineMode === 'ARCFACE'
      ? 'Стислий розбір рис · за пропорціями зон'
      : 'Стислий розбір рис';
  ctx.fillStyle = textSecondary;
  ctx.font = '400 19px "Inter", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, subtitle, maxVerdictW), padX, 796);

  // 5 Trait Breakdown rows matching main UI bars
  const traitsTop = 834;
  const rowStep = 78;
  result.traits.slice(0, 5).forEach((trait, idx) => {
    const rowY = traitsTop + idx * rowStep;
    const pct = Math.max(0, Math.min(100, trait.scorePercent));

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = textPrimary;
    ctx.font = '600 21px "Inter", system-ui, sans-serif';
    ctx.fillText(TRAIT_LABELS[trait.category] || trait.category, padX, rowY + 20);

    ctx.textAlign = 'right';
    ctx.fillStyle = indigo;
    ctx.font = '700 21px "Manrope", system-ui, sans-serif';
    ctx.fillText(`${pct}%`, W - padX, rowY + 20);

    // Track
    const barY = rowY + 32;
    const barH = 12;
    drawRoundRect(ctx, padX, barY, innerW, barH, 6);
    ctx.fillStyle = trackColor;
    ctx.fill();

    // Filled progress
    const fillW = Math.max(12, Math.round((innerW * pct) / 100));
    drawRoundRect(ctx, padX, barY, fillW, barH, 6);
    ctx.fillStyle = indigo;
    ctx.fill();

    // 1-line trait description
    ctx.textAlign = 'left';
    ctx.fillStyle = textSecondary;
    ctx.font = '400 17px "Inter", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, trait.description || '', innerW), padX, rowY + 64);
  });

  // Bottom divider above summary
  ctx.beginPath();
  ctx.moveTo(padX, 1234);
  ctx.lineTo(W - padX, 1234);
  ctx.lineWidth = 2;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  // Summary (wrapped cleanly up to 2 lines)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = textSecondary;
  ctx.font = '400 19px "Inter", system-ui, sans-serif';
  const summaryLines = wrapLines(ctx, result.summary || '', innerW, 2);
  summaryLines.forEach((line, idx) => {
    ctx.fillText(line, padX, 1274 + idx * 28);
  });

  // Footer: engine label left, Identika brand right
  const methodLabel = result.engineMode === 'ARCFACE' ? 'Нейромодель' : 'За рисами · MediaPipe';
  ctx.font = '600 18px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = textSecondary;
  ctx.fillText(methodLabel, padX, 1364);

  ctx.font = '700 20px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = indigo;
  ctx.fillText('Identika', W - padX, 1364);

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

function wrapLines(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  const lines = [];
  let current = '';
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      lines.push(truncateText(ctx, word, maxWidth));
      if (lines.length >= maxLines) return lines;
    } else {
      if (lines.length === maxLines - 1) {
        lines.push(truncateText(ctx, `${current} ${words.slice(i).join(' ')}`, maxWidth));
        return lines;
      }
      lines.push(current);
      current = word;
    }
  }
  if (current) {
    lines.push(lines.length === maxLines - 1 ? truncateText(ctx, current, maxWidth) : current);
  }
  return lines.slice(0, maxLines);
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

export async function downloadCardPng(canvas, formatSuffix = '') {
  try {
    const blob = await canvasToBlob(canvas);
    if (!blob) return false;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const tag = formatSuffix ? `_${formatSuffix}` : '';
    a.download = `identika${tag}_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export async function shareCardImage(canvas, result, formatSuffix = '') {
  try {
    const blob = await canvasToBlob(canvas);
    if (!blob) return false;
    const tag = formatSuffix ? `_${formatSuffix}` : '';
    const file = new File([blob], `identika${tag}_${Date.now()}.png`, { type: 'image/png' });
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
  const methodLabel = result.engineMode === 'ARCFACE' ? 'Нейромодель' : 'За рисами';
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
