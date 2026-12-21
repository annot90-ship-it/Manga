export interface ContourPoint {
  x: number;
  y: number;
}

export interface ContourRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DetectedBackground {
  r: number;
  g: number;
  b: number;
  lum: number;
  chroma: number;
  isDark: boolean;
  isColored: boolean;
}

export interface DetectedContourLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  paddedX0: number;
  paddedY0: number;
  paddedX1: number;
  paddedY1: number;
  componentCount: number;
}

export interface AdaptiveTextContourResult {
  polygon: ContourPoint[];
  svgPath: string;
  bbox: ContourRect;
  lines: DetectedContourLine[];
  bgColor: DetectedBackground;
  medianLineH: number;
  padX: number;
  padY: number;
  inkCount: number;
}

export interface AdaptiveContourOptions {
  /** Optional hint rectangle in local crop coordinates (e.g. a Pass 1 seed). */
  seedRect?: ContourRect;
  /** Minimum adaptive horizontal margin (space-width feel). Default 6. */
  minPadX?: number;
  /** Maximum adaptive horizontal margin. Default 16. */
  maxPadX?: number;
  /** Fraction of median line height used as horizontal margin. Default 0.42. */
  padXRatio?: number;
  /** Fraction of median line height used as vertical margin. Default 0.28. */
  padYRatio?: number;
  maxExpandPx?: { width: number; height: number };
  minNeighborGapPx?: number;
  otherBoxes?: ContourRect[];
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function rgbLum(r: number, g: number, b: number): number {
  return r * 0.299 + g * 0.587 + b * 0.114;
}

function rgbChroma(r: number, g: number, b: number): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/**
 * Estimates the dominant fill color of a bubble/panel region using 16-step RGB quantization,
 * prioritizing the inner area so outer bubble outlines and background art don't dominate.
 */
export function estimateRegionBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): DetectedBackground {
  if (width <= 0 || height <= 0) {
    return { r: 255, g: 255, b: 255, lum: 255, chroma: 0, isDark: false, isColored: false };
  }

  const insetX = width >= 36 ? Math.floor(width * 0.08) : 0;
  const insetY = height >= 36 ? Math.floor(height * 0.08) : 0;
  const stepX = Math.max(1, Math.floor((width - insetX * 2) / 48));
  const stepY = Math.max(1, Math.floor((height - insetY * 2) / 48));

  const counts = new Map<number, { n: number; sr: number; sg: number; sb: number }>();

  for (let y = insetY; y < height - insetY; y += stepY) {
    for (let x = insetX; x < width - insetX; x += stepX) {
      const idx = (y * width + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      // Quantize into 16-value bins (4 bits per channel)
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const entry = counts.get(key);
      if (entry) {
        entry.n++;
        entry.sr += r;
        entry.sg += g;
        entry.sb += b;
      } else {
        counts.set(key, { n: 1, sr: r, sg: g, sb: b });
      }
    }
  }

  let bestKey = -1;
  let best: { n: number; sr: number; sg: number; sb: number } | null = null;
  let interiorTotal = 0;
  for (const [key, entry] of counts.entries()) {
    interiorTotal += entry.n;
    if (!best || entry.n > best.n) {
      best = entry;
      bestKey = key;
    }
  }

  // Dense/tight crops of giant bold titles (e.g. "ОБЗОР НА 5700 ЗНАКОВ") or tall single-line
  // white-on-black captions can have >50% ink inside the inset box. If one uniform color
  // dominates the outer border (>=72%) while the interior winner barely touches it (<20%),
  // use the outer border color as the true background.
  if (best && interiorTotal > 0 && width >= 24 && height >= 16 && best.n / interiorTotal < 0.72) {
    const borderCounts = new Map<number, { n: number; sr: number; sg: number; sb: number }>();
    let borderTotal = 0;
    const bxStep = Math.max(1, Math.floor(width / 48));
    const byStep = Math.max(1, Math.floor(height / 32));
    const addBorderPixel = (x: number, y: number) => {
      const idx = (y * width + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      borderTotal++;
      const entry = borderCounts.get(key);
      if (entry) {
        entry.n++;
        entry.sr += r;
        entry.sg += g;
        entry.sb += b;
      } else {
        borderCounts.set(key, { n: 1, sr: r, sg: g, sb: b });
      }
    };
    for (let x = 0; x < width; x += bxStep) {
      addBorderPixel(x, 0);
      addBorderPixel(x, height - 1);
    }
    for (let y = 1; y < height - 1; y += byStep) {
      addBorderPixel(0, y);
      addBorderPixel(width - 1, y);
    }
    let borderBestKey = -1;
    let borderBest: { n: number; sr: number; sg: number; sb: number } | null = null;
    for (const [key, entry] of borderCounts.entries()) {
      if (!borderBest || entry.n > borderBest.n) {
        borderBest = entry;
        borderBestKey = key;
      }
    }
    const interiorBestOnBorder = borderCounts.get(bestKey)?.n ?? 0;
    if (
      borderBest &&
      borderBestKey !== bestKey &&
      borderTotal > 0 &&
      borderBest.n / borderTotal >= 0.72 &&
      interiorBestOnBorder / borderTotal < 0.2
    ) {
      best = borderBest;
    }
  }

  if (!best || best.n === 0) {
    return { r: 255, g: 255, b: 255, lum: 255, chroma: 0, isDark: false, isColored: false };
  }

  const r = Math.round(best.sr / best.n);
  const g = Math.round(best.sg / best.n);
  const b = Math.round(best.sb / best.n);
  const lum = rgbLum(r, g, b);
  const chroma = rgbChroma(r, g, b);

  return {
    r,
    g,
    b,
    lum,
    chroma,
    isDark: lum < 110,
    isColored: chroma >= 28,
  };
}

function perceptualDist(
  r: number,
  g: number,
  b: number,
  bg: DetectedBackground
): number {
  const dr = r - bg.r;
  const dg = g - bg.g;
  const db = b - bg.b;
  return Math.sqrt(dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114);
}

/**
 * Checks whether a region (white, gray, colored, or dark) contains text-like
 * contrasting foreground relative to its dominant fill color.
 */
export function hasContrastTextPixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): boolean {
  if (width < 18 || height < 12) return false;
  const bg = estimateRegionBackground(pixels, width, height);
  const distThresh = bg.isDark ? 62 : bg.isColored ? 58 : 54;
  let fg = 0;
  let total = 0;
  const step = width * height > 60000 ? 2 : 1;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      total++;
      const d = perceptualDist(pixels[idx], pixels[idx + 1], pixels[idx + 2], bg);
      if (d >= distThresh) fg++;
    }
  }
  const frac = total > 0 ? fg / total : 0;
  return frac >= 0.025 && frac <= 0.52;
}

