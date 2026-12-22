import type { BubbleFrameKind } from './voiceAi';

export type VisualSegClassName =
  | 'background'
  | 'speech_bubble'
  | 'spiky_bubble'
  | 'narrator_panel'
  | 'system_panel'
  | 'free_text'
  | 'text_glyphs'
  | 'face'
  | 'ignore_region'
  | 'unknown';

export const VISUAL_SEG_CLASSES: readonly VisualSegClassName[] = [
  'background',
  'speech_bubble',
  'spiky_bubble',
  'narrator_panel',
  'system_panel',
  'free_text',
  'text_glyphs',
  'face',
  'ignore_region',
  'unknown',
];

export const VISUAL_SEG_META: Record<
  VisualSegClassName,
  { label: string; color: string; isTextRegion: boolean }
> = {
  background: { label: 'Фон', color: 'rgba(100,116,139,0.2)', isTextRegion: false },
  speech_bubble: { label: 'Обычное облачко', color: '#38BDF8', isTextRegion: true },
  spiky_bubble: { label: 'Шипастое облачко', color: '#F59E0B', isTextRegion: true },
  narrator_panel: { label: 'Рассказчик', color: '#A78BFA', isTextRegion: true },
  system_panel: { label: 'Системное окно', color: '#22D3EE', isTextRegion: true },
  free_text: { label: 'Свободный текст', color: '#34D399', isTextRegion: true },
  text_glyphs: { label: 'Контур букв', color: '#60A5FA', isTextRegion: true },
  face: { label: 'Лицо', color: '#F472B6', isTextRegion: false },
  ignore_region: { label: 'Игнорируемый фон', color: '#EF4444', isTextRegion: false },
  unknown: { label: 'Неизвестно', color: '#94A3B8', isTextRegion: false },
};

export interface VisualRegionDetection {
  id: string;
  classId: number;
  kind: VisualSegClassName;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  score: number;
  areaPx: number;
}

export interface VisualModelStatus {
  available: boolean;
  source: 'imported' | 'bundled' | 'none';
  filename: string | null;
  originalName: string | null;
  sizeBytes: number;
  sizeMb: number;
  sha256: string | null;
  inputSize: number;
  updatedAt: number | null;
  classLabels: string[];
}

export interface VisualSegmentationResult {
  ok: boolean;
  modelMissing?: boolean;
  error?: string;
  elapsedMs: number;
  tilesProcessed: number;
  regions: VisualRegionDetection[];
  counts: Partial<Record<VisualSegClassName, number>>;
}

interface OrtModule {
  env: { wasm: { wasmPaths: string; numThreads: number; simd: boolean } };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create: (
      buffer: ArrayBuffer | Uint8Array,
      options?: { executionProviders?: string[] }
    ) => Promise<{
      inputNames: string[];
      outputNames: string[];
      run: (feeds: Record<string, unknown>) => Promise<Record<string, { data: Float32Array; dims: number[] }>>;
      release?: () => Promise<void>;
    }>;
  };
}

let cachedOrtModule: OrtModule | null = null;
let cachedSession: {
  key: string;
  inputSize: number;
  session: Awaited<ReturnType<OrtModule['InferenceSession']['create']>>;
} | null = null;

async function loadLocalOrt(): Promise<OrtModule> {
  if (cachedOrtModule) return cachedOrtModule;
  const mod = (await import('onnxruntime-web')) as unknown as OrtModule;
  // Strictly offline local WASM runtime from /ort/ (no CDN requests).
  mod.env.wasm.wasmPaths = '/ort/';
  mod.env.wasm.numThreads = 1;
  mod.env.wasm.simd = true;
  cachedOrtModule = mod;
  return mod;
}

export function resetVisualModelSession(): void {
  if (cachedSession?.session.release) {
    void cachedSession.session.release().catch(() => {});
  }
  cachedSession = null;
}

