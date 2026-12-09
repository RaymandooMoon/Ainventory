/**
 * vton2d/artifactScrub.ts — Horizontal flips, sheet grid divider erasure and cutout artifact scrubbing.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */

export function flipCanvasHorizontallyInPlace(canvas: HTMLCanvasElement): void {
  const cw = canvas.width;
  const ch = canvas.height;
  if (cw < 4 || ch < 4) return;
  const scratch = document.createElement('canvas');
  scratch.width = cw;
  scratch.height = ch;
  try {
    const sCtx = scratch.getContext('2d', { willReadFrequently: true });
    const cCtx = canvas.getContext('2d', { willReadFrequently: true });
    if (!sCtx || !cCtx) return;
    sCtx.drawImage(canvas, 0, 0);
    cCtx.clearRect(0, 0, cw, ch);
    cCtx.save();
    cCtx.translate(cw, 0);
    cCtx.scale(-1, 1);
    cCtx.drawImage(scratch, 0, 0);
    cCtx.restore();
  } finally {
    scratch.width = 0;
    scratch.height = 0;
  }
}

export async function flipDataUrlHorizontally(dataUrl: string): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !dataUrl) {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let c: HTMLCanvasElement | null = null;
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w < 8 || h < 8) {
          resolve(dataUrl);
          return;
        }
        c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0);
        flipCanvasHorizontallyInPlace(c);
        resolve(c.toDataURL('image/png'));
      } catch {
        resolve(dataUrl);
      } finally {
        if (c) {
          c.width = 0;
          c.height = 0;
        }
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Pre-crop full-sheet divider line eraser: detects thin vertical/horizontal grid lines drawn by
 * image models along panel boundaries (`0`, `w/4`, `w/3`, `w/2`, `2w/3`, `3w/4`, `w-1`, `h/2`)
 * and replaces them with the studio backdrop color so cluster detection and panel crops never
 * inherit white/black divider poles. Enforces strict two-sided backdrop isolation and thin-line
 * width caps so monochrome human silhouettes (e.g. all-black street/hip-hop outfits positioned
 * near `w/3` or `2w/3` on 4x2 sheets) are NEVER misidentified as divider lines.
 */
export function eraseSheetGridDividerLinesInBuffer(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  options?: { layout?: string }
): void {
  if (w < 120 || h < 120) return;

  const rSamples: number[] = [];
  const gSamples: number[] = [];
  const bSamples: number[] = [];
  let transparentSamples = 0;
  let totalSamples = 0;
  const sampleYs = [4, Math.floor(h * 0.25), Math.floor(h * 0.75), h - 5];
  const sampleXs = [
    Math.floor(w * 0.06),
    Math.floor(w * 0.16),
    Math.floor(w * 0.84),
    Math.floor(w * 0.94),
  ];
  for (const sy of sampleYs) {
    if (sy < 0 || sy >= h) continue;
    for (const sx of sampleXs) {
      if (sx < 0 || sx >= w) continue;
      const idx = (sy * w + sx) * 4;
      totalSamples += 1;
      if (data[idx + 3] < 40) {
        transparentSamples += 1;
      } else if (data[idx + 3] >= 180) {
        rSamples.push(data[idx]);
        gSamples.push(data[idx + 1]);
        bSamples.push(data[idx + 2]);
      }
    }
  }
  if (rSamples.length === 0 || (totalSamples > 0 && transparentSamples * 2 >= totalSamples)) return;
  rSamples.sort((a, b) => a - b);
  gSamples.sort((a, b) => a - b);
  bSamples.sort((a, b) => a - b);
  const mid = Math.floor(rSamples.length / 2);
  const bgR = rSamples[mid];
  const bgG = gSamples[mid];
  const bgB = bSamples[mid];

  const layout = String(options?.layout || '').trim();
  const isNearVerticalGridZone = (x: number): boolean => {
    const nx = x / w;
    if (nx <= 0.032 || nx >= 0.968) return true;
    if (layout === 'turnaround_4x2') {
      return (
        Math.abs(nx - 0.25) <= 0.035 ||
        Math.abs(nx - 0.5) <= 0.035 ||
        Math.abs(nx - 0.75) <= 0.035
      );
    }
    if (layout === 'turnaround_3x2') {
      return Math.abs(nx - 1 / 3) <= 0.045 || Math.abs(nx - 2 / 3) <= 0.045;
    }
    if (layout === 'turnaround_2x2') {
      return Math.abs(nx - 0.5) <= 0.045;
    }
    return (
      Math.abs(nx - 0.25) <= 0.035 ||
      Math.abs(nx - 1 / 3) <= 0.045 ||
      Math.abs(nx - 0.5) <= 0.045 ||
      Math.abs(nx - 2 / 3) <= 0.045 ||
      Math.abs(nx - 0.75) <= 0.035
    );
  };

  const isVerticalRuleCol = new Uint8Array(w);
  const colMeanR = new Float32Array(w);
  const colMeanG = new Float32Array(w);
  const colMeanB = new Float32Array(w);
  const yStep = Math.max(1, Math.floor(h / 180));
  const totalSampleRows = Math.max(1, Math.ceil(h / yStep));

  for (let x = 0; x < w; x += 1) {
    if (!isNearVerticalGridZone(x)) continue;
    let nonBgCount = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let y = 0; y < h; y += yStep) {
      const idx = (y * w + x) * 4;
      const diff =
        Math.abs(data[idx] - bgR) +
        Math.abs(data[idx + 1] - bgG) +
        Math.abs(data[idx + 2] - bgB);
      if (diff > 26) {
        nonBgCount += 1;
        sumR += data[idx];
        sumG += data[idx + 1];
        sumB += data[idx + 2];
      }
    }
    if (nonBgCount / totalSampleRows < 0.68) continue;

    const meanR = sumR / nonBgCount;
    const meanG = sumG / nonBgCount;
    const meanB = sumB / nonBgCount;
    let consistentCount = 0;
    for (let y = 0; y < h; y += yStep) {
      const idx = (y * w + x) * 4;
      const diffBg =
        Math.abs(data[idx] - bgR) +
        Math.abs(data[idx + 1] - bgG) +
        Math.abs(data[idx + 2] - bgB);
      if (diffBg <= 26) continue;
      const diffMean =
        Math.abs(data[idx] - meanR) +
        Math.abs(data[idx + 1] - meanG) +
        Math.abs(data[idx + 2] - meanB);
      if (diffMean <= 44) {
        consistentCount += 1;
      }
    }
    if (consistentCount / nonBgCount >= 0.78) {
      isVerticalRuleCol[x] = 1;
      colMeanR[x] = meanR;
      colMeanG[x] = meanG;
      colMeanB[x] = meanB;
    }
  }

  const maxRuleW = Math.min(20, Math.max(10, Math.round(w * 0.012)));
  let vx = 0;
  while (vx < w) {
    if (!isVerticalRuleCol[vx]) {
      vx += 1;
      continue;
    }
    let vxEnd = vx;
    while (vxEnd + 1 < w && isVerticalRuleCol[vxEnd + 1]) {
      vxEnd += 1;
    }
    if (vxEnd - vx + 1 <= maxRuleW) {
      const wipeX0 = Math.max(0, vx - 1);
      const wipeX1 = Math.min(w - 1, vxEnd + 1);
      const isLeftBorder = vx <= 2;
      const isRightBorder = vxEnd >= w - 3;
      const leftProbeX = Math.max(0, wipeX0 - 3);
      const rightProbeX = Math.min(w - 1, wipeX1 + 3);

      // Two-sided background isolation check: a true grid divider runs through empty backdrop
      // corridors on BOTH sides (never along the outer edge of a solid human silhouette).
      let activeLineRows = 0;
      let isolatedLineRows = 0;
      let bandR = 0;
      let bandG = 0;
      let bandB = 0;
      const bandCols = vxEnd - vx + 1;
      for (let x = vx; x <= vxEnd; x += 1) {
        bandR += colMeanR[x];
        bandG += colMeanG[x];
        bandB += colMeanB[x];
      }
      bandR /= bandCols;
      bandG /= bandCols;
      bandB /= bandCols;
      const midCol = Math.floor((vx + vxEnd) * 0.5);

      for (let y = 0; y < h; y += yStep) {
        const cIdx = (y * w + midCol) * 4;
        const cDiff =
          Math.abs(data[cIdx] - bgR) +
          Math.abs(data[cIdx + 1] - bgG) +
          Math.abs(data[cIdx + 2] - bgB);
        if (cDiff <= 26) continue;
        activeLineRows += 1;
        const lIdx = (y * w + leftProbeX) * 4;
        const rIdx = (y * w + rightProbeX) * 4;
        const lIsBg =
          isLeftBorder ||
          Math.abs(data[lIdx] - bgR) +
            Math.abs(data[lIdx + 1] - bgG) +
            Math.abs(data[lIdx + 2] - bgB) <=
            38;
        const rIsBg =
          isRightBorder ||
          Math.abs(data[rIdx] - bgR) +
            Math.abs(data[rIdx + 1] - bgG) +
            Math.abs(data[rIdx + 2] - bgB) <=
            38;
        if (lIsBg && rIsBg) {
          isolatedLineRows += 1;
        }
      }

      if (activeLineRows > 0 && isolatedLineRows / activeLineRows >= 0.55) {
        for (let y = 0; y < h; y += 1) {
          const lIdx = (y * w + leftProbeX) * 4;
          const rIdx = (y * w + rightProbeX) * 4;
          const lDiff = isLeftBorder
            ? 0
            : Math.abs(data[lIdx] - bgR) +
              Math.abs(data[lIdx + 1] - bgG) +
              Math.abs(data[lIdx + 2] - bgB);
          const rDiff = isRightBorder
            ? 0
            : Math.abs(data[rIdx] - bgR) +
              Math.abs(data[rIdx + 1] - bgG) +
              Math.abs(data[rIdx + 2] - bgB);
          const bothBg = lDiff <= 38 && rDiff <= 38;
          const oneBg = lDiff <= 38 || rDiff <= 38;
          if (!oneBg) continue;
          const fillR = isLeftBorder ? data[rIdx] : isRightBorder ? data[lIdx] : lDiff <= rDiff ? data[lIdx] : data[rIdx];
          const fillG = isLeftBorder ? data[rIdx + 1] : isRightBorder ? data[lIdx + 1] : lDiff <= rDiff ? data[lIdx + 1] : data[rIdx + 1];
          const fillB = isLeftBorder ? data[rIdx + 2] : isRightBorder ? data[lIdx + 2] : lDiff <= rDiff ? data[lIdx + 2] : data[rIdx + 2];
          for (let x = wipeX0; x <= wipeX1; x += 1) {
            const pIdx = (y * w + x) * 4;
            if (!bothBg) {
              // When only one flank is background (e.g. a sleeve grazing the divider), only wipe
              // pixels whose color matches the divider line itself.
              const diffToLine =
                Math.abs(data[pIdx] - bandR) +
                Math.abs(data[pIdx + 1] - bandG) +
                Math.abs(data[pIdx + 2] - bandB);
              if (diffToLine > 52) continue;
            }
            data[pIdx] = fillR;
            data[pIdx + 1] = fillG;
            data[pIdx + 2] = fillB;
            data[pIdx + 3] = 255;
          }
        }
      }
    }
    vx = vxEnd + 1;
  }

  // Horizontal divider row scan near top, middle (h/2), and bottom borders
  const isHorizontalRuleRow = new Uint8Array(h);
  const rowMeanR = new Float32Array(h);
  const rowMeanG = new Float32Array(h);
  const rowMeanB = new Float32Array(h);
  const xStep = Math.max(1, Math.floor(w / 180));
  const totalSampleCols = Math.max(1, Math.ceil(w / xStep));
  const isHorizontalBandRowAt = (y: number): boolean => {
    if (y < 0 || y >= h) return false;
    let nonBgCount = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let x = 0; x < w; x += xStep) {
      const idx = (y * w + x) * 4;
      const diff =
        Math.abs(data[idx] - bgR) +
        Math.abs(data[idx + 1] - bgG) +
        Math.abs(data[idx + 2] - bgB);
      if (diff > 26) {
        nonBgCount += 1;
        sumR += data[idx];
        sumG += data[idx + 1];
        sumB += data[idx + 2];
      }
    }
    if (nonBgCount / totalSampleCols < 0.68) return false;
    const meanR = sumR / nonBgCount;
    const meanG = sumG / nonBgCount;
    const meanB = sumB / nonBgCount;
    let consistentCount = 0;
    for (let x = 0; x < w; x += xStep) {
      const idx = (y * w + x) * 4;
      const diffBg =
        Math.abs(data[idx] - bgR) +
        Math.abs(data[idx + 1] - bgG) +
        Math.abs(data[idx + 2] - bgB);
      if (diffBg <= 26) continue;
      const diffMean =
        Math.abs(data[idx] - meanR) +
        Math.abs(data[idx + 1] - meanG) +
        Math.abs(data[idx + 2] - meanB);
      if (diffMean <= 44) consistentCount += 1;
    }
    if (consistentCount / nonBgCount >= 0.78) {
      rowMeanR[y] = meanR;
      rowMeanG[y] = meanG;
      rowMeanB[y] = meanB;
      return true;
    }
    return false;
  };
  for (let y = 0; y < h; y += 1) {
    const ny = y / h;
    if (!(ny <= 0.032 || ny >= 0.968 || Math.abs(ny - 0.5) <= 0.055)) continue;
    if (isHorizontalBandRowAt(y)) {
      isHorizontalRuleRow[y] = 1;
    }
  }

  const maxRuleH = Math.min(20, Math.max(10, Math.round(h * 0.014)));
  let hy = 0;
  while (hy < h) {
    if (!isHorizontalRuleRow[hy]) {
      hy += 1;
      continue;
    }
    let hyEnd = hy;
    while (hyEnd + 1 < h && isHorizontalRuleRow[hyEnd + 1]) {
      hyEnd += 1;
    }
    let trueHyStart = hy;
    let trueHyEnd = hyEnd;
    while (
      trueHyStart > 0 &&
      trueHyEnd - trueHyStart + 1 <= maxRuleH &&
      (isHorizontalRuleRow[trueHyStart - 1] || isHorizontalBandRowAt(trueHyStart - 1))
    ) {
      trueHyStart -= 1;
    }
    while (
      trueHyEnd + 1 < h &&
      trueHyEnd - trueHyStart + 1 <= maxRuleH &&
      (isHorizontalRuleRow[trueHyEnd + 1] || isHorizontalBandRowAt(trueHyEnd + 1))
    ) {
      trueHyEnd += 1;
    }
    if (trueHyEnd - trueHyStart + 1 <= maxRuleH) {
      const wipeY0 = Math.max(0, hy - 1);
      const wipeY1 = Math.min(h - 1, hyEnd + 1);
      const isTopBorder = hy <= 2;
      const isBotBorder = hyEnd >= h - 3;
      const topProbeY = Math.max(0, wipeY0 - 3);
      const botProbeY = Math.min(h - 1, wipeY1 + 3);
      const midRow = Math.floor((hy + hyEnd) * 0.5);
      const bandR = rowMeanR[midRow];
      const bandG = rowMeanG[midRow];
      const bandB = rowMeanB[midRow];

      let activeLineCols = 0;
      let isolatedLineCols = 0;
      for (let x = 0; x < w; x += xStep) {
        const cIdx = (midRow * w + x) * 4;
        const cDiff =
          Math.abs(data[cIdx] - bgR) +
          Math.abs(data[cIdx + 1] - bgG) +
          Math.abs(data[cIdx + 2] - bgB);
        if (cDiff <= 26) continue;
        activeLineCols += 1;
        const tIdx = (topProbeY * w + x) * 4;
        const bIdx = (botProbeY * w + x) * 4;
        const tIsBg =
          isTopBorder ||
          Math.abs(data[tIdx] - bgR) +
            Math.abs(data[tIdx + 1] - bgG) +
            Math.abs(data[tIdx + 2] - bgB) <=
            38;
        const bIsBg =
          isBotBorder ||
          Math.abs(data[bIdx] - bgR) +
            Math.abs(data[bIdx + 1] - bgG) +
            Math.abs(data[bIdx + 2] - bgB) <=
            38;
        if (tIsBg && bIsBg) {
          isolatedLineCols += 1;
        }
      }

      if (activeLineCols > 0 && isolatedLineCols / activeLineCols >= 0.55) {
        for (let x = 0; x < w; x += 1) {
          const tIdx = (topProbeY * w + x) * 4;
          const bIdx = (botProbeY * w + x) * 4;
          const tDiff = isTopBorder
            ? 0
            : Math.abs(data[tIdx] - bgR) +
              Math.abs(data[tIdx + 1] - bgG) +
              Math.abs(data[tIdx + 2] - bgB);
          const bDiff = isBotBorder
            ? 0
            : Math.abs(data[bIdx] - bgR) +
              Math.abs(data[bIdx + 1] - bgG) +
              Math.abs(data[bIdx + 2] - bgB);
          const bothBg = tDiff <= 38 && bDiff <= 38;
          if (!(tDiff <= 38 || bDiff <= 38)) continue;
          for (let y = wipeY0; y <= wipeY1; y += 1) {
            const pIdx = (y * w + x) * 4;
            if (!bothBg) {
              const diffToLine =
                Math.abs(data[pIdx] - bandR) +
                Math.abs(data[pIdx + 1] - bandG) +
                Math.abs(data[pIdx + 2] - bandB);
              if (diffToLine > 52) continue;
            }
            data[pIdx] = bgR;
            data[pIdx + 1] = bgG;
            data[pIdx + 2] = bgB;
            data[pIdx + 3] = 255;
          }
        }
      }
    }
    hy = hyEnd + 1;
  }
}