interface RawComponent {
  id: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
  touchesEdge: boolean;
  edgeTouchCount: number;
}

/**
 * Removes pixels belonging to long edge-hugging border walls/spikes so touching letters
 * remain cleanly inside the text band without the outer contour merging into the bbox.
 */
function labelComponents(
  mask: Uint8Array,
  width: number,
  height: number
): { compIds: Int32Array; comps: RawComponent[] } {
  const total = width * height;
  const compIds = new Int32Array(total).fill(-1);
  const comps: RawComponent[] = [];
  const queue = new Int32Array(total);
  let nextId = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const start = y * width + x;
      if (!mask[start] || compIds[start] !== -1) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      compIds[start] = nextId;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let touchL = false;
      let touchR = false;
      let touchT = false;
      let touchB = false;

      while (head < tail) {
        const p = queue[head++];
        const px = p % width;
        const py = (p - px) / width;
        area++;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (px <= 1) touchL = true;
        if (px >= width - 2) touchR = true;
        if (py <= 1) touchT = true;
        if (py >= height - 2) touchB = true;

        // 4-connectivity keeps closely spaced letters from merging prematurely
        if (px > 0) {
          const n = p - 1;
          if (mask[n] && compIds[n] === -1) {
            compIds[n] = nextId;
            queue[tail++] = n;
          }
        }
        if (px + 1 < width) {
          const n = p + 1;
          if (mask[n] && compIds[n] === -1) {
            compIds[n] = nextId;
            queue[tail++] = n;
          }
        }
        if (py > 0) {
          const n = p - width;
          if (mask[n] && compIds[n] === -1) {
            compIds[n] = nextId;
            queue[tail++] = n;
          }
        }
        if (py + 1 < height) {
          const n = p + width;
          if (mask[n] && compIds[n] === -1) {
            compIds[n] = nextId;
            queue[tail++] = n;
          }
        }
      }

      const edgeTouchCount =
        (touchL ? 1 : 0) + (touchR ? 1 : 0) + (touchT ? 1 : 0) + (touchB ? 1 : 0);
      comps.push({
        id: nextId,
        x0: minX,
        y0: minY,
        x1: maxX,
        y1: maxY,
        area,
        touchesEdge: edgeTouchCount > 0,
        edgeTouchCount,
      });
      nextId++;
    }
  }

  return { compIds, comps };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function rectIntersects(a: ContourRect, b: ContourRect): boolean {
  return a.x1 >= b.x0 && a.x0 <= b.x1 && a.y1 >= b.y0 && a.y0 <= b.y1;
}

/**
 * Generates a smooth SVG path string with gently rounded corners around a closed polygon.
 * Renders cleanly like a continuous hand-traced contour around all text lines.
 */
export function polygonToSmoothSvgPath(points: ContourPoint[], cornerRadius = 8): string {
  if (points.length < 3) return '';
  const n = points.length;
  const parts: string[] = [];

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 0.5 || len2 < 0.5) {
      parts.push(i === 0 ? `M${curr.x.toFixed(1)} ${curr.y.toFixed(1)}` : `L${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`);
      continue;
    }

    const r = Math.min(cornerRadius, len1 * 0.42, len2 * 0.42);
    const p1x = curr.x + (v1x / len1) * r;
    const p1y = curr.y + (v1y / len1) * r;
    const p2x = curr.x + (v2x / len2) * r;
    const p2y = curr.y + (v2y / len2) * r;

    if (i === 0) {
      parts.push(`M${p1x.toFixed(1)} ${p1y.toFixed(1)}`);
    } else {
      parts.push(`L${p1x.toFixed(1)} ${p1y.toFixed(1)}`);
    }
    parts.push(`Q${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`);
  }

  parts.push('Z');
  return parts.join(' ');
}

/**
 * Ray-casting point-in-polygon check (works identically in Node and browser).
 */
