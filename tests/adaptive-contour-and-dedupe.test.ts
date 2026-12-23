import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContourMaskedImageData,
  detectAdaptiveTextContourFromRgba,
  estimateRegionBackground,
  isPointInPolygon,
  polygonToSmoothSvgPath,
} from '../src/utils/adaptiveTextContour.ts';
import { analyzeDialogueLine, collapseOcrRepetitionLoops } from '../src/utils/voiceAi.ts';
import {
  countCyrillicAndDigits,
  isConfidentNumericDisplayTitle,
  hasDarkTextOnLightBackground,
  hasUniformChromaticTextOnLightBackground,
  isContourPolygonNearTextBounds,
  isSystemUiEdgeArtifact,
} from '../src/utils/ocrArtworkGuards.ts';
import {
  applyCorrectionsToText,
  applyFrameGeometryMargins,
  clearCorrectionsDb,
  matchStrictBehaviorTemplate,
  persistCorrectionsToServer,
  recordIgnoredRegion,
  removeIgnoredRegion,
  normalizeTemplateBehavior,
  recordTextCorrection,
  type FrameTemplate,
} from '../src/utils/ocrCorrectionsStore.ts';

function makeRgbaCanvas(width: number, height: number, bg: [number, number, number]): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    buf[p] = bg[0];
    buf[p + 1] = bg[1];
    buf[p + 2] = bg[2];
    buf[p + 3] = 255;
  }
  return buf;
}

function drawRect(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: [number, number, number]
) {
  for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
      const p = (y * width + x) * 4;
      buf[p] = color[0];
      buf[p + 1] = color[1];
      buf[p + 2] = color[2];
      buf[p + 3] = 255;
    }
  }
}

function drawSyntheticBorder(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  thickness: number,
  color: [number, number, number]
) {
  drawRect(buf, width, height, 0, 0, width, thickness, color);
  drawRect(buf, width, height, 0, height - thickness, width, height, color);
  drawRect(buf, width, height, 0, 0, thickness, height, color);
  drawRect(buf, width, height, width - thickness, 0, width, height, color);
}

function drawFakeWordLine(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  y: number,
  glyphCount: number,
  glyphW: number,
  glyphH: number,
  color: [number, number, number]
) {
  for (let i = 0; i < glyphCount; i++) {
    const gx = startX + i * (glyphW + 4);
    drawRect(buf, width, height, gx, y, gx + glyphW, y + glyphH, color);
  }
}

test('adaptive contour hugs multi-line white bubble with space-width margin and ignores outer border', () => {
  const w = 260;
  const h = 160;
  const px = makeRgbaCanvas(w, h, [255, 255, 255]);
  // Thick black outer bubble border touching edges
  drawSyntheticBorder(px, w, h, 4, [10, 10, 10]);

  // 4 lines: short, very long, medium, short
  drawFakeWordLine(px, w, h, 95, 20, 4, 10, 18, [15, 15, 15]);
  drawFakeWordLine(px, w, h, 24, 48, 15, 10, 18, [15, 15, 15]);
  drawFakeWordLine(px, w, h, 56, 76, 10, 10, 18, [15, 15, 15]);
  drawFakeWordLine(px, w, h, 102, 104, 3, 10, 18, [15, 15, 15]);

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'contour should be detected');
  assert.equal(contour.lines.length, 4, 'all 4 lines must be detected');
  assert.ok(contour.padX >= 6 && contour.padX <= 16, `padX should feel like a space width, got ${contour.padX}`);

  // Long middle line must be significantly wider than short bottom line
  const longW = contour.lines[1].paddedX1 - contour.lines[1].paddedX0;
  const shortW = contour.lines[3].paddedX1 - contour.lines[3].paddedX0;
  assert.ok(longW > shortW + 80, `flowing contour should hug line widths (long=${longW}, short=${shortW})`);

  // Smooth SVG path must use quadratic smoothing and be closed
  const svgPath = polygonToSmoothSvgPath(contour.polygon, 8);
  assert.ok(svgPath.includes('Q') && svgPath.endsWith('Z'), 'SVG path should be smooth and closed');

  // Corner outside the narrow top line (near border) must NOT be inside the polygon
  assert.equal(isPointInPolygon(10, 15, contour.polygon), false);
  // Center of long middle line MUST be inside
  assert.equal(isPointInPolygon(120, 56, contour.polygon), true);
});