export async function fetchVisualModelStatus(): Promise<VisualModelStatus> {
  const resp = await fetch('/api/visual-model/status', { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error('Не удалось получить статус локальной визуальной модели.');
  }
  return (await resp.json()) as VisualModelStatus;
}

async function ensureVisualModelSession(): Promise<{
  ort: OrtModule;
  session: Awaited<ReturnType<OrtModule['InferenceSession']['create']>>;
  inputSize: number;
} | null> {
  const status = await fetchVisualModelStatus();
  if (!status.available) {
    return null;
  }
  const cacheKey = `${status.source}:${status.sha256 || status.sizeBytes}:${status.updatedAt || 0}`;
  const ort = await loadLocalOrt();
  if (cachedSession && cachedSession.key === cacheKey) {
    return { ort, session: cachedSession.session, inputSize: cachedSession.inputSize };
  }
  resetVisualModelSession();
  const modelResp = await fetch('/api/visual-model/file', { cache: 'no-store' });
  if (!modelResp.ok) {
    return null;
  }
  const bytes = await modelResp.arrayBuffer();
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
  });
  cachedSession = { key: cacheKey, inputSize: status.inputSize || 256, session };
  return { ort, session, inputSize: cachedSession.inputSize };
}

export function mapVisualClassToFrameKind(kind: VisualSegClassName): BubbleFrameKind | undefined {
  if (kind === 'speech_bubble') return 'speech';
  if (kind === 'spiky_bubble') return 'spiky';
  if (kind === 'narrator_panel' || kind === 'system_panel') return 'rect_box';
  if (kind === 'free_text') return 'floating_caption';
  return undefined;
}

function boxesOverlapRatio(
  a: { x0: number; y0: number; x1: number; y1: number },
  b: { x0: number; y0: number; x1: number; y1: number }
): number {
  const ix0 = Math.max(a.x0, b.x0);
  const iy0 = Math.max(a.y0, b.y0);
  const ix1 = Math.min(a.x1, b.x1);
  const iy1 = Math.min(a.y1, b.y1);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const areaA = Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0));
  return inter / areaA;
}

/** Excludes text regions heavily covered by model-predicted `ignore_region`. */
export function filterTextRegionsByIgnoreMask(regions: VisualRegionDetection[]): VisualRegionDetection[] {
  const ignores = regions.filter((r) => r.kind === 'ignore_region');
  return regions.filter((r) => {
    if (!VISUAL_SEG_META[r.kind].isTextRegion) return false;
    for (const ig of ignores) {
      if (boxesOverlapRatio(r.bbox, ig.bbox) >= 0.45) return false;
    }
    return true;
  });
}

function extractConnectedRegions(
  classMap: Uint8Array,
  scoreMap: Float32Array,
  width: number,
  height: number,
  offsetY: number,
  scaleX: number,
  scaleY: number,
  minPixels: number
): VisualRegionDetection[] {
  const visited = new Uint8Array(width * height);
  const results: VisualRegionDetection[] = [];
  const stackX = new Int32Array(width * height);
  const stackY = new Int32Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIdx = y * width + x;
      const cls = classMap[startIdx];
      if (cls === 0 || cls >= VISUAL_SEG_CLASSES.length || visited[startIdx]) continue;

      let top = 0;
      stackX[top] = x;
      stackY[top] = y;
      top++;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let scoreSum = 0;

      while (top > 0) {
        top--;
        const cx = stackX[top];
        const cy = stackY[top];
        const idx = cy * width + cx;
        area++;
        scoreSum += scoreMap[idx];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0 && !visited[idx - 1] && classMap[idx - 1] === cls) {
          visited[idx - 1] = 1;
          stackX[top] = cx - 1;
          stackY[top] = cy;
          top++;
        }
        if (cx + 1 < width && !visited[idx + 1] && classMap[idx + 1] === cls) {
          visited[idx + 1] = 1;
          stackX[top] = cx + 1;
          stackY[top] = cy;
          top++;
        }
        if (cy > 0 && !visited[idx - width] && classMap[idx - width] === cls) {
          visited[idx - width] = 1;
          stackX[top] = cx;
          stackY[top] = cy - 1;
          top++;
        }
        if (cy + 1 < height && !visited[idx + width] && classMap[idx + width] === cls) {
          visited[idx + width] = 1;
          stackX[top] = cx;
          stackY[top] = cy + 1;
          top++;
        }
      }

      if (area < minPixels) continue;
      const kind = VISUAL_SEG_CLASSES[cls];
      results.push({
        id: `seg-${cls}-${offsetY}-${minX}-${minY}-${results.length}`,
        classId: cls,
        kind,
        bbox: {
          x0: Math.round(minX * scaleX),
          y0: Math.round(offsetY + minY * scaleY),
          x1: Math.round((maxX + 1) * scaleX),
          y1: Math.round(offsetY + (maxY + 1) * scaleY),
        },
        score: Number((scoreSum / Math.max(1, area)).toFixed(3)),
        areaPx: Math.round(area * scaleX * scaleY),
      });
    }
  }
  return results;
}