export function isPointInPolygon(x: number, y: number, polygon: ContourPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Builds one unified flowing contour polygon from padded horizontal line bands.
 * Wide lines stay wide, short lines stay narrow — joined smoothly top-to-bottom.
 */
function buildFlowingPolygonFromLines(
  lines: DetectedContourLine[],
  width: number,
  height: number
): ContourPoint[] {
  if (lines.length === 0) return [];

  // Normalize vertical overlap between adjacent bands so the left/right edges never self-intersect.
  const bands = lines.map((ln) => ({
    x0: clamp(Math.floor(ln.paddedX0), 0, width - 1),
    x1: clamp(Math.ceil(ln.paddedX1), 1, width),
    y0: clamp(Math.floor(ln.paddedY0), 0, height - 1),
    y1: clamp(Math.ceil(ln.paddedY1), 1, height),
  }));

  // Resolve vertical overlaps cleanly by taking the wider horizontal extent inside any shared strip
  const splitYsSet = new Set<number>();
  for (const b of bands) {
    splitYsSet.add(b.y0);
    splitYsSet.add(b.y1);
  }
  const splitYs = Array.from(splitYsSet).sort((a, b) => a - b);

  interface Strip {
    y0: number;
    y1: number;
    x0: number;
    x1: number;
  }
  const rawStrips: Strip[] = [];
  for (let i = 0; i < splitYs.length - 1; i++) {
    const sy0 = splitYs[i];
    const sy1 = splitYs[i + 1];
    if (sy1 <= sy0) continue;
    const midY = (sy0 + sy1) / 2;
    let activeX0 = Infinity;
    let activeX1 = -Infinity;
    for (const b of bands) {
      if (b.y0 <= midY && b.y1 >= midY) {
        if (b.x0 < activeX0) activeX0 = b.x0;
        if (b.x1 > activeX1) activeX1 = b.x1;
      }
    }
    if (activeX0 < activeX1) {
      rawStrips.push({ y0: sy0, y1: sy1, x0: activeX0, x1: activeX1 });
    } else if (rawStrips.length > 0) {
      // Bridge small vertical gap between lines using the overlap / envelope of neighboring bands
      const prev = rawStrips[rawStrips.length - 1];
      let nextBand: typeof bands[0] | null = null;
      for (const b of bands) {
        if (b.y0 >= sy1) {
          nextBand = b;
          break;
        }
      }
      if (nextBand) {
        const overlapsX = Math.max(prev.x0, nextBand.x0) < Math.min(prev.x1, nextBand.x1);
        const bridgeX0 = overlapsX
          ? Math.max(prev.x0, nextBand.x0)
          : Math.min(prev.x0, nextBand.x0);
        const bridgeX1 = overlapsX
          ? Math.min(prev.x1, nextBand.x1)
          : Math.max(prev.x1, nextBand.x1);
        rawStrips.push({ y0: sy0, y1: sy1, x0: bridgeX0, x1: bridgeX1 });
      }
    }
  }

  if (rawStrips.length === 0) return [];

  // Merge adjacent strips with almost identical x0/x1 to keep polygon clean and minimal
  const strips: Strip[] = [];
  for (const s of rawStrips) {
    const last = strips[strips.length - 1];
    if (
      last &&
      Math.abs(last.x0 - s.x0) <= 3 &&
      Math.abs(last.x1 - s.x1) <= 3 &&
      s.y0 <= last.y1 + 2
    ) {
      last.y1 = s.y1;
      last.x0 = Math.min(last.x0, s.x0);
      last.x1 = Math.max(last.x1, s.x1);
    } else {
      strips.push({ ...s });
    }
  }

  // Walk right edge top->bottom, then left edge bottom->top
  const rightEdge: ContourPoint[] = [];
  const leftEdge: ContourPoint[] = [];

  for (let i = 0; i < strips.length; i++) {
    const s = strips[i];
    if (i === 0) {
      rightEdge.push({ x: s.x1, y: s.y0 });
    } else {
      const prev = strips[i - 1];
      if (Math.abs(prev.x1 - s.x1) > 2) {
        rightEdge.push({ x: s.x1, y: s.y0 });
      }
    }
    rightEdge.push({ x: s.x1, y: s.y1 });
  }

  for (let i = strips.length - 1; i >= 0; i--) {
    const s = strips[i];
    if (i === strips.length - 1) {
      leftEdge.push({ x: s.x0, y: s.y1 });
    } else {
      const next = strips[i + 1];
      if (Math.abs(next.x0 - s.x0) > 2) {
        leftEdge.push({ x: s.x0, y: s.y1 });
      }
    }
    leftEdge.push({ x: s.x0, y: s.y0 });
  }

  const combined = [...rightEdge, ...leftEdge];
  // Remove consecutive duplicate points
  const deduped: ContourPoint[] = [];
  for (const pt of combined) {
    const last = deduped[deduped.length - 1];
    if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.75) {
      deduped.push(pt);
    }
  }
  if (
    deduped.length > 2 &&
    Math.hypot(deduped[0].x - deduped[deduped.length - 1].x, deduped[0].y - deduped[deduped.length - 1].y) <= 0.75
  ) {
    deduped.pop();
  }
  return deduped;
}

/**
 * Core algorithm: detects ALL text lines inside a region (white, gray, colored, or dark),
 * filters out giant bubble borders & long line art, and returns one smooth flowing contour
 * hugging every line with space-width left/right padding.
 */