test('adaptive contour detects colored yellow bubble and normalizes to dark text on pure white', () => {
  const w = 220;
  const h = 110;
  const px = makeRgbaCanvas(w, h, [250, 224, 110]); // yellow system/speech bubble
  drawSyntheticBorder(px, w, h, 3, [40, 25, 10]);
  drawFakeWordLine(px, w, h, 40, 28, 8, 12, 18, [20, 15, 10]);
  drawFakeWordLine(px, w, h, 56, 58, 6, 12, 18, [20, 15, 10]);

  const bg = estimateRegionBackground(px, w, h);
  assert.equal(bg.isColored, true);
  assert.equal(bg.isDark, false);

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'colored bubble contour should be detected');
  assert.equal(contour.lines.length, 2);

  const masked = buildContourMaskedImageData(px, w, h, contour, 2.0);
  // Outer quiet margin corner must be pure white (255,255,255)
  assert.equal(masked.data[0], 255);
  assert.equal(masked.data[1], 255);
  assert.equal(masked.data[2], 255);
  // Inside masked text glyph should become very dark
  const sampleX = 44 - masked.cropX0;
  const sampleY = 34 - masked.cropY0;
  const idx = (sampleY * masked.outWidth + sampleX) * 4;
  assert.ok(masked.data[idx] < 90, `expected dark ink pixel inside colored bubble, got ${masked.data[idx]}`);
});

test('adaptive contour detects dark bubble with white text and inverts cleanly for OCR', () => {
  const w = 220;
  const h = 100;
  const px = makeRgbaCanvas(w, h, [22, 24, 30]);
  drawFakeWordLine(px, w, h, 38, 24, 9, 11, 18, [248, 248, 248]);
  drawFakeWordLine(px, w, h, 62, 54, 6, 11, 18, [248, 248, 248]);

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'dark bubble contour should be detected');
  assert.equal(contour.bgColor.isDark, true);
  assert.equal(contour.lines.length, 2);

  const masked = buildContourMaskedImageData(px, w, h, contour, 2.0);
  const sampleX = 42 - masked.cropX0;
  const sampleY = 30 - masked.cropY0;
  const idx = (sampleY * masked.outWidth + sampleX) * 4;
  assert.ok(masked.data[idx] < 60, `white text on dark bubble must invert to black ink, got ${masked.data[idx]}`);
});

test('collapseOcrRepetitionLoops removes 2-10x word loops and near-typo stutters while keeping laughter', () => {
  assert.equal(
    collapseOcrRepetitionLoops('Я буду идти идти идти идти идти идти идти вперёд').text,
    'Я буду идти вперёд'
  );
  assert.equal(
    collapseOcrRepetitionLoops('Слово, слово!').text,
    'Слово!'
  );
  assert.equal(
    collapseOcrRepetitionLoops('Привет привег привет друг').text,
    'Привет друг'
  );
  assert.equal(
    collapseOcrRepetitionLoops('Быть может быть может это сон').text,
    'Быть может это сон'
  );
  // Intentional Russian laughter & short emphatic repeats remain
  assert.equal(collapseOcrRepetitionLoops('ХА! ХА! ХА!').text, 'ХА! ХА! ХА!');
  assert.equal(collapseOcrRepetitionLoops('ДА, ДА!').text, 'ДА, ДА!');
});

test('applyCorrectionsToText is single-pass, idempotent, and blocks self-duplicating rules', () => {
  // Minimal in-memory window/localStorage mock for Node test runner
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockStorage, dispatchEvent: () => true },
    configurable: true,
  });

  try {
    clearCorrectionsDb();
    recordTextCorrection({ from: 'привет', to: 'привет мир' });
    recordTextCorrection({ from: 'мир', to: 'мир тебе' });
    recordTextCorrection({ from: 'плохой', to: 'плохой плохой плохой' });

    let out = applyCorrectionsToText('привет').text;
    // Single-pass: "привет" -> "привет мир" does NOT cascade into "привет мир тебе"
    assert.equal(out, 'привет мир');

    // Re-applying repeatedly must NOT duplicate "мир"
    for (let i = 0; i < 5; i++) {
      out = applyCorrectionsToText(out).text;
    }
    assert.equal(out, 'привет мир');

    // Self-duplicating rule must be ignored
    assert.equal(applyCorrectionsToText('плохой').text, 'плохой');
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete (globalThis as Record<string, unknown>).localStorage;
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else delete (globalThis as Record<string, unknown>).window;
  }
});