function mergeNearbyRegions(regions: VisualRegionDetection[]): VisualRegionDetection[] {
  const merged: VisualRegionDetection[] = [];
  const sorted = [...regions].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  for (const reg of sorted) {
    let absorbed = false;
    for (const prev of merged) {
      if (prev.kind !== reg.kind) continue;
      const ix0 = Math.max(prev.bbox.x0, reg.bbox.x0);
      const iy0 = Math.max(prev.bbox.y0, reg.bbox.y0);
      const ix1 = Math.min(prev.bbox.x1, reg.bbox.x1);
      const iy1 = Math.min(prev.bbox.y1, reg.bbox.y1);
      const overlap = ix1 > ix0 && iy1 > iy0;
      const iou = overlap
        ? ((ix1 - ix0) * (iy1 - iy0)) /
          Math.max(
            1,
            (prev.bbox.x1 - prev.bbox.x0) * (prev.bbox.y1 - prev.bbox.y0) +
              (reg.bbox.x1 - reg.bbox.x0) * (reg.bbox.y1 - reg.bbox.y0) -
              (ix1 - ix0) * (iy1 - iy0)
          )
        : 0;
      if (iou > 0.25) {
        prev.bbox.x0 = Math.min(prev.bbox.x0, reg.bbox.x0);
        prev.bbox.y0 = Math.min(prev.bbox.y0, reg.bbox.y0);
        prev.bbox.x1 = Math.max(prev.bbox.x1, reg.bbox.x1);
        prev.bbox.y1 = Math.max(prev.bbox.y1, reg.bbox.y1);
        prev.areaPx = Math.max(prev.areaPx, reg.areaPx);
        prev.score = Math.max(prev.score, reg.score);
        absorbed = true;
        break;
      }
    }
    if (!absorbed) merged.push({ ...reg, bbox: { ...reg.bbox } });
  }
  return merged;
}

/**
 * Runs the locally imported/bundled ONNX segmentation model on a page or vertical range.
 * Preserves aspect ratio using letterbox padding and overlapping tiles.
 * Never performs network requests to external CDNs.
 */
