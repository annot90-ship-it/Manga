import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownToLine,
  AudioLines,
  BookOpen,
  Camera,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Crop,
  Film,
  Library,
  Maximize2,
  Mic,
  Minimize2,
  Pause,
  Play,
  ScanText,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AppSettings,
  BubbleOverlay,
  ComicPage,
  ComicSeries,
  OcrGroupedBlock,
  OcrLanguage,
  OcrLineBox,
  OcrRunResult,
  SavedMediaItem,
  VoiceMode,
} from '../types/manga';
import {
  drawTileSetRegion,
  renderPageToTiles,
  type CanvasTileSet,
} from '../utils/canvasCompositor';
import { LiveSessionRecorder } from '../utils/liveSessionRecorder';
import {
  exportNarratedAudioWav,
  exportNarratedVideoWebm,
} from '../utils/mediaExporter';
import {
  findQuietGutterY,
  runComicOcr,
  warmUpOcrWorker,
} from '../utils/ocrEngine';
import {
  prefetchBlockWav,
  speakBlocks,
  speakSingleBlockAwaitable,
  stopAllSpeech,
  warmUpAllVoices,
  type TtsProgressInfo,
} from '../utils/ttsEngine';
import type { SpeakerGender } from '../utils/voiceAi';
import type { VoiceProfilesMap } from '../utils/voiceProfiles';

interface ReaderWorkspaceProps {
  leftSidebarSlot: HTMLDivElement | null;
  sidebarSlot: HTMLDivElement | null;
  seriesList: ComicSeries[];
  selectedSeriesId: string;
  onSelectSeries: (id: string) => void;
  onDeleteSeries: (id: string) => void;
  pageIndex: number;
  onChangePage: (idx: number) => void;
  progressMap: Record<string, number>;
  onUpdatePageBubbles: (
    seriesId: string,
    pageId: string,
    bubbles: BubbleOverlay[]
  ) => void;
  onTriggerUpload: () => void;
  onOpenLibraryModal: () => void;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  voiceProfiles: VoiceProfilesMap;
  onSaveMediaItem: (item: SavedMediaItem) => Promise<void>;
}

const SCROLL_SPEED_PX_PER_SEC: Record<'slow' | 'medium' | 'fast', number> = {
  slow: 32,
  medium: 64,
  fast: 112,
};

interface CropSelection {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

const SHORT_ROLE_LABELS: Record<SpeakerGender, string> = {
  female: 'Ж',
  male: 'М',
  neutral: 'Расск.',
};

const ROLE_ORDER: SpeakerGender[] = ['female', 'male', 'neutral'];

function makeBlockKey(pageId: string, block: OcrGroupedBlock): string {
  const yBucket = block.bbox ? Math.round(block.bbox.y0 / 48) : block.id;
  const cleanSnippet = block.text.trim().toLowerCase().slice(0, 36);
  return `${pageId}::${yBucket}::${cleanSnippet}`;
}

function formatDurationClock(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function estimateBlockDuration(text: string, rate: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const sec = Math.max(2, Math.round((words / 2.3 + 1.1) / Math.max(0.6, rate)));
  return formatDurationClock(sec);
}

function boxesOverlapVertical(
  a: { x0: number; y0: number; x1: number; y1: number },
  b: { x0: number; y0: number; x1: number; y1: number }
): boolean {
  const interX = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const interY = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  if (interX <= 0 || interY <= 0) return false;
  const areaA = Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0));
  const areaB = Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
  const inter = interX * interY;
  return inter / Math.min(areaA, areaB) > 0.45;
}

const VoiceAvatarBadge: React.FC<{ mode: VoiceMode }> = ({ mode }) => {
  const accent =
    mode === 'female' ? '#EC4899' : mode === 'male' ? '#3B82F6' : '#F59E0B';
  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#243044] bg-[#1E293B]">
      <svg viewBox="0 0 36 36" className="h-8 w-8" aria-hidden="true">
        <circle cx="18" cy="18" r="17" fill="#0F172A" />
        <path
          d="M9 32c1.5-5.2 4.8-7.5 9-7.5s7.5 2.3 9 7.5"
          fill={accent}
          fillOpacity="0.85"
        />
        <circle cx="18" cy="14" r="6" fill="#FDE6D8" />
        {mode === 'female' ? (
          <path
            d="M11 15c0-4.5 3.1-7.5 7-7.5s7 3 7 7.5c0 2.5-.5 4.2-1.2 5.4-.5-3.2-2.2-5-5.8-5s-5.3 1.8-5.8 5C11.5 19.2 11 17.5 11 15z"
            fill="#472836"
          />
        ) : mode === 'male' ? (
          <path
            d="M12 13c0-3.8 2.7-6 6-6s6 2.2 6 6c-1.5-1.2-3.5-1.8-6-1.8S13.5 11.8 12 13z"
            fill="#271D1A"
          />
        ) : (
          <path
            d="M12 13.5c0-3.8 2.7-6.2 6-6.2s6 2.4 6 6.2c-1.8-1-3.8-1.5-6-1.5s-4.2.5-6 1.5z"
            fill="#475569"
          />
        )}
        <circle cx="15.8" cy="14.5" r="0.8" fill="#1E293B" />
        <circle cx="20.2" cy="14.5" r="0.8" fill="#1E293B" />
      </svg>
    </div>
  );
};

const TileCanvasView: React.FC<{
  tile: HTMLCanvasElement;
  displayWidth: number;
  displayHeight: number;
}> = ({ tile, displayWidth, displayHeight }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.width !== tile.width) el.width = tile.width;
    if (el.height !== tile.height) el.height = tile.height;
    const ctx = el.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.drawImage(tile, 0, 0);
    }
  }, [tile]);

  return (
    <canvas
      ref={ref}
      style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
      className="block shrink-0 max-w-none"
    />
  );
};