test('removing an ignored OCR region persists the updated list in the unified store without posting to legacy /api/corrections', async () => {
  const store = new Map<string, string>();
  const mockStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevFetch = globalThis.fetch;
  let legacyFetchCalls = 0;
  Object.defineProperty(globalThis, 'localStorage', { value: mockStorage, configurable: true });
  Object.defineProperty(globalThis, 'window', { value: { localStorage: mockStorage, dispatchEvent: () => true }, configurable: true });
  globalThis.fetch = (async () => {
    legacyFetchCalls += 1;
    return new Response(JSON.stringify({ ok: false }), { status: 410 });
  }) as typeof fetch;
  try {
    clearCorrectionsDb();
    const added = recordIgnoredRegion({ pageKey: 'test-page::100x100', bbox: { x0: 10, y0: 10, x1: 40, y1: 40 }, kind: 'false_text', reasonText: 'ложный текст' });
    assert.equal(added.ignoredRegions.length, 1);
    const removed = removeIgnoredRegion(added.ignoredRegions[0].id);
    assert.equal(removed.ignoredRegions.length, 0);
    assert.equal(await persistCorrectionsToServer(removed), true);
    const rawUnified = mockStorage.getItem('manga-ai-unified-data-v1');
    assert.ok(rawUnified, 'unified store document must be persisted');
    const parsedUnified = JSON.parse(rawUnified) as { data?: { mangareader_ocr_corrections_v1?: { ignoredRegions?: unknown[] } } };
    assert.equal(parsedUnified.data?.mangareader_ocr_corrections_v1?.ignoredRegions?.length, 0, 'unified store must record the deletion');
    assert.equal(legacyFetchCalls, 0, 'must not post to deprecated /api/corrections endpoint');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage); else delete (globalThis as Record<string, unknown>).localStorage;
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow); else delete (globalThis as Record<string, unknown>).window;
  }
});
test('adaptive contour ignores bottom-right starburst spikes and panel-top bars', () => {
  const w = 260;
  const h = 190;
  const px = makeRgbaCanvas(w, h, [255, 255, 255]);

  // 3 clean lines inside bubble (mimics #2)
  drawFakeWordLine(px, w, h, 38, 30, 11, 10, 18, [15, 15, 15]);
  drawFakeWordLine(px, w, h, 26, 56, 13, 10, 18, [15, 15, 15]);
  drawFakeWordLine(px, w, h, 56, 82, 8, 10, 18, [15, 15, 15]);

  // Jagged black starburst spikes & dark panel edge glued to the bottom-right border
  drawRect(px, w, h, 140, 168, 259, 189, [10, 10, 10]);
  drawRect(px, w, h, 232, 138, 259, 175, [15, 15, 15]);
  drawRect(px, w, h, 198, 156, 214, 189, [12, 12, 12]);

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'contour should be detected');
  assert.equal(contour.lines.length, 3, 'only the 3 real text lines should remain');
  assert.ok(
    contour.bbox.y1 < 130,
    `contour must not leak downward into bottom-right spikes (got y1=${contour.bbox.y1})`
  );
});

test('adaptive contour preserves multi-line white-on-black caption including edge-near left glyph', () => {
  const w = 280;
  const h = 130;
  const px = makeRgbaCanvas(w, h, [8, 8, 10]);

  // 2 wide white lines with the left glyph close to the crop edge (mimics #5/#6/#8)
  drawFakeWordLine(px, w, h, 12, 26, 16, 10, 22, [250, 250, 250]);
  drawFakeWordLine(px, w, h, 24, 64, 14, 10, 22, [250, 250, 250]);

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'dark caption contour should be detected');
  assert.equal(contour.bgColor.isDark, true);
  assert.equal(contour.lines.length, 2, 'both lines of white-on-black caption must be preserved');
  assert.ok(
    contour.bbox.x0 <= 12,
    `left edge of first line must not be clipped (got x0=${contour.bbox.x0})`
  );
});

test('adaptive contour keeps tall condensed white-on-black letters instead of shrinking to comma', () => {
  const w = 320;
  const h = 84;
  const px = makeRgbaCanvas(w, h, [8, 8, 10]);

  // Tall condensed single-line glyphs (~58 px tall in 84 px crop, mimics #8) + small comma at bottom-right
  drawFakeWordLine(px, w, h, 24, 12, 12, 14, 58, [248, 248, 248]);
  drawRect(px, w, h, 246, 56, 254, 72, [248, 248, 248]);

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'tall single-line dark caption contour should be detected');
  assert.ok(
    contour.bbox.x1 - contour.bbox.x0 >= 200,
    `contour must cover full line rather than shrinking to comma (width=${contour.bbox.x1 - contour.bbox.x0})`
  );
  assert.ok(
    contour.bbox.y1 - contour.bbox.y0 >= 50,
    `contour must preserve full tall letter height (height=${contour.bbox.y1 - contour.bbox.y0})`
  );
});