export async function runVisualSegmentationOnCanvas(params: {
  sourceWidth: number;
  sourceHeight: number;
  drawRegionTo: (
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    ctx: CanvasRenderingContext2D,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ) => void;
  rangeY?: { y0: number; y1: number };
  minConfidence?: number;
  signal?: AbortSignal;
}): Promise<VisualSegmentationResult> {
  const started = performance.now();
  try {
    const loaded = await ensureVisualModelSession();
    if (!loaded) {
      return {
        ok: false,
        modelMissing: true,
        error: 'Локальная визуальная модель (.onnx) не установлена. Импортируйте файл .onnx во вкладке «Обучение → Модель ИИ».',
        elapsedMs: Math.round(performance.now() - started),
        tilesProcessed: 0,
        regions: [],
        counts: {},
      };
    }

    const { ort, session, inputSize } = loaded;
    const minConfidence = params.minConfidence ?? 0.4;
    const yStart = Math.max(0, Math.floor(params.rangeY?.y0 ?? 0));
    const yEnd = Math.min(params.sourceHeight, Math.ceil(params.rangeY?.y1 ?? params.sourceHeight));
    const totalW = Math.max(1, params.sourceWidth);
    const totalSpanH = Math.max(1, yEnd - yStart);

    // Overlapping square-ish vertical bands matching training tile contract
    const bandH = totalSpanH <= totalW * 1.15 ? totalSpanH : totalW;
    const stepH = Math.max(32, Math.round(bandH * 0.75));
    const inputName = session.inputNames[0] || 'image';
    const outputName = session.outputNames[0] || 'logits';

    const tileCanvas = document.createElement('canvas');
    tileCanvas.width = inputSize;
    tileCanvas.height = inputSize;
    const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
    if (!tileCtx) {
      throw new Error('Не удалось инициализировать 2D-контекст для сегментации.');
    }

    const allRegions: VisualRegionDetection[] = [];
    let tilesProcessed = 0;

    for (let cursor = yStart; cursor < yEnd; ) {
      if (params.signal?.aborted) break;
      const sy1 = Math.min(yEnd, cursor + bandH);
      const sy0 = Math.max(yStart, sy1 - bandH);
      const sh = Math.max(1, sy1 - sy0);

      // Fit without distortion (same letterbox contract as training)
      const scale = Math.min(inputSize / totalW, inputSize / sh);
      const nw = Math.max(1, Math.round(totalW * scale));
      const nh = Math.max(1, Math.round(sh * scale));
      const padX = Math.floor((inputSize - nw) / 2);
      const padY = Math.floor((inputSize - nh) / 2);

      tileCtx.fillStyle = '#808080';
      tileCtx.fillRect(0, 0, inputSize, inputSize);
      params.drawRegionTo(0, sy0, totalW, sh, tileCtx, padX, padY, nw, nh);

      const imgData = tileCtx.getImageData(0, 0, inputSize, inputSize).data;
      const chw = new Float32Array(3 * inputSize * inputSize);
      const planeSize = inputSize * inputSize;
      for (let i = 0; i < planeSize; i++) {
        chw[i] = imgData[i * 4] / 255;
        chw[planeSize + i] = imgData[i * 4 + 1] / 255;
        chw[planeSize * 2 + i] = imgData[i * 4 + 2] / 255;
      }

      const inputTensor = new ort.Tensor('float32', chw, [1, 3, inputSize, inputSize]);
      const outputs = await session.run({ [inputName]: inputTensor });
      const logitsTensor = outputs[outputName];
      if (!logitsTensor || logitsTensor.dims.length !== 4) {
        throw new Error('Формат выхода ONNX-модели не соответствует MangaSegNet-v1 ([B, C, H, W]).');
      }
      const numClasses = Math.min(logitsTensor.dims[1], VISUAL_SEG_CLASSES.length);
      const outH = logitsTensor.dims[2];
      const outW = logitsTensor.dims[3];
      const data = logitsTensor.data;
      const hw = outH * outW;

      // Crop out letterbox padding in output space
      const cropX0 = Math.floor((padX / inputSize) * outW);
      const cropY0 = Math.floor((padY / inputSize) * outH);
      const cropW = Math.max(1, Math.round((nw / inputSize) * outW));
      const cropH = Math.max(1, Math.round((nh / inputSize) * outH));

      const classMap = new Uint8Array(cropW * cropH);
      const scoreMap = new Float32Array(cropW * cropH);

      for (let y = 0; y < cropH; y++) {
        const oy = Math.min(outH - 1, cropY0 + y);
        for (let x = 0; x < cropW; x++) {
          const ox = Math.min(outW - 1, cropX0 + x);
          const pIdx = oy * outW + ox;
          let maxVal = -Infinity;
          let bestCls = 0;
          for (let c = 0; c < numClasses; c++) {
            const v = data[c * hw + pIdx];
            if (v > maxVal) {
              maxVal = v;
              bestCls = c;
            }
          }
          // Softmax probability for winning class
          let expSum = 0;
          for (let c = 0; c < numClasses; c++) {
            expSum += Math.exp(data[c * hw + pIdx] - maxVal);
          }
          const prob = expSum > 0 ? 1 / expSum : 0;
          const outIdx = y * cropW + x;
          if (bestCls > 0 && prob >= minConfidence) {
            classMap[outIdx] = bestCls;
            scoreMap[outIdx] = prob;
          }
        }
      }

      const scaleX = totalW / cropW;
      const scaleY = sh / cropH;
      const tileRegions = extractConnectedRegions(
        classMap,
        scoreMap,
        cropW,
        cropH,
        sy0,
        scaleX,
        scaleY,
        Math.max(6, Math.round((cropW * cropH) * 0.0005))
      );
      allRegions.push(...tileRegions);
      tilesProcessed++;
      if (sy1 >= yEnd) break;
      cursor += stepH;
    }

    const regions = mergeNearbyRegions(allRegions);
    const counts: Partial<Record<VisualSegClassName, number>> = {};
    for (const r of regions) {
      counts[r.kind] = (counts[r.kind] || 0) + 1;
    }
    return {
      ok: true,
      elapsedMs: Math.round(performance.now() - started),
      tilesProcessed,
      regions,
      counts,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Ошибка выполнения локальной ONNX-модели.',
      elapsedMs: Math.round(performance.now() - started),
      tilesProcessed: 0,
      regions: [],
      counts: {},
    };
  }
}