export function detectAdaptiveTextContourFromRgba(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options?: AdaptiveContourOptions
): AdaptiveTextContourResult | null {
  if (width < 12 || height < 10) return null;

  const bgColor = estimateRegionBackground(pixels, width, height);
  // Adaptive contrast threshold works across white, gray, colored, and dark bubbles
  const distThresh = bgColor.isDark ? 64 : bgColor.isColored ? 56 : 52;
  const lumThresh = bgColor.isDark ? 56 : 58;

  const total = width * height;
  const fgMask = new Uint8Array(total);
  let fgCount = 0;

  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const r = pixels[idx];
    const g = pixels[idx + 1];
    const b = pixels[idx + 2];
    const lum = rgbLum(r, g, b);
    const dist = perceptualDist(r, g, b, bgColor);
    const lumDelta = bgColor.isDark ? lum - bgColor.lum : bgColor.lum - lum;
    const isWhitePaperFaintGray =
      bgColor.lum >= 238 &&
      !bgColor.isColored &&
      lumDelta >= 22 &&
      rgbChroma(r, g, b) < 28;
    if (dist >= distThresh || lumDelta >= lumThresh || isWhitePaperFaintGray) {
      fgMask[i] = 1;
      fgCount++;
    }
  }

  if (fgCount < 10) return null;

  const { compIds, comps } = labelComponents(fgMask, width, height);
  if (comps.length === 0) return null;

  // Separate real glyph-sized components from giant outer bubble rings / long art borders / dust
  const glyphCandidates: RawComponent[] = [];
  const smallPunctCandidates: RawComponent[] = [];
  const maxGlyphH = Math.min(190, Math.max(48, Math.round(height * 0.9)));
  const maxGlyphW = Math.min(width * 0.72, Math.max(88, Math.round(height * 1.45)));

  for (const c of comps) {
    const cw = c.x1 - c.x0 + 1;
    const ch = c.y1 - c.y0 + 1;
    const fillRatio = c.area / Math.max(1, cw * ch);
    const aspect = Math.max(cw / Math.max(1, ch), ch / Math.max(1, cw));

    // Reject obvious outer bubble frame / giant border ring / starburst wall
    // (keep narrow tall real letters like "Д", "Н", "Ж" inside tight single-line crops)
    const isOuterRing =
      (cw > width * 0.62 || ch > height * 0.62) &&
      (c.edgeTouchCount >= 2 ||
        (cw > width * 0.62 && fillRatio < 0.36) ||
        (ch > height * 0.62 && cw > width * 0.28 && fillRatio < 0.24));
    const isGiantWall =
      c.area > total * 0.18 && c.touchesEdge;
    const isLongThinLine =
      aspect >= 8.5 && Math.max(cw, ch) >= Math.min(width, height) * 0.42;
    const isPureEdgeFrameBar =
      c.touchesEdge &&
      ((cw >= width * 0.36 && ch <= 12) || (ch >= height * 0.36 && cw <= 12));
    // Reject broken spiky starburst teeth / panel-top art clusters / hollow curved bubble arcs glued to crop border
    const isEdgeSpikeCluster =
      c.touchesEdge &&
      fillRatio < 0.28 &&
      (cw >= width * 0.24 || ch >= height * 0.24);
    const isHollowEdgeArc =
      c.touchesEdge && fillRatio < 0.17 && Math.max(cw, ch) >= 22;
    const isEdgePanelBlock =
      c.edgeTouchCount >= 2 &&
      (c.area > total * 0.06 || cw >= width * 0.35 || ch >= height * 0.35);

    if (
      isOuterRing ||
      isGiantWall ||
      isLongThinLine ||
      isPureEdgeFrameBar ||
      isEdgeSpikeCluster ||
      isHollowEdgeArc ||
      isEdgePanelBlock
    ) {
      continue;
    }

    // Small single-pixel dust
    if (c.area <= 1) continue;

    // Tiny punctuation/diacritics (dots, commas, breve on Й, hyphens, ellipsis dots)
    if (ch <= 6 && cw <= 14 && c.area >= 2) {
      smallPunctCandidates.push(c);
      continue;
    }
    if (ch >= 4 && ch <= maxGlyphH && cw >= 2 && cw <= maxGlyphW && c.area >= 3) {
      // Skip ONLY genuinely thin edge-hugging border slivers (never wide real letters like "Д")
      if (
        c.touchesEdge &&
        (c.x1 <= 3 || c.x0 >= width - 4 || c.y1 <= 3 || c.y0 >= height - 4) &&
        aspect >= 4.2 &&
        Math.min(cw, ch) <= 4
      ) {
        continue;
      }
      glyphCandidates.push(c);
    }
  }

  // If a seed hint was given, keep components reasonably connected to the bubble area
  let activeGlyphs = glyphCandidates;
  if (options?.seedRect && glyphCandidates.length > 0) {
    const sr = options.seedRect;
    const srH = Math.max(14, sr.y1 - sr.y0);
    const expandedSeed: ContourRect = {
      x0: sr.x0 - Math.max(36, width * 0.35),
      y0: sr.y0 - Math.max(40, srH * 3.2),
      x1: sr.x1 + Math.max(36, width * 0.35),
      y1: sr.y1 + Math.max(40, srH * 3.2),
    };
    const filtered = glyphCandidates.filter((c) => rectIntersects(c, expandedSeed));
    if (filtered.length > 0) activeGlyphs = filtered;
  }

  if (activeGlyphs.length === 0) return null;

  // Estimate dominant letter height using median (robust against occasional tall exclamations/frames)
  const rawHeights = activeGlyphs.map((c) => c.y1 - c.y0 + 1).filter((h) => h >= 6 && h <= 170);
  const medianH = clamp(Math.round(rawHeights.length > 0 ? median(rawHeights) : 18), 10, 140);

  // Filter out stray oversized art blobs taller than 2.9× the real font height
  // and edge-glued starburst spike teeth sticking out along the outer crop edge.
  const cleanGlyphs = activeGlyphs.filter((c) => {
    const ch = c.y1 - c.y0 + 1;
    const cw = c.x1 - c.x0 + 1;
    if (ch > medianH * 2.9 && c.area > medianH * medianH * 2.2) return false;
    // Ignore flat horizontal underscores that span across almost the entire width
    if (cw > width * 0.78 && ch < medianH * 0.35) return false;
    // Drop jagged spike teeth hugging the very bottom/right/left/top 1px border when oddly wide/tall
    if (c.touchesEdge && (ch > medianH * 1.9 || cw > medianH * 3.2) && c.area / Math.max(1, cw * ch) < 0.45) {
      return false;
    }
    return true;
  });

  if (cleanGlyphs.length === 0) return null;

  // Group glyphs into horizontal line bands
  const sortedByY = [...cleanGlyphs].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  interface LineAcc {
    comps: RawComponent[];
    cySum: number;
    y0: number;
    y1: number;
    x0: number;
    x1: number;
  }
  const lineGroups: LineAcc[] = [];

  for (const c of sortedByY) {
    const cCy = (c.y0 + c.y1) / 2;
    let bestLine: LineAcc | null = null;
    let bestDist = Infinity;

    for (const ln of lineGroups) {
      const lnCy = ln.cySum / ln.comps.length;
      const dist = Math.abs(cCy - lnCy);
      const yOverlap = Math.min(ln.y1, c.y1) - Math.max(ln.y0, c.y0);
      if (dist <= medianH * 0.62 || yOverlap >= medianH * 0.35) {
        if (dist < bestDist) {
          bestDist = dist;
          bestLine = ln;
        }
      }
    }

    if (bestLine) {
      bestLine.comps.push(c);
      bestLine.cySum += cCy;
      if (c.y0 < bestLine.y0) bestLine.y0 = c.y0;
      if (c.y1 > bestLine.y1) bestLine.y1 = c.y1;
      if (c.x0 < bestLine.x0) bestLine.x0 = c.x0;
      if (c.x1 > bestLine.x1) bestLine.x1 = c.x1;
    } else {
      lineGroups.push({
        comps: [c],
        cySum: cCy,
        y0: c.y0,
        y1: c.y1,
        x0: c.x0,
        x1: c.x1,
      });
    }
  }

  // Attach small punctuation/diacritics (dots, ellipsis, commas, hyphens, Й/Ё marks) to their nearest line
  for (const p of smallPunctCandidates) {
    const pCy = (p.y0 + p.y1) / 2;
    for (const ln of lineGroups) {
      const nearY = p.y1 >= ln.y0 - medianH * 0.55 && p.y0 <= ln.y1 + medianH * 0.35;
      const nearX = p.x1 >= ln.x0 - medianH * 1.1 && p.x0 <= ln.x1 + medianH * 1.1;
      if (nearY && nearX) {
        // Guard against stray punctuation floating high above a completely different band
        if (Math.abs(pCy - (ln.y0 + ln.y1) / 2) <= medianH * 0.95) {
          ln.comps.push(p);
          if (p.x0 < ln.x0) ln.x0 = p.x0;
          if (p.x1 > ln.x1) ln.x1 = p.x1;
          if (p.y0 < ln.y0) ln.y0 = p.y0;
          if (p.y1 > ln.y1) ln.y1 = p.y1;
          break;
        }
      }
    }
  }

  // Drop isolated single-speck outlier "lines" and edge-glued starburst spike bands
  lineGroups.sort((a, b) => a.y0 - b.y0);
  let validLineGroups = lineGroups.filter((ln) => {
    const lw = ln.x1 - ln.x0 + 1;
    const lh = ln.y1 - ln.y0 + 1;
    if (ln.comps.length === 1 && lh < medianH * 0.55 && lw < medianH * 0.55) {
      return false;
    }
    const edgeCount = ln.comps.filter((c) => c.touchesEdge).length;
    if (ln.comps.length > 0 && edgeCount === ln.comps.length && ln.comps.length <= 3) {
      // Pure edge-touching band (e.g. top edge of a comic panel or starburst spike row)
      return false;
    }
    return lw >= 3 && lh >= 5;
  });

  // Iteratively drop sparse bottom/top phantom "lines" consisting of edge-touching noise,
  // hollow curved bubble arcs, or lonely narrow vertical spikes hanging off a real text block (#2, #15, #16).
  let prunedOuter = true;
  while (prunedOuter && validLineGroups.length >= 2) {
    prunedOuter = false;
    const maxLineComps = Math.max(...validLineGroups.map((l) => l.comps.length));
    const maxLineW = Math.max(...validLineGroups.map((l) => l.x1 - l.x0 + 1));
    const nextGroups = validLineGroups.filter((ln, idx) => {
      const isOuter = idx === 0 || idx === validLineGroups.length - 1;
      if (!isOuter) return true;
      const edgeCount = ln.comps.filter((c) => c.touchesEdge).length;
      const lw = ln.x1 - ln.x0 + 1;
      const lh = ln.y1 - ln.y0 + 1;
      const neighbor = idx === 0 ? validLineGroups[1] : validLineGroups[validLineGroups.length - 2];
      const gap = idx === 0 ? neighbor.y0 - ln.y1 : ln.y0 - neighbor.y1;
      const meanFill =
        ln.comps.reduce((acc, c) => {
          const bw = Math.max(1, c.x1 - c.x0 + 1);
          const bh = Math.max(1, c.y1 - c.y0 + 1);
          return acc + c.area / (bw * bh);
        }, 0) / Math.max(1, ln.comps.length);
      if (
        edgeCount >= 1 &&
        ln.comps.length <= Math.max(2, Math.floor(maxLineComps * 0.25)) &&
        (gap >= medianH * 0.65 || lh >= medianH * 1.35 || lw <= maxLineW * 0.28 || meanFill < 0.22)
      ) {
        return false;
      }
      if (
        ln.comps.length <= 2 &&
        lw <= maxLineW * 0.20 &&
        (lh >= medianH * 1.35 || meanFill < 0.22 || gap >= medianH * 0.70)
      ) {
        return false;
      }
      if (
        ln.comps.length <= 2 &&
        meanFill < 0.18 &&
        Math.max(lw, lh) >= medianH * 1.4
      ) {
        return false;
      }
      return true;
    });
    if (nextGroups.length < validLineGroups.length && nextGroups.length >= 1) {
      validLineGroups = nextGroups;
      prunedOuter = true;
    }
  }

  if (validLineGroups.length === 0) return null;

  // Compute tight horizontal bounds per line by trimming lone detached outer noise specks
  // or border-glued spike fragments separated from the main line text.
  const trimmedLines: Array<{ x0: number; y0: number; x1: number; y1: number; componentCount: number }> = [];
  for (const ln of validLineGroups) {
    const byX = [...ln.comps].sort((a, b) => a.x0 - b.x0);
    // Group into horizontal segments separated by > 3.2 * medianH
    const segments: RawComponent[][] = [];
    for (const c of byX) {
      const curSeg = segments[segments.length - 1];
      if (!curSeg) {
        segments.push([c]);
        continue;
      }
      const prevMaxX = curSeg[curSeg.length - 1].x1;
      if (c.x0 - prevMaxX > Math.max(24, medianH * 3.2)) {
        segments.push([c]);
      } else {
        curSeg.push(c);
      }
    }
    // Keep the dominant horizontal segment (or any non-edge segment with >= 2 chars)
    const bestSeg = segments.reduce((best, seg) => (seg.length > best.length ? seg : best), segments[0]);
    const keptRaw = segments.length > 1 && bestSeg.length >= 2
      ? segments
          .filter((seg) => {
            if (seg === bestSeg) return true;
            const segEdge = seg.filter((c) => c.touchesEdge).length;
            return seg.length >= 2 && segEdge < seg.length;
          })
          .flat()
      : byX;
    // Strip isolated edge-touching spike blobs on the far left/right of a line if plenty of real glyphs remain
    const nonEdgeKept = keptRaw.filter((c) => !c.touchesEdge);
    const kept =
      nonEdgeKept.length >= 3 && nonEdgeKept.length < keptRaw.length
        ? keptRaw.filter(
            (c) =>
              !c.touchesEdge ||
              c.y1 - c.y0 + 1 <= medianH * 1.45 && c.x1 - c.x0 + 1 <= medianH * 1.8
          )
        : keptRaw;
    const x0 = Math.min(...kept.map((c) => c.x0));
    const y0 = Math.min(...kept.map((c) => c.y0));
    const x1 = Math.max(...kept.map((c) => c.x1));
    const y1 = Math.max(...kept.map((c) => c.y1));
    trimmedLines.push({ x0, y0, x1, y1, componentCount: kept.length });
  }

  // Adaptive margins ("как обычный пробел" справа и слева от букв)
  const padXRatio = options?.padXRatio ?? 0.44;
  const padYRatio = options?.padYRatio ?? 0.28;
  const padX = clamp(
    Math.round(medianH * padXRatio),
    options?.minPadX ?? 6,
    options?.maxPadX ?? 16
  );
  const padY = clamp(Math.round(medianH * padYRatio), 4, 12);

  const maxExpandWidth = clamp(Math.round(options?.maxExpandPx?.width ?? 40), 0, 160);
  const maxExpandHeight = clamp(Math.round(options?.maxExpandPx?.height ?? 40), 0, 160);
  const neighborGap = clamp(Math.round(options?.minNeighborGapPx ?? 16), 0, 160);
  const otherBoxes = (options?.otherBoxes ?? []).filter((b) =>
    Number.isFinite(b.x0) && Number.isFinite(b.y0) && Number.isFinite(b.x1) &&
    Number.isFinite(b.y1) && b.x1 > b.x0 && b.y1 > b.y0
  );
  const lines: DetectedContourLine[] = trimmedLines.map((ln) => {
    let paddedX0 = Math.max(0, ln.x0 - Math.min(padX, maxExpandWidth));
    let paddedX1 = Math.min(width, ln.x1 + Math.min(padX, maxExpandWidth));
    let paddedY0 = Math.max(0, ln.y0 - Math.min(padY, maxExpandHeight));
    let paddedY1 = Math.min(height, ln.y1 + Math.min(padY, maxExpandHeight));
    const left = otherBoxes.filter((b) => b.x1 <= ln.x0 && b.y1 > ln.y0 && b.y0 < ln.y1).map((b) => b.x1);
    const right = otherBoxes.filter((b) => b.x0 >= ln.x1 && b.y1 > ln.y0 && b.y0 < ln.y1).map((b) => b.x0);
    const top = otherBoxes.filter((b) => b.y1 <= ln.y0 && b.x1 > ln.x0 && b.x0 < ln.x1).map((b) => b.y1);
    const bottom = otherBoxes.filter((b) => b.y0 >= ln.y1 && b.x1 > ln.x0 && b.x0 < ln.x1).map((b) => b.y0);
    if (left.length) { const edge = Math.max(...left) + neighborGap; if (paddedX0 < edge) paddedX0 = Math.min(ln.x0, edge); }
    if (right.length) { const edge = Math.min(...right) - neighborGap; if (paddedX1 > edge) paddedX1 = Math.max(ln.x1, edge); }
    if (top.length) { const edge = Math.max(...top) + neighborGap; if (paddedY0 < edge) paddedY0 = Math.min(ln.y0, edge); }
    if (bottom.length) { const edge = Math.min(...bottom) - neighborGap; if (paddedY1 > edge) paddedY1 = Math.max(ln.y1, edge); }
    return {
      x0: ln.x0, y0: ln.y0, x1: ln.x1, y1: ln.y1,
      paddedX0: clamp(paddedX0, 0, width - 1),
      paddedY0: clamp(paddedY0, 0, height - 1),
      paddedX1: clamp(paddedX1, 1, width),
      paddedY1: clamp(paddedY1, 1, height),
      componentCount: ln.componentCount,
    };
  });

  const polygon = buildFlowingPolygonFromLines(lines, width, height);
  if (polygon.length < 3) return null;

  const minX = Math.min(...polygon.map((p) => p.x));
  const minY = Math.min(...polygon.map((p) => p.y));
  const maxX = Math.max(...polygon.map((p) => p.x));
  const maxY = Math.max(...polygon.map((p) => p.y));

  // Verify we kept reasonable ink count inside the contour (prevents empty art masks)
  let keptInk = 0;
  const keepSet = new Set<number>();
  for (const ln of validLineGroups) {
    for (const c of ln.comps) keepSet.add(c.id);
  }
  for (let i = 0; i < total; i++) {
    if (compIds[i] !== -1 && keepSet.has(compIds[i])) keptInk++;
  }
  if (keptInk < 10) return null;

  const svgPath = polygonToSmoothSvgPath(polygon, Math.max(5, Math.round(padY * 1.1)));

  return {
    polygon,
    svgPath,
    bbox: { x0: minX, y0: minY, x1: maxX, y1: maxY },
    lines,
    bgColor,
    medianLineH: medianH,
    padX,
    padY,
    inkCount: keptInk,
  };
}