test('adaptive contour detects giant bold purple display title without dropping tall letters', () => {
  const w = 420;
  const h = 150;
  const px = makeRgbaCanvas(w, h, [252, 252, 254]);

  // Giant bold purple letters (~110 px tall, mimics "ОБЗОР НА 5700 ЗНАКОВ")
  for (let i = 0; i < 6; i++) {
    const gx = 28 + i * 60;
    drawRect(px, w, h, gx, 20, gx + 42, 130, [118, 56, 178]);
  }

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'giant purple display title contour should be detected');
  assert.ok(
    contour.bbox.x1 - contour.bbox.x0 >= 320,
    `contour must span all giant letters (width=${contour.bbox.x1 - contour.bbox.x0})`
  );
  assert.ok(
    contour.bbox.y1 - contour.bbox.y0 >= 95,
    `contour must retain giant letter height (height=${contour.bbox.y1 - contour.bbox.y0})`
  );
});

test('adaptive contour keeps faint monochrome pale-gray comment lines on pure white paper', () => {
  const w = 300;
  const h = 120;
  const px = makeRgbaCanvas(w, h, [255, 255, 255]);

  // Faint gray comment lines (~225-228 lum on pure white 255, mimics #10 gradient tail)
  drawFakeWordLine(px, w, h, 24, 22, 14, 10, 16, [226, 226, 226]);
  drawFakeWordLine(px, w, h, 24, 54, 12, 10, 16, [228, 228, 228]);

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'faint pale-gray comment contour should be detected');
  assert.equal(contour.lines.length, 2, 'both faint gray comment lines should be preserved');
});

test('analyzeDialogueLine assigns narrator voice to comments, dark boxes, and floating captions', () => {
  const comment = analyzeDialogueLine({
    text: 'АВТОР, ДЕРЖИСЬ ТАМ Т_Т',
    mode: 'fixed',
    frameKind: 'floating_caption',
    isNarrationBox: true,
  });
  assert.equal(comment.gender, 'neutral');

  const darkCaption = analyzeDialogueLine({
    text: 'ОН ОЧЕНЬ ДОЛГО ГОТОВИЛСЯ К ЭТОМУ МОМЕНТУ.',
    mode: 'fixed',
    frameKind: 'dark_box',
    isNarrationBox: true,
  });
  assert.equal(darkCaption.gender, 'neutral');
});

test('adaptive contour detects black outlined caption text over bright glowing backdrop', () => {
  const w = 320;
  const h = 120;
  const px = makeRgbaCanvas(w, h, [238, 206, 128]); // warm glowing background

  // White halo + bold black glyphs (mimics "И ДАЖЕ МЕСТОПОЛОЖЕНИЕ...")
  for (let i = 0; i < 12; i++) {
    const gx = 28 + i * 22;
    drawRect(px, w, h, gx - 3, 24, gx + 15, 52, [252, 250, 242]);
    drawRect(px, w, h, gx, 27, gx + 12, 49, [16, 16, 18]);
    drawRect(px, w, h, gx - 3, 62, gx + 15, 90, [252, 250, 242]);
    drawRect(px, w, h, gx, 65, gx + 12, 87, [16, 16, 18]);
  }

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'black outlined text on glowing sky should be detected');
  assert.equal(contour.lines.length, 2, 'both lines should be detected');
});

test('adaptive contour strips lonely narrow vertical phantom blob below-right (#2 / #16 leak)', () => {
  const w = 280;
  const h = 150;
  const px = makeRgbaCanvas(w, h, [252, 252, 252]);

  // Real horizontal line (mimics "НАКОНЕЦ-ТО...")
  drawFakeWordLine(px, w, h, 24, 34, 12, 11, 20, [16, 16, 18]);
  // Lonely narrow vertical phantom blob hanging down-right (not touching edge, tall & narrow)
  drawRect(px, w, h, 228, 66, 244, 118, [22, 22, 24]);

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'main line contour should be detected');
  assert.equal(contour.lines.length, 1, 'phantom bottom-right vertical blob must be stripped');
  assert.ok(
    contour.bbox.y1 < 80,
    `contour must not leak downward into bottom-right lobe (got y1=${contour.bbox.y1})`
  );
});

