export type TextBounds = { x0: number; y0: number; x1: number; y1: number };

/** Filters single glyphs and phone/tablet status-bar clock artifacts. */
export function isSystemUiEdgeArtifact(
  text: string,
  bounds: TextBounds,
  pageHeight: number,
  frameKind?: string | null
): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const compact = trimmed.replace(/[^\p{L}\p{N}:.,]/gu, '');
  const nearEdge = bounds.y0 < 48 || bounds.y1 > pageHeight - 64;
  const clockDigits = compact.toLowerCase()
    .replace(/[оo]/gu, '0').replace(/[з]/gu, '3').replace(/[б]/gu, '6')
    .replace(/[ч]/gu, '4').replace(/[іiлl|]/gu, '1');
  if (nearEdge && /^(?:[01]?\d|2[0-3])[:.][0-5]\d$/u.test(clockDigits)) return true;
  const letters = compact.match(/\p{L}/gu) ?? [];
  const words = compact.match(/\p{L}{2,}/gu) ?? [];
  const digits = compact.match(/\p{N}/gu) ?? [];
  const confirmedSpeech = frameKind === 'speech' || frameKind === 'spiky';
  if (letters.length === 1 && words.length === 0 && digits.length === 0 && !confirmedSpeech) return true;
  const statusToken = /^[0-9оозбчіil|]{1,3}$/iu.test(compact);
  return nearEdge && statusToken && !confirmedSpeech;
}

/** Count Russian letters and digits so numeric titles are not treated as short OCR fragments. */
export function countCyrillicAndDigits(text: string): number {
  return (text.match(/[а-яё0-9]/giu) ?? []).length;
}

/** Guard for long Russian display headings that include digits (for example, 5700). */
export function isConfidentNumericDisplayTitle(text: string, confidence: number): boolean {
  const cyrillicCount = (text.match(/[а-яё]/giu) ?? []).length;
  return countCyrillicAndDigits(text) >= 14 && cyrillicCount >= 10 && /\d/.test(text) && confidence >= 68;
}

/** Detect distributed neutral-dark glyphs with adjacent light pixels, not isolated art strokes. */
export function hasDarkTextOnLightBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): boolean {
  if (width < 24 || height < 14 || pixels.length < width * height * 4) return false;
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 96));
  const padX = Math.max(1, Math.floor(width * 0.055));
  const padY = Math.max(1, Math.floor(height * 0.055));
  const cols = Math.max(1, Math.ceil((width - padX * 2) / stride));
  const rows = Math.max(1, Math.ceil((height - padY * 2) / stride));
  const total = cols * rows;
  const activeCols = new Set<number>();
  let supported = 0;
  let minX = width;
  let maxX = -1;
  let activeRows = 0;

  for (let y = padY; y < height - padY; y += stride) {
    let rowSupport = 0;
    for (let x = padX; x < width - padX; x += stride) {
      const p = (y * width + x) * 4;
      const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum > 96 || chroma > 58) continue;

      let hasLightNeighbor = false;
      for (const radius of [stride, stride * 2, stride * 3, stride * 4]) {
        for (const [dx, dy] of [
          [-radius, 0], [radius, 0], [0, -radius], [0, radius],
          [-radius, -radius], [radius, -radius], [-radius, radius], [radius, radius],
        ]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const np = (ny * width + nx) * 4;
          const nr = pixels[np], ng = pixels[np + 1], nb = pixels[np + 2];
          const nLum = nr * 0.299 + ng * 0.587 + nb * 0.114;
          const nChroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
          if (nLum >= 205 && nChroma <= 72) {
            hasLightNeighbor = true;
            break;
          }
        }
        if (hasLightNeighbor) break;
      }
      if (!hasLightNeighbor) continue;
      supported++;
      rowSupport++;
      activeCols.add(Math.floor((x - padX) / stride));
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
    if (rowSupport >= Math.max(2, Math.ceil(cols * 0.025))) activeRows++;
  }
  return (
    supported >= Math.max(6, Math.floor(total * 0.0015)) &&
    supported / total <= 0.24 &&
    activeCols.size >= Math.max(5, Math.ceil(cols * 0.12)) &&
    maxX - minX >= width * 0.22 &&
    activeRows >= Math.max(4, Math.ceil(rows * 0.08))
  );
}

/** Detect a mostly uniform colored title sitting on a light neutral paper/background. */
export function hasUniformChromaticTextOnLightBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): boolean {
  if (width < 32 || height < 18 || pixels.length < width * height * 4) return false;
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 96));
  const padX = Math.max(1, Math.floor(width * 0.025));
  const padY = Math.max(1, Math.floor(height * 0.025));
  const cols = Math.max(1, Math.ceil((width - padX * 2) / stride));
  const rows = Math.max(1, Math.ceil((height - padY * 2) / stride));
  const total = cols * rows;
  const activeCols = new Set<number>();
  const activeRows = new Set<number>();
  let lightNeutral = 0, coloredInk = 0;
  let rSum = 0, gSum = 0, bSum = 0, rSq = 0, gSq = 0, bSq = 0;
  let minX = width, maxX = -1, minY = height, maxY = -1;

  for (let y = padY; y < height - padY; y += stride) {
    for (let x = padX; x < width - padX; x += stride) {
      const p = (y * width + x) * 4;
      const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum >= 208 && chroma <= 55) {
        lightNeutral++;
      } else if (lum <= 215 && chroma >= 34) {
        coloredInk++;
        rSum += r; gSum += g; bSum += b;
        rSq += r * r; gSq += g * g; bSq += b * b;
        activeCols.add(Math.floor((x - padX) / stride));
        activeRows.add(Math.floor((y - padY) / stride));
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
  }
  if (coloredInk < 10 || lightNeutral / total < 0.08) return false;
  const mr = rSum / coloredInk, mg = gSum / coloredInk, mb = bSum / coloredInk;
  const stdAvg = (
    Math.sqrt(Math.max(0, rSq / coloredInk - mr * mr)) +
    Math.sqrt(Math.max(0, gSq / coloredInk - mg * mg)) +
    Math.sqrt(Math.max(0, bSq / coloredInk - mb * mb))
  ) / 3;
  return (
    coloredInk / total >= 0.012 && coloredInk / total <= 0.58 &&
    stdAvg <= 46 &&
    activeCols.size >= Math.max(5, Math.ceil(cols * 0.12)) &&
    activeRows.size >= Math.max(3, Math.ceil(rows * 0.05)) &&
    maxX - minX >= width * 0.22 &&
    maxY - minY >= height * 0.14
  );
}

/** Reject cached text contours that run far outside the detected text box. */
export function isContourPolygonNearTextBounds(
  polygon: Array<{ x: number; y: number }>,
  bounds: TextBounds
): boolean {
  if (polygon.length < 3) return false;
  const textHeight = Math.max(1, bounds.y1 - bounds.y0);
  const padX = Math.max(16, Math.round(textHeight * 0.45));
  const padY = Math.max(18, Math.round(textHeight * 0.65));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of polygon) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    minX = Math.min(minX, point.x); minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y);
  }
  return (
    minX >= bounds.x0 - padX && maxX <= bounds.x1 + padX &&
    minY >= bounds.y0 - padY && maxY <= bounds.y1 + padY
  );
}