/**
 * Generates clean RGBA pixels (dark crisp glyphs on pure #FFFFFF) clipped strictly to the
 * exact flowing contour polygon, with comfortable outer white quiet margins for Tesseract.
 */
export function buildContourMaskedImageData(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  contour: AdaptiveTextContourResult,
  scale = 2.0
): {
  data: Uint8ClampedArray;
  outWidth: number;
  outHeight: number;
  cropX0: number;
  cropY0: number;
  quietPad: number;
  appliedScale: number;
} {
  const bx0 = Math.max(0, Math.floor(contour.bbox.x0));
  const by0 = Math.max(0, Math.floor(contour.bbox.y0));
  const bx1 = Math.min(width, Math.ceil(contour.bbox.x1));
  const by1 = Math.min(height, Math.ceil(contour.bbox.y1));
  const bw = Math.max(1, bx1 - bx0);
  const bh = Math.max(1, by1 - by0);

  const quietPad = clamp(Math.round(contour.padX * 1.4), 10, 20);
  const localW = bw + quietPad * 2;
  const localH = bh + quietPad * 2;

  const maxDim = 1800;
  const appliedScale = Math.max(
    0.35,
    Math.min(scale, maxDim / Math.max(1, localW), maxDim / Math.max(1, localH))
  );

  // Build normalized 1x RGBA buffer first (dark text on pure #FFFFFF inside polygon, pure #FFFFFF outside)
  const bg = contour.bgColor;
  const normalized = new Uint8ClampedArray(localW * localH * 4);
  normalized.fill(255);

  const localPoly: ContourPoint[] = contour.polygon.map((p) => ({
    x: p.x - bx0 + quietPad,
    y: p.y - by0 + quietPad,
  }));

  for (let y = 0; y < bh; y++) {
    const sy = by0 + y;
    const py = y + quietPad + 0.5;
    for (let x = 0; x < bw; x++) {
      const sx = bx0 + x;
      const px = x + quietPad + 0.5;
      if (!isPointInPolygon(px, py, localPoly)) continue;

      const sIdx = (sy * width + sx) * 4;
      const r = pixels[sIdx];
      const g = pixels[sIdx + 1];
      const b = pixels[sIdx + 2];

      let outLum: number;
      if (bg.isDark) {
        // Dark bubble: bright text becomes dark text on pure white
        const lum = rgbLum(r, g, b);
        const rel = clamp((lum - bg.lum) / Math.max(40, 240 - bg.lum), 0, 1);
        outLum = Math.round(255 * (1 - Math.pow(rel, 0.92)));
      } else if (bg.isColored) {
        // Colored bubble (yellow, blue, pink, green...): perceptual distance drives darkness
        const dist = perceptualDist(r, g, b, bg);
        const maxDist = Math.max(85, bg.lum * 0.85);
        const rel = clamp((dist - 22) / maxDist, 0, 1);
        outLum = Math.round(255 * (1 - Math.pow(rel, 0.85)));
      } else {
        // White or neutral gray bubble: soft contrast preserving thin strokes & hyphens
        const lum = rgbLum(r, g, b);
        const whitePt = clamp(bg.lum - 14, 150, 238);
        const blackPt = clamp(bg.lum * 0.25, 25, 90);
        const norm = clamp((lum - blackPt) / Math.max(30, whitePt - blackPt), 0, 1);
        outLum = Math.round(255 * Math.pow(norm, 1.15));
      }

      const dIdx = ((y + quietPad) * localW + (x + quietPad)) * 4;
      normalized[dIdx] = outLum;
      normalized[dIdx + 1] = outLum;
      normalized[dIdx + 2] = outLum;
      normalized[dIdx + 3] = 255;
    }
  }

  return {
    data: normalized,
    outWidth: localW,
    outHeight: localH,
    cropX0: bx0 - quietPad,
    cropY0: by0 - quietPad,
    quietPad,
    appliedScale,
  };
}