test('adaptive contour strips hollow curved right-bottom border arc glued to edge (#2 circle bubble)', () => {
  const w = 280;
  const h = 190;
  const px = makeRgbaCanvas(w, h, [254, 254, 254]);

  // Real single line inside circle bubble
  drawFakeWordLine(px, w, h, 36, 44, 11, 11, 22, [16, 16, 18]);
  // Hollow curved right-bottom border arc touching the right & bottom edges
  for (let t = 0; t < 60; t++) {
    const x = Math.min(w - 1, 258 - Math.floor(t * 0.9));
    const y = Math.min(h - 1, 118 + t);
    drawRect(px, w, h, x, y, x + 3, y + 3, [18, 18, 20]);
  }

  const contour = detectAdaptiveTextContourFromRgba(px, w, h);
  assert.ok(contour, 'main line contour should be detected');
  assert.equal(contour.lines.length, 1, 'hollow curved border arc must be stripped');
  assert.ok(
    contour.bbox.y1 < 95,
    `contour must stay tightly around text line (got y1=${contour.bbox.y1})`
  );
});


test('numeric display title counts digits and meets the confidence guard', () => {
  const title = 'ОБЗОР НА 5700 ЗНАКОВ';
  assert.equal(countCyrillicAndDigits(title), 17);
  assert.equal(isConfidentNumericDisplayTitle(title, 68), true);
  assert.equal(isConfidentNumericDisplayTitle(title, 67), false);
  assert.equal(isConfidentNumericDisplayTitle('ОБЗОР НА ЗНАКОВ', 95), false);
});

test('artwork guard recognizes black text with a white halo on a colored background', () => {
  const w = 320, h = 110;
  const px = makeRgbaCanvas(w, h, [232, 194, 118]);
  for (let i = 0; i < 9; i++) {
    const x = 22 + i * 32;
    drawRect(px, w, h, x - 3, 28, x + 22, 70, [250, 249, 242]);
    drawRect(px, w, h, x, 31, x + 19, 67, [14, 14, 16]);
  }
  assert.equal(hasDarkTextOnLightBackground(px, w, h), true);
});

test('artwork guard does not mistake a narrow sword-like stroke for text', () => {
  const w = 320, h = 110;
  const px = makeRgbaCanvas(w, h, [232, 194, 118]);
  drawRect(px, w, h, 145, 16, 157, 94, [250, 249, 242]);
  drawRect(px, w, h, 149, 16, 153, 94, [14, 14, 16]);
  assert.equal(hasDarkTextOnLightBackground(px, w, h), false);
});

test('artwork guard recognizes a uniform colored heading on light paper', () => {
  const w = 420, h = 150;
  const px = makeRgbaCanvas(w, h, [252, 252, 254]);
  for (let i = 0; i < 6; i++) {
    const x = 28 + i * 60;
    drawRect(px, w, h, x, 20, x + 42, 130, [118, 56, 178]);
  }
  assert.equal(hasUniformChromaticTextOnLightBackground(px, w, h), true);
});

test('cached contour is rejected when it leaks past the right side and below a one-line text box', () => {
  const bounds = { x0: 100, y0: 42, x1: 360, y1: 86 };
  const tight = [
    { x: 95, y: 36 }, { x: 365, y: 36 }, { x: 365, y: 92 }, { x: 95, y: 92 },
  ];
  const leaking = [
    { x: 95, y: 36 }, { x: 392, y: 36 }, { x: 392, y: 198 },
    { x: 330, y: 198 }, { x: 330, y: 92 }, { x: 95, y: 92 },
  ];
  assert.equal(isContourPolygonNearTextBounds(tight, bounds), true);
  assert.equal(isContourPolygonNearTextBounds(leaking, bounds), false);
});

test('per-side frame geometry margins expand and tighten only requested edges', () => {
  const adjusted = applyFrameGeometryMargins(
    { x0: 50, y0: 40, x1: 150, y1: 100 },
    { left: 25, right: -8, top: 12, bottom: 20 },
    200,
    160
  );
  assert.deepEqual(adjusted, { x0: 25, y0: 28, x1: 142, y1: 120 });
});

test('frame geometry margins are normalized and clamped to supported limits', () => {
  assert.deepEqual(
    normalizeTemplateBehavior({
      geometryMarginsPx: { left: -500, right: 500, top: 6.4, bottom: 0 },
    }).geometryMarginsPx,
    { left: -80, right: 160, top: 6, bottom: 0 }
  );
});