export const ReaderWorkspace: React.FC<ReaderWorkspaceProps> = ({
  leftSidebarSlot,
  sidebarSlot,
  seriesList,
  selectedSeriesId,
  onSelectSeries,
  pageIndex,
  onChangePage,
  onTriggerUpload,
  onOpenLibraryModal,
  settings,
  onUpdateSettings,
  voiceProfiles,
  onSaveMediaItem,
}) => {
  const activeSeries =
    seriesList.find((s) => s.id === selectedSeriesId) || seriesList[0] || null;
  const safePageIdx = activeSeries
    ? Math.min(pageIndex, Math.max(0, activeSeries.pages.length - 1))
    : 0;
  const activePage = activeSeries?.pages[safePageIdx] ?? null;

  const [ocrLang, setOcrLang] = useState<OcrLanguage>(
    activeSeries?.defaultLang ?? settings.defaultOcrLang
  );
  const [direction, setDirection] = useState(
    activeSeries?.direction ?? settings.defaultDirection
  );
  const [contrastPreview, setContrastPreview] = useState(settings.contrastMode);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>(settings.voiceMode);

  // Zoom, pan & magnifier state
  const [zoomMode, setZoomMode] = useState<'fit' | 'zoom'>('fit');
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [viewportWidth, setViewportWidth] = useState<number>(760);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({
    w: 720,
    h: 1200,
  });
  const [magnifierActive, setMagnifierActive] = useState(false);
  const [magnifierPos, setMagnifierPos] = useState<{
    viewX: number;
    viewY: number;
    normX: number;
    normY: number;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const panDragRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  // Reading & Playback State — strictly OFF on initial launch (no auto-start!)
  const [liveReadingActive, setLiveReadingActive] = useState(false);
  const [isPreparingReading, setIsPreparingReading] = useState(false);
  const [readMemoryCount, setReadMemoryCount] = useState(0);
  const [autoScrollActive, setAutoScrollActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isRecordingSession, setIsRecordingSession] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);

  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanStatus, setScanStatus] = useState('Готово к распознаванию');
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [synthesizingBlockId, setSynthesizingBlockId] = useState<number | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<TtsProgressInfo | null>(null);
  const [exportProgress, setExportProgress] = useState<{
    label: string;
    pct: number;
  } | null>(null);

  const [ocrResult, setOcrResult] = useState<OcrRunResult | null>(null);
  const ocrResultRef = useRef<OcrRunResult | null>(null);
  ocrResultRef.current = ocrResult;
  const [speakingBlockId, setSpeakingBlockId] = useState<number | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  // Snipping crop on page canvas
  const [snippingActive, setSnippingActive] = useState(false);
  const [cropRect, setCropRect] = useState<CropSelection | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const tileSetRef = useRef<CanvasTileSet | null>(null);
  const [renderedTiles, setRenderedTiles] = useState<HTMLCanvasElement[]>([]);
  const magnifierCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const queueItemRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  // Mutable refs for async loops
  const activeSeriesRef = useRef(activeSeries);
  activeSeriesRef.current = activeSeries;
  const activePageRef = useRef(activePage);
  activePageRef.current = activePage;
  const safePageIdxRef = useRef(safePageIdx);
  safePageIdxRef.current = safePageIdx;
  const ocrLangRef = useRef(ocrLang);
  ocrLangRef.current = ocrLang;
  const directionRef = useRef(direction);
  directionRef.current = direction;
  const contrastRef = useRef(contrastPreview);
  contrastRef.current = contrastPreview;
  const voiceModeRef = useRef(voiceMode);
  voiceModeRef.current = voiceMode;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const voiceProfilesRef = useRef(voiceProfiles);
  voiceProfilesRef.current = voiceProfiles;

  const liveReadingRef = useRef(liveReadingActive);
  liveReadingRef.current = liveReadingActive;
  const autoScrollRef = useRef(autoScrollActive);
  autoScrollRef.current = autoScrollActive;
  const isSpeakingNowRef = useRef(false);
  const activeLiveBlockRef = useRef<OcrGroupedBlock | null>(null);
  const pageTurnCooldownRef = useRef<number>(0);
  const fullPageOcrRef = useRef<{
    pageId: string;
    cacheKey: string;
    result: OcrRunResult;
  } | null>(null);

  const ocrCacheRef = useRef<Map<string, OcrRunResult>>(new Map());
  const scannedBandsRef = useRef<Map<string, { y0: number; y1: number }[]>>(new Map());
  const ocrCacheOrderRef = useRef<Map<string, true>>(new Map());
  const touchOcrCacheKey = (key: string) => {
    const order = ocrCacheOrderRef.current;
    order.delete(key);
    order.set(key, true);
    while (order.size > 6) {
      const oldest = order.keys().next().value;
      if (oldest === undefined) break;
      order.delete(oldest);
      ocrCacheRef.current.delete(oldest);
      scannedBandsRef.current.delete(oldest);
    }
  };
  const bandInFlightRef = useRef<Map<string, Promise<OcrGroupedBlock[]>>>(new Map());
  const readBlockKeysRef = useRef<Set<string>>(new Set());
  const pageVersionsRef = useRef<Map<string, ComicPage>>(new Map());
  const liveLoopSessionRef = useRef(0);
  const liveLoopActiveIdRef = useRef(0);
  const liveWakeupRef = useRef<(() => void) | null>(null);
  const liveRecorderRef = useRef<LiveSessionRecorder | null>(null);

  useEffect(() => {
    const currentPages = new Map<string, ComicPage>();
    for (const series of seriesList) {
      for (const page of series.pages) currentPages.set(page.id, page);
    }

    const invalidatedPageIds: string[] = [];
    for (const [pageId, previousPage] of pageVersionsRef.current) {
      if (currentPages.get(pageId) !== previousPage) invalidatedPageIds.push(pageId);
    }

    for (const pageId of invalidatedPageIds) {
      const cachePrefix = `${pageId}:`;
      for (const key of ocrCacheRef.current.keys()) {
        if (key.startsWith(cachePrefix)) ocrCacheRef.current.delete(key);
      }
      for (const key of scannedBandsRef.current.keys()) {
        if (key.startsWith(cachePrefix)) scannedBandsRef.current.delete(key);
      }
      for (const key of ocrCacheOrderRef.current.keys()) {
        if (key.startsWith(cachePrefix)) ocrCacheOrderRef.current.delete(key);
      }
      for (const key of bandInFlightRef.current.keys()) {
        if (key.startsWith(cachePrefix)) bandInFlightRef.current.delete(key);
      }
      for (const key of readBlockKeysRef.current) {
        if (key.startsWith(`${pageId}::`)) readBlockKeysRef.current.delete(key);
      }
    }

    pageVersionsRef.current = currentPages;
    if (invalidatedPageIds.length > 0) {
      setReadMemoryCount(readBlockKeysRef.current.size);
    }
  }, [seriesList]);

  // Changing series resets playback/OCR state — NEVER starts automatically
  useEffect(() => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    liveLoopSessionRef.current += 1;
    setLiveReadingActive(false);
    liveReadingRef.current = false;
    setIsPreparingReading(false);
    liveWakeupRef.current?.();
    setAutoScrollActive(false);
    autoScrollRef.current = false;
    stopAllSpeech();
    activeLiveBlockRef.current = null;
    isSpeakingNowRef.current = false;
    fullPageOcrRef.current = null;
    ocrCacheRef.current.clear();
    scannedBandsRef.current.clear();
    ocrCacheOrderRef.current.clear();
    bandInFlightRef.current.clear();
    readBlockKeysRef.current.clear();
    pageVersionsRef.current.clear();
    setReadMemoryCount(0);
    setOcrResult(null);
    setSpeakingBlockId(null);
    setSelectedBlockId(null);
    setSynthesizingBlockId(null);
    setDownloadProgress(null);
    setIsScanning(false);
    setScanProgress(0);
    setScanStatus('Готово к распознаванию');
  }, [activeSeries?.id, activeSeries?.pages.length]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 120) {
        setViewportWidth(el.clientWidth);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activePage?.id]);

  useEffect(() => {
    if (!activeSeries) return;
    setOcrLang(activeSeries.defaultLang);
    setDirection(activeSeries.direction);
  }, [activeSeries?.id, activeSeries?.defaultLang, activeSeries?.direction]);

  useEffect(() => {
    setContrastPreview(settings.contrastMode);
    setVoiceMode(settings.voiceMode);
  }, [settings.contrastMode, settings.voiceMode]);

  useEffect(() => {
    return () => {
      liveReadingRef.current = false;
      autoScrollRef.current = false;
      scanAbortRef.current?.abort();
      liveWakeupRef.current?.();
      stopAllSpeech();
      exportAbortRef.current?.abort();
      liveRecorderRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  const handleToggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'Не удалось включить полноэкранный режим.');
    }
  };

  useEffect(() => {
    if (!isRecordingSession) {
      setRecordingSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setRecordingSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRecordingSession]);

  // Paint page tiles when page changes — never auto-starts OCR or TTS
  useEffect(() => {
    if (!activePage) return;
    let cancelled = false;
    stopAllSpeech();
    setSpeakingBlockId(null);
    setSelectedBlockId(null);
    activeLiveBlockRef.current = null;
    isSpeakingNowRef.current = false;
    setSynthesizingBlockId(null);
    setDownloadProgress(null);
    setTtsError(null);
    setRenderError(null);

    const cacheKey = `${activePage.id}:${ocrLang}:${contrastPreview}`;
    const cached = ocrCacheRef.current.get(cacheKey) || null;
    if (cached) touchOcrCacheKey(cacheKey);
    setOcrResult(cached);
    setScanStatus(
      liveReadingRef.current ? 'Чтение активной страницы...' : 'Готово к распознаванию'
    );

    async function paint() {
      if (!activePage) return;
      try {
        const tileSet = await renderPageToTiles(activePage, ocrLang, contrastPreview);
        if (cancelled) return;
        tileSetRef.current = tileSet;
        setRenderedTiles(tileSet.tiles);
        setCanvasDims({ w: tileSet.width, h: tileSet.totalHeight });

        // Webtoon strips default to 100% zoom width for crisp reading
        const isTallStrip =
          !activePage.bubbles &&
          tileSet.totalHeight / Math.max(1, tileSet.width) > 1.45;
        if (isTallStrip) {
          setZoomMode('zoom');
          setZoomPercent((prev) => (prev < 100 ? 100 : prev));
        }

        if (viewportRef.current) {
          viewportRef.current.scrollTop = 0;
          viewportRef.current.scrollLeft = 0;
        }
        pageTurnCooldownRef.current = performance.now() + 350;
        liveWakeupRef.current?.();
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : 'Ошибка рендера страницы'
          );
        }
      }
    }

    void paint();
    return () => {
      cancelled = true;
    };
  }, [activePage?.id, activePage?.imageSrc, activePage?.bubbles, ocrLang, contrastPreview]);

  // Magnifier lens drawing
  useEffect(() => {
    if (!magnifierActive || !magnifierPos || !tileSetRef.current) return;
    const magCanvas = magnifierCanvasRef.current;
    const tileSet = tileSetRef.current;
    if (!magCanvas || tileSet.tiles.length === 0) return;
    const mCtx = magCanvas.getContext('2d');
    if (!mCtx) return;

    const lensSize = magCanvas.width;
    const zoomFactor = 2.8;
    const sampleW = Math.max(40, Math.round(lensSize / zoomFactor));
    const sampleH = Math.max(40, Math.round(lensSize / zoomFactor));
    const cx = magnifierPos.normX * tileSet.width;
    const cy = magnifierPos.normY * tileSet.totalHeight;
    const sx = Math.max(0, Math.min(tileSet.width - sampleW, cx - sampleW / 2));
    const sy = Math.max(0, Math.min(tileSet.totalHeight - sampleH, cy - sampleH / 2));

    mCtx.clearRect(0, 0, lensSize, lensSize);
    mCtx.fillStyle = '#080C12';
    mCtx.fillRect(0, 0, lensSize, lensSize);
    drawTileSetRegion(tileSet, sx, sy, sampleW, sampleH, mCtx, 0, 0, lensSize, lensSize);

    mCtx.strokeStyle = 'rgba(37, 99, 235, 0.7)';
    mCtx.lineWidth = 1;
    mCtx.beginPath();
    mCtx.moveTo(lensSize / 2 - 8, lensSize / 2);
    mCtx.lineTo(lensSize / 2 + 8, lensSize / 2);
    mCtx.moveTo(lensSize / 2, lensSize / 2 - 8);
    mCtx.lineTo(lensSize / 2, lensSize / 2 + 8);
    mCtx.stroke();
  }, [magnifierActive, magnifierPos]);

  const getVisibleCanvasYRange = useCallback((): { visY0: number; visY1: number } => {
    const vp = viewportRef.current;
    const wrapEl = canvasWrapperRef.current;
    const tileSet = tileSetRef.current;
    if (!vp || !wrapEl || !tileSet || wrapEl.clientHeight <= 0) {
      return { visY0: 0, visY1: tileSet?.totalHeight || 1600 };
    }
    const vpRect = vp.getBoundingClientRect();
    const wrapRect = wrapEl.getBoundingClientRect();
    const scaleY = tileSet.totalHeight / Math.max(1, wrapRect.height);

    const visTopInPx = Math.max(0, vpRect.top - wrapRect.top);
    const visBotInPx = Math.max(visTopInPx + 40, vpRect.bottom - wrapRect.top);
    return {
      visY0: Math.max(0, visTopInPx * scaleY),
      visY1: Math.min(tileSet.totalHeight, visBotInPx * scaleY),
    };
  }, []);

  const getMiddleReadingWindow = useCallback(() => {
    const tileSet = tileSetRef.current;
    const vp = viewportRef.current;
    const { visY0, visY1 } = getVisibleCanvasYRange();
    const visH = Math.max(140, visY1 - visY0);
    const totalH = tileSet?.totalHeight || visY1;
    const scrollTop = vp?.scrollTop ?? 0;
    const clientHeight = vp?.clientHeight ?? 600;
    const scrollHeight = vp?.scrollHeight ?? totalH;

    const atTop = scrollTop <= 40;
    const atBottom =
      scrollHeight > clientHeight + 20 && scrollTop + clientHeight >= scrollHeight - 28;

    // Initial top reads upper/middle part; while scrolling, triggers strictly inside the middle band (14%..68%)
    const triggerY0 = atTop ? visY0 : visY0 + visH * 0.14;
    const triggerY1 = atBottom ? visY1 : visY0 + visH * 0.68;

    return { visY0, visY1, triggerY0, triggerY1, atTop, atBottom };
  }, [getVisibleCanvasYRange]);

  const resetReadMemoryFromViewport = useCallback(
    (pageId: string) => {
      const blocks = ocrResultRef.current?.groupedBlocks ?? [];
      if (blocks.length === 0) return;
      const { triggerY0, atTop } = getMiddleReadingWindow();
      const cutoffY = atTop ? 0 : Math.max(0, triggerY0 - 60);

      for (const b of blocks) {
        if (!b.bbox || b.bbox.y1 >= cutoffY) {
          readBlockKeysRef.current.delete(makeBlockKey(pageId, b));
        }
      }
      setReadMemoryCount(readBlockKeysRef.current.size);
    },
    [getMiddleReadingWindow]
  );

  const ensureOcrForRange = useCallback(
    async (
      tileSet: CanvasTileSet,
      page: ComicPage,
      rangeY0: number,
      rangeY1: number,
      opts?: { background?: boolean; signal?: AbortSignal }
    ): Promise<OcrGroupedBlock[]> => {
      const lang = ocrLangRef.current;
      const dir = directionRef.current;
      const cacheKey = `${page.id}:${lang}:${contrastRef.current}`;
      const background = Boolean(opts?.background);
      const signal = opts?.signal;

      const lockKey = `${cacheKey}:band`;
      const pending = bandInFlightRef.current.get(lockKey);
      if (pending) {
        await pending;
      }

      const runBandScan = async (): Promise<OcrGroupedBlock[]> => {
        let bands = scannedBandsRef.current.get(cacheKey);
        if (!bands) {
          bands = [];
          scannedBandsRef.current.set(cacheKey, bands);
        }
        touchOcrCacheKey(cacheKey);

        const wantStart = Math.max(0, Math.floor(rangeY0));
        const wantEnd = Math.min(tileSet.totalHeight, Math.ceil(rangeY1));

        const missingIntervals: { y0: number; y1: number }[] = [];
        let cursor = wantStart;
        const sortedCovered = [...bands].sort((a, b) => a.y0 - b.y0);
        for (const cov of sortedCovered) {
          if (cov.y1 <= cursor) continue;
          if (cov.y0 > cursor + 24) {
            missingIntervals.push({ y0: cursor, y1: Math.min(cov.y0, wantEnd) });
          }
          cursor = Math.max(cursor, cov.y1);
          if (cursor >= wantEnd) break;
        }
        if (cursor < wantEnd - 24) {
          missingIntervals.push({ y0: cursor, y1: wantEnd });
        }

        let mergedResult = ocrCacheRef.current.get(cacheKey) || {
          lines: [] as OcrLineBox[],
          groupedBlocks: [] as OcrGroupedBlock[],
          elapsedMs: 0,
          warnings: [],
          modeUsed: settingsRef.current.pipelineMode,
        };

        if (missingIntervals.length === 0) {
          return mergedResult.groupedBlocks;
        }

        for (const missing of missingIntervals) {
          if (activePageRef.current !== page || signal?.aborted) break;
          let segCursor = missing.y0;
          while (segCursor < missing.y1 - 24) {
            if (activePageRef.current !== page || signal?.aborted) break;

            const safeTop =
              segCursor <= 40
                ? 0
                : findQuietGutterY(tileSet, Math.max(0, segCursor - 140), 110);
            const rawBot = Math.min(missing.y1, segCursor + 1700);
            const safeBot =
              rawBot >= missing.y1 - 40
                ? missing.y1
                : Math.min(missing.y1, findQuietGutterY(tileSet, rawBot, 130));
            const y0 = Math.min(missing.y1, Math.max(missing.y0, safeTop));
            const y1 = Math.min(missing.y1, Math.max(y0 + 380, safeBot));

            if (!background) {
              setIsScanning(true);
              setScanProgress(0.25);
              setScanStatus('Захват текста с экрана...');
            }

            const stripRes = await runComicOcr({
              canvas: tileSet,
              page,
              lang,
              direction: dir,
              mode: settingsRef.current.pipelineMode,
              regionY: { y0, y1 },
              signal,
              onProgress: (st, pct) => {
                if (!background) {
                  setScanStatus(st);
                  setScanProgress(pct);
                }
              },
            });

            if (signal?.aborted) break;

            bands.push({ y0, y1 });
            const pct = Math.min(0.96, y1 / Math.max(1, tileSet.totalHeight));
            setScanProgress(pct);
            if (!background) {
              setScanStatus(`Сканирование страницы: ${Math.round(pct * 100)}%`);
            }

            const nextBlocks = [...mergedResult.groupedBlocks];
            for (const cand of stripRes.groupedBlocks) {
              const dupIdx = nextBlocks.findIndex((existing) => {
                if (
                  existing.bbox &&
                  cand.bbox &&
                  boxesOverlapVertical(existing.bbox, cand.bbox)
                ) {
                  return true;
                }
                const yClose =
                  existing.bbox &&
                  cand.bbox &&
                  Math.abs(existing.bbox.y0 - cand.bbox.y0) < 34;
                return Boolean(
                  yClose && existing.text.toLowerCase() === cand.text.toLowerCase()
                );
              });
              if (dupIdx === -1) {
                nextBlocks.push(cand);
              } else {
                const existing = nextBlocks[dupIdx];
                const candFuller =
                  cand.text.length > existing.text.length + 2 && cand.confidence >= 55;
                if (candFuller) {
                  nextBlocks[dupIdx] = {
                    ...cand,
                    gender:
                      existing.gender !== 'neutral' && cand.gender === 'neutral'
                        ? existing.gender
                        : cand.gender,
                  };
                }
              }
            }

            nextBlocks.sort((a, b) => {
              const ay = a.bbox?.y0 ?? 0;
              const by = b.bbox?.y0 ?? 0;
              if (Math.abs(ay - by) > 28) return ay - by;
              return (a.bbox?.x0 ?? 0) - (b.bbox?.x0 ?? 0);
            });

            const reindexedBlocks = nextBlocks.map((b, idx) => ({
              ...b,
              id: idx + 1,
            }));

            const nextLines = [...mergedResult.lines];
            for (const ln of stripRes.lines) {
              const matchedBlk = reindexedBlocks.find(
                (blk) => blk.bbox && boxesOverlapVertical(blk.bbox, ln.bbox)
              );
              const dupLine = nextLines.some((el) =>
                boxesOverlapVertical(el.bbox, ln.bbox)
              );
              if (!dupLine) {
                nextLines.push({
                  ...ln,
                  bubbleGroup: matchedBlk?.id ?? ln.bubbleGroup,
                });
              }
            }

            mergedResult = {
              ...mergedResult,
              lines: nextLines,
              groupedBlocks: reindexedBlocks,
              warnings: [...mergedResult.warnings, ...stripRes.warnings],
              elapsedMs: mergedResult.elapsedMs + stripRes.elapsedMs,
            };
            touchOcrCacheKey(cacheKey);
            ocrCacheRef.current.set(cacheKey, mergedResult);
            if (activePageRef.current === page) {
              ocrResultRef.current = mergedResult;
              setOcrResult(mergedResult);
              if (liveReadingRef.current) {
                liveWakeupRef.current?.();
              }
            }

            if (y1 >= tileSet.totalHeight || y1 <= segCursor) break;
            segCursor = y1;
          }
        }

        if (
          wantStart <= 24 &&
          wantEnd >= tileSet.totalHeight - 24 &&
          !signal?.aborted &&
          activePageRef.current === page
        ) {
          const fullKey = `${page.id}:${lang}:${contrastRef.current}:${settingsRef.current.pipelineMode}`;
          fullPageOcrRef.current = {
            pageId: page.id,
            cacheKey: fullKey,
            result: mergedResult,
          };
          setScanProgress(1);
        }

        if (
          mergedResult.groupedBlocks.length === 0 &&
          mergedResult.warnings.length > 0 &&
          activePageRef.current === page
        ) {
          setTtsError(mergedResult.warnings[0]);
        }

        return mergedResult.groupedBlocks;
      };

      const task = runBandScan().finally(() => {
        if (!background) setIsScanning(false);
        bandInFlightRef.current.delete(lockKey);
      });
      bandInFlightRef.current.set(lockKey, task);
      return task;
    },
    []
  );

  const pickNextVisibleUnreadBlock = useCallback(
    (
      blocks: OcrGroupedBlock[],
      pageId: string,
      triggerY0: number,
      triggerY1: number
    ): {
      current: OcrGroupedBlock | null;
      upcoming: OcrGroupedBlock[];
    } => {
      const inMiddleZone = blocks.filter((b) => {
        const key = makeBlockKey(pageId, b);
        if (readBlockKeysRef.current.has(key)) return false;
        if (!b.bbox) return true;
        const bHeight = Math.max(1, b.bbox.y1 - b.bbox.y0);
        const centerY = (b.bbox.y0 + b.bbox.y1) / 2;
        if (centerY >= triggerY0 && centerY <= triggerY1) return true;
        const overlap = Math.min(b.bbox.y1, triggerY1) - Math.max(b.bbox.y0, triggerY0);
        return overlap >= Math.min(28, bHeight * 0.45);
      });

      const nextBlock = inMiddleZone[0] ?? null;
      const upcoming = nextBlock
        ? blocks
            .filter(
              (block) =>
                block.id > nextBlock.id && !readBlockKeysRef.current.has(makeBlockKey(pageId, block))
            )
            .slice(0, 2)
        : [];

      return { current: nextBlock, upcoming };
    },
    []
  );

  // Scroll active speaking block into view inside Озвучивание queue
  useEffect(() => {
    if (speakingBlockId === null) return;
    const row = queueItemRefs.current.get(speakingBlockId);
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [speakingBlockId]);

  const kickLiveReadingLoop = useCallback(() => {
    if (
      liveLoopActiveIdRef.current !== 0 &&
      liveLoopActiveIdRef.current === liveLoopSessionRef.current
    ) {
      liveWakeupRef.current?.();
      return;
    }

    const sessionId = ++liveLoopSessionRef.current;
    liveLoopActiveIdRef.current = sessionId;

    const runLoop = async () => {
      try {
        while (liveReadingRef.current && liveLoopSessionRef.current === sessionId) {
          if (settingsRef.current.readingMode === 'read_only') {
            setLiveReadingActive(false);
            liveReadingRef.current = false;
            break;
          }

          const tileSet = tileSetRef.current;
          const page = activePageRef.current;
          if (!tileSet || !page) {
            await new Promise<void>((resolve) => {
              liveWakeupRef.current = resolve;
              window.setTimeout(resolve, 140);
            });
            liveWakeupRef.current = null;
            continue;
          }

          // Pure pre-scanned playback: NEVER trigger OCR on scroll; read directly from scanned queue!
          const blocks = ocrResultRef.current?.groupedBlocks ?? [];
          const middleWin = getMiddleReadingWindow();
          const { current: nextBlock, upcoming } = pickNextVisibleUnreadBlock(
            blocks,
            page.id,
            middleWin.triggerY0,
            middleWin.triggerY1
          );

          if (!nextBlock) {
            const fullDone = fullPageOcrRef.current?.pageId === page.id;
            setScanStatus(
              !fullDone
                ? 'Подготовка очереди реплик (полное сканирование)...'
                : blocks.length === 0
                  ? 'Текст на странице не найден'
                  : 'Прокрутите реплику в срединную зону экрана'
            );
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, 220);
              liveWakeupRef.current = () => {
                window.clearTimeout(timer);
                resolve();
              };
            });
            liveWakeupRef.current = null;
            continue;
          }

          for (const up of upcoming) {
            prefetchBlockWav({
              block: up,
              lang: ocrLangRef.current,
              voiceMode: voiceModeRef.current,
              rate: settingsRef.current.speechRate,
              voiceProfiles: voiceProfilesRef.current,
              expressiveMode: settingsRef.current.expressiveMode,
            });
          }

          const blockKey = makeBlockKey(page.id, nextBlock);
          isSpeakingNowRef.current = true;
          activeLiveBlockRef.current = nextBlock;
          setSpeakingBlockId(nextBlock.id);
          setSelectedBlockId(nextBlock.id);
          setTtsError(null);
          setScanStatus(`Озвучиваю #${nextBlock.id}: ${nextBlock.text.slice(0, 32)}...`);

          try {
            const { completed } = await speakSingleBlockAwaitable({
              block: nextBlock,
              lang: ocrLangRef.current,
              voiceMode: voiceModeRef.current,
              rate: settingsRef.current.speechRate,
              voiceProfiles: voiceProfilesRef.current,
              expressiveMode: settingsRef.current.expressiveMode,
              onSynthesizing: (active) => {
                if (liveLoopSessionRef.current === sessionId) {
                  setSynthesizingBlockId(active ? nextBlock.id : null);
                }
              },
              onDownloadProgress: (info) => {
                if (liveLoopSessionRef.current === sessionId) {
                  setDownloadProgress(info);
                }
              },
              onStartSpeaking: () => {
                if (liveLoopSessionRef.current === sessionId) {
                  setSpeakingBlockId(nextBlock.id);
                }
              },
            });

            if (liveLoopSessionRef.current !== sessionId) break;

            isSpeakingNowRef.current = false;
            setSynthesizingBlockId(null);
            setDownloadProgress(null);

            if (!liveReadingRef.current) {
              setSpeakingBlockId(null);
              activeLiveBlockRef.current = null;
              break;
            }

            if (completed) {
              readBlockKeysRef.current.add(blockKey);
              setReadMemoryCount(readBlockKeysRef.current.size);
              setSpeakingBlockId(null);
              activeLiveBlockRef.current = null;

              const targetGender =
                voiceModeRef.current === 'female'
                  ? 'female'
                  : voiceModeRef.current === 'male'
                    ? 'male'
                    : nextBlock.gender;
              const pauseMs = Math.min(
                220,
                voiceProfilesRef.current[targetGender]?.pauseMs ?? 140
              );
              await new Promise<void>((resolve) => {
                const timer = window.setTimeout(resolve, pauseMs);
                liveWakeupRef.current = () => {
                  window.clearTimeout(timer);
                  resolve();
                };
              });
              liveWakeupRef.current = null;
            }
          } catch (err) {
            if (liveLoopSessionRef.current !== sessionId) break;
            isSpeakingNowRef.current = false;
            setSynthesizingBlockId(null);
            setDownloadProgress(null);
            setSpeakingBlockId(null);
            activeLiveBlockRef.current = null;
            setTtsError(
              err instanceof Error ? err.message : 'Ошибка озвучки реплики.'
            );
            setLiveReadingActive(false);
            liveReadingRef.current = false;
            break;
          }
        }
      } finally {
        if (liveLoopActiveIdRef.current === sessionId) {
          liveLoopActiveIdRef.current = 0;
          isSpeakingNowRef.current = false;
          setSynthesizingBlockId(null);
          setDownloadProgress(null);
        }
      }
    };

    void runLoop();
  }, [getMiddleReadingWindow, pickNextVisibleUnreadBlock]);

  const handlePauseReading = () => {
    liveLoopSessionRef.current += 1;
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setLiveReadingActive(false);
    liveReadingRef.current = false;
    setIsPreparingReading(false);
    setIsScanning(false);
    liveWakeupRef.current?.();
    stopAllSpeech();
    setSpeakingBlockId(null);
    activeLiveBlockRef.current = null;
    isSpeakingNowRef.current = false;
    setSynthesizingBlockId(null);
    setDownloadProgress(null);
    setScanStatus('Озвучка остановлена');
  };

  const handleStopReading = () => {
    liveLoopSessionRef.current += 1;
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setLiveReadingActive(false);
    liveReadingRef.current = false;
    setIsPreparingReading(false);
    setIsScanning(false);
    setAutoScrollActive(false);
    autoScrollRef.current = false;
    liveWakeupRef.current?.();
    stopAllSpeech();
    setSpeakingBlockId(null);
    setSelectedBlockId(null);
    activeLiveBlockRef.current = null;
    isSpeakingNowRef.current = false;
    setSynthesizingBlockId(null);
    setDownloadProgress(null);
    readBlockKeysRef.current.clear();
    setReadMemoryCount(0);
    setScanStatus('Озвучка и сканирование остановлены');
  };

  // Manual "Распознать текст (OCR)" — scans the ENTIRE loaded strip top-to-bottom and streams into queue
  const handleRecognizePageOcr = async (forceStartVoice = false) => {
    const tileSet = tileSetRef.current;
    const page = activePage;
    if (!tileSet || !page || isScanning) return;

    scanAbortRef.current?.abort();
    const ctrl = new AbortController();
    scanAbortRef.current = ctrl;

    stopAllSpeech();
    setLiveReadingActive(false);
    liveReadingRef.current = false;
    setSpeakingBlockId(null);
    activeLiveBlockRef.current = null;
    setSynthesizingBlockId(null);
    setTtsError(null);
    setIsScanning(true);
    setScanProgress(0.05);

    try {
      setScanStatus('Полное сканирование страницы (OCR)...');
      await warmUpOcrWorker(ocrLangRef.current);
      if (ctrl.signal.aborted) return;

      const blocks = await ensureOcrForRange(tileSet, page, 0, tileSet.totalHeight, {
        background: false,
        signal: ctrl.signal,
      });
      if (activePageRef.current?.id !== page.id || ctrl.signal.aborted) return;

      const cacheKey = `${page.id}:${ocrLangRef.current}:${contrastRef.current}`;
      const finalResult = ocrCacheRef.current.get(cacheKey);
      if (finalResult) {
        ocrResultRef.current = finalResult;
        setOcrResult(finalResult);
      }
      setScanProgress(1);

      if (blocks.length === 0) {
        setScanStatus('Подходящих реплик и текста на странице не найдено.');
        return;
      }

      setScanStatus(`Готово: найдено ${blocks.length} реплик по всей странице`);
      setSelectedBlockId(blocks[0].id);

      const shouldAutoRead =
        forceStartVoice ||
        (settingsRef.current.readingMode === 'read_and_voice' &&
          settingsRef.current.autoReadLines);

      if (shouldAutoRead) {
        await warmUpAllVoices({
          voiceProfiles: voiceProfilesRef.current,
          onProgress: (label, percent) => {
            setScanStatus(label);
            setScanProgress(percent / 100);
          },
        });
        if (activePageRef.current?.id !== page.id || ctrl.signal.aborted) return;
        setLiveReadingActive(true);
        liveReadingRef.current = true;
        kickLiveReadingLoop();
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setScanStatus('Распознавание остановлено');
      } else {
        setTtsError(err instanceof Error ? err.message : 'Не удалось распознать страницу.');
        setScanStatus('Ошибка распознавания');
      }
    } finally {
      if (scanAbortRef.current === ctrl) {
        scanAbortRef.current = null;
      }
      setIsScanning(false);
    }
  };

  // Primary "ИИ разговорника" button: pre-scans full page if needed & plays middle-of-screen lines smoothly on scroll
  const handleStartAiDialogue = async () => {
    if (liveReadingActive) {
      handlePauseReading();
      return;
    }
    if (settings.readingMode === 'read_only') {
      onUpdateSettings({ ...settings, readingMode: 'read_and_voice' });
    }
    if (isPreparingReading) return;
    const tileSet = tileSetRef.current;
    const page = activePage;
    if (!tileSet || !page) return;

    scanAbortRef.current?.abort();
    const ctrl = new AbortController();
    scanAbortRef.current = ctrl;

    setIsPreparingReading(true);
    setLiveReadingActive(true);
    liveReadingRef.current = true;
    resetReadMemoryFromViewport(page.id);
    setTtsError(null);
    setScanProgress(0.1);
    setScanStatus('Запуск голосов Silero и подготовка текста...');

    const fullCacheKey = `${page.id}:${ocrLangRef.current}:${contrastRef.current}:${settingsRef.current.pipelineMode}`;
    const alreadyFullScanned =
      fullPageOcrRef.current?.pageId === page.id &&
      fullPageOcrRef.current.cacheKey === fullCacheKey;

    if (!alreadyFullScanned) {
      setIsScanning(true);
      void warmUpOcrWorker(ocrLangRef.current)
        .then(() => {
          if (ctrl.signal.aborted || activePageRef.current?.id !== page.id) return;
          return ensureOcrForRange(tileSet, page, 0, tileSet.totalHeight, {
            background: true,
            signal: ctrl.signal,
          });
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setIsScanning(false);
        });
    }

    try {
      await warmUpAllVoices({
        voiceProfiles: voiceProfilesRef.current,
        onProgress: (label, percent) => {
          if (!ctrl.signal.aborted) {
            setScanStatus(label);
            setScanProgress(percent / 100);
          }
        },
      });
      if (
        activePageRef.current?.id !== page.id ||
        ctrl.signal.aborted ||
        !liveReadingRef.current
      ) {
        return;
      }
      resetReadMemoryFromViewport(page.id);
      setIsPreparingReading(false);
      kickLiveReadingLoop();
    } catch (err) {
      setLiveReadingActive(false);
      liveReadingRef.current = false;
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setTtsError(err instanceof Error ? err.message : 'Не удалось запустить озвучку.');
      }
    } finally {
      setIsPreparingReading(false);
    }
  };

  // Auto-scroll loop
  useEffect(() => {
    if (!autoScrollActive) return;
    let rafId = 0;
    let lastTs = performance.now();
    let carry = 0;
    let bottomReachedAt: number | null = null;

    const tick = (now: number) => {
      const dt = Math.min(0.08, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const vp = viewportRef.current;
      if (vp && now >= pageTurnCooldownRef.current) {
        const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
        if (vp.scrollTop < maxScroll - 1.5) {
          bottomReachedAt = null;
          const speed = SCROLL_SPEED_PX_PER_SEC.medium;
          carry += speed * dt;
          const px = Math.floor(carry);
          if (px >= 1) {
            vp.scrollTop = Math.min(maxScroll, vp.scrollTop + px);
            carry -= px;
            liveWakeupRef.current?.();
          }
        } else {
          const series = activeSeriesRef.current;
          const idx = safePageIdxRef.current;
          if (series && idx < series.pages.length - 1) {
            if (!isSpeakingNowRef.current) {
              if (bottomReachedAt === null) bottomReachedAt = now;
              else if (now - bottomReachedAt >= 900) {
                bottomReachedAt = null;
                pageTurnCooldownRef.current = now + 700;
                onChangePage(idx + 1);
              }
            } else {
              bottomReachedAt = null;
            }
          } else if (!isSpeakingNowRef.current && maxScroll > 0) {
            setAutoScrollActive(false);
            return;
          }
        }
      }

      if (autoScrollRef.current) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [autoScrollActive, onChangePage]);

  const handleToggleAutoScroll = () => {
    if (!autoScrollActive) {
      if (zoomMode === 'fit') {
        setZoomMode('zoom');
        setZoomPercent(100);
      }
      setAutoScrollActive(true);
    } else {
      setAutoScrollActive(false);
    }
  };

  const handleToggleLiveSessionRecording = async () => {
    if (isRecordingSession && liveRecorderRef.current) {
      const rec = liveRecorderRef.current;
      liveRecorderRef.current = null;
      setIsRecordingSession(false);
      setScanStatus('Сохранение видеозаписи...');

      try {
        const res = await rec.stop();
        const title = `${activeSeries?.title || 'Манга'} · Запись (${res.durationSec} с)`;
        await onSaveMediaItem({
          id: `live-video-${Date.now()}`,
          kind: 'video',
          title,
          createdAt: Date.now(),
          sizeBytes: res.blob.size,
          durationSec: res.durationSec,
          transcriptText: res.transcriptText,
          mimeType: 'video/webm',
          blob: res.blob,
          thumbnailDataUrl: res.thumbnailDataUrl,
        });
        setScanStatus(`Видеозапись (${res.durationSec} с) сохранена в «Сохранённые»`);
      } catch (err) {
        setTtsError(
          err instanceof Error ? err.message : 'Не удалось сохранить видеозапись.'
        );
      }
      return;
    }

    try {
      setTtsError(null);
      const recorder = new LiveSessionRecorder(settingsRef.current.videoQuality, () => {
        const tileSet = tileSetRef.current;
        const vp = viewportRef.current;
        const wrapEl = canvasWrapperRef.current;
        const series = activeSeriesRef.current;
        if (!tileSet) return null;

        let visibleNorm = { x: 0, y: 0, w: 1, h: 1 };
        if (vp && wrapEl && wrapEl.clientWidth > 0 && wrapEl.clientHeight > 0) {
          const vpRect = vp.getBoundingClientRect();
          const wrapRect = wrapEl.getBoundingClientRect();
          const nx = Math.max(0, (vpRect.left - wrapRect.left) / wrapRect.width);
          const ny = Math.max(0, (vpRect.top - wrapRect.top) / wrapRect.height);
          const nw = Math.min(1 - nx, vpRect.width / wrapRect.width);
          const nh = Math.min(1 - ny, vpRect.height / wrapRect.height);
          if (nw > 0.02 && nh > 0.02) {
            visibleNorm = { x: nx, y: ny, w: nw, h: nh };
          }
        }

        const curIdx = safePageIdxRef.current + 1;
        const total = series?.pages.length ?? 1;
        return {
          tileSet,
          visibleNorm,
          pageLabel: `${series?.title || 'Манга'} · Стр. ${curIdx}/${total}`,
          activeBlock: activeLiveBlockRef.current,
          highlightBubble: settingsRef.current.highlightCurrentLine,
          burnSubtitles: settingsRef.current.showSubtitles,
        };
      });

      recorder.start();
      liveRecorderRef.current = recorder;
      setIsRecordingSession(true);
      setScanStatus('Идёт запись экрана и звука чтения');
    } catch (err) {
      setTtsError(
        err instanceof Error ? err.message : 'Не удалось запустить запись экрана.'
      );
    }
  };

  const handleSpeakSingleBlock = (block: OcrGroupedBlock) => {
    if (settings.readingMode === 'read_only') {
      setSelectedBlockId(block.id);
      if (block.bbox && viewportRef.current && canvasWrapperRef.current && tileSetRef.current) {
        const scaleY = canvasWrapperRef.current.clientHeight / Math.max(1, tileSetRef.current.totalHeight);
        viewportRef.current.scrollTo({
          top: Math.max(0, block.bbox.y0 * scaleY - 120),
          behavior: 'smooth',
        });
      }
      return;
    }

    setLiveReadingActive(false);
    liveReadingRef.current = false;
    setTtsError(null);
    setSelectedBlockId(block.id);

    if (block.bbox && viewportRef.current && canvasWrapperRef.current && tileSetRef.current) {
      const scaleY = canvasWrapperRef.current.clientHeight / Math.max(1, tileSetRef.current.totalHeight);
      viewportRef.current.scrollTo({
        top: Math.max(0, block.bbox.y0 * scaleY - 140),
        behavior: 'smooth',
      });
    }

    speakBlocks({
      blocks: [block],
      lang: ocrLang,
      voiceMode,
      rate: settings.speechRate,
      voiceProfiles,
      expressiveMode: settings.expressiveMode,
      onSynthesizing: (id) => setSynthesizingBlockId(id),
      onDownloadProgress: (info) => setDownloadProgress(info),
      onBlockStart: (id) => {
        setSpeakingBlockId(id);
        activeLiveBlockRef.current = block;
      },
      onError: (msg) => setTtsError(msg),
      onFinish: () => {
        setSpeakingBlockId(null);
        activeLiveBlockRef.current = null;
        setSynthesizingBlockId(null);
        setDownloadProgress(null);
      },
    });
  };

  const handleRemoveQueueBlock = (blockId: number) => {
    if (speakingBlockId === blockId || synthesizingBlockId === blockId) {
      stopAllSpeech();
      setSpeakingBlockId(null);
      setSynthesizingBlockId(null);
      activeLiveBlockRef.current = null;
      isSpeakingNowRef.current = false;
    }
    if (selectedBlockId === blockId) {
      setSelectedBlockId(null);
    }

    setOcrResult((prev) => {
      if (!prev) return prev;
      const removed = prev.groupedBlocks.find((block) => block.id === blockId);
      const remaining = prev.groupedBlocks
        .filter((block) => block.id !== blockId)
        .map((block, index) => ({ ...block, id: index + 1 }));
      const lines = prev.lines
        .filter((line) => {
          if (line.bubbleGroup === blockId) return false;
          return !removed?.bbox || !boxesOverlapVertical(removed.bbox, line.bbox);
        })
        .map((line) => {
          const matched = remaining.find(
            (block) => block.bbox && boxesOverlapVertical(block.bbox, line.bbox)
          );
          const shiftedGroup =
            line.bubbleGroup > blockId ? line.bubbleGroup - 1 : line.bubbleGroup;
          return { ...line, bubbleGroup: matched?.id ?? shiftedGroup };
        });

      const nextResult = { ...prev, groupedBlocks: remaining, lines };
      if (activePage) {
        const cacheKey = `${activePage.id}:${ocrLang}:${contrastPreview}`;
        ocrCacheRef.current.set(cacheKey, nextResult);
        if (fullPageOcrRef.current?.pageId === activePage.id) {
          fullPageOcrRef.current = { ...fullPageOcrRef.current, result: nextResult };
        }
      }
      return nextResult;
    });
  };

  const handleClearQueue = () => {
    setLiveReadingActive(false);
    liveReadingRef.current = false;
    stopAllSpeech();
    setSpeakingBlockId(null);
    setSelectedBlockId(null);
    setSynthesizingBlockId(null);
    activeLiveBlockRef.current = null;
    isSpeakingNowRef.current = false;
    readBlockKeysRef.current.clear();
    setReadMemoryCount(0);
    setOcrResult((prev) => (prev ? { ...prev, lines: [], groupedBlocks: [] } : null));
    fullPageOcrRef.current = null;
    if (activePage) {
      const cacheKey = `${activePage.id}:${ocrLang}:${contrastPreview}`;
      ocrCacheRef.current.delete(cacheKey);
      scannedBandsRef.current.delete(cacheKey);
    }
    setScanStatus('Очередь озвучивания очищена');
  };

  const handleOverrideBlockGender = (blockId: number, nextGender: SpeakerGender) => {
    const label =
      nextGender === 'female'
        ? 'Женский голос (вручную)'
        : nextGender === 'male'
          ? 'Мужской голос (вручную)'
          : 'Рассказчик (вручную)';
    setOcrResult((prev) =>
      prev
        ? {
            ...prev,
            groupedBlocks: prev.groupedBlocks.map((b) =>
              b.id === blockId
                ? { ...b, gender: nextGender, genderReason: label }
                : b
            ),
          }
        : prev
    );
  };

  const handleSaveSnapshot = async (subCrop?: {
    x: number;
    y: number;
    w: number;
    h: number;
  }) => {
    const tileSet = tileSetRef.current;
    if (!tileSet || !activeSeries || !activePage) return;

    const sx = subCrop ? Math.max(0, Math.round(subCrop.x * tileSet.width)) : 0;
    const sy = subCrop ? Math.max(0, Math.round(subCrop.y * tileSet.totalHeight)) : 0;
    const sw = subCrop ? Math.max(16, Math.round(subCrop.w * tileSet.width)) : tileSet.width;
    const sh = subCrop ? Math.max(16, Math.round(subCrop.h * tileSet.totalHeight)) : tileSet.totalHeight;

    const outW = Math.min(sw, 1800);
    const outH = Math.min(sh, 10000);
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const oCtx = out.getContext('2d');
    if (oCtx) {
      drawTileSetRegion(tileSet, sx, sy, sw, sh, oCtx, 0, 0, outW, outH);
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      out.toBlob((b) => resolve(b), 'image/png')
    );
    if (!blob) return;

    const thumb = out.toDataURL('image/jpeg', 0.8);
    await onSaveMediaItem({
      id: `snap-${Date.now()}`,
      kind: 'image',
      title: `${activeSeries.title} · ${activePage.title}${subCrop ? ' (фрагмент)' : ''}`,
      createdAt: Date.now(),
      sizeBytes: blob.size,
      mimeType: 'image/png',
      blob,
      thumbnailDataUrl: thumb,
    });
    setScanStatus('Картинка сохранена в «Сохранённые»');
  };

  const handleRecordAudio = async () => {
    if (!activeSeries || !activePage || !ocrResult || ocrResult.groupedBlocks.length === 0) {
      setTtsError('Сначала распознайте текст (OCR), чтобы получить очередь реплик.');
      return;
    }
    setTtsError(null);
    exportAbortRef.current?.abort();
    const ctrl = new AbortController();
    exportAbortRef.current = ctrl;

    try {
      const res = await exportNarratedAudioWav({
        blocks: ocrResult.groupedBlocks,
        lang: ocrLang,
        voiceMode,
        speechRate: settings.speechRate,
        voiceProfiles,
        expressiveMode: settings.expressiveMode,
        signal: ctrl.signal,
        onStatus: (label, pct) => setExportProgress({ label, pct }),
        onDownloadProgress: (info) => setDownloadProgress(info),
      });

      await onSaveMediaItem({
        id: `audio-${Date.now()}`,
        kind: 'audio',
        title: `${activeSeries.title} · ${activePage.title}`,
        createdAt: Date.now(),
        sizeBytes: res.blob.size,
        durationSec: res.durationSec,
        blocksCount: ocrResult.groupedBlocks.length,
        transcriptText: res.transcriptText,
        mimeType: 'audio/wav',
        blob: res.blob,
      });

      setScanStatus(`WAV (${res.durationSec} с) сохранён в «Сохранённые»`);
    } catch (err: unknown) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setTtsError(err instanceof Error ? err.message : 'Ошибка экспорта аудио.');
      }
    } finally {
      setExportProgress(null);
      setDownloadProgress(null);
    }
  };

  const handleRecordVideo = async () => {
    if (
      !activeSeries ||
      !activePage ||
      !tileSetRef.current ||
      !ocrResult ||
      ocrResult.groupedBlocks.length === 0
    ) {
      setTtsError('Сначала распознайте текст (OCR), чтобы получить очередь реплик.');
      return;
    }
    setTtsError(null);
    exportAbortRef.current?.abort();
    const ctrl = new AbortController();
    exportAbortRef.current = ctrl;

    try {
      const res = await exportNarratedVideoWebm({
        pageCanvas: tileSetRef.current,
        blocks: ocrResult.groupedBlocks,
        lines: ocrResult.lines,
        lang: ocrLang,
        voiceMode,
        speechRate: settings.speechRate,
        voiceProfiles,
        expressiveMode: settings.expressiveMode,
        videoQuality: settings.videoQuality,
        burnSubtitles: settings.showSubtitles,
        highlightBubble: settings.highlightCurrentLine,
        signal: ctrl.signal,
        onStatus: (label, pct) => setExportProgress({ label, pct }),
        onDownloadProgress: (info) => setDownloadProgress(info),
      });

      await onSaveMediaItem({
        id: `video-${Date.now()}`,
        kind: 'video',
        title: `${activeSeries.title} · ${activePage.title}`,
        createdAt: Date.now(),
        sizeBytes: res.blob.size,
        durationSec: res.durationSec,
        blocksCount: ocrResult.groupedBlocks.length,
        transcriptText: res.transcriptText,
        mimeType: 'video/webm',
        blob: res.blob,
        thumbnailDataUrl: res.thumbnailDataUrl,
      });

      setScanStatus(`WEBM (${res.durationSec} с) сохранён в «Сохранённые»`);
    } catch (err: unknown) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setTtsError(err instanceof Error ? err.message : 'Ошибка экспорта видео.');
      }
    } finally {
      setExportProgress(null);
      setDownloadProgress(null);
    }
  };

  const stepZoom = (delta: number) => {
    if (zoomMode === 'fit') {
      setZoomMode('zoom');
      setZoomPercent(delta > 0 ? 125 : 75);
      return;
    }
    setZoomPercent((prev) => Math.max(50, Math.min(300, prev + delta)));
  };

  const baseDisplayWidth = Math.max(240, viewportWidth - 114);
  const fitMaxH = typeof window !== 'undefined' ? Math.max(360, window.innerHeight - 130) : 580;
  const fitScale = Math.min(
    Math.max(240, viewportWidth - 114) / Math.max(1, canvasDims.w),
    fitMaxH / Math.max(1, canvasDims.h)
  );
  const displayWidth =
    zoomMode === 'zoom'
      ? Math.round(baseDisplayWidth * (zoomPercent / 100))
      : Math.max(220, Math.round(canvasDims.w * fitScale));
  const displayScale = displayWidth / Math.max(1, canvasDims.w);

  const activeSubtitleBlock =
    ocrResult?.groupedBlocks.find((b) => b.id === (speakingBlockId ?? selectedBlockId)) || null;

  // LEFT SIDEBAR CONTROLS (portaled into App left sidebar)
  const leftControls = (
    <div className="space-y-3">
      {/* Режим чтения */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 text-xs font-semibold text-white">
          <BookOpen className="h-3.5 w-3.5 text-[#3B82F6]" />
          <span>Режим чтения</span>
        </div>

        <div className="space-y-1.5 px-1">
          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#E2E8F0]">
            <input
              type="radio"
              name="readingMode"
              checked={settings.readingMode === 'read_and_voice'}
              onChange={() =>
                onUpdateSettings({ ...settings, readingMode: 'read_and_voice' })
              }
              className="h-3.5 w-3.5 accent-[#2563EB]"
            />
            <span>Чтение + Озвучка</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#94A3B8]">
            <input
              type="radio"
              name="readingMode"
              checked={settings.readingMode === 'read_only'}
              onChange={() => {
                handleStopReading();
                onUpdateSettings({ ...settings, readingMode: 'read_only' });
              }}
              className="h-3.5 w-3.5 accent-[#2563EB]"
            />
            <span>Только чтение</span>
          </label>
        </div>
      </div>

      {/* OCR и обработка */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 text-xs font-semibold text-white">
          <ScanText className="h-3.5 w-3.5 text-[#3B82F6]" />
          <span>OCR и обработка</span>
        </div>

        <button
          type="button"
          disabled={!activePage || isScanning}
          onClick={() => void handleRecognizePageOcr(false)}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-2 text-xs font-medium text-[#E2E8F0] whitespace-nowrap transition-colors hover:border-[#3B82F6]/60 hover:bg-[#1E293B] disabled:opacity-50"
        >
          <ScanText className="h-3.5 w-3.5 text-[#94A3B8]" />
          <span>{isScanning ? 'Распознаю текст...' : 'Распознать текст (OCR)'}</span>
        </button>
      </div>

      {/* Голос озвучки */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 text-xs font-semibold text-white">
          <Mic className="h-3.5 w-3.5 text-[#3B82F6]" />
          <span>Голос озвучки</span>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] p-1.5">
          <VoiceAvatarBadge mode={voiceMode} />
          <select
            aria-label="Голос озвучки"
            value={voiceMode}
            onChange={(e) => {
              const next = e.target.value as VoiceMode;
              setVoiceMode(next);
              onUpdateSettings({ ...settings, voiceMode: next });
            }}
            className="min-w-0 flex-1 bg-transparent pr-1 text-xs font-medium text-white focus:outline-none"
          >
            <option value="auto" className="bg-[#131A26] text-white">
              Авто (Ж / М / Рассказчик)
            </option>
            <option value="male" className="bg-[#131A26] text-white">
              Мужской голос (Русский)
            </option>
            <option value="female" className="bg-[#131A26] text-white">
              Женский голос (Русский)
            </option>
          </select>
        </div>

        <div className="flex items-center gap-2 px-0.5 text-[11px] text-[#CBD5E1]">
          <span className="whitespace-nowrap text-[#94A3B8]">Скорость речи:</span>
          <input
            type="range"
            aria-label="Скорость речи"
            min="0.75"
            max="1.4"
            step="0.05"
            value={settings.speechRate}
            onChange={(e) =>
              onUpdateSettings({
                ...settings,
                speechRate: parseFloat(e.target.value),
              })
            }
            className="min-w-0 flex-1 accent-[#2563EB]"
          />
          <span className="font-mono-tabular w-9 text-right font-semibold text-white">
            {settings.speechRate.toFixed(1)}x
          </span>
        </div>
      </div>

      {/* ИИ разговорника + Пауза / Стоп */}
      <div className="space-y-2 pt-1">
        <button
          type="button"
          disabled={!activePage || isPreparingReading}
          onClick={() => void handleStartAiDialogue()}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2.5 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#1D4ED8] disabled:opacity-50"
        >
          {liveReadingActive ? (
            <>
              <Pause className="h-3.5 w-3.5 fill-current" />
              <span>Пауза озвучки</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{isPreparingReading ? 'Подготовка...' : 'ИИ разговорника'}</span>
            </>
          )}
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={
              !liveReadingActive &&
              speakingBlockId === null &&
              !isPreparingReading &&
              !isScanning &&
              synthesizingBlockId === null
            }
            onClick={handlePauseReading}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] whitespace-nowrap transition-colors hover:bg-[#1E293B] disabled:opacity-45"
          >
            <Pause className="h-3 w-3" />
            <span>Пауза</span>
          </button>
          <button
            type="button"
            onClick={handleStopReading}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] whitespace-nowrap transition-colors hover:border-[#EF4444]/50 hover:bg-[#EF4444]/15 hover:text-white"
          >
            <Square className="h-3 w-3 fill-current" />
            <span>Стоп</span>
          </button>
        </div>

        {(isScanning || isPreparingReading || liveReadingActive || downloadProgress || exportProgress) && (
          <div className="space-y-1 pt-1">
            {(isScanning || isPreparingReading || downloadProgress || exportProgress) && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                <div
                  className="h-full bg-[#2563EB] transition-all duration-150"
                  style={{
                    width: `${
                      exportProgress
                        ? exportProgress.pct
                        : downloadProgress
                          ? downloadProgress.percent
                          : Math.round(scanProgress * 100)
                    }%`,
                  }}
                />
              </div>
            )}
            <div className="truncate font-mono-tabular text-[10px] text-[#94A3B8]">
              {exportProgress
                ? exportProgress.label
                : downloadProgress
                  ? `Модель ${downloadProgress.voiceId}: ${downloadProgress.percent}%`
                  : scanStatus}
            </div>
          </div>
        )}

        {ttsError && (
          <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-2 text-[11px] text-[#FCA5A5]">
            {ttsError}
          </div>
        )}
      </div>
    </div>
  );

  // RIGHT SIDEBAR CONTROLS (Параметры диалогов + Озвучивание + Очистить очередь)
  const rightSidebarControls = (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5">
      {/* Card 1: Параметры диалогов */}
      <div className="rounded-xl border border-[#243044] bg-[#161E2E] p-3.5">
        <div className="flex items-center gap-2 border-b border-[#243044] pb-2.5 text-xs font-semibold text-white">
          <SlidersHorizontal className="h-3.5 w-3.5 text-[#3B82F6]" />
          <span>Параметры диалогов</span>
        </div>

        <button
          type="button"
          disabled={!activePage || isPreparingReading}
          onClick={() => {
            if (liveReadingActive) {
              handlePauseReading();
            } else {
              void handleStartAiDialogue();
            }
          }}
          className={`mt-3 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors disabled:opacity-50 ${
            liveReadingActive
              ? 'bg-[#EF4444] hover:bg-[#DC2626]'
              : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
          }`}
        >
          {liveReadingActive ? (
            <>
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Остановить озвучку</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{isPreparingReading ? 'Подготовка...' : 'Начать озвучку'}</span>
            </>
          )}
        </button>

        <div className="mt-3 space-y-2.5 text-xs text-[#E2E8F0]">
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={settings.autoReadLines}
              onChange={(e) =>
                onUpdateSettings({ ...settings, autoReadLines: e.target.checked })
              }
              className="h-4 w-4 rounded accent-[#2563EB]"
            />
            <span>Автоматически читать реплики</span>
          </label>

          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={settings.showSubtitles}
              onChange={(e) =>
                onUpdateSettings({ ...settings, showSubtitles: e.target.checked })
              }
              className="h-4 w-4 rounded accent-[#2563EB]"
            />
            <span>Показывать субтитры</span>
          </label>

          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={settings.highlightCurrentLine}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  highlightCurrentLine: e.target.checked,
                })
              }
              className="h-4 w-4 rounded accent-[#2563EB]"
            />
            <span>Подсвечивать текущую реплику</span>
          </label>

          <div className="pt-1">
            <div className="text-[11px] text-[#94A3B8]">Размер шрифта:</div>
            <div className="mt-1 flex items-center gap-2.5">
              <input
                type="range"
                aria-label="Размер шрифта субтитров"
                min="12"
                max="32"
                step="1"
                value={settings.subtitleFontSize}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    subtitleFontSize: parseInt(e.target.value, 10),
                  })
                }
                className="min-w-0 flex-1 accent-[#2563EB]"
              />
              <span className="font-mono-tabular w-10 text-right text-xs font-semibold text-white">
                {settings.subtitleFontSize}px
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <span className="text-[11px] text-[#94A3B8]">Цвет текста:</span>
            <label className="relative flex h-6 w-12 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-[#334155] shadow-xs">
              <span
                className="h-full w-full"
                style={{ backgroundColor: settings.subtitleColor }}
              />
              <input
                type="color"
                aria-label="Цвет текста субтитров"
                value={settings.subtitleColor}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, subtitleColor: e.target.value })
                }
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Card 2: Озвучивание Queue */}
      <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-[#243044] bg-[#161E2E] p-3.5">
        <div className="flex items-center justify-between gap-2 border-b border-[#243044] pb-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Volume2 className="h-4 w-4 text-[#3B82F6]" />
            <span>Озвучивание</span>
            {ocrResult && ocrResult.groupedBlocks.length > 0 && (
              <span className="font-mono-tabular rounded bg-[#2563EB]/20 px-1.5 py-0.5 text-[10px] text-[#60A5FA]">
                {ocrResult.groupedBlocks.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleRecordAudio}
              disabled={!ocrResult?.groupedBlocks.length || Boolean(exportProgress)}
              title="Экспорт аудио WAV"
              className="rounded border border-[#243044] bg-[#111722] px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-[#94A3B8] hover:text-white disabled:opacity-40"
            >
              WAV
            </button>
            <button
              type="button"
              onClick={handleRecordVideo}
              disabled={!ocrResult?.groupedBlocks.length || Boolean(exportProgress)}
              title="Экспорт видео WEBM"
              className="rounded border border-[#243044] bg-[#111722] px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-[#94A3B8] hover:text-white disabled:opacity-40"
            >
              WEBM
            </button>
          </div>
        </div>

        <div className="mt-2.5 min-h-[160px] flex-1 space-y-1.5 overflow-y-auto pr-0.5">
          {!ocrResult || ocrResult.groupedBlocks.length === 0 ? (
            <div className="flex h-full min-h-[140px] flex-col items-center justify-center rounded-lg border border-dashed border-[#243044] p-4 text-center text-xs text-[#94A3B8]">
              <p>Очередь озвучивания пуста.</p>
              <p className="mt-1 text-[11px] text-[#64748B]">
                Нажмите «Распознать текст (OCR)» или «ИИ разговорника» слева.
              </p>
            </div>
          ) : (
            ocrResult.groupedBlocks.map((block) => {
              const isSpeaking = speakingBlockId === block.id;
              const isSelected = selectedBlockId === block.id && !isSpeaking;
              const roleBadgeColor =
                block.gender === 'female'
                  ? 'bg-[#EC4899]/20 text-[#F472B6]'
                  : block.gender === 'neutral'
                    ? 'bg-[#F59E0B]/20 text-[#FBBF24]'
                    : 'bg-[#38BDF8]/20 text-[#7DD3FC]';

              return (
                <div
                  key={block.id}
                  ref={(el) => {
                    if (el) queueItemRefs.current.set(block.id, el);
                    else queueItemRefs.current.delete(block.id);
                  }}
                  onClick={() => handleSpeakSingleBlock(block)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSpeakSingleBlock(block);
                    }
                  }}
                  className={`group flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                    isSpeaking
                      ? 'bg-[#2563EB] text-white shadow-sm'
                      : isSelected
                        ? 'border border-[#2563EB]/60 bg-[#1B263B] text-white'
                        : 'border border-transparent bg-[#111722] text-[#E2E8F0] hover:bg-[#1B2436]'
                  }`}
                >
                  <span className="shrink-0">
                    {isSpeaking ? (
                      <AudioLines className="h-3.5 w-3.5 text-white" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current text-[#64748B] group-hover:text-white" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">
                      {isSpeaking ? `Сейчас: ${block.text}` : block.text}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextIdx = (ROLE_ORDER.indexOf(block.gender) + 1) % ROLE_ORDER.length;
                      handleOverrideBlockGender(block.id, ROLE_ORDER[nextIdx]);
                    }}
                    title={`${block.genderReason} (нажмите, чтобы сменить голос)`}
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      isSpeaking ? 'bg-white/20 text-white' : roleBadgeColor
                    }`}
                  >
                    {SHORT_ROLE_LABELS[block.gender]}
                  </button>

                  <span
                    className={`font-mono-tabular shrink-0 text-[11px] ${
                      isSpeaking ? 'text-white/90' : 'text-[#64748B]'
                    }`}
                  >
                    {estimateBlockDuration(block.text, settings.speechRate)}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveQueueBlock(block.id);
                    }}
                    aria-label={`Удалить озвучку ${block.id}`}
                    title="Удалить эту озвучку"
                    className={`shrink-0 rounded p-1 transition-colors ${
                      isSpeaking
                        ? 'text-white/80 hover:bg-white/20 hover:text-white'
                        : 'text-[#64748B] hover:bg-[#EF4444]/20 hover:text-[#F87171]'
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom Clear Queue Button */}
      <button
        type="button"
        onClick={handleClearQueue}
        disabled={!ocrResult?.groupedBlocks.length}
        className="flex w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-[#243044] bg-[#161E2E] px-3 py-2.5 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#EF4444]/50 hover:bg-[#1E293B] hover:text-white disabled:opacity-45"
      >
        <Trash2 className="h-3.5 w-3.5 text-[#94A3B8]" />
        <span>Очистить очередь</span>
      </button>
    </div>
  );

  if (!activeSeries || !activePage) {
    return (
      <>
        {leftSidebarSlot && createPortal(leftControls, leftSidebarSlot)}
        {sidebarSlot && createPortal(rightSidebarControls, sidebarSlot)}
        <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
          <Library className="h-10 w-10 text-[#2563EB]" />
          <h2 className="mt-3 text-lg font-semibold text-white">Библиотека пуста</h2>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Откройте изображения манги или добавьте главу с устройства.
          </p>
          <button
            type="button"
            onClick={onTriggerUpload}
            className="mt-4 flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Открыть файл</span>
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {leftSidebarSlot && createPortal(leftControls, leftSidebarSlot)}
      {sidebarSlot && createPortal(rightSidebarControls, sidebarSlot)}

      {/* Center Manga Viewport */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#080C12]">
        {/* Floating Left Page Navigation Button */}
        <button
          type="button"
          disabled={safePageIdx <= 0}
          onClick={() => onChangePage(safePageIdx - 1)}
          aria-label="Предыдущая страница"
          className="absolute left-3 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg border border-[#243044] bg-[#161E2E]/90 text-[#CBD5E1] shadow-lg transition-colors hover:bg-[#2563EB] hover:text-white disabled:opacity-30"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        {/* Floating Right Page Navigation Button */}
        <button
          type="button"
          disabled={safePageIdx >= activeSeries.pages.length - 1}
          onClick={() => onChangePage(safePageIdx + 1)}
          aria-label="Следующая страница"
          className="absolute right-3 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg border border-[#243044] bg-[#161E2E]/90 text-[#CBD5E1] shadow-lg transition-colors hover:bg-[#2563EB] hover:text-white disabled:opacity-30"
        >
          <ChevronRight className="h-4 w-4" />
        </button>

        {renderError && (
          <div className="absolute top-4 z-30 rounded-lg border border-[#EF4444]/40 bg-[#131A26] px-4 py-2 text-xs text-[#FCA5A5]">
            {renderError}
          </div>
        )}

        {/* Scrollable Manga Canvas Container */}
        <div
          ref={viewportRef}
          onScroll={() => {
            // Only wake live loop when user explicitly started live reading — NEVER auto-run OCR on passive scroll
            if (liveReadingRef.current) {
              liveWakeupRef.current?.();
            }
          }}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              stepZoom(e.deltaY < 0 ? 25 : -25);
            }
          }}
          onMouseDown={(e) => {
            if (snippingActive || zoomMode !== 'zoom' || e.button !== 0) return;
            const vp = viewportRef.current;
            if (!vp) return;
            setIsPanning(true);
            panDragRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              scrollLeft: vp.scrollLeft,
              scrollTop: vp.scrollTop,
            };
          }}
          onMouseMove={(e) => {
            if (panDragRef.current && viewportRef.current) {
              const dx = e.clientX - panDragRef.current.startX;
              const dy = e.clientY - panDragRef.current.startY;
              viewportRef.current.scrollLeft = panDragRef.current.scrollLeft - dx;
              viewportRef.current.scrollTop = panDragRef.current.scrollTop - dy;
            }
          }}
          onMouseUp={() => {
            panDragRef.current = null;
            setIsPanning(false);
          }}
          onMouseLeave={() => {
            panDragRef.current = null;
            setIsPanning(false);
            setMagnifierPos(null);
          }}
          className={`h-full w-full overflow-auto px-9 py-3 md:px-12 ${
            zoomMode === 'zoom' && !snippingActive
              ? isPanning
                ? 'cursor-grabbing select-none'
                : 'cursor-grab'
              : ''
          }`}
        >
          <div className="flex min-h-full min-w-full items-start justify-center">
            <div
              ref={canvasWrapperRef}
              onMouseMove={(e) => {
                if (!magnifierActive || !canvasWrapperRef.current || !viewportRef.current) {
                  return;
                }
                const wrapRect = canvasWrapperRef.current.getBoundingClientRect();
                const vpRect = viewportRef.current.getBoundingClientRect();
                const normX = Math.max(
                  0,
                  Math.min(1, (e.clientX - wrapRect.left) / Math.max(1, wrapRect.width))
                );
                const normY = Math.max(
                  0,
                  Math.min(1, (e.clientY - wrapRect.top) / Math.max(1, wrapRect.height))
                );
                setMagnifierPos({
                  viewX: e.clientX - vpRect.left,
                  viewY: e.clientY - vpRect.top,
                  normX,
                  normY,
                });
              }}
              onMouseLeave={() => setMagnifierPos(null)}
              className="relative inline-flex shrink-0 flex-col overflow-hidden rounded-sm shadow-2xl"
            >
              {(() => {
                let accY = 0;
                return renderedTiles.map((tile, idx) => {
                  const startPx = Math.round(accY * displayScale);
                  accY += tile.height;
                  const endPx = Math.round(accY * displayScale);
                  return (
                    <TileCanvasView
                      key={`${activePage.id}-tile-${idx}`}
                      tile={tile}
                      displayWidth={displayWidth}
                      displayHeight={Math.max(1, endPx - startPx)}
                    />
                  );
                });
              })()}

              {/* Active Bubble / Line Highlight Overlay */}
              {settings.highlightCurrentLine &&
                ocrResult &&
                canvasDims.w > 0 &&
                canvasDims.h > 0 && (
                  <svg
                    viewBox={`0 0 ${canvasDims.w} ${canvasDims.h}`}
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    {ocrResult.groupedBlocks.map((block) => {
                      if (!block.bbox) return null;
                      const isActive =
                        speakingBlockId === block.id || selectedBlockId === block.id;
                      const strokeColor = isActive
                        ? '#2563EB'
                        : block.gender === 'female'
                          ? 'rgba(236, 72, 153, 0.45)'
                          : block.gender === 'neutral'
                            ? 'rgba(245, 158, 11, 0.45)'
                            : 'rgba(59, 130, 246, 0.45)';
                      return (
                        <rect
                          key={block.id}
                          x={Math.max(0, block.bbox.x0 - 4)}
                          y={Math.max(0, block.bbox.y0 - 4)}
                          width={Math.max(12, block.bbox.x1 - block.bbox.x0 + 8)}
                          height={Math.max(12, block.bbox.y1 - block.bbox.y0 + 8)}
                          rx={6}
                          fill={
                            isActive
                              ? 'rgba(37, 99, 235, 0.18)'
                              : 'transparent'
                          }
                          stroke={strokeColor}
                          strokeWidth={isActive ? 3 : 1.25}
                          strokeDasharray={
                            !isActive && block.gender === 'neutral' ? '6 3' : undefined
                          }
                        />
                      );
                    })}
                  </svg>
                )}

              {/* Snipping Crop Overlay */}
              {snippingActive && (
                <div
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    const box = e.currentTarget.getBoundingClientRect();
                    setCropRect({
                      startX: e.clientX - box.left,
                      startY: e.clientY - box.top,
                      endX: e.clientX - box.left,
                      endY: e.clientY - box.top,
                    });
                  }}
                  onMouseMove={(e) => {
                    if (!cropRect) return;
                    const box = e.currentTarget.getBoundingClientRect();
                    setCropRect({
                      ...cropRect,
                      endX: e.clientX - box.left,
                      endY: e.clientY - box.top,
                    });
                  }}
                  onMouseUp={async (e) => {
                    const box = e.currentTarget.getBoundingClientRect();
                    if (cropRect) {
                      const x = Math.min(cropRect.startX, cropRect.endX);
                      const y = Math.min(cropRect.startY, cropRect.endY);
                      const w = Math.abs(cropRect.endX - cropRect.startX);
                      const h = Math.abs(cropRect.endY - cropRect.startY);
                      if (w > 20 && h > 20) {
                        await handleSaveSnapshot({
                          x: Math.max(0, x / box.width),
                          y: Math.max(0, y / box.height),
                          w: Math.min(1, w / box.width),
                          h: Math.min(1, h / box.height),
                        });
                      }
                    }
                    setCropRect(null);
                    setSnippingActive(false);
                  }}
                  className="absolute inset-0 z-20 cursor-crosshair bg-black/25"
                >
                  {cropRect && (
                    <div
                      className="pointer-events-none absolute border-2 border-[#2563EB] bg-[#2563EB]/20"
                      style={{
                        left: Math.min(cropRect.startX, cropRect.endX),
                        top: Math.min(cropRect.startY, cropRect.endY),
                        width: Math.abs(cropRect.endX - cropRect.startX),
                        height: Math.abs(cropRect.endY - cropRect.startY),
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Highlighted Middle-Screen Reading Trigger Band (visible when ИИ разговорника is ON) */}
        {liveReadingActive && (
          <div className="pointer-events-none absolute inset-x-10 top-[14%] z-10 h-[54%] rounded-lg border-y-2 border-dashed border-[#2563EB]/65 bg-[#2563EB]/[0.05] shadow-[inset_0_0_24px_rgba(37,99,235,0.08)]">
            <div className="absolute right-2.5 top-2 rounded-md border border-[#2563EB]/60 bg-[#0B0F17]/90 px-2 py-0.5 text-[10px] font-medium text-[#93C5FD] backdrop-blur-xs">
              Срединная зона чтения
            </div>
          </div>
        )}

        {/* Live Subtitle Bar Overlay */}
        {settings.showSubtitles && activeSubtitleBlock && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 w-[min(90%,620px)] -translate-x-1/2 rounded-xl border border-[#243044] bg-[#0B0F17]/90 px-4 py-2.5 text-center shadow-2xl backdrop-blur-xs">
            <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#60A5FA]">
              {activeSubtitleBlock.gender === 'female'
                ? 'Женский голос'
                : activeSubtitleBlock.gender === 'male'
                  ? 'Мужской голос'
                  : 'Рассказчик'}
            </div>
            <p
              className="font-medium leading-snug"
              style={{
                fontSize: `${settings.subtitleFontSize}px`,
                color: settings.subtitleColor,
              }}
            >
              {activeSubtitleBlock.text}
            </p>
          </div>
        )}

        {/* Magnifier Glass Overlay */}
        {magnifierActive && magnifierPos && (
          <div
            style={{
              left: Math.max(
                12,
                Math.min(
                  (viewportRef.current?.clientWidth || 700) - 232,
                  magnifierPos.viewX - 110
                )
              ),
              top: Math.max(
                12,
                Math.min(
                  (viewportRef.current?.clientHeight || 500) - 232,
                  magnifierPos.viewY - 110
                )
              ),
            }}
            className="pointer-events-none absolute z-30 h-[220px] w-[220px] overflow-hidden rounded-full border-2 border-[#2563EB] bg-[#080C12] shadow-2xl"
          >
            <canvas
              ref={magnifierCanvasRef}
              width={220}
              height={220}
              className="h-full w-full"
            />
          </div>
        )}
      </div>

      {/* Bottom Pagination & Zoom Toolbar (matches reference screenshot) */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-x-auto border-t border-[#1E293B] bg-[#111722] px-2.5 lg:px-4">
        {/* Left Compact Studio Utilities */}
        <div className="hidden shrink-0 items-center gap-1 sm:flex">
          <button
            type="button"
            onClick={onOpenLibraryModal}
            title="Выбрать или добавить главу"
            className="flex shrink-0 items-center gap-1 rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1 text-[11px] font-medium text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white"
          >
            <Library className="h-3 w-3 shrink-0 text-[#3B82F6]" />
            <span className="hidden max-w-[110px] truncate xl:inline">{activeSeries.title}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMagnifierActive((v) => !v);
              setMagnifierPos(null);
            }}
            title="Лупа"
            className={`rounded-md border p-1.5 transition-colors ${
              magnifierActive
                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                : 'border-[#243044] bg-[#161E2E] text-[#94A3B8] hover:text-white'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setSnippingActive((v) => !v)}
            title="Вырезать фрагмент в «Сохранённые»"
            className={`rounded-md border p-1.5 transition-colors ${
              snippingActive
                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                : 'border-[#243044] bg-[#161E2E] text-[#94A3B8] hover:text-white'
            }`}
          >
            <Crop className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void handleSaveSnapshot()}
            title="Снимок страницы PNG"
            className="rounded-md border border-[#243044] bg-[#161E2E] p-1.5 text-[#94A3B8] hover:text-white"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleToggleAutoScroll}
            title="Автопрокрутка"
            className={`rounded-md border p-1.5 transition-colors ${
              autoScrollActive
                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                : 'border-[#243044] bg-[#161E2E] text-[#94A3B8] hover:text-white'
            }`}
          >
            <ArrowDownToLine className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void handleToggleLiveSessionRecording()}
            title={
              isRecordingSession
                ? `Остановить запись (${formatDurationClock(recordingSec)})`
                : 'Запись видео + звук'
            }
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
              isRecordingSession
                ? 'border-[#EF4444] bg-[#EF4444] text-white'
                : 'border-[#243044] bg-[#161E2E] text-[#94A3B8] hover:text-white'
            }`}
          >
            {isRecordingSession ? (
              <>
                <CircleDot className="h-3 w-3" />
                <span className="font-mono-tabular">{formatDurationClock(recordingSec)}</span>
              </>
            ) : (
              <Film className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Center Pagination: <  1 / N  > */}
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap lg:gap-3">
          <button
            type="button"
            disabled={safePageIdx <= 0}
            onClick={() => onChangePage(safePageIdx - 1)}
            aria-label="Предыдущая страница"
            className="shrink-0 rounded p-1 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white disabled:opacity-30"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <span className="font-mono-tabular whitespace-nowrap text-xs font-semibold text-white">
            {safePageIdx + 1} / {activeSeries.pages.length}
          </span>

          <button
            type="button"
            disabled={safePageIdx >= activeSeries.pages.length - 1}
            onClick={() => onChangePage(safePageIdx + 1)}
            aria-label="Следующая страница"
            className="shrink-0 rounded p-1 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Right Zoom + Fullscreen Controls */}
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <div className="flex items-center gap-1 rounded-lg border border-[#243044] bg-[#161E2E] px-2 py-1">
            <button
              type="button"
              onClick={() => stepZoom(-25)}
              aria-label="Уменьшить масштаб"
              className="rounded p-0.5 text-[#CBD5E1] hover:text-white"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (zoomMode === 'fit') {
                  setZoomMode('zoom');
                  setZoomPercent(100);
                } else {
                  setZoomMode('fit');
                }
              }}
              title="Переключить по экрану / 100%"
              className="font-mono-tabular px-1.5 text-xs font-semibold text-white"
            >
              {zoomMode === 'fit' ? 'Авто' : `${zoomPercent}%`}
            </button>

            <button
              type="button"
              onClick={() => stepZoom(25)}
              aria-label="Увеличить масштаб"
              className="rounded p-0.5 text-[#CBD5E1] hover:text-white"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            aria-label={isFullscreen ? 'Выйти из полного экрана' : 'Полноэкранный режим'}
            className="rounded-lg border border-[#243044] bg-[#161E2E] p-1.5 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