/**
 * Browser helper: extracts the adaptive flowing text contour from a region of sourceCanvas
 * and returns a clean upscaled canvas clipped to that exact contour ready for Tesseract OCR.
 */
export function buildAdaptiveContourOcrCanvas(
  sourceCanvas: HTMLCanvasElement,
  roi: ContourRect,
  options?: AdaptiveContourOptions & { scale?: number }
): {
  canvas: HTMLCanvasElement;
  cropX0: number;
  cropY0: number;
  cropScale: number;
  contour: AdaptiveTextContourResult;
  polygonDoc: ContourPoint[];
  bboxDoc: ContourRect;
} | null {
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const rx0 = clamp(Math.floor(roi.x0), 0, sourceCanvas.width - 1);
  const ry0 = clamp(Math.floor(roi.y0), 0, sourceCanvas.height - 1);
  const rx1 = clamp(Math.ceil(roi.x1), rx0 + 1, sourceCanvas.width);
  const ry1 = clamp(Math.ceil(roi.y1), ry0 + 1, sourceCanvas.height);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw < 14 || rh < 10) return null;

  const pixels = ctx.getImageData(rx0, ry0, rw, rh).data;
  const contour = detectAdaptiveTextContourFromRgba(pixels, rw, rh, options);
  if (!contour) return null;

  const desiredScale =
    options?.scale ??
    (contour.medianLineH >= 56
      ? clamp(42 / contour.medianLineH, 0.38, 0.92)
      : contour.medianLineH < 18
        ? 2.6
        : contour.medianLineH < 28
          ? 2.1
          : contour.medianLineH < 44
            ? 1.5
            : 1.0);

  const masked = buildContourMaskedImageData(pixels, rw, rh, contour, desiredScale);

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = masked.outWidth;
  rawCanvas.height = masked.outHeight;
  const rawCtx = rawCanvas.getContext('2d');
  if (!rawCtx) return null;
  const imgData = rawCtx.createImageData(masked.outWidth, masked.outHeight);
  imgData.data.set(masked.data);
  rawCtx.putImageData(imgData, 0, 0);

  let outCanvas = rawCanvas;
  if (Math.abs(masked.appliedScale - 1) > 0.05) {
    outCanvas = document.createElement('canvas');
    outCanvas.width = Math.max(1, Math.round(masked.outWidth * masked.appliedScale));
    outCanvas.height = Math.max(1, Math.round(masked.outHeight * masked.appliedScale));
    const octx = outCanvas.getContext('2d');
    if (octx) {
      octx.fillStyle = '#FFFFFF';
      octx.fillRect(0, 0, outCanvas.width, outCanvas.height);
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(rawCanvas, 0, 0, outCanvas.width, outCanvas.height);
    } else {
      outCanvas = rawCanvas;
    }
  }

  const polygonDoc = contour.polygon.map((p) => ({
    x: rx0 + p.x,
    y: ry0 + p.y,
  }));
  const bboxDoc: ContourRect = {
    x0: rx0 + contour.bbox.x0,
    y0: ry0 + contour.bbox.y0,
    x1: rx0 + contour.bbox.x1,
    y1: ry0 + contour.bbox.y1,
  };

  return {
    canvas: outCanvas,
    cropX0: rx0 + masked.cropX0,
    cropY0: ry0 + masked.cropY0,
    cropScale: outCanvas.width / Math.max(1, masked.outWidth),
    contour,
    polygonDoc,
    bboxDoc,
  };
}