/**
 * Post-cutout RGBA artifact scrubber:
 * 1) Removes outer-margin vertical poles & horizontal border lines even if a sleeve/hem grazed them.
 * 2) Runs 8-connected component filtering to keep the primary human silhouette while purging detached
 *    panel divider lines, edge bars, and stray floating specks (`alpha = 0`).
 */
export function scrubCutoutArtifactsInBuffer(
  data: Uint8ClampedArray,
  cw: number,
  ch: number
): void {
  if (cw < 48 || ch < 48) return;

  // Pass 1: Margin vertical pole / divider-line scrubber (outer 22% left & right margins)
  const leftMarginMax = Math.floor(cw * 0.22);
  const rightMarginMin = Math.ceil(cw * 0.78);
  const colOpaqueSpan = new Uint8Array(cw);

  for (let x = 0; x < cw; x += 1) {
    if (x > leftMarginMax && x < rightMarginMin) continue;
    let minY = ch;
    let maxY = -1;
    let count = 0;
    for (let y = 0; y < ch; y += 1) {
      if (data[(y * cw + x) * 4 + 3] >= 24) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        count += 1;
      }
    }
    const span = maxY - minY + 1;
    if (count >= Math.round(ch * 0.26) && span >= Math.round(ch * 0.3) && count / span >= 0.55) {
      colOpaqueSpan[x] = 1;
    }
  }

  const maxPoleW = Math.max(10, Math.round(cw * 0.048));
  let px = 0;
  while (px < cw) {
    if (!colOpaqueSpan[px]) {
      px += 1;
      continue;
    }
    let pxEnd = px;
    while (pxEnd + 1 < cw && colOpaqueSpan[pxEnd + 1]) {
      pxEnd += 1;
    }
    if (pxEnd - px + 1 <= maxPoleW) {
      let isolatedRows = 0;
      let activeRows = 0;
      const probeL = px - 2;
      const probeR = pxEnd + 2;
      for (let y = 0; y < ch; y += 1) {
        let hasRowPixel = false;
        for (let x = px; x <= pxEnd; x += 1) {
          if (data[(y * cw + x) * 4 + 3] >= 24) {
            hasRowPixel = true;
            break;
          }
        }
        if (!hasRowPixel) continue;
        activeRows += 1;
        const leftClear = probeL < 0 || data[(y * cw + probeL) * 4 + 3] < 28;
        const rightClear = probeR >= cw || data[(y * cw + probeR) * 4 + 3] < 28;
        if (leftClear && rightClear) {
          isolatedRows += 1;
        }
      }
      if (activeRows > 0 && isolatedRows / activeRows >= 0.65) {
        const eraseX0 = Math.max(0, px - 1);
        const eraseX1 = Math.min(cw - 1, pxEnd + 1);
        for (let y = 0; y < ch; y += 1) {
          const leftClear = probeL < 0 || data[(y * cw + probeL) * 4 + 3] < 28;
          const rightClear = probeR >= cw || data[(y * cw + probeR) * 4 + 3] < 28;
          if (leftClear && rightClear) {
            for (let x = eraseX0; x <= eraseX1; x += 1) {
              data[(y * cw + x) * 4 + 3] = 0;
            }
          }
        }
      }
    }
    px = pxEnd + 1;
  }

  // Pass 2: 8-connected component filter on opaque foreground (`alpha >= 20`)
  const totalPx = cw * ch;
  const labels = new Int32Array(totalPx);
  const queue = new Int32Array(totalPx);
  interface CompStats {
    id: number;
    area: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    sumX: number;
  }
  const comps: CompStats[] = [];
  let nextId = 1;

  for (let p = 0; p < totalPx; p += 1) {
    if (labels[p] !== 0 || data[p * 4 + 3] < 20) continue;
    const id = nextId;
    nextId += 1;
    labels[p] = id;
    let qHead = 0;
    let qTail = 0;
    queue[qTail++] = p;

    let area = 0;
    let minX = cw;
    let maxX = -1;
    let minY = ch;
    let maxY = -1;
    let sumX = 0;

    while (qHead < qTail) {
      const cur = queue[qHead++];
      const cy = Math.floor(cur / cw);
      const cx = cur - cy * cw;
      area += 1;
      sumX += cx;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      const y0 = cy > 0 ? cy - 1 : 0;
      const y1 = cy + 1 < ch ? cy + 1 : ch - 1;
      const x0 = cx > 0 ? cx - 1 : 0;
      const x1 = cx + 1 < cw ? cx + 1 : cw - 1;
      for (let ny = y0; ny <= y1; ny += 1) {
        const rowOff = ny * cw;
        for (let nx = x0; nx <= x1; nx += 1) {
          const np = rowOff + nx;
          if (labels[np] === 0 && data[np * 4 + 3] >= 20) {
            labels[np] = id;
            queue[qTail++] = np;
          }
        }
      }
    }

    comps.push({ id, area, minX, maxX, minY, maxY, sumX });
  }

  if (comps.length <= 1) return;

  let primaryComp = comps[0];
  let bestScore = -1;
  for (const c of comps) {
    const meanX = c.sumX / Math.max(1, c.area);
    const centerDist = Math.abs(meanX - cw * 0.5) / (cw * 0.5);
    const score = c.area * (1 - 0.35 * Math.min(1, centerDist));
    if (score > bestScore) {
      bestScore = score;
      primaryComp = c;
    }
  }

  const eraseIds = new Uint8Array(nextId);
  for (const c of comps) {
    if (c.id === primaryComp.id) continue;
    const compW = c.maxX - c.minX + 1;
    const compH = c.maxY - c.minY + 1;
    const isTallThinLine =
      compH / Math.max(1, compW) >= 4.2 && compW <= Math.max(12, Math.round(cw * 0.055));
    const isWideThinLine =
      compW / Math.max(1, compH) >= 5.2 && compH <= Math.max(12, Math.round(ch * 0.045));
    const outsideHumanSpan =
      c.maxX < primaryComp.minX - 4 || c.minX > primaryComp.maxX + 4;
    const tinySpeck = c.area < Math.max(18, Math.round(primaryComp.area * 0.002));

    if (isTallThinLine || isWideThinLine || outsideHumanSpan || tinySpeck) {
      eraseIds[c.id] = 1;
    }
  }

  for (let p = 0; p < totalPx; p += 1) {
    const lid = labels[p];
    if (lid > 0 && eraseIds[lid]) {
      data[p * 4 + 3] = 0;
    }
  }
}

export function scrubCutoutArtifactsOnCanvas(canvas: HTMLCanvasElement): void {
  const cw = canvas.width;
  const ch = canvas.height;
  if (cw < 48 || ch < 48) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  try {
    const imgData = ctx.getImageData(0, 0, cw, ch);
    scrubCutoutArtifactsInBuffer(imgData.data, cw, ch);
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Ignore tainted canvas read errors
  }
}