test('explicit zero geometry margins remain an active saved rule', () => {
  assert.deepEqual(
    normalizeTemplateBehavior({
      geometryMarginsPx: { left: 0, right: 0, top: 0, bottom: 0 },
    }).geometryMarginsPx,
    { left: 0, right: 0, top: 0, bottom: 0 }
  );
});

test('saved bubble geometry rule also matches a stretched bubble of the same shape family', () => {
  const template: FrameTemplate = {
    id: 'stretched-bubble-rule',
    label: 'Тестовое облачко',
    role: 'auto_character',
    shape: 'oval',
    geometryMarginsPx: { left: 0, right: 24, top: 0, bottom: 0 },
    fingerprint: {
      borderRgb: [28, 32, 42],
      fillRgb: [252, 252, 252],
      borderLuma: 31,
      fillLuma: 252,
      saturation: 0.02,
      contrast: 221,
      aspectRatio: 1.4,
    },
    createdAt: 1,
  };
  const stretchedFingerprint = {
    ...template.fingerprint,
    aspectRatio: 2.25,
  };
  const matched = matchStrictBehaviorTemplate(stretchedFingerprint, [template], 'speech');
  assert.equal(matched?.id, template.id);
});

test('frame expansion is capped independently on all four sides', () => {
  const adjusted = applyFrameGeometryMargins({ x0: 100, y0: 90, x1: 200, y1: 170 },
    { left: 80, right: 80, top: 80, bottom: 80 }, 320, 260,
    { maxExpandPx: { width: 12, height: 15 }, minNeighborGapPx: 16 });
  assert.deepEqual(adjusted, { x0: 88, y0: 75, x1: 212, y1: 185 });
});

test('neighbour barriers preserve 16px clearance around adjacent spiky bubbles', () => {
  const adjusted = applyFrameGeometryMargins({ x0: 100, y0: 100, x1: 200, y1: 200 },
    { left: 40, right: 40, top: 40, bottom: 40 }, 320, 300, {
      maxExpandPx: { width: 40, height: 40 }, minNeighborGapPx: 16,
      otherBoxes: [
        { x0: 20, y0: 120, x1: 80, y1: 180 }, { x0: 220, y0: 120, x1: 280, y1: 180 },
        { x0: 120, y0: 20, x1: 180, y1: 80 }, { x0: 120, y0: 220, x1: 180, y1: 280 },
      ],
    });
  assert.deepEqual(adjusted, { x0: 96, y0: 96, x1: 204, y1: 204 });
});

test('adaptive contour respects max expansion and stops at a neighbour ROI', () => {
  const w = 260, h = 150;
  const pixels = makeRgbaCanvas(w, h, [255, 255, 255]);
  drawFakeWordLine(pixels, w, h, 84, 55, 8, 10, 18, [12, 12, 12]);
  const contour = detectAdaptiveTextContourFromRgba(pixels, w, h, {
    minPadX: 30, maxPadX: 30, padXRatio: 1, padYRatio: 1,
    maxExpandPx: { width: 7, height: 6 }, minNeighborGapPx: 16,
    otherBoxes: [{ x0: 4, y0: 45, x1: 60, y1: 90 }],
  });
  assert.ok(contour);
  for (const line of contour.lines) {
    assert.ok(line.paddedX0 >= line.x0 - 7);
    assert.ok(line.paddedX1 <= line.x1 + 7);
    assert.ok(line.paddedY0 >= line.y0 - 6);
    assert.ok(line.paddedY1 <= line.y1 + 6);
    assert.ok(line.paddedX0 - 60 >= 16);
  }
});

test('status-bar clock and isolated Cyrillic Z are filtered unless inside confirmed speech', () => {
  const height = 1200;
  assert.equal(isSystemUiEdgeArtifact('З', { x0: 20, y0: 1144, x1: 32, y1: 1168 }, height), true);
  assert.equal(isSystemUiEdgeArtifact('23:47', { x0: 250, y0: 1150, x1: 310, y1: 1175 }, height), true);
  assert.equal(isSystemUiEdgeArtifact('З', { x0: 90, y0: 300, x1: 106, y1: 320 }, height), true);
  assert.equal(isSystemUiEdgeArtifact('З', { x0: 90, y0: 300, x1: 106, y1: 320 }, height, 'spiky'), false);
  assert.equal(isSystemUiEdgeArtifact('23:47', { x0: 250, y0: 1150, x1: 310, y1: 1175 }, height, 'speech'), true);
});
