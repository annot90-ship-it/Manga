import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  AudioLines,
  BookmarkPlus,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Combine,
  Crop,
  Download,
  Film,
  GraduationCap,
  Library,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  Save,
  ScanText,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Video,
  Volume2,
  X,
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
  MangaAIReaderSnapshot,
  SavedMediaItem,
  VoiceMode,
} from '../types/manga';
import {
  drawTileSetRegion,
  renderPageToTiles,
  type CanvasTileSet,
} from '../utils/canvasCompositor';
import {
  detectAdaptiveTextContourFromRgba,
  polygonToSmoothSvgPath,
} from '../utils/adaptiveTextContour';
import { bgmPlayer, type BgmTrack } from '../utils/bgmPlayer';

function buildFlowingTextOutlinePath(
  tileSet: CanvasTileSet,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  cachedPolygon?: Array<{ x: number; y: number }>
): string | null {
  if (cachedPolygon && cachedPolygon.length >= 3) {
    return polygonToSmoothSvgPath(cachedPolygon, 9);
  }
  const pad = 10;
  const x0 = Math.max(0, Math.floor(bbox.x0) - pad);
  const y0 = Math.max(0, Math.floor(bbox.y0) - pad);
  const width = Math.min(tileSet.width - x0, Math.ceil(bbox.x1) - x0 + pad);
  const height = Math.min(tileSet.totalHeight - y0, Math.ceil(bbox.y1) - y0 + pad);
  if (width < 12 || height < 10 || width * height > 1200000) return null;

  const crop = document.createElement('canvas');
  crop.width = width;
  crop.height = height;
  const ctx = crop.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  let pixels: Uint8ClampedArray;
  try {
    drawTileSetRegion(tileSet, x0, y0, width, height, ctx, 0, 0, width, height);
    pixels = ctx.getImageData(0, 0, width, height).data;
  } catch {
    return null;
  }
  const contour = detectAdaptiveTextContourFromRgba(pixels, width, height);
  if (!contour || contour.polygon.length < 3) return null;
  const docPoly = contour.polygon.map((p) => ({ x: x0 + p.x, y: y0 + p.y }));
  return polygonToSmoothSvgPath(docPoly, Math.max(7, Math.round(contour.padY * 1.15)));
}

import {
  LiveSessionRecorder,
  convertRecordingToMp4,
  resolveVideoDimensions,
} from '../utils/liveSessionRecorder';
import {
  exportNarratedAudioWav,
  exportNarratedVideoWebm,
} from '../utils/mediaExporter';
import {
  expandBboxToEnclosingFrame,
  findQuietGutterY,
  runComicOcr,
  runOcrOnSingleCropWithMeta,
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
import {
  applyCorrectionsToText,
  boxesOverlapRatio,
  buildPageSnapshotKey,
  clearCorrectionsDb,
  exportCorrectionsJsonFile,
  extractFrameFingerprintFromCanvas,
  findPageSnapshot,
  FRAME_SHAPE_LABELS,
  getUserLearnedWordSet,
  importCorrectionsJsonText,
  isBboxIgnoredOnPage,
  isSamePageKey,
  loadCorrectionsDb,
  matchDistinctBuiltinTemplate,
  matchFrameTemplate,
  persistCorrectionsToServer,
  recordFrameTemplate,
  recordIgnoredRegion,
  recordMissedBubble,
  recordTextCorrection,
  removeFrameTemplate,
  removeIgnoredRegion,
  resolveRoleForTemplate,
  savePageSnapshot,
  subscribeCorrections,
  suggestFrameShape,
  type FrameShape,
  type FrameTemplateRole,
  type FrameVisualFingerprint,
  type OcrCorrectionsDatabase,
} from '../utils/ocrCorrectionsStore';
import {
  getDictionaryStats,
  subscribeDictionary,
  verifyAndRepairTextWithDictionary,
  type DetectedFontStyle,
  type DictionaryStats,
} from '../utils/russianMangaDict';
import {
  DictionaryAndWindowsModal,
  type CatalogModalTab,
} from './DictionaryAndWindowsModal';
import { importMangaAiAnnotationPack } from '../utils/mangaAiAnnotationPack';
import {
  runSemanticCheck,
  semanticIssueLabel,
  semanticRoleLabel,
  semanticRoleToGender,
  type SemanticBlockSuggestion,
} from '../utils/semanticPhraseCheck';
import { WindowShapePreview } from './WindowShapePreview';
import {
  analyzeDialogueLine,
  joinHyphenatedWraps,
  type SpeakerGender,
} from '../utils/voiceAi';
import {
  VISUAL_SEG_META,
  filterTextRegionsByIgnoreMask,
  mapVisualClassToFrameKind,
  runVisualSegmentationOnCanvas,
  type VisualRegionDetection,
} from '../utils/visualModelInference';
import type { VoiceProfilesMap } from '../utils/voiceProfiles';

interface ReaderWorkspaceProps {
  mode?: 'reader' | 'training';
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
  onAiContextChange: (snapshot: MangaAIReaderSnapshot) => void;
}

const VIDEO_PRESET_LABELS: Record<AppSettings['videoQuality'], string> = {
  '720p': '1280×720',
  '1080p': '1920×1080',
  '720p_vertical': '720×1280',
  '1080p_vertical': '1080×1920',
  viewport: 'Экран',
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

// Persisted across tab switches (ReaderWorkspace unmounts on other tabs) so the scanned queue stays intact.
const persistedOcrCache = new Map<string, OcrRunResult>();
const persistedScannedBands = new Map<string, { y0: number; y1: number }[]>();
const persistedOcrCacheOrder = new Map<string, true>();
const persistedReadBlockKeys = new Set<string>();
let persistedFullPageOcr: {
  pageId: string;
  cacheKey: string;
  result: OcrRunResult;
} | null = null;
let persistedSeriesSignature: string | null = null;

const AutoGrowTextarea: React.FC<
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { maxPx?: number }
> = ({ value, maxPx = 240, className = '', ...rest }) => {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.min(maxPx, Math.max(46, el.scrollHeight));
    el.style.height = `${nextH}px`;
  }, [value, maxPx]);
  return (
    <textarea
      ref={ref}
      wrap="soft"
      value={value}
      className={`w-full resize-y overflow-y-auto whitespace-pre-wrap break-normal [overflow-wrap:normal] [word-break:normal] leading-relaxed ${className}`}
      {...rest}
    />
  );
};

export const ReaderWorkspace: React.FC<ReaderWorkspaceProps> = ({
  mode = 'reader',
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
  onAiContextChange,
}) => {
  const isTrainingMode = mode === 'training';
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
  const [readMemoryCount, setReadMemoryCount] = useState(() => persistedReadBlockKeys.size);
  const autoScrollActive = Boolean(settings.autoScrollEnabled);
  const setAutoScrollActive = useCallback(
    (next: boolean) => {
      onUpdateSettings({ ...settingsRef.current, autoScrollEnabled: next });
    },
    [onUpdateSettings]
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isRecordingArmed, setIsRecordingArmed] = useState(false);
  const [isRecordingSession, setIsRecordingSession] = useState(false);
  const [isRecordingPaused, setIsRecordingPaused] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [bgmTracks, setBgmTracks] = useState<BgmTrack[]>(() => [...bgmPlayer.getTracks()]);
  const [bgmActiveIdx, setBgmActiveIdx] = useState<number>(() => bgmPlayer.getCurrentTrackIndex());
  const [bgmVolumePct, setBgmVolumePct] = useState<number>(() => Math.round(bgmPlayer.getVolume() * 100));
  const bgmInputRef = useRef<HTMLInputElement | null>(null);

  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanStatus, setScanStatus] = useState('Готово к сканированию');
  const [playbackStatus, setPlaybackStatus] = useState('');
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [synthesizingBlockId, setSynthesizingBlockId] = useState<number | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<TtsProgressInfo | null>(null);
  const [exportProgress, setExportProgress] = useState<{
    label: string;
    pct: number;
  } | null>(null);

  const [ocrResult, setOcrResult] = useState<OcrRunResult | null>(null);
  const [visualModelRegions, setVisualModelRegions] = useState<VisualRegionDetection[]>([]);

  useEffect(() => {
    if (!activeSeries || !activePage) return;
    onAiContextChange({
      seriesId: activeSeries.id,
      seriesTitle: activeSeries.title,
      pageId: activePage.id,
      pageTitle: activePage.title,
      blocks: (ocrResult?.groupedBlocks || []).slice(0, 250).map((block) => ({
        id: block.id,
        text: block.text,
        frameKind: block.frameKind,
        bbox: block.bbox,
        confidence: block.confidence,
      })),
    });
  }, [activeSeries?.id, activeSeries?.title, activePage?.id, activePage?.title, ocrResult?.groupedBlocks, onAiContextChange]);
  const ocrResultRef = useRef<OcrRunResult | null>(null);
  ocrResultRef.current = ocrResult;
  const [speakingBlockId, setSpeakingBlockId] = useState<number | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  // Snipping crop on page canvas
  const [snippingActive, setSnippingActive] = useState(false);
  const [cropRect, setCropRect] = useState<CropSelection | null>(null);

  // Training Mode state: inline queue editing, interactive move/resize frames, templates & text trainer
  const [correctionsDb, setCorrectionsDb] = useState<OcrCorrectionsDatabase>(() =>
    loadCorrectionsDb()
  );
  const correctionsImportRef = useRef<HTMLInputElement | null>(null);
  const [trainingToolMode, setTrainingToolMode] = useState<
    'none' | 'bubble' | 'template' | 'text' | 'merge'
  >('none');
  const [mergeSelectedIds, setMergeSelectedIds] = useState<number[]>([]);
  const [mergeRememberRule, setMergeRememberRule] = useState(false);
  const [editRememberRule, setEditRememberRule] = useState(false);
  const editOrigBboxRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const scrollWakeRafRef = useRef<number | null>(null);
  const [trainingStatus, setTrainingStatus] = useState('');
  const [savingTrainingBusy, setSavingTrainingBusy] = useState(false);
  const [singleCropOcrBusy, setSingleCropOcrBusy] = useState(false);
  const [editingBlockId, setEditingBlockId] = useState<number | null>(null);
  const [editDraftText, setEditDraftText] = useState('');
  const [editDraftGender, setEditDraftGender] = useState<SpeakerGender>('neutral');
  const [editDraftPosition, setEditDraftPosition] = useState('1');
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [addDraftText, setAddDraftText] = useState('');
  const [addDraftGender, setAddDraftGender] = useState<SpeakerGender>('male');
  const [addDraftPosition, setAddDraftPosition] = useState('1');
  const [addDraftBbox, setAddDraftBbox] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);
  const [addDraftContour, setAddDraftContour] = useState<
    Array<{ x: number; y: number }> | undefined
  >(undefined);
  const [frameTemplateDraft, setFrameTemplateDraft] = useState<{
    bbox: { x0: number; y0: number; x1: number; y1: number };
    fingerprint: FrameVisualFingerprint;
    label: string;
    role: FrameTemplateRole;
    shape: FrameShape;
    previewDataUrl?: string;
  } | null>(null);
  const [dictStats, setDictStats] = useState<DictionaryStats>(() => getDictionaryStats());
  const [catalogModal, setCatalogModal] = useState<{
    open: boolean;
    tab: CatalogModalTab;
  }>({ open: false, tab: 'dictionary' });
  useEffect(() => {
    return subscribeDictionary(() => {
      setDictStats(getDictionaryStats());
    });
  }, []);
  const [textTrainerDraft, setTextTrainerDraft] = useState<{
    bbox: { x0: number; y0: number; x1: number; y1: number };
    ocrText: string;
    correctedText: string;
    scannedHint?: string;
    fontStyle?: DetectedFontStyle;
    loading: boolean;
  } | null>(null);
  const [resynthesizingId, setResynthesizingId] = useState<number | null>(null);
  const [draggedFramePreview, setDraggedFramePreview] = useState<{
    blockId: number;
    bbox: { x0: number; y0: number; x1: number; y1: number };
  } | null>(null);
  const displayScaleRef = useRef(1);
  const frameDragRef = useRef<{
    blockId: number;
    handle: 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
    startClientX: number;
    startClientY: number;
    origBbox: { x0: number; y0: number; x1: number; y1: number };
    currentBbox: { x0: number; y0: number; x1: number; y1: number };
    didMove: boolean;
  } | null>(null);

  const [semanticBusy, setSemanticBusy] = useState(false);
  const [semanticMeta, setSemanticMeta] = useState<{
    mode: 'llm' | 'offline';
    fallbackReason?: string;
    checkedCount: number;
  } | null>(null);
  const [semanticSuggestions, setSemanticSuggestions] = useState<
    Record<number, SemanticBlockSuggestion>
  >({});
  const semanticAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    semanticAbortRef.current?.abort();
    setSemanticBusy(false);
    setSemanticMeta(null);
    setSemanticSuggestions({});
  }, [activePage?.id]);

  useEffect(() => subscribeCorrections(() => setCorrectionsDb(loadCorrectionsDb())), []);
  useEffect(() => {
    setTrainingToolMode('none');
    setCropRect(null);
    setSnippingActive(false);
    setSelectedBlockId(null);
    setSpeakingBlockId(null);
  }, [mode]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const tileSetRef = useRef<CanvasTileSet | null>(null);
  const [renderedTiles, setRenderedTiles] = useState<HTMLCanvasElement[]>([]);
  const magnifierCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const playbackStartSessionRef = useRef(0);
  const isScanningRef = useRef(isScanning);
  isScanningRef.current = isScanning;
  const queueItemRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const queueContainerRef = useRef<HTMLDivElement | null>(null);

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
  const isRecordingArmedRef = useRef(isRecordingArmed);
  isRecordingArmedRef.current = isRecordingArmed;
  const fullPageOcrRef = useRef<{
    pageId: string;
    cacheKey: string;
    result: OcrRunResult;
  } | null>(persistedFullPageOcr);

  const ocrCacheRef = useRef<Map<string, OcrRunResult>>(persistedOcrCache);
  const scannedBandsRef = useRef<Map<string, { y0: number; y1: number }[]>>(persistedScannedBands);
  const ocrCacheOrderRef = useRef<Map<string, true>>(persistedOcrCacheOrder);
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
  const readBlockKeysRef = useRef<Set<string>>(persistedReadBlockKeys);
  const lastScanCorrectionsTsRef = useRef<number>(0);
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

  // Changing series resets playback/OCR state — preserves cache when simply remounting on tab switch
  useEffect(() => {
    const nextSignature = `${activeSeries?.id ?? ''}:${activeSeries?.pages.length ?? 0}`;
    const seriesChanged =
      persistedSeriesSignature !== null && persistedSeriesSignature !== nextSignature;
    persistedSeriesSignature = nextSignature;

    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    prefetchAbortRef.current?.abort();
    prefetchAbortRef.current = null;
    playbackStartSessionRef.current += 1;
    liveLoopSessionRef.current += 1;
    setLiveReadingActive(false);
    liveReadingRef.current = false;
    setIsPreparingReading(false);
    liveWakeupRef.current?.();
    stopAllSpeech();
    activeLiveBlockRef.current = null;
    isSpeakingNowRef.current = false;
    bandInFlightRef.current.clear();
    pageVersionsRef.current.clear();
    setSpeakingBlockId(null);
    setSelectedBlockId(null);
    setSynthesizingBlockId(null);
    setDownloadProgress(null);
    setIsScanning(false);
    setScanProgress(0);

    if (seriesChanged) {
      fullPageOcrRef.current = null;
      persistedFullPageOcr = null;
      ocrCacheRef.current.clear();
      scannedBandsRef.current.clear();
      ocrCacheOrderRef.current.clear();
      readBlockKeysRef.current.clear();
      setReadMemoryCount(0);
      setOcrResult(null);
      setVisualModelRegions([]);
      setScanStatus('Готово к распознаванию');
    } else if (fullPageOcrRef.current?.result) {
      const count = fullPageOcrRef.current.result.groupedBlocks.length;
      setReadMemoryCount(readBlockKeysRef.current.size);
      setScanStatus(count > 0 ? `Готово: ${count} реплик` : 'Готово к распознаванию');
    }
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
      scanAbortRef.current?.abort();
      prefetchAbortRef.current?.abort();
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
    return bgmPlayer.subscribe(() => {
      setBgmTracks([...bgmPlayer.getTracks()]);
      setBgmActiveIdx(bgmPlayer.getCurrentTrackIndex());
      setBgmVolumePct(Math.round(bgmPlayer.getVolume() * 100));
    });
  }, []);

  useEffect(() => {
    if (!isRecordingSession) {
      setRecordingSec(0);
      setIsRecordingPaused(false);
      return;
    }
    if (isRecordingPaused) return;
    const id = window.setInterval(() => {
      setRecordingSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRecordingSession, isRecordingPaused]);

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
      liveReadingRef.current
        ? 'Чтение активной страницы...'
        : cached && cached.groupedBlocks.length > 0
          ? `Готово: ${cached.groupedBlocks.length} реплик`
          : 'Готово к распознаванию'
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

    // Initial top reads upper/middle part; while scrolling, trigger right at screen center (~50%)
    const triggerY0 = atTop ? visY0 : visY0 + visH * 0.16;
    const triggerY1 = atBottom ? visY1 : visY0 + visH * 0.50;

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

  const invalidateActivePageScanCache = useCallback(() => {
    const page = activePageRef.current;
    if (!page) return;
    const prefix = `${page.id}:`;
    for (const key of ocrCacheRef.current.keys()) {
      if (key.startsWith(prefix)) ocrCacheRef.current.delete(key);
    }
    for (const key of scannedBandsRef.current.keys()) {
      if (key.startsWith(prefix)) scannedBandsRef.current.delete(key);
    }
    for (const key of ocrCacheOrderRef.current.keys()) {
      if (key.startsWith(prefix)) ocrCacheOrderRef.current.delete(key);
    }
    if (fullPageOcrRef.current?.pageId === page.id) {
      fullPageOcrRef.current = null;
      persistedFullPageOcr = null;
    }
  }, []);

  const applyTrainingPassToBlocks = useCallback(
    (
      tileSet: CanvasTileSet,
      page: ComicPage,
      inputBlocks: OcrGroupedBlock[],
      dbSnapshot: OcrCorrectionsDatabase
    ): OcrGroupedBlock[] => {
      const nextBlocks = [...inputBlocks];
      const pageSnapKey = buildPageSnapshotKey(
        page.title,
        tileSet.width,
        tileSet.totalHeight
      );
      const savedSnap = findPageSnapshot(dbSnapshot, pageSnapKey);
      const savedMissedForPage = dbSnapshot.missedBubbles.filter(
        (m) => Boolean(m.pageKey && isSamePageKey(m.pageKey, pageSnapKey) && m.bbox)
      );

      // Append saved missed bubbles that OCR skipped on this page
      for (const mb of savedMissedForPage) {
        if (!mb.bbox) continue;
        const alreadyPresent = nextBlocks.some(
          (blk) => blk.bbox && boxesOverlapRatio(blk.bbox, mb.bbox!) > 0.45
        );
        if (!alreadyPresent) {
          nextBlocks.push({
            id: nextBlocks.length + 1,
            text: mb.text,
            gender: mb.gender,
            genderReason: 'Обучение (сохранённая рамка)',
            emotion: mb.gender === 'neutral' ? 'narration' : 'calm',
            aiConfidence: 100,
            confidence: 100,
            bbox: { ...mb.bbox },
          });
        }
      }

      // Apply saved snapshot overrides (manual text/role/moved bbox) and any snapshot-only blocks
      if (savedSnap && savedSnap.blocks.length > 0) {
        for (const sb of savedSnap.blocks) {
          if (!sb.bbox) continue;
          const matchIdx = nextBlocks.findIndex(
            (blk) => blk.bbox && boxesOverlapRatio(blk.bbox, sb.bbox!) > 0.42
          );
          if (matchIdx >= 0) {
            nextBlocks[matchIdx] = {
              ...nextBlocks[matchIdx],
              text: sb.text,
              gender: sb.gender,
              genderReason: sb.genderReason || 'Обучение (снимок страницы)',
              bbox: { ...sb.bbox },
            };
          } else {
            nextBlocks.push({
              ...sb,
              bbox: { ...sb.bbox },
            });
          }
        }
      }

      // Filter out any region previously deleted as empty/false-positive on this page
      const filteredNextBlocks = nextBlocks.filter(
        (blk) => !blk.bbox || !isBboxIgnoredOnPage(pageSnapKey, blk.bbox, dbSnapshot)
      );

      filteredNextBlocks.sort((a, b) => {
        const ay = a.bbox?.y0 ?? 0;
        const by = b.bbox?.y0 ?? 0;
        if (Math.abs(ay - by) > 28) return ay - by;
        return (a.bbox?.x0 ?? 0) - (b.bbox?.x0 ?? 0);
      });

      const sampleCanvas = document.createElement('canvas');
      let prevCharGender: SpeakerGender | undefined;

      return filteredNextBlocks.map((b, idx) => {
        const corrected = applyCorrectionsToText(b.text);
        let nextGender: SpeakerGender = corrected.genderOverride ?? b.gender;
        let nextReason = corrected.applied
          ? `${b.genderReason} · автоправка`
          : b.genderReason;

        // Match visual frame template against the REAL outer enclosing border (not tight text bbox)
        const isManualRole = /обучение|добавлено|вручную/i.test(b.genderReason || '');
        if (b.bbox && !corrected.genderOverride && !isManualRole) {
          const expanded = expandBboxToEnclosingFrame(tileSet, b.bbox);
          const sampleBox = expanded.bbox;
          const sw = Math.max(8, Math.round(sampleBox.x1 - sampleBox.x0));
          const sh = Math.max(8, Math.round(sampleBox.y1 - sampleBox.y0));
          sampleCanvas.width = Math.min(96, sw);
          sampleCanvas.height = Math.min(96, sh);
          const sctx = sampleCanvas.getContext('2d');
          if (sctx) {
            drawTileSetRegion(
              tileSet,
              sampleBox.x0,
              sampleBox.y0,
              sw,
              sh,
              sctx,
              0,
              0,
              sampleCanvas.width,
              sampleCanvas.height
            );
            const fp = extractFrameFingerprintFromCanvas(sampleCanvas);
            const matchedTpl =
              (dbSnapshot.frameTemplates.length > 0
                ? matchFrameTemplate(fp, dbSnapshot.frameTemplates, expanded.detectedShape)
                : null) ?? matchDistinctBuiltinTemplate(fp);
            if (matchedTpl) {
              const resolved = resolveRoleForTemplate(
                matchedTpl,
                corrected.text,
                prevCharGender
              );
              nextGender = resolved.gender;
              nextReason = resolved.reason;
            }
          }
        }

        if (nextGender === 'male' || nextGender === 'female') {
          prevCharGender = nextGender;
        }

        return {
          ...b,
          id: idx + 1,
          text: corrected.text,
          gender: nextGender,
          genderReason: nextReason,
        };
      });
    },
    []
  );

  const handleCorrectionsDbUpdated = useCallback(
    (nextDb: OcrCorrectionsDatabase) => {
      setCorrectionsDb(nextDb);
      invalidateActivePageScanCache();
      const page = activePageRef.current;
      const tileSet = tileSetRef.current;
      const currentRes = ocrResultRef.current;
      if (page && tileSet && currentRes) {
        const updatedBlocks = applyTrainingPassToBlocks(
          tileSet,
          page,
          currentRes.groupedBlocks,
          nextDb
        );
        const updatedRes: OcrRunResult = {
          ...currentRes,
          groupedBlocks: updatedBlocks,
        };
        ocrResultRef.current = updatedRes;
        setOcrResult(updatedRes);
      }
    },
    [applyTrainingPassToBlocks, invalidateActivePageScanCache]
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
            const activeDbForOcr = loadCorrectionsDb();
            let stripRes: OcrRunResult;
            if (settingsRef.current.detectionEngine === 'onnx_segmentation') {
              if (!background) {
                setScanStatus('Офлайн ONNX-сегментация полосы...');
              }
              const segRes = await runVisualSegmentationOnCanvas({
                sourceWidth: tileSet.width,
                sourceHeight: tileSet.totalHeight,
                rangeY: { y0, y1 },
                drawRegionTo: (sx, sy, sw, sh, ctx, dx, dy, dw, dh) =>
                  drawTileSetRegion(tileSet, sx, sy, sw, sh, ctx, dx, dy, dw, dh),
                signal,
              });
              if (segRes.ok) {
                const segRegionsInBand = segRes.regions;
                setVisualModelRegions((prev) => {
                  const kept = prev.filter((r) => r.bbox.y1 < y0 || r.bbox.y0 > y1);
                  return [...kept, ...segRegionsInBand];
                });
                const textTargets = filterTextRegionsByIgnoreMask(segRegionsInBand).sort(
                  (a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0
                );
                const userWords = getUserLearnedWordSet(activeDbForOcr);
                const onnxBlocks: OcrGroupedBlock[] = [];
                const onnxLines: OcrLineBox[] = [];
                let previousGender: SpeakerGender = 'male';
                for (let idx = 0; idx < textTargets.length; idx++) {
                  if (signal?.aborted) break;
                  const target = textTargets[idx];
                  if (!background) {
                    setScanStatus(`ONNX: распознавание области ${idx + 1}/${textTargets.length}...`);
                  }
                  const crop = await runOcrOnSingleCropWithMeta(tileSet, target.bbox, lang, userWords, {
                    expandPx: 2,
                  });
                  const cleanText = crop.text.trim();
                  if (!cleanText) continue;
                  const frameKind = mapVisualClassToFrameKind(target.kind);
                  const isNarrationBox =
                    target.kind === 'narrator_panel' || target.kind === 'system_panel';
                  const voice = analyzeDialogueLine({
                    text: cleanText,
                    mode: settingsRef.current.pipelineMode,
                    previousGender,
                    isNarrationBox,
                    frameKind,
                  });
                  previousGender = voice.gender;
                  const id = idx + 1;
                  onnxBlocks.push({
                    id,
                    text: cleanText,
                    gender: voice.gender,
                    emotion: voice.emotion,
                    genderReason: `ONNX (${VISUAL_SEG_META[target.kind].label}) · ${voice.reason}`,
                    aiConfidence: Math.round(target.score * 100),
                    confidence: Math.round(target.score * 100),
                    frameKind,
                    bbox: target.bbox,
                    contourPolygon: crop.contourPolygon,
                  });
                  onnxLines.push({
                    id: `onnx-${target.id}`,
                    order: id,
                    bubbleGroup: id,
                    text: cleanText,
                    confidence: Math.round(target.score * 100),
                    bbox: target.bbox,
                    inferredGender: voice.gender,
                  });
                }
                stripRes = {
                  lines: onnxLines,
                  groupedBlocks: onnxBlocks,
                  elapsedMs: segRes.elapsedMs,
                  warnings: [],
                  modeUsed: settingsRef.current.pipelineMode,
                };
              } else {
                const warnMsg = segRes.modelMissing
                  ? 'Локальная ONNX-модель ещё не импортирована — использован запасной классический OCR.'
                  : segRes.error || 'Ошибка ONNX-модели — использован запасной классический OCR.';
                if (!background) {
                  setScanStatus(warnMsg);
                }
                const fallback = await runComicOcr({
                  canvas: tileSet,
                  page,
                  lang,
                  direction: dir,
                  mode: settingsRef.current.pipelineMode,
                  selectionMode: 'combined',
                  regionY: { y0, y1 },
                  userWords: getUserLearnedWordSet(activeDbForOcr),
                  frameTemplates: activeDbForOcr.frameTemplates,
                  signal,
                  onProgress: (st, pct) => {
                    if (!background) {
                      setScanStatus(st);
                      setScanProgress(pct);
                    } else if (liveReadingRef.current) {
                      const normalizedProgress = pct > 1 ? pct / 100 : pct;
                      setPlaybackStatus(
                        `${st} · ${Math.round(Math.max(0, Math.min(1, normalizedProgress)) * 100)}%`
                      );
                    }
                  },
                });
                stripRes = {
                  ...fallback,
                  warnings: [warnMsg, ...fallback.warnings],
                };
              }
            } else {
              stripRes = await runComicOcr({
                canvas: tileSet,
                page,
                lang,
                direction: dir,
                mode: settingsRef.current.pipelineMode,
                selectionMode: 'combined',
                regionY: { y0, y1 },
                userWords: getUserLearnedWordSet(activeDbForOcr),
                frameTemplates: activeDbForOcr.frameTemplates,
                signal,
                onProgress: (st, pct) => {
                  if (!background) {
                    setScanStatus(st);
                    setScanProgress(pct);
                  } else if (liveReadingRef.current) {
                    const normalizedProgress = pct > 1 ? pct / 100 : pct;
                    setPlaybackStatus(
                      `${st} · ${Math.round(Math.max(0, Math.min(1, normalizedProgress)) * 100)}%`
                    );
                  }
                },
              });
            }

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

            // Apply learned OCR rules, visual frame templates (outer border), saved page snapshot overrides & missed bubbles
            const dbSnapshot = loadCorrectionsDb();
            const reindexedBlocks = applyTrainingPassToBlocks(
              tileSet,
              page,
              nextBlocks,
              dbSnapshot
            );
            lastScanCorrectionsTsRef.current = dbSnapshot.updatedAt;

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
          persistedFullPageOcr = fullPageOcrRef.current;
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
            .slice(0, 3)
        : [];

      return { current: nextBlock, upcoming };
    },
    []
  );

  // Keep the active row visible without smooth scrollIntoView animations or scrolling parent panes.
  useEffect(() => {
    if (speakingBlockId === null) return;
    const container = queueContainerRef.current;
    const row = queueItemRefs.current.get(speakingBlockId);
    if (!container || !row) return;
    const containerRect = container.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.bottom > containerRect.bottom) {
      container.scrollTop += rowRect.bottom - containerRect.bottom;
    } else if (rowRect.top < containerRect.top) {
      container.scrollTop -= containerRect.top - rowRect.top;
    }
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
          const tileSet = tileSetRef.current;
          const page = activePageRef.current;
          if (!tileSet || !page) {
            await new Promise<void>((resolve) => {
              liveWakeupRef.current = resolve;
              window.setTimeout(resolve, 100);
            });
            liveWakeupRef.current = null;
            continue;
          }

          // Wait cleanly if automatic reading of lines is unchecked
          if (!settingsRef.current.autoReadLines) {
            setPlaybackStatus('Авточтение отключено');
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, 120);
              liveWakeupRef.current = () => {
                window.clearTimeout(timer);
                resolve();
              };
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
            setPlaybackStatus(
              !fullDone
                ? 'Ожидание сканирования очереди...'
                : blocks.length === 0
                  ? 'Текст на странице не найден'
                  : 'Ожидание реплики в зоне чтения'
            );
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, 50);
              liveWakeupRef.current = () => {
                window.clearTimeout(timer);
                resolve();
              };
            });
            liveWakeupRef.current = null;
            continue;
          }

          const blockKey = makeBlockKey(page.id, nextBlock);
          isSpeakingNowRef.current = false;
          activeLiveBlockRef.current = nextBlock;
          setSpeakingBlockId(nextBlock.id);
          setTtsError(null);
          setPlaybackStatus(`Озвучиваю #${nextBlock.id}: ${nextBlock.text.slice(0, 28)}...`);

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
                if (liveLoopSessionRef.current !== sessionId) return;
                isSpeakingNowRef.current = true;
                setSpeakingBlockId(nextBlock.id);
                // Prefetch upcoming blocks sequentially at low priority ONLY after current audio starts!
                if (upcoming.length > 0 && liveReadingRef.current) {
                  prefetchAbortRef.current?.abort();
                  const pCtrl = new AbortController();
                  prefetchAbortRef.current = pCtrl;
                  void (async () => {
                    for (const up of upcoming) {
                      if (pCtrl.signal.aborted || liveLoopSessionRef.current !== sessionId || !liveReadingRef.current) break;
                      await prefetchBlockWav({
                        block: up,
                        lang: ocrLangRef.current,
                        voiceMode: voiceModeRef.current,
                        rate: settingsRef.current.speechRate,
                        voiceProfiles: voiceProfilesRef.current,
                        expressiveMode: settingsRef.current.expressiveMode,
                        signal: pCtrl.signal,
                      });
                    }
                  })();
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

  // Pause ONLY voice playback — never aborts an active full-page OCR scan
  const handlePausePlaybackOnly = () => {
    playbackStartSessionRef.current += 1;
    liveLoopSessionRef.current += 1;
    prefetchAbortRef.current?.abort();
    prefetchAbortRef.current = null;
    setLiveReadingActive(false);
    liveReadingRef.current = false;
    setIsPreparingReading(false);
    liveWakeupRef.current?.();
    stopAllSpeech();
    setSpeakingBlockId(null);
    activeLiveBlockRef.current = null;
    isSpeakingNowRef.current = false;
    setSynthesizingBlockId(null);
    setDownloadProgress(null);
    // Sync background music and active video recording pause seamlessly at exact timestamp
    bgmPlayer.pause();
    if (liveRecorderRef.current && !liveRecorderRef.current.isPaused) {
      liveRecorderRef.current.pause();
      setIsRecordingPaused(true);
    }
    setPlaybackStatus(
      liveRecorderRef.current ? 'Озвучка, музыка и запись на паузе' : 'Озвучка на паузе'
    );
  };

  // Stop BOTH voice playback and any active OCR scan, and clear read memory
  const handleStopReading = () => {
    playbackStartSessionRef.current += 1;
    liveLoopSessionRef.current += 1;
    prefetchAbortRef.current?.abort();
    prefetchAbortRef.current = null;
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setLiveReadingActive(false);
    liveReadingRef.current = false;
    setIsRecordingArmed(false);
    isRecordingArmedRef.current = false;
    setIsPreparingReading(false);
    setIsScanning(false);
    isScanningRef.current = false;
    liveWakeupRef.current?.();
    stopAllSpeech();
    bgmPlayer.stopAndReset();
    setSpeakingBlockId(null);
    setSelectedBlockId(null);
    activeLiveBlockRef.current = null;
    isSpeakingNowRef.current = false;
    setSynthesizingBlockId(null);
    setDownloadProgress(null);
    readBlockKeysRef.current.clear();
    setReadMemoryCount(0);
    setPlaybackStatus('');
    setScanStatus('Озвучка и сканирование остановлены');
  };

  // LEFT sidebar scan-only control:
  // 1) Scans ENTIRE loaded strip top-to-bottom via OCR
  // 2) Pre-warms Silero & pre-synthesizes ALL queued blocks into memory cache (zero auto-play!)
  const handleStartFullPageScan = async (background = false) => {
    const tileSet = tileSetRef.current;
    const page = activePageRef.current;
    if (!tileSet || !page || isScanningRef.current) return;

    // Clear previous page's cached OCR results only when scanning a different page (memory efficiency)
    const keepPrefix = `${page.id}:`;
    const keepReadPrefix = `${page.id}::`;
    for (const key of ocrCacheRef.current.keys()) {
      if (!key.startsWith(keepPrefix)) ocrCacheRef.current.delete(key);
    }
    for (const key of scannedBandsRef.current.keys()) {
      if (!key.startsWith(keepPrefix)) scannedBandsRef.current.delete(key);
    }
    for (const key of ocrCacheOrderRef.current.keys()) {
      if (!key.startsWith(keepPrefix)) ocrCacheOrderRef.current.delete(key);
    }
    for (const key of readBlockKeysRef.current) {
      if (!key.startsWith(keepReadPrefix)) readBlockKeysRef.current.delete(key);
    }
    if (persistedFullPageOcr && persistedFullPageOcr.pageId !== page.id) {
      persistedFullPageOcr = null;
      fullPageOcrRef.current = null;
    }
    // If training database changed since the previous scan, clear active page cache so fresh scan applies everything
    if (!background && lastScanCorrectionsTsRef.current !== loadCorrectionsDb().updatedAt) {
      invalidateActivePageScanCache();
    }
    setReadMemoryCount(readBlockKeysRef.current.size);

    const ctrl = new AbortController();
    scanAbortRef.current = ctrl;
    setTtsError(null);
    setIsScanning(true);
    isScanningRef.current = true;
    setScanProgress(0.03);
    if (background && liveReadingRef.current) {
      setPlaybackStatus('Подготовка распознавания страницы...');
    }

    try {
      setScanStatus('Сканирование страницы (OCR)...');
      await warmUpOcrWorker(ocrLangRef.current);
      if (ctrl.signal.aborted) return;

      const blocks = await ensureOcrForRange(tileSet, page, 0, tileSet.totalHeight, {
        background,
        signal: ctrl.signal,
      });
      if (activePageRef.current?.id !== page.id || ctrl.signal.aborted) return;

      const cacheKey = `${page.id}:${ocrLangRef.current}:${contrastRef.current}`;
      const finalResult = ocrCacheRef.current.get(cacheKey);
      if (finalResult) {
        ocrResultRef.current = finalResult;
        setOcrResult(finalResult);
      }

      if (blocks.length === 0) {
        setScanProgress(1);
        setScanStatus('Подходящих реплик и текста на странице не найдено.');
        return;
      }

      setSelectedBlockId((prev) => prev ?? blocks[0].id);
      if (liveReadingRef.current) {
        liveWakeupRef.current?.();
      }

      // Pre-warm Silero & pre-synthesize all scanned blocks into memory so playback has 0ms stall
      setScanProgress(0.5);
      setScanStatus('Подготовка озвучки Silero...');
      await warmUpAllVoices({
        voiceProfiles: voiceProfilesRef.current,
        onProgress: (label, percent) => {
          if (!ctrl.signal.aborted) {
            if (!background) {
              setScanStatus(label);
              setScanProgress(0.5 + (percent / 100) * 0.1);
            } else if (liveReadingRef.current) {
              setPlaybackStatus(`${label} · ${percent}%`);
            }
          }
        },
      });
      if (activePageRef.current?.id !== page.id || ctrl.signal.aborted) return;

      for (let i = 0; i < blocks.length; i++) {
        if (activePageRef.current?.id !== page.id || ctrl.signal.aborted) return;
        const b = blocks[i];
        if (!background) {
          setScanStatus(`Озвучка в кэш: ${i + 1} / ${blocks.length}`);
          setScanProgress(0.6 + ((i + 1) / blocks.length) * 0.4);
        } else if (liveReadingRef.current) {
          setPlaybackStatus(`Подготовка озвучки: ${i + 1} / ${blocks.length}`);
        }
        await prefetchBlockWav({
          block: b,
          lang: ocrLangRef.current,
          voiceMode: voiceModeRef.current,
          rate: settingsRef.current.speechRate,
          voiceProfiles: voiceProfilesRef.current,
          expressiveMode: settingsRef.current.expressiveMode,
          signal: ctrl.signal,
        });
        await new Promise((r) => window.setTimeout(r, 0));
      }

      if (activePageRef.current?.id !== page.id || ctrl.signal.aborted) return;
      setScanProgress(1);
      setScanStatus(`Готово: ${blocks.length} реплик готово без задержек`);
      if (background && liveReadingRef.current) {
        setPlaybackStatus(`Распознавание и подготовка завершены: ${blocks.length} реплик`);
      }
      if (liveReadingRef.current) {
        liveWakeupRef.current?.();
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setScanStatus('Сканирование остановлено');
      } else {
        setTtsError(err instanceof Error ? err.message : 'Не удалось распознать страницу.');
        setScanStatus('Ошибка распознавания');
      }
    } finally {
      if (scanAbortRef.current === ctrl) {
        scanAbortRef.current = null;
      }
      setIsScanning(false);
      isScanningRef.current = false;
    }
  };

  const handleToggleFullPageScan = () => {
    if (isScanningRef.current) {
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      setIsScanning(false);
      isScanningRef.current = false;
      setScanStatus('Сканирование остановлено');
      return;
    }
    void handleStartFullPageScan(false);
  };

  // RIGHT sidebar voice playback toggle: completely independent of left OCR scan button
  const handleToggleVoicePlayback = async () => {
    if (liveReadingActive) {
      handlePausePlaybackOnly();
      return;
    }
    if (isPreparingReading) return;
    const tileSet = tileSetRef.current;
    const page = activePage;
    if (!tileSet || !page) return;

    const startSession = ++playbackStartSessionRef.current;
    setSelectedBlockId(null);
    setIsPreparingReading(true);
    setLiveReadingActive(true);
    liveReadingRef.current = true;
    resetReadMemoryFromViewport(page.id);
    setTtsError(null);
    setPlaybackStatus('Запуск озвучки...');

    // Only kick background OCR if NO scan is currently running and the page isn't scanned yet
    const fullCacheKey = `${page.id}:${ocrLangRef.current}:${contrastRef.current}:${settingsRef.current.pipelineMode}`;
    const alreadyFullScanned =
      fullPageOcrRef.current?.pageId === page.id &&
      fullPageOcrRef.current.cacheKey === fullCacheKey;
    const hasQueuedBlocks = (ocrResultRef.current?.groupedBlocks.length ?? 0) > 0;

    if (!isScanningRef.current && !alreadyFullScanned && !hasQueuedBlocks) {
      void handleStartFullPageScan(true);
    }

    try {
      await warmUpAllVoices({
        voiceProfiles: voiceProfilesRef.current,
        onProgress: (label) => {
          if (playbackStartSessionRef.current === startSession) {
            setPlaybackStatus(label);
          }
        },
      });
      if (
        activePageRef.current?.id !== page.id ||
        playbackStartSessionRef.current !== startSession ||
        !liveReadingRef.current
      ) {
        return;
      }
      resetReadMemoryFromViewport(page.id);
      setIsPreparingReading(false);
      // Resume paused video recording or start armed recording right as voice playback begins
      if (liveRecorderRef.current?.isPaused) {
        liveRecorderRef.current.resume();
        setIsRecordingPaused(false);
      } else if (!liveRecorderRef.current && isRecordingArmedRef.current) {
        startLiveRecordingNow();
      }
      bgmPlayer.playOrResume();
      setPlaybackStatus('Активно: ждёт реплику в зоне чтения');
      kickLiveReadingLoop();
    } catch (err) {
      if (playbackStartSessionRef.current !== startSession) return;
      setLiveReadingActive(false);
      liveReadingRef.current = false;
      setPlaybackStatus('');
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setTtsError(err instanceof Error ? err.message : 'Не удалось запустить озвучку.');
      }
    } finally {
      if (playbackStartSessionRef.current === startSession) {
        setIsPreparingReading(false);
      }
    }
  };

  // Auto-scroll loop (activates only while both Автоскролл с паузой AND Начать озвучку are active)
  useEffect(() => {
    if (!autoScrollActive || !liveReadingActive) return;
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
          const baseSpeed = Math.max(10, Math.min(500, settingsRef.current.autoScrollSpeed || 48));
          const pausePct = Math.max(0, Math.min(100, settingsRef.current.autoScrollPausePct ?? 80));
          let speed = baseSpeed;
          if (isSpeakingNowRef.current) {
            if (pausePct >= 100) {
              speed = 0;
            } else {
              speed = baseSpeed * (1 - pausePct / 100);
              // Smart long-block hold: keep long blocks (e.g. 50s-70s comments) on screen while still reading
              const liveBlock = activeLiveBlockRef.current;
              if (pausePct >= 80 && liveBlock?.bbox) {
                const { visY0, visY1 } = getVisibleCanvasYRange();
                const visH = Math.max(140, visY1 - visY0);
                const blockH = Math.max(1, liveBlock.bbox.y1 - liveBlock.bbox.y0);
                const isTallBlock = blockH >= visH * 0.45;
                const topThreshold = isTallBlock ? visY0 + visH * 0.24 : visY0 + visH * 0.14;
                const topNearEdge = liveBlock.bbox.y0 <= topThreshold;
                const bottomStillBelow = liveBlock.bbox.y1 >= visY0 + visH * 0.18;
                if (topNearEdge && bottomStillBelow) {
                  speed = 0;
                }
              }
            }
          }
          if (speed > 0.05) {
            carry += speed * dt;
            const px = Math.floor(carry);
            if (px >= 1) {
              vp.scrollTop = Math.min(maxScroll, vp.scrollTop + px);
              carry -= px;
              liveWakeupRef.current?.();
            }
          } else {
            carry = 0;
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
            return;
          }
        }
      }

      if (autoScrollRef.current && liveReadingRef.current) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [autoScrollActive, liveReadingActive, onChangePage, getVisibleCanvasYRange]);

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

  const startLiveRecordingNow = (): boolean => {
    try {
      setTtsError(null);
      const vpEl = viewportRef.current;
      const recorder = new LiveSessionRecorder(
        {
          quality: settingsRef.current.videoQuality,
          fps: settingsRef.current.videoFps,
          bitrateMbps: settingsRef.current.videoBitrateMbps,
          viewportWidth: vpEl?.clientWidth ?? 1280,
          viewportHeight: vpEl?.clientHeight ?? 720,
        },
        () => {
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
            // Recorded videos stay strictly clean: never burn subtitles or bubble highlights
            highlightBubble: false,
            burnSubtitles: false,
          };
        }
      );

      recorder.start();
      liveRecorderRef.current = recorder;
      setIsRecordingArmed(false);
      isRecordingArmedRef.current = false;
      setIsRecordingSession(true);
      setIsRecordingPaused(false);
      const dims = resolveVideoDimensions(
        settingsRef.current.videoQuality,
        vpEl?.clientWidth ?? 1280,
        vpEl?.clientHeight ?? 720
      );
      setScanStatus(`Запись видео ${dims.width}×${dims.height} (${settingsRef.current.videoFps} fps)`);
      return true;
    } catch (err) {
      setIsRecordingArmed(false);
      isRecordingArmedRef.current = false;
      setTtsError(
        err instanceof Error ? err.message : 'Не удалось запустить запись экрана.'
      );
      return false;
    }
  };

  const handleToggleLiveSessionRecording = async () => {
    if (isRecordingSession && liveRecorderRef.current) {
      const rec = liveRecorderRef.current;
      liveRecorderRef.current = null;
      setIsRecordingSession(false);
      setIsRecordingPaused(false);
      setIsRecordingArmed(false);
      isRecordingArmedRef.current = false;
      setScanStatus('Оптимизация и сохранение MP4...');

      try {
        const res = await rec.stop();
        const mp4Blob = await convertRecordingToMp4(res.blob);
        const finalMime = mp4Blob.type || (res.mimeType.includes('mp4') ? 'video/mp4' : 'video/webm');
        const extLabel = finalMime.includes('mp4') ? 'MP4' : 'WEBM';
        const title = `${activeSeries?.title || 'Манга'} · Запись (${res.durationSec} с)`;
        await onSaveMediaItem({
          id: `live-video-${Date.now()}`,
          kind: 'video',
          title,
          createdAt: Date.now(),
          sizeBytes: mp4Blob.size,
          durationSec: res.durationSec,
          transcriptText: res.transcriptText,
          mimeType: finalMime,
          blob: mp4Blob,
          thumbnailDataUrl: res.thumbnailDataUrl,
        });
        setScanStatus(`${extLabel} (${res.durationSec} с, ${(mp4Blob.size / (1024 * 1024)).toFixed(1)} МБ) сохранён в «Сохранённые»`);
      } catch (err) {
        setTtsError(
          err instanceof Error ? err.message : 'Не удалось сохранить видеозапись.'
        );
      }
      return;
    }

    if (isRecordingArmedRef.current) {
      setIsRecordingArmed(false);
      isRecordingArmedRef.current = false;
      setScanStatus('Запись отменена');
      return;
    }

    if (liveReadingRef.current) {
      startLiveRecordingNow();
      return;
    }

    setIsRecordingArmed(true);
    isRecordingArmedRef.current = true;
    setScanStatus('Запись готова — нажмите «Начать озвучку»');
  };

  const handleSpeakSingleBlock = (block: OcrGroupedBlock) => {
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
    const removedBefore = ocrResultRef.current?.groupedBlocks.find((block) => block.id === blockId);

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
          persistedFullPageOcr = fullPageOcrRef.current;
        }
        if (isTrainingMode && tileSetRef.current) {
          const snapKey = buildPageSnapshotKey(
            activePage.title,
            tileSetRef.current.width,
            tileSetRef.current.totalHeight
          );
          savePageSnapshot(snapKey, activePage.title, nextResult.groupedBlocks);
        }
      }
      return nextResult;
    });

    // Remember deleted false-positive boxes as ignored regions so future scans skip empty/colored areas
    if (isTrainingMode && activePage && tileSetRef.current && removedBefore?.bbox) {
      const snapKey = buildPageSnapshotKey(
        activePage.title,
        tileSetRef.current.width,
        tileSetRef.current.totalHeight
      );
      let fp: FrameVisualFingerprint | undefined;
      try {
        const sw = Math.max(8, Math.round(removedBefore.bbox.x1 - removedBefore.bbox.x0));
        const sh = Math.max(8, Math.round(removedBefore.bbox.y1 - removedBefore.bbox.y0));
        const sc = document.createElement('canvas');
        sc.width = Math.min(96, sw);
        sc.height = Math.min(96, sh);
        const sctx = sc.getContext('2d');
        if (sctx) {
          drawTileSetRegion(
            tileSetRef.current,
            removedBefore.bbox.x0,
            removedBefore.bbox.y0,
            sw,
            sh,
            sctx,
            0,
            0,
            sc.width,
            sc.height
          );
          fp = extractFrameFingerprintFromCanvas(sc);
        }
      } catch {
        fp = undefined;
      }
      const nextDb = recordIgnoredRegion({
        pageKey: snapKey,
        pageTitle: activePage.title,
        bbox: removedBefore.bbox,
        kind: 'false_text',
        reasonText: removedBefore.text.slice(0, 60),
        fingerprint: fp,
      });
      setCorrectionsDb(nextDb);
      void persistCorrectionsToServer(nextDb);
      setTrainingStatus(
        `Удалено #${blockId} — область запомнена (не будет проверяться при скане)`
      );
    }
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
    persistedFullPageOcr = null;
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
    setOcrResult((prev) => {
      if (!prev) return prev;
      const nextResult: OcrRunResult = {
        ...prev,
        groupedBlocks: prev.groupedBlocks.map((b) =>
          b.id === blockId ? { ...b, gender: nextGender, genderReason: label } : b
        ),
      };
      if (activePage) {
        const cacheKey = `${activePage.id}:${ocrLang}:${contrastPreview}`;
        ocrCacheRef.current.set(cacheKey, nextResult);
        if (fullPageOcrRef.current?.pageId === activePage.id) {
          fullPageOcrRef.current = { ...fullPageOcrRef.current, result: nextResult };
          persistedFullPageOcr = fullPageOcrRef.current;
        }
        if (isTrainingMode && tileSetRef.current) {
          const snapKey = buildPageSnapshotKey(
            activePage.title,
            tileSetRef.current.width,
            tileSetRef.current.totalHeight
          );
          savePageSnapshot(snapKey, activePage.title, nextResult.groupedBlocks);
        }
      }
      return nextResult;
    });
  };

  const handleDismissSemanticSuggestion = (blockId: number) => {
    setSemanticSuggestions((prev) => {
      if (!(blockId in prev)) return prev;
      const next = { ...prev };
      delete next[blockId];
      return next;
    });
  };

  const handleRunSemanticCheck = async () => {
    const blocks = ocrResultRef.current?.groupedBlocks ?? [];
    if (blocks.length === 0 || semanticBusy) return;
    semanticAbortRef.current?.abort();
    const controller = new AbortController();
    semanticAbortRef.current = controller;
    setSemanticBusy(true);
    try {
      const result = await runSemanticCheck(blocks, controller.signal);
      const map: Record<number, SemanticBlockSuggestion> = {};
      for (const s of result.suggestions) {
        map[s.blockId] = s;
      }
      setSemanticSuggestions(map);
      setSemanticMeta({
        mode: result.mode,
        fallbackReason: result.fallbackReason,
        checkedCount: result.checkedCount,
      });
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setSemanticMeta({
          mode: 'offline',
          fallbackReason: 'Не удалось выполнить смысловую проверку.',
          checkedCount: blocks.length,
        });
      }
    } finally {
      if (semanticAbortRef.current === controller) {
        semanticAbortRef.current = null;
      }
      setSemanticBusy(false);
    }
  };

  const handleApplySemanticText = (suggestion: SemanticBlockSuggestion) => {
    const prevRes = ocrResultRef.current;
    if (!prevRes) return;
    const nextText = suggestion.suggestedText.trim();
    if (!nextText) return;
    const nextBlocks = prevRes.groupedBlocks.map((b) =>
      b.id === suggestion.blockId ? { ...b, text: nextText } : b
    );
    const nextResult: OcrRunResult = { ...prevRes, groupedBlocks: nextBlocks };
    persistOcrResultNow(nextResult);
    syncActivePageSnapshot(nextBlocks);
    handleDismissSemanticSuggestion(suggestion.blockId);
  };

  const handleApplySemanticRole = (suggestion: SemanticBlockSuggestion) => {
    if (!suggestion.suggestedRole) return;
    handleOverrideBlockGender(
      suggestion.blockId,
      semanticRoleToGender(suggestion.suggestedRole)
    );
    handleDismissSemanticSuggestion(suggestion.blockId);
  };

  const handleSkipSemanticBlock = (blockId: number) => {
    handleRemoveQueueBlock(blockId);
    // Queue IDs shift after deletion, so clear pending stale suggestion badges.
    setSemanticSuggestions({});
    setSemanticMeta(null);
  };

  const persistOcrResultNow = (nextResult: OcrRunResult) => {
    ocrResultRef.current = nextResult;
    setOcrResult(nextResult);
    if (activePageRef.current) {
      const cacheKey = `${activePageRef.current.id}:${ocrLangRef.current}:${contrastRef.current}`;
      touchOcrCacheKey(cacheKey);
      ocrCacheRef.current.set(cacheKey, nextResult);
      if (
        !fullPageOcrRef.current ||
        fullPageOcrRef.current.pageId === activePageRef.current.id
      ) {
        const fullKey = `${activePageRef.current.id}:${ocrLangRef.current}:${contrastRef.current}:${settingsRef.current.pipelineMode}`;
        fullPageOcrRef.current = {
          pageId: activePageRef.current.id,
          cacheKey: fullKey,
          result: nextResult,
        };
        persistedFullPageOcr = fullPageOcrRef.current;
      }
    }
  };

  const syncActivePageSnapshot = useCallback((blocks: OcrGroupedBlock[]) => {
    const page = activePageRef.current;
    const ts = tileSetRef.current;
    if (!page || !ts) return;
    const snapKey = buildPageSnapshotKey(page.title, ts.width, ts.totalHeight);
    savePageSnapshot(snapKey, page.title, blocks);
  }, []);

  const handleSaveTrainingAll = async () => {
    if (savingTrainingBusy) return;
    setSavingTrainingBusy(true);
    try {
      const blocks = ocrResultRef.current?.groupedBlocks;
      if (blocks && blocks.length > 0 && activePageRef.current && tileSetRef.current) {
        syncActivePageSnapshot(blocks);
      }
      const ok = await persistCorrectionsToServer();
      const timeStr = new Date().toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setTrainingStatus(
        ok
          ? `Сохранено в память и файл (${timeStr})`
          : `Сохранено в память браузера (${timeStr})`
      );
    } finally {
      setSavingTrainingBusy(false);
    }
  };

  const handleRunSingleCropOcr = async (
    bbox: { x0: number; y0: number; x1: number; y1: number },
    target: 'edit' | 'add'
  ) => {
    const ts = tileSetRef.current;
    if (!ts || singleCropOcrBusy) return;
    setSingleCropOcrBusy(true);
    setTrainingStatus('Распознавание текста в выбранной рамке...');
    try {
      // Pass the user's drawn bbox directly — the adaptive contour engine automatically ignores
      // overlapped bubble borders/spikes, handles colored/dark fills, and hugs every line with margin.
      const ocr = await runOcrOnSingleCropWithMeta(
        ts,
        bbox,
        ocrLangRef.current,
        getUserLearnedWordSet(),
        { expandPx: 0 }
      );
      const corrected = applyCorrectionsToText(ocr.text, { fontStyle: ocr.fontStyle });
      if (target === 'edit') {
        setEditDraftText(corrected.text);
        if (ocr.contourPolygon && ocr.contourPolygon.length >= 3 && editingBlockId !== null) {
          const prevRes = ocrResultRef.current;
          if (prevRes) {
            const nextBlocks = prevRes.groupedBlocks.map((b) =>
              b.id === editingBlockId ? { ...b, contourPolygon: ocr.contourPolygon } : b
            );
            const nextResult: OcrRunResult = { ...prevRes, groupedBlocks: nextBlocks };
            ocrResultRef.current = nextResult;
            setOcrResult(nextResult);
          }
        }
      } else {
        setAddDraftText(corrected.text);
        setAddDraftContour(
          ocr.contourPolygon && ocr.contourPolygon.length >= 3 ? ocr.contourPolygon : undefined
        );
      }
      setTrainingStatus(
        corrected.text
          ? 'Текст рамки распознан — проверьте и сохраните'
          : 'Текст не найден — попробуйте расширить рамку'
      );
    } catch {
      setTrainingStatus('Ошибка распознавания выбранной рамки');
    } finally {
      setSingleCropOcrBusy(false);
    }
  };

  const handleStartTemplateCapture = (bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }) => {
    const ts = tileSetRef.current;
    if (!ts) return;
    const sw = Math.max(8, Math.round(bbox.x1 - bbox.x0));
    const sh = Math.max(8, Math.round(bbox.y1 - bbox.y0));
    const c = document.createElement('canvas');
    c.width = Math.min(128, sw);
    c.height = Math.min(128, sh);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    drawTileSetRegion(ts, bbox.x0, bbox.y0, sw, sh, ctx, 0, 0, c.width, c.height);
    const fp = extractFrameFingerprintFromCanvas(c);
    const suggestedShape = suggestFrameShape(fp);
    let previewDataUrl: string | undefined;
    try {
      const thumb = document.createElement('canvas');
      const maxTw = 112;
      const maxTh = 68;
      const ratio = Math.min(maxTw / sw, maxTh / sh, 1);
      thumb.width = Math.max(24, Math.round(sw * ratio));
      thumb.height = Math.max(18, Math.round(sh * ratio));
      const tctx = thumb.getContext('2d');
      if (tctx) {
        drawTileSetRegion(ts, bbox.x0, bbox.y0, sw, sh, tctx, 0, 0, thumb.width, thumb.height);
        previewDataUrl = thumb.toDataURL('image/jpeg', 0.72);
      }
    } catch {
      previewDataUrl = undefined;
    }
    setAddFormOpen(false);
    setTextTrainerDraft(null);
    setEditingBlockId(null);
    setFrameTemplateDraft({
      bbox,
      fingerprint: fp,
      label: '',
      role: suggestedShape === 'rect' || suggestedShape === 'dark_box' || suggestedShape === 'system' || suggestedShape === 'caption' ? 'neutral' : 'auto_character',
      shape: suggestedShape,
      previewDataUrl,
    });
    setTrainingStatus('Рамка захвачена — проверьте вид окна и роль («Авто М/Ж» или «Рассказчик»)');
  };

  const handleStartTextTrainer = async (bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }) => {
    const ts = tileSetRef.current;
    if (!ts) return;
    setAddFormOpen(false);
    setFrameTemplateDraft(null);
    setEditingBlockId(null);

    // Find what the full-page scanner already read inside this region
    const scanRes = ocrResultRef.current;
    let scannedHint = '';
    if (scanRes) {
      const overlappingLines = scanRes.lines
        .filter((ln) => boxesOverlapRatio(ln.bbox, bbox) > 0.35 && ln.text.trim())
        .sort((a, b) => {
          if (Math.abs(a.bbox.y0 - b.bbox.y0) > 8) return a.bbox.y0 - b.bbox.y0;
          return directionRef.current === 'rtl' ? b.bbox.x0 - a.bbox.x0 : a.bbox.x0 - b.bbox.x0;
        });
      if (overlappingLines.length > 0) {
        scannedHint = joinHyphenatedWraps(overlappingLines.map((ln) => ln.text.trim()).join(' '));
      } else {
        let bestBlkOverlap = 0;
        for (const blk of scanRes.groupedBlocks) {
          if (!blk.bbox) continue;
          const ov = boxesOverlapRatio(blk.bbox, bbox);
          if (ov > 0.35 && ov > bestBlkOverlap && blk.text.trim()) {
            bestBlkOverlap = ov;
            scannedHint = blk.text.trim();
          }
        }
      }
    }

    setTextTrainerDraft({
      bbox,
      ocrText: scannedHint,
      correctedText: scannedHint,
      scannedHint: scannedHint || undefined,
      loading: true,
    });
    setTrainingStatus('Распознавание образца текста (без добавления озвучки)...');
    try {
      const userWords = getUserLearnedWordSet();
      const ocr = await runOcrOnSingleCropWithMeta(
        ts,
        bbox,
        ocrLangRef.current,
        userWords,
        { expandPx: 0 }
      );
      const cleanedHint = scannedHint
        ? verifyAndRepairTextWithDictionary(joinHyphenatedWraps(scannedHint), {
            fontStyle: ocr.fontStyle,
            userWords,
          }).text
        : '';
      const rawEffective = ocr.text
        ? applyCorrectionsToText(ocr.text, { fontStyle: ocr.fontStyle }).text
        : cleanedHint;
      const effectiveOcr = rawEffective;
      setTextTrainerDraft({
        bbox,
        ocrText: effectiveOcr,
        correctedText: effectiveOcr,
        scannedHint: cleanedHint || undefined,
        fontStyle: ocr.fontStyle,
        loading: false,
      });
      if (ocr.text) {
        setTrainingStatus('Исправьте текст ниже и нажмите «Запомнить слово»');
      } else if (cleanedHint) {
        setTrainingStatus(
          `Подставлено из скана страницы: «${cleanedHint}» — исправьте и запомните`
        );
      } else {
        setTrainingStatus(
          'OCR не увидел текст — введите оба поля или нажмите «Добавить как реплику»'
        );
      }
    } catch {
      setTextTrainerDraft({
        bbox,
        ocrText: scannedHint,
        correctedText: scannedHint,
        scannedHint: scannedHint || undefined,
        loading: false,
      });
      setTrainingStatus(
        scannedHint
          ? 'Подставлено из скана страницы — исправьте и запомните'
          : 'Ошибка распознавания образца текста'
      );
    }
  };

  // Interactive frame drag / 8-handle resize listeners (Training mode)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = frameDragRef.current;
      if (!drag) return;
      const scale = Math.max(0.05, displayScaleRef.current);
      const dx = (e.clientX - drag.startClientX) / scale;
      const dy = (e.clientY - drag.startClientY) / scale;
      if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) drag.didMove = true;

      const maxW = canvasDims.w || 2000;
      const maxH = canvasDims.h || 20000;
      const minSize = 18;
      let { x0, y0, x1, y1 } = drag.origBbox;

      if (drag.handle === 'move') {
        const w = x1 - x0;
        const h = y1 - y0;
        x0 = Math.max(0, Math.min(maxW - w, x0 + dx));
        y0 = Math.max(0, Math.min(maxH - h, y0 + dy));
        x1 = x0 + w;
        y1 = y0 + h;
      } else {
        if (drag.handle.includes('w')) x0 = Math.max(0, Math.min(x1 - minSize, x0 + dx));
        if (drag.handle.includes('e')) x1 = Math.min(maxW, Math.max(x0 + minSize, x1 + dx));
        if (drag.handle.includes('n')) y0 = Math.max(0, Math.min(y1 - minSize, y0 + dy));
        if (drag.handle.includes('s')) y1 = Math.min(maxH, Math.max(y0 + minSize, y1 + dy));
      }

      const rounded = {
        x0: Math.round(x0),
        y0: Math.round(y0),
        x1: Math.round(x1),
        y1: Math.round(y1),
      };
      drag.currentBbox = rounded;
      setDraggedFramePreview({ blockId: drag.blockId, bbox: rounded });
    };

    const onUp = () => {
      const drag = frameDragRef.current;
      if (!drag) return;
      frameDragRef.current = null;
      setDraggedFramePreview(null);
      if (!drag.didMove) return;

      const prev = ocrResultRef.current;
      if (!prev) return;
      const nextBlocks = prev.groupedBlocks.map((b) =>
        b.id === drag.blockId
          ? { ...b, bbox: { ...drag.currentBbox }, contourPolygon: undefined }
          : b
      );
      const nextResult: OcrRunResult = { ...prev, groupedBlocks: nextBlocks };
      persistOcrResultNow(nextResult);
      syncActivePageSnapshot(nextBlocks);
      setTrainingStatus(
        `Рамка #${drag.blockId} обновлена (${drag.currentBbox.x1 - drag.currentBbox.x0}×${drag.currentBbox.y1 - drag.currentBbox.y0} px)`
      );
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [canvasDims.w, canvasDims.h, syncActivePageSnapshot]);

  const captureAndSaveBehaviorTemplate = (
    bbox: { x0: number; y0: number; x1: number; y1: number },
    opts: {
      role: FrameTemplateRole;
      label: string;
      verticalMergeBoost?: number;
      paddingExpandPx?: number;
    }
  ): boolean => {
    const tileSet = tileSetRef.current;
    if (!tileSet) return false;
    const expanded = expandBboxToEnclosingFrame(tileSet, bbox);
    const box = expanded.bbox;
    const sw = Math.max(12, Math.round(box.x1 - box.x0));
    const sh = Math.max(12, Math.round(box.y1 - box.y0));

    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = Math.min(96, sw);
    sampleCanvas.height = Math.min(96, sh);
    const sctx = sampleCanvas.getContext('2d');
    if (!sctx) return false;
    drawTileSetRegion(
      tileSet,
      box.x0,
      box.y0,
      sw,
      sh,
      sctx,
      0,
      0,
      sampleCanvas.width,
      sampleCanvas.height
    );
    const fp = extractFrameFingerprintFromCanvas(sampleCanvas);

    let previewDataUrl: string | undefined;
    try {
      const thumb = document.createElement('canvas');
      const maxThumbW = 120;
      const maxThumbH = 90;
      const tScale = Math.min(1, maxThumbW / sw, maxThumbH / sh);
      thumb.width = Math.max(24, Math.round(sw * tScale));
      thumb.height = Math.max(24, Math.round(sh * tScale));
      const tctx = thumb.getContext('2d');
      if (tctx) {
        drawTileSetRegion(tileSet, box.x0, box.y0, sw, sh, tctx, 0, 0, thumb.width, thumb.height);
        previewDataUrl = thumb.toDataURL('image/jpeg', 0.78);
      }
    } catch {
      previewDataUrl = undefined;
    }

    const mappedShape: FrameShape =
      expanded.detectedShape === 'rect_box'
        ? 'rect'
        : expanded.detectedShape === 'spiky'
          ? 'spiky'
          : suggestFrameShape(fp);

    const nextDb = recordFrameTemplate({
      label: opts.label,
      role: opts.role,
      shape: mappedShape,
      previewDataUrl,
      fingerprint: fp,
      forceSingleBlock: true,
      verticalMergeBoost: opts.verticalMergeBoost,
      paddingExpandPx: opts.paddingExpandPx,
    });
    setCorrectionsDb(nextDb);
    void persistCorrectionsToServer(nextDb);
    return true;
  };

  const toggleMergeSelection = (blockId: number) => {
    setMergeSelectedIds((prev) =>
      prev.includes(blockId) ? prev.filter((id) => id !== blockId) : [...prev, blockId]
    );
  };

  const handleCommitMergeBlocks = async () => {
    const prev = ocrResultRef.current;
    if (!prev || mergeSelectedIds.length < 2) return;
    const selectedSet = new Set(mergeSelectedIds);
    const chosen = prev.groupedBlocks.filter((b) => selectedSet.has(b.id));
    if (chosen.length < 2) return;

    const sorted = [...chosen].sort((a, b) => {
      const ay = a.bbox?.y0 ?? a.id * 10;
      const by = b.bbox?.y0 ?? b.id * 10;
      if (Math.abs(ay - by) > 24) return ay - by;
      return (a.bbox?.x0 ?? 0) - (b.bbox?.x0 ?? 0);
    });

    const withBox = sorted.filter((b) => Boolean(b.bbox));
    const mergedBbox =
      withBox.length > 0
        ? {
            x0: Math.min(...withBox.map((b) => b.bbox!.x0)),
            y0: Math.min(...withBox.map((b) => b.bbox!.y0)),
            x1: Math.max(...withBox.map((b) => b.bbox!.x1)),
            y1: Math.max(...withBox.map((b) => b.bbox!.y1)),
          }
        : undefined;

    // Вычисляем безопасный коэффициент вертикальной склейки по реальному зазору между кусками
    let computedBoost = 1.6;
    if (withBox.length >= 2) {
      let maxRatio = 1.6;
      for (let i = 1; i < withBox.length; i++) {
        const a = withBox[i - 1].bbox!;
        const b = withBox[i].bbox!;
        const gap = Math.max(0, b.y0 - a.y1);
        const avgH = Math.max(16, (a.y1 - a.y0 + (b.y1 - b.y0)) / 2);
        const ratio = Math.max(1.6, Math.min(2.2, (gap / avgH) * 1.15 + 1.0));
        if (ratio > maxRatio) maxRatio = ratio;
      }
      computedBoost = Number(maxRatio.toFixed(2));
    }

    const combinedRawText = sorted
      .map((b) => b.text.trim())
      .filter(Boolean)
      .join(' ');
    const correctedCombined = applyCorrectionsToText(combinedRawText);
    const mergedGender: SpeakerGender = sorted.some((b) => b.gender === 'female')
      ? 'female'
      : sorted.some((b) => b.gender === 'male')
        ? 'male'
        : 'neutral';

    const insertIdx = Math.min(
      ...prev.groupedBlocks
        .map((b, i) => (selectedSet.has(b.id) ? i : Infinity))
        .filter(Number.isFinite)
    );

    const remaining = prev.groupedBlocks.filter((b) => !selectedSet.has(b.id));
    const mergedBlock: OcrGroupedBlock = {
      ...sorted[0],
      text: correctedCombined.text,
      gender: mergedGender,
      genderReason: `Объединено вручную (${sorted.length} фрагм.)`,
      bbox: mergedBbox,
    };
    remaining.splice(Math.min(insertIdx, remaining.length), 0, mergedBlock);
    const reindexed = remaining.map((b, i) => ({ ...b, id: i + 1 }));
    const nextResult: OcrRunResult = { ...prev, groupedBlocks: reindexed };
    persistOcrResultNow(nextResult);
    syncActivePageSnapshot(reindexed);

    let savedRuleNote = '';
    if (mergeRememberRule && mergedBbox) {
      const ok = captureAndSaveBehaviorTemplate(mergedBbox, {
        role: mergedGender === 'neutral' ? 'neutral' : 'auto_character',
        label: `Единое облако (${sorted.length} ч.)`,
        verticalMergeBoost: computedBoost,
        paddingExpandPx: 6,
      });
      if (ok) {
        savedRuleNote = ` · правило сохранено (×${computedBoost.toFixed(1)}, +6px)`;
      }
    }

    const newId = Math.min(insertIdx, reindexed.length - 1) + 1;
    setMergeSelectedIds([]);
    setMergeRememberRule(false);
    setTrainingToolMode('none');
    setSelectedBlockId(newId);
    setTrainingStatus(`Объединено ${sorted.length} рамок в #${newId}${savedRuleNote}`);

    try {
      await warmUpAllVoices({ voiceProfiles: voiceProfilesRef.current });
      await prefetchBlockWav({
        block: reindexed[newId - 1],
        lang: ocrLangRef.current,
        voiceMode: voiceModeRef.current,
        rate: settingsRef.current.speechRate,
        voiceProfiles: voiceProfilesRef.current,
        expressiveMode: settingsRef.current.expressiveMode,
      });
    } catch {
      // Аудио пересчитается при запуске
    }
  };

  const openEditBlock = (block: OcrGroupedBlock) => {
    setEditingBlockId(block.id);
    setEditDraftText(block.text);
    setEditDraftGender(block.gender);
    setEditDraftPosition(String(block.id));
    setEditRememberRule(false);
    editOrigBboxRef.current = block.bbox ? { ...block.bbox } : null;
    setAddFormOpen(false);
    setFrameTemplateDraft(null);
    setTextTrainerDraft(null);
    setSelectedBlockId(block.id);
  };

  const handleSaveEditedBlock = async (blockId: number) => {
    const prev = ocrResultRef.current;
    if (!prev) return;
    const oldIndex = prev.groupedBlocks.findIndex((b) => b.id === blockId);
    if (oldIndex === -1) return;
    const oldBlock = prev.groupedBlocks[oldIndex];
    const nextText = editDraftText.trim();
    if (!nextText) return;

    const total = prev.groupedBlocks.length;
    const parsedPos = parseInt(editDraftPosition, 10);
    const targetIdx = Number.isFinite(parsedPos)
      ? Math.max(0, Math.min(total - 1, parsedPos - 1))
      : oldIndex;

    const roleLabel =
      editDraftGender === 'female'
        ? 'Женский голос (обучение)'
        : editDraftGender === 'male'
          ? 'Мужской голос (обучение)'
          : 'Рассказчик (обучение)';

    const updatedBlock: OcrGroupedBlock = {
      ...oldBlock,
      text: nextText,
      gender: editDraftGender,
      genderReason: roleLabel,
    };

    const reordered = [...prev.groupedBlocks];
    reordered.splice(oldIndex, 1);
    reordered.splice(targetIdx, 0, updatedBlock);
    const reindexed = reordered.map((b, i) => ({ ...b, id: i + 1 }));
    const nextResult: OcrRunResult = { ...prev, groupedBlocks: reindexed };
    persistOcrResultNow(nextResult);
    syncActivePageSnapshot(reindexed);

    // Record correction rule for future scans ("было -> стало")
    if (oldBlock.text.trim() !== nextText) {
      recordTextCorrection({
        from: oldBlock.text.trim(),
        to: nextText,
        gender: editDraftGender,
        note: `Обучение (${activePageRef.current?.title || 'страница'})`,
      });
    }

    // Сохраняем строгое правило для похожих облаков только по явной галочке пользователя
    if (editRememberRule && oldBlock.bbox) {
      const orig = editOrigBboxRef.current;
      const expandPx = orig
        ? Math.max(
            0,
            Math.min(
              16,
              Math.round(
                Math.max(
                  orig.x0 - oldBlock.bbox.x0,
                  orig.y0 - oldBlock.bbox.y0,
                  oldBlock.bbox.x1 - orig.x1,
                  oldBlock.bbox.y1 - orig.y1,
                  0
                )
              )
            )
          )
        : 6;
      captureAndSaveBehaviorTemplate(oldBlock.bbox, {
        role: editDraftGender === 'neutral' ? 'neutral' : 'auto_character',
        label: editDraftGender === 'neutral' ? 'Рамка Рассказчика (правило)' : 'Облако М/Ж (правило)',
        verticalMergeBoost: 1.6,
        paddingExpandPx: expandPx > 0 ? expandPx : 4,
      });
    }

    const newId = targetIdx + 1;
    setEditingBlockId(null);
    setEditRememberRule(false);
    editOrigBboxRef.current = null;
    setSelectedBlockId(newId);
    setResynthesizingId(newId);
    setTrainingStatus(`Пересчёт аудио #${newId}...`);

    try {
      await warmUpAllVoices({ voiceProfiles: voiceProfilesRef.current });
      await prefetchBlockWav({
        block: reindexed[targetIdx],
        lang: ocrLangRef.current,
        voiceMode: voiceModeRef.current,
        rate: settingsRef.current.speechRate,
        voiceProfiles: voiceProfilesRef.current,
        expressiveMode: settingsRef.current.expressiveMode,
      });
      setTrainingStatus(`Сохранено и озвучено: #${newId}`);
    } catch {
      setTrainingStatus(`Текст #${newId} сохранён (аудио пересчитается при запуске)`);
    } finally {
      setResynthesizingId(null);
    }
  };

  const openAddBlockForm = (
    bbox: { x0: number; y0: number; x1: number; y1: number } | null = null
  ) => {
    const count = ocrResultRef.current?.groupedBlocks.length ?? 0;
    setEditingBlockId(null);
    setFrameTemplateDraft(null);
    setTextTrainerDraft(null);
    setAddDraftBbox(bbox);
    setAddDraftContour(undefined);
    setAddDraftText('');
    setAddDraftGender('male');
    setAddDraftPosition(String(count + 1));
    setAddFormOpen(true);
  };

  const handleInsertNewBlock = async () => {
    const nextText = addDraftText.trim();
    if (!nextText) return;
    const prev: OcrRunResult = ocrResultRef.current || {
      modeUsed: settingsRef.current.pipelineMode,
      lines: [],
      groupedBlocks: [],
      warnings: [],
      elapsedMs: 0,
    };

    const total = prev.groupedBlocks.length;
    const parsedPos = parseInt(addDraftPosition, 10);
    // Insert at 1-based position: e.g. entering 56 puts new block at #56 and shifts old #56 -> #57
    const targetIdx = Number.isFinite(parsedPos)
      ? Math.max(0, Math.min(total, parsedPos - 1))
      : total;

    const roleLabel =
      addDraftGender === 'female'
        ? 'Женский голос (добавлено)'
        : addDraftGender === 'male'
          ? 'Мужской голос (добавлено)'
          : 'Рассказчик (добавлено)';

    const newBlock: OcrGroupedBlock = {
      id: targetIdx + 1,
      text: nextText,
      gender: addDraftGender,
      genderReason: roleLabel,
      emotion: addDraftGender === 'neutral' ? 'narration' : 'calm',
      aiConfidence: 100,
      confidence: 100,
      bbox: addDraftBbox ?? undefined,
      ...(addDraftContour && addDraftContour.length >= 3 ? { contourPolygon: addDraftContour } : {}),
    };

    const nextList = [...prev.groupedBlocks];
    nextList.splice(targetIdx, 0, newBlock);
    const reindexed = nextList.map((b, i) => ({ ...b, id: i + 1 }));
    const nextResult: OcrRunResult = { ...prev, groupedBlocks: reindexed };
    persistOcrResultNow(nextResult);
    syncActivePageSnapshot(reindexed);

    // Persist missed bubble sample so re-scanning restores it automatically
    const snapKey =
      activePageRef.current && tileSetRef.current
        ? buildPageSnapshotKey(
            activePageRef.current.title,
            tileSetRef.current.width,
            tileSetRef.current.totalHeight
          )
        : undefined;
    recordMissedBubble({
      pageKey: snapKey,
      pageTitle: activePageRef.current?.title,
      text: nextText,
      gender: addDraftGender,
      bbox: addDraftBbox ?? undefined,
    });

    const insertedId = targetIdx + 1;
    setAddFormOpen(false);
    setAddDraftText('');
    setAddDraftBbox(null);
    setAddDraftContour(undefined);
    setSelectedBlockId(insertedId);
    setResynthesizingId(insertedId);
    setTrainingStatus(`Синтез добавленной реплики #${insertedId}...`);

    try {
      await warmUpAllVoices({ voiceProfiles: voiceProfilesRef.current });
      await prefetchBlockWav({
        block: reindexed[targetIdx],
        lang: ocrLangRef.current,
        voiceMode: voiceModeRef.current,
        rate: settingsRef.current.speechRate,
        voiceProfiles: voiceProfilesRef.current,
        expressiveMode: settingsRef.current.expressiveMode,
      });
      setTrainingStatus(`Добавлено на #${insertedId} и готово к озвучке`);
    } catch {
      setTrainingStatus(`Добавлено на #${insertedId} (аудио создастся при запуске)`);
    } finally {
      setResynthesizingId(null);
    }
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
        // Clean video export without burned subtitles or bubble highlights
        burnSubtitles: false,
        highlightBubble: false,
        signal: ctrl.signal,
        onStatus: (label, pct) => setExportProgress({ label, pct }),
        onDownloadProgress: (info) => setDownloadProgress(info),
      });

      setScanStatus('Оптимизация экспорта MP4...');
      const mp4Blob = await convertRecordingToMp4(res.blob);
      const finalMime = mp4Blob.type || (res.blob.type.includes('mp4') ? 'video/mp4' : 'video/webm');
      const extLabel = finalMime.includes('mp4') ? 'MP4' : 'WEBM';

      await onSaveMediaItem({
        id: `video-${Date.now()}`,
        kind: 'video',
        title: `${activeSeries.title} · ${activePage.title}`,
        createdAt: Date.now(),
        sizeBytes: mp4Blob.size,
        durationSec: res.durationSec,
        blocksCount: ocrResult.groupedBlocks.length,
        transcriptText: res.transcriptText,
        mimeType: finalMime,
        blob: mp4Blob,
        thumbnailDataUrl: res.thumbnailDataUrl,
      });

      setScanStatus(`${extLabel} (${res.durationSec} с) сохранён в «Сохранённые»`);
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

  const sidePad = viewportWidth < 640 ? 20 : 114;
  const baseDisplayWidth = Math.max(240, viewportWidth - sidePad);
  const fitMaxH = typeof window !== 'undefined' ? Math.max(360, window.innerHeight - 130) : 580;
  const fitScale = Math.min(
    Math.max(240, viewportWidth - sidePad) / Math.max(1, canvasDims.w),
    fitMaxH / Math.max(1, canvasDims.h)
  );
  const displayWidth =
    zoomMode === 'zoom'
      ? Math.round(baseDisplayWidth * (zoomPercent / 100))
      : Math.max(220, Math.round(canvasDims.w * fitScale));
  const blockContourPaths = useMemo(() => {
    const map = new Map<number, string>();
    const ts = tileSetRef.current;
    if (!ts || !ocrResult?.groupedBlocks) return map;
    for (const block of ocrResult.groupedBlocks) {
      if (!block.bbox) continue;
      const path = buildFlowingTextOutlinePath(ts, block.bbox, block.contourPolygon);
      if (path) map.set(block.id, path);
    }
    return map;
  }, [ocrResult, canvasDims.w, canvasDims.h]);

  const addDraftContourPath = useMemo(() => {
    const ts = tileSetRef.current;
    if (!ts || !addDraftBbox) return null;
    return buildFlowingTextOutlinePath(ts, addDraftBbox, addDraftContour);
  }, [addDraftBbox, addDraftContour, canvasDims.w, canvasDims.h]);

  const displayScale = displayWidth / Math.max(1, canvasDims.w);
  displayScaleRef.current = displayScale;

  const activeSubtitleBlock =
    ocrResult?.groupedBlocks.find((b) => b.id === (speakingBlockId ?? selectedBlockId)) || null;

  // LEFT SIDEBAR CONTROLS (portaled into App left sidebar)
  const leftControls = (
    <div className="space-y-3">
      {isTrainingMode ? (
        <div className="space-y-2 rounded-xl border border-[#2563EB]/40 bg-[#161E2E] p-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <GraduationCap className="h-3.5 w-3.5 text-[#3B82F6]" />
            <span>База правок</span>
          </div>

          <div className="grid grid-cols-4 gap-1 text-[9.5px]">
            <div className="rounded-lg border border-[#243044] bg-[#0B0F17] px-1 py-1.5 text-center">
              <div className="text-[#64748B]">Слова</div>
              <div className="font-mono-tabular text-sm font-semibold text-white">
                {correctionsDb.textRules.length}
              </div>
            </div>
            <div className="rounded-lg border border-[#243044] bg-[#0B0F17] px-1 py-1.5 text-center">
              <div className="text-[#64748B]">Окна</div>
              <div className="font-mono-tabular text-sm font-semibold text-white">
                {correctionsDb.missedBubbles.length}
              </div>
            </div>
            <div className="rounded-lg border border-[#243044] bg-[#0B0F17] px-1 py-1.5 text-center">
              <div className="text-[#64748B]">Рамки</div>
              <div className="font-mono-tabular text-sm font-semibold text-white">
                {correctionsDb.frameTemplates.length}
              </div>
            </div>
            <div className="rounded-lg border border-[#EF4444]/30 bg-[#0B0F17] px-1 py-1.5 text-center">
              <div className="text-[#FCA5A5]">Игнор</div>
              <div className="font-mono-tabular text-sm font-semibold text-white">
                {correctionsDb.ignoredRegions.length}
              </div>
            </div>
          </div>

          <div className="space-y-1.5 rounded-lg border border-[#243044] bg-[#0B0F17] p-2 text-[10px]">
            <div className="text-center text-[#94A3B8]">
              Словарь:{' '}
              <span className="font-mono-tabular font-semibold text-[#E2E8F0]">
                {dictStats.totalCount.toLocaleString('ru-RU')}
              </span>{' '}
              слов
              {dictStats.customCount > 0 && (
                <span className="ml-1 text-[#60A5FA]">
                  (+{dictStats.customCount.toLocaleString('ru-RU')})
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => setCatalogModal({ open: true, tab: 'dictionary' })}
                className="rounded-md border border-[#334155] bg-[#161E2E] px-1.5 py-1 text-[10px] font-semibold text-[#93C5FD] transition-colors hover:border-[#3B82F6] hover:text-white"
              >
                Словарь ±
              </button>
              <button
                type="button"
                onClick={() => setCatalogModal({ open: true, tab: 'windows' })}
                className="rounded-md border border-[#334155] bg-[#161E2E] px-1.5 py-1 text-[10px] font-semibold text-[#6EE7B7] transition-colors hover:border-[#10B981] hover:text-white"
              >
                Справочник окон
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCatalogModal({ open: true, tab: 'gender' })}
              className="w-full rounded-md border border-[#334155] bg-[#161E2E] px-1.5 py-1 text-[10px] font-semibold text-[#D8B4FE] transition-colors hover:border-[#A855F7] hover:text-white"
            >
              Справочник голоса (М / Ж)
            </button>
          </div>

          <button
            type="button"
            disabled={savingTrainingBusy}
            onClick={() => void handleSaveTrainingAll()}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#10B981] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#059669] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingTrainingBusy ? 'Сохранение...' : 'Сохранить обучение'}</span>
          </button>

          {correctionsDb.frameTemplates.length > 0 && (
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-[#243044] bg-[#0B0F17] p-1.5">
              <div className="px-1 text-[9.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                Шаблоны рамок
              </div>
              {correctionsDb.frameTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10.5px] text-[#E2E8F0] hover:bg-[#161E2E]"
                >
                  <WindowShapePreview
                    shape={tpl.shape}
                    fingerprint={tpl.fingerprint}
                    previewDataUrl={tpl.previewDataUrl}
                    size="sm"
                    showTextSample={false}
                  />
                  <span className="min-w-0 flex-1 truncate">{tpl.label}</span>
                  <span
                    className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${
                      tpl.role === 'neutral'
                        ? 'bg-[#F59E0B]/20 text-[#FBBF24]'
                        : tpl.role === 'female'
                          ? 'bg-[#EC4899]/20 text-[#F9A8D4]'
                          : tpl.role === 'male'
                            ? 'bg-[#38BDF8]/20 text-[#7DD3FC]'
                            : 'bg-[#3B82F6]/20 text-[#93C5FD]'
                    }`}
                  >
                    {tpl.role === 'neutral'
                      ? 'Расск.'
                      : tpl.role === 'female'
                        ? 'Жен.'
                        : tpl.role === 'male'
                          ? 'Муж.'
                          : 'М/Ж'}
                  </span>
                  <button
                    type="button"
                    aria-label="Удалить шаблон рамки"
                    onClick={() => {
                      const nextDb = removeFrameTemplate(tpl.id);
                      void persistCorrectionsToServer(nextDb);
                      setTrainingStatus(`Шаблон «${tpl.label}» удалён`);
                    }}
                    className="text-[#64748B] hover:text-[#FCA5A5]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {correctionsDb.ignoredRegions.length > 0 && (
            <div className="max-h-24 space-y-1 overflow-y-auto pr-0.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#FCA5A5]">
                Игнорируемые зоны ({correctionsDb.ignoredRegions.length})
              </div>
              {correctionsDb.ignoredRegions.slice(0, 6).map((ig) => (
                <div
                  key={ig.id}
                  className="flex items-center justify-between gap-1.5 rounded border border-[#EF4444]/30 bg-[#0B0F17] px-1.5 py-1 text-[10px] text-[#CBD5E1]"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {ig.reasonText ? `× ${ig.reasonText}` : '× Пустая область'}
                  </span>
                  <button
                    type="button"
                    aria-label="Убрать из игнорируемых зон"
                    onClick={() => {
                      const nextDb = removeIgnoredRegion(ig.id);
                      setCorrectionsDb(nextDb);
                      void persistCorrectionsToServer(nextDb);
                      setTrainingStatus('Зона убрана из игнорируемых');
                    }}
                    className="shrink-0 text-[#64748B] hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                exportCorrectionsJsonFile();
                setTrainingStatus('Единый пакет Manga-AI-annotations.json скачан');
              }}
              className="flex items-center justify-center gap-1 rounded-lg bg-[#2563EB] px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
            >
              <Download className="h-3 w-3" />
              <span>Экспорт</span>
            </button>
            <button
              type="button"
              onClick={() => correctionsImportRef.current?.click()}
              className="flex items-center justify-center gap-1 rounded-lg border border-[#243044] bg-[#0B0F17] px-2 py-1.5 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#1E293B]"
            >
              <Upload className="h-3 w-3" />
              <span>Импорт</span>
            </button>
            <input
              ref={correctionsImportRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void file.text().then(async (raw) => {
                  try {
                    const parsed = JSON.parse(raw) as { format?: string };
                    if (parsed.format === 'manga-ai-annotation-pack') {
                      setTrainingStatus('Импорт общего пакета Manga AI и обучающего набора...');
                      const result = await importMangaAiAnnotationPack(file, 'merge');
                      const next = loadCorrectionsDb();
                      handleCorrectionsDbUpdated(next);
                      setTrainingStatus(
                        result.imageCount > 0
                          ? `Импортировано: ${result.imageCount} стр., ${result.annotationCount} областей, ${next.textRules.length} правил, ${next.frameTemplates.length} рамок`
                          : `Импортирован общий пакет (${result.sharedDataKeys} разделов): ${next.textRules.length} правил, ${next.frameTemplates.length} рамок`
                      );
                      return;
                    }
                    const next = importCorrectionsJsonText(raw);
                    handleCorrectionsDbUpdated(next);
                    await persistCorrectionsToServer(next);
                    setTrainingStatus(
                      `Импортирован старый JSON: ${next.textRules.length} правил, ${next.missedBubbles.length} окон, ${next.frameTemplates.length} рамок`
                    );
                  } catch (err) {
                    setTrainingStatus(
                      err instanceof Error ? err.message : 'Ошибка чтения JSON файла'
                    );
                  }
                });
                e.target.value = '';
              }}
            />
          </div>

          <button
            type="button"
            disabled={
              correctionsDb.textRules.length === 0 &&
              correctionsDb.missedBubbles.length === 0 &&
              correctionsDb.frameTemplates.length === 0 &&
              correctionsDb.ignoredRegions.length === 0 &&
              Object.keys(correctionsDb.pageSnapshots).length === 0
            }
            onClick={() => {
              clearCorrectionsDb();
              setTrainingStatus('Локальная база правок очищена');
            }}
            className="w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-2 py-1 text-[10.5px] text-[#94A3B8] hover:border-[#EF4444]/50 hover:text-[#FCA5A5] disabled:opacity-40"
          >
            Сбросить базу правок
          </button>

          <p className="text-[10px] leading-snug text-[#64748B]">
            Правки, рамки и шаблоны сохраняются в единое хранилище Manga AI и экспортируются одним файлом{' '}
            <span className="text-[#94A3B8]">Manga-AI-annotations.json</span>.
          </p>
        </div>
      ) : (
        /* Запись видео */
        <div className="space-y-2">
          <div className="flex items-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 text-xs font-semibold text-white">
            <Video className="h-3.5 w-3.5 text-[#3B82F6]" />
            <span>Запись видео</span>
          </div>

        <button
          type="button"
          disabled={!activePage}
          onClick={() => void handleToggleLiveSessionRecording()}
          className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 ${
            isRecordingSession
              ? 'border-[#EF4444] bg-[#EF4444] text-white hover:bg-[#DC2626]'
              : isRecordingArmed
                ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D] hover:bg-[#F59E0B]/30'
                : 'border-[#243044] bg-[#161E2E] text-[#E2E8F0] hover:border-[#3B82F6]/60 hover:bg-[#1E293B]'
          }`}
        >
          {isRecordingSession ? (
            <>
              <CircleDot className="h-3.5 w-3.5" />
              <span className="font-mono-tabular">
                {isRecordingPaused
                  ? `Пауза (${formatDurationClock(recordingSec)})`
                  : `Стоп запись (${formatDurationClock(recordingSec)})`}
              </span>
            </>
          ) : isRecordingArmed ? (
            <>
              <CircleDot className="h-3.5 w-3.5 text-[#FBBF24]" />
              <span>Ожидает озвучку...</span>
            </>
          ) : (
            <>
              <Film className="h-3.5 w-3.5 text-[#60A5FA]" />
              <span>Запись видео (MP4)</span>
            </>
          )}
        </button>

        <div className="flex items-center justify-between px-1 font-mono-tabular text-[10px] text-[#94A3B8]">
          <span>{VIDEO_PRESET_LABELS[settings.videoQuality]}</span>
          <span>{settings.videoFps} fps · {settings.videoBitrateMbps} Мбит/с</span>
        </div>

        {/* Фоновая музыка (до 5 треков по кругу, входит в запись видео) */}
        <div className="space-y-1.5 rounded-lg border border-[#243044] bg-[#131A26] p-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E2E8F0]">
              <Music className="h-3 w-3 text-[#60A5FA]" />
              <span>Музыка ({bgmTracks.length}/5)</span>
            </div>
            <button
              type="button"
              disabled={bgmTracks.length >= 5}
              onClick={() => bgmInputRef.current?.click()}
              className="flex items-center gap-1 rounded border border-[#243044] bg-[#161E2E] px-1.5 py-0.5 text-[10px] font-medium text-[#CBD5E1] transition-colors hover:border-[#3B82F6]/60 hover:text-white disabled:opacity-40"
            >
              <Plus className="h-2.5 w-2.5" />
              <span>Добавить</span>
            </button>
            <input
              ref={bgmInputRef}
              type="file"
              accept="audio/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  bgmPlayer.addFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
          </div>

          {bgmTracks.length > 0 && (
            <div className="space-y-1 max-h-24 overflow-y-auto pr-0.5">
              {bgmTracks.map((tr, idx) => (
                <div
                  key={tr.id}
                  className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[10.5px] ${
                    idx === bgmActiveIdx && liveReadingActive
                      ? 'bg-[#2563EB]/20 text-[#93C5FD]'
                      : 'bg-[#0F1520] text-[#CBD5E1]'
                  }`}
                >
                  <span className="truncate flex-1" title={tr.name}>
                    {idx + 1}. {tr.name}
                  </span>
                  <button
                    type="button"
                    aria-label={`Удалить трек ${tr.name}`}
                    onClick={() => bgmPlayer.removeTrack(tr.id)}
                    className="shrink-0 text-[#64748B] hover:text-[#F87171]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <Volume2 className="h-3 w-3 shrink-0 text-[#64748B]" />
            <input
              type="range"
              aria-label="Громкость фоновой музыки"
              min="0"
              max="100"
              step="1"
              value={bgmVolumePct}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                setBgmVolumePct(v);
                bgmPlayer.setVolume(v / 100);
              }}
              className="min-w-0 flex-1 accent-[#2563EB]"
            />
            <span className="font-mono-tabular w-8 shrink-0 text-right text-[10px] font-semibold text-white">
              {bgmVolumePct}%
            </span>
          </div>
        </div>
      </div>
      )}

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

      {/* Сканирование всей страницы (ИИ) + Пауза озвучки / Стоп */}
      <div className="space-y-2 pt-1">
        <button
          type="button"
          disabled={!activePage}
          onClick={handleToggleFullPageScan}
          className={`flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold text-white whitespace-nowrap transition-colors disabled:opacity-50 ${
            isScanning
              ? 'bg-[#EF4444] hover:bg-[#DC2626]'
              : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
          }`}
        >
          {isScanning ? (
            <>
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Остановить скан</span>
            </>
          ) : (
            <>
              <ScanText className="h-3.5 w-3.5" />
              <span>Сканировать страницу (ИИ)</span>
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
              synthesizingBlockId === null
            }
            onClick={handlePausePlaybackOnly}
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

        {(isScanning || exportProgress || scanProgress === 1) && (
          <div className="space-y-1 pt-1">
            {(isScanning || exportProgress) && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                <div
                  className="h-full bg-[#2563EB] transition-all duration-150"
                  style={{
                    width: `${
                      exportProgress
                        ? exportProgress.pct
                        : Math.round(scanProgress * 100)
                    }%`,
                  }}
                />
              </div>
            )}
            <div className="truncate font-mono-tabular text-[10px] text-[#94A3B8]">
              {exportProgress ? exportProgress.label : scanStatus}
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

  // RIGHT SIDEBAR CONTROLS (Reader: Параметры диалогов | Training: Инструменты выделения и правки)
  const rightSidebarControls = (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {isTrainingMode ? (
        <div className="shrink-0 space-y-2 rounded-xl border border-[#2563EB]/40 bg-[#161E2E] p-2.5">
          <div className="flex items-center justify-between border-b border-[#243044] pb-1.5 text-xs font-semibold text-white">
            <span className="flex items-center gap-2">
              <Crop className="h-3.5 w-3.5 text-[#3B82F6]" />
              <span>Инструменты обучения</span>
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!activePage}
              onClick={() => {
                setSnippingActive(false);
                setCropRect(null);
                setTrainingToolMode((m) => (m === 'bubble' ? 'none' : 'bubble'));
              }}
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[10.5px] font-semibold transition-colors disabled:opacity-45 ${
                trainingToolMode === 'bubble'
                  ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D]'
                  : 'border-[#2563EB] bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
              }`}
            >
              <Crop className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {trainingToolMode === 'bubble' ? 'Отмена' : 'Выделить окно'}
              </span>
            </button>

            <button
              type="button"
              disabled={!activePage}
              onClick={() => {
                setSnippingActive(false);
                setCropRect(null);
                setTrainingToolMode((m) => (m === 'template' ? 'none' : 'template'));
              }}
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[10.5px] font-semibold transition-colors disabled:opacity-45 ${
                trainingToolMode === 'template'
                  ? 'border-[#10B981] bg-[#10B981]/20 text-[#6EE7B7]'
                  : 'border-[#243044] bg-[#0B0F17] text-[#E2E8F0] hover:border-[#10B981]/60 hover:text-white'
              }`}
            >
              <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {trainingToolMode === 'template' ? 'Отмена' : 'Запомнить рамку'}
              </span>
            </button>

            <button
              type="button"
              disabled={!activePage}
              onClick={() => {
                setSnippingActive(false);
                setCropRect(null);
                setTrainingToolMode((m) => (m === 'text' ? 'none' : 'text'));
              }}
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[10.5px] font-semibold transition-colors disabled:opacity-45 ${
                trainingToolMode === 'text'
                  ? 'border-[#A855F7] bg-[#A855F7]/20 text-[#D8B4FE]'
                  : 'border-[#243044] bg-[#0B0F17] text-[#E2E8F0] hover:border-[#A855F7]/60 hover:text-white'
              }`}
            >
              <Type className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {trainingToolMode === 'text' ? 'Отмена' : 'Обучение текста'}
              </span>
            </button>

            <button
              type="button"
              disabled={!activePage}
              onClick={() => openAddBlockForm(null)}
              className="flex items-center justify-center gap-1 rounded-lg border border-[#243044] bg-[#0B0F17] px-2 py-1.5 text-[10.5px] font-semibold text-[#E2E8F0] hover:border-[#3B82F6]/60 hover:text-white disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Добавить</span>
            </button>
          </div>

          <button
            type="button"
            disabled={!activePage || (ocrResult?.groupedBlocks.length ?? 0) < 2}
            onClick={() => {
              setSnippingActive(false);
              setCropRect(null);
              setEditingBlockId(null);
              setAddFormOpen(false);
              setFrameTemplateDraft(null);
              setTextTrainerDraft(null);
              setMergeSelectedIds([]);
              setMergeRememberRule(false);
              setTrainingToolMode((m) => (m === 'merge' ? 'none' : 'merge'));
            }}
            className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10.5px] font-semibold transition-colors disabled:opacity-45 ${
              trainingToolMode === 'merge'
                ? 'border-[#10B981] bg-[#10B981]/20 text-[#6EE7B7]'
                : 'border-[#243044] bg-[#0B0F17] text-[#E2E8F0] hover:border-[#10B981]/60 hover:text-white'
            }`}
          >
            <Combine className="h-3.5 w-3.5 shrink-0" />
            <span>
              {trainingToolMode === 'merge' ? 'Отменить объединение' : 'Объединить рамки'}
            </span>
          </button>

          <button
            type="button"
            disabled={savingTrainingBusy}
            onClick={() => void handleSaveTrainingAll()}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#10B981] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#059669] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingTrainingBusy ? 'Сохранение...' : 'Сохранить обучение'}</span>
          </button>

          {trainingToolMode === 'bubble' && (
            <div className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-1.5 text-[10.5px] text-[#FCD34D]">
              Протяните рамку вокруг пропущенного облачка — можно будет сразу распознать текст.
            </div>
          )}
          {trainingToolMode === 'template' && (
            <div className="rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-2 py-1.5 text-[10.5px] text-[#6EE7B7]">
              Обведите образец рамки (фон и контур без привязки к тексту). По умолчанию — «Авто (М/Ж)».
            </div>
          )}
          {trainingToolMode === 'text' && (
            <div className="rounded-lg border border-[#A855F7]/40 bg-[#A855F7]/10 px-2 py-1.5 text-[10.5px] text-[#D8B4FE]">
              Обведите слово или фразу — добавит правило замены OCR БЕЗ создания озвучки.
            </div>
          )}
          {trainingToolMode === 'merge' && (
            <div className="space-y-2 rounded-lg border border-[#10B981]/50 bg-[#0B0F17] p-2 text-[10.5px]">
              <div className="font-semibold text-[#6EE7B7]">
                Отметьте 2 или более разорванных кусков (на странице или в списке): выбрано{' '}
                {mergeSelectedIds.length}
              </div>
              <label className="flex cursor-pointer items-start gap-1.5 text-[10px] leading-snug text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={mergeRememberRule}
                  onChange={(e) => setMergeRememberRule(e.target.checked)}
                  className="mt-0.5 accent-[#10B981]"
                />
                <span>
                  Запомнить как правило для похожих облаков (во всех мангах, строго внутри одного
                  контура)
                </span>
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={mergeSelectedIds.length < 2}
                  onClick={() => void handleCommitMergeBlocks()}
                  className="flex flex-1 items-center justify-center gap-1 rounded-md bg-[#10B981] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#059669] disabled:opacity-40"
                >
                  <Check className="h-3 w-3" />
                  <span>Склеить ({mergeSelectedIds.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMergeSelectedIds([]);
                    setMergeRememberRule(false);
                    setTrainingToolMode('none');
                  }}
                  className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1 text-[11px] text-[#CBD5E1] hover:text-white"
                >
                  Отмена
                </button>
              </div>
            </div>
          )}

          {trainingToolMode === 'none' && !addFormOpen && !frameTemplateDraft && !textTrainerDraft && (
            <p className="text-[10px] leading-snug text-[#64748B]">
              Кликните по любой рамке на странице, чтобы выбрать, перетащить или растянуть её за края/углы.
            </p>
          )}

          {frameTemplateDraft && (
            <div className="space-y-2 rounded-lg border border-[#10B981]/60 bg-[#0B0F17] p-2 text-xs">
              <div className="flex items-center justify-between text-[11px] font-semibold text-white">
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-3.5 w-3.5 rounded-sm border"
                    style={{
                      backgroundColor: `rgb(${frameTemplateDraft.fingerprint.fillRgb.join(',')})`,
                      borderColor: `rgb(${frameTemplateDraft.fingerprint.borderRgb.join(',')})`,
                    }}
                  />
                  <span>Запомнить рамку</span>
                </span>
                <button
                  type="button"
                  onClick={() => setFrameTemplateDraft(null)}
                  aria-label="Закрыть шаблон рамки"
                  className="text-[#64748B] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <input
                type="text"
                value={frameTemplateDraft.label}
                onChange={(e) =>
                  setFrameTemplateDraft((prev) =>
                    prev ? { ...prev, label: e.target.value } : null
                  )
                }
                placeholder="Название (напр. Белое облако / Системное окно)"
                className="w-full rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1 text-xs text-white placeholder:text-[#64748B] focus:border-[#10B981] focus:outline-none"
              />

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setFrameTemplateDraft((prev) =>
                      prev ? { ...prev, role: 'auto_character' } : null
                    )
                  }
                  className={`rounded-md border px-2 py-1.5 text-[10.5px] font-semibold transition-colors ${
                    frameTemplateDraft.role === 'auto_character'
                      ? 'border-[#3B82F6] bg-[#2563EB] text-white'
                      : 'border-[#243044] bg-[#161E2E] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  Авто (М/Ж)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFrameTemplateDraft((prev) =>
                      prev ? { ...prev, role: 'neutral' } : null
                    )
                  }
                  className={`rounded-md border px-2 py-1.5 text-[10.5px] font-semibold transition-colors ${
                    frameTemplateDraft.role === 'neutral'
                      ? 'border-[#F59E0B] bg-[#D97706] text-white'
                      : 'border-[#243044] bg-[#161E2E] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  Рассказчик
                </button>
              </div>

              <div className="flex items-center gap-2">
                <WindowShapePreview
                  shape={frameTemplateDraft.shape}
                  fingerprint={frameTemplateDraft.fingerprint}
                  previewDataUrl={frameTemplateDraft.previewDataUrl}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-[10px] text-[#94A3B8]">Тип окна (для справочника):</div>
                  <select
                    value={frameTemplateDraft.shape}
                    onChange={(e) =>
                      setFrameTemplateDraft((prev) =>
                        prev ? { ...prev, shape: e.target.value as FrameShape } : null
                      )
                    }
                    className="w-full rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1 text-[11px] text-white focus:border-[#10B981] focus:outline-none"
                  >
                    {(Object.keys(FRAME_SHAPE_LABELS) as FrameShape[]).map((sh) => (
                      <option key={sh} value={sh}>
                        {FRAME_SHAPE_LABELS[sh]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="text-[10px] leading-snug text-[#94A3B8]">
                {frameTemplateDraft.role === 'auto_character'
                  ? 'Совместная рамка М/Ж: программа сама определит мужской или женский голос по тексту.'
                  : 'Отдельная рамка для системных окон и слов рассказчика.'}
              </div>

              <button
                type="button"
                onClick={() => {
                  const nextDb = recordFrameTemplate({
                    label: frameTemplateDraft.label,
                    role: frameTemplateDraft.role,
                    shape: frameTemplateDraft.shape,
                    previewDataUrl: frameTemplateDraft.previewDataUrl,
                    fingerprint: frameTemplateDraft.fingerprint,
                  });
                  handleCorrectionsDbUpdated(nextDb);
                  const roleTitle =
                    frameTemplateDraft.role === 'neutral' ? 'Рассказчик' : 'Авто М/Ж';
                  setFrameTemplateDraft(null);
                  setTrainingStatus(`Рамка запомнена и применена (${roleTitle}) — сохраните обучение`);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#10B981] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#059669]"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Сохранить шаблон рамки</span>
              </button>
            </div>
          )}

          {textTrainerDraft && (
            <div className="space-y-2 rounded-lg border border-[#A855F7]/60 bg-[#0B0F17] p-2 text-xs">
              <div className="flex items-center justify-between text-[11px] font-semibold text-white">
                <span>Обучение текста (без озвучки)</span>
                <button
                  type="button"
                  onClick={() => setTextTrainerDraft(null)}
                  aria-label="Закрыть обучение текста"
                  className="text-[#64748B] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {textTrainerDraft.fontStyle && !textTrainerDraft.loading && (
                <div className="inline-flex items-center rounded bg-[#A855F7]/15 px-1.5 py-0.5 text-[9.5px] font-medium text-[#D8B4FE]">
                  Справочник: {textTrainerDraft.fontStyle === 'cursive' ? 'прописной' : 'печатный'}
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1 text-[10px] text-[#94A3B8]">
                  <span>Распознал OCR (было):</span>
                  {textTrainerDraft.scannedHint &&
                    textTrainerDraft.ocrText !== textTrainerDraft.scannedHint && (
                      <button
                        type="button"
                        onClick={() =>
                          setTextTrainerDraft((prev) =>
                            prev
                              ? { ...prev, ocrText: prev.scannedHint || '' }
                              : null
                          )
                        }
                        className="truncate rounded bg-[#2563EB]/20 px-1.5 py-0.5 text-[9.5px] font-medium text-[#93C5FD] hover:bg-[#2563EB] hover:text-white"
                      >
                        Из скана: «{textTrainerDraft.scannedHint.slice(0, 18)}»
                      </button>
                    )}
                </div>
                <AutoGrowTextarea
                  rows={2}
                  disabled={textTrainerDraft.loading}
                  value={textTrainerDraft.loading ? 'Распознавание...' : textTrainerDraft.ocrText}
                  onChange={(e) =>
                    setTextTrainerDraft((prev) =>
                      prev ? { ...prev, ocrText: e.target.value } : null
                    )
                  }
                  placeholder="Что считала программа..."
                  className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1.5 text-xs text-[#E2E8F0] focus:border-[#A855F7] focus:outline-none disabled:opacity-60"
                />
              </div>

              <div className="space-y-1">
                <div className="text-[10px] text-[#94A3B8]">Правильный текст (стало):</div>
                <AutoGrowTextarea
                  rows={2}
                  disabled={textTrainerDraft.loading}
                  value={textTrainerDraft.correctedText}
                  onChange={(e) =>
                    setTextTrainerDraft((prev) =>
                      prev ? { ...prev, correctedText: e.target.value } : null
                    )
                  }
                  placeholder="Как должно читаться..."
                  className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1.5 text-xs text-white focus:border-[#A855F7] focus:outline-none disabled:opacity-60"
                />
              </div>

              {!textTrainerDraft.loading && !textTrainerDraft.ocrText.trim() && (
                <div className="rounded border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2 py-1 text-[9.5px] leading-snug text-[#FCD34D]">
                  Если программа совсем не увидела это слово (нечего заменять), нажмите «Добавить как реплику» — рамка и текст сразу попадут в очередь.
                </div>
              )}

              <button
                type="button"
                disabled={
                  textTrainerDraft.loading ||
                  !textTrainerDraft.ocrText.trim() ||
                  !textTrainerDraft.correctedText.trim() ||
                  textTrainerDraft.ocrText.trim() === textTrainerDraft.correctedText.trim()
                }
                onClick={() => {
                  const fromVal = textTrainerDraft.ocrText.trim();
                  const toVal = textTrainerDraft.correctedText.trim();
                  const nextDb = recordTextCorrection({
                    from: fromVal,
                    to: toVal,
                    note: `Словарь OCR (${activePageRef.current?.title || 'страница'})`,
                  });
                  setCorrectionsDb(nextDb);

                  // Immediately apply the new rule to the active page queue too
                  const prevRes = ocrResultRef.current;
                  let updatedCount = 0;
                  if (prevRes && prevRes.groupedBlocks.length > 0) {
                    const nextBlocks = prevRes.groupedBlocks.map((b) => {
                      const applied = applyCorrectionsToText(b.text);
                      if (applied.text !== b.text) {
                        updatedCount += 1;
                        return { ...b, text: applied.text };
                      }
                      return b;
                    });
                    if (updatedCount > 0) {
                      const nextResult: OcrRunResult = {
                        ...prevRes,
                        groupedBlocks: nextBlocks,
                      };
                      persistOcrResultNow(nextResult);
                      syncActivePageSnapshot(nextBlocks);
                    }
                  }

                  setTextTrainerDraft(null);
                  setTrainingStatus(
                    updatedCount > 0
                      ? `Запомнено: ${fromVal} → ${toVal} (исправлено реплик: ${updatedCount})`
                      : `Запомнено правило: ${fromVal} → ${toVal}`
                  );
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#A855F7] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#9333EA] disabled:opacity-40"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Запомнить слово</span>
              </button>

              {!textTrainerDraft.loading && !textTrainerDraft.ocrText.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    const box = textTrainerDraft.bbox;
                    const prefill = textTrainerDraft.correctedText.trim();
                    setTextTrainerDraft(null);
                    openAddBlockForm(box);
                    if (prefill) setAddDraftText(prefill);
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#3B82F6]/60 bg-[#2563EB]/20 px-2.5 py-1 text-[11px] font-semibold text-[#93C5FD] hover:bg-[#2563EB] hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Добавить как реплику</span>
                </button>
              )}
            </div>
          )}

          {addFormOpen && (
            <div className="space-y-2 rounded-lg border border-[#2563EB]/60 bg-[#0B0F17] p-2 text-xs">
              <div className="flex items-center justify-between text-[11px] font-semibold text-white">
                <span>Новая реплика</span>
                <button
                  type="button"
                  onClick={() => {
                    setAddFormOpen(false);
                    setAddDraftBbox(null);
                  }}
                  aria-label="Закрыть добавление реплики"
                  className="text-[#64748B] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {addDraftBbox && (
                <div className="flex items-center justify-between gap-1 rounded bg-[#2563EB]/15 px-2 py-1 text-[10px] text-[#93C5FD]">
                  <span>
                    {Math.round(addDraftBbox.x1 - addDraftBbox.x0)}×
                    {Math.round(addDraftBbox.y1 - addDraftBbox.y0)} px
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={singleCropOcrBusy}
                      onClick={() => void handleRunSingleCropOcr(addDraftBbox, 'add')}
                      className="rounded bg-[#2563EB] px-1.5 py-0.5 font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      {singleCropOcrBusy ? 'Чтение...' : 'Распознать рамку'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddDraftBbox(null)}
                      className="text-[#CBD5E1] hover:text-white"
                    >
                      Сбросить
                    </button>
                  </div>
                </div>
              )}

              <AutoGrowTextarea
                rows={2}
                value={addDraftText}
                onChange={(e) => setAddDraftText(e.target.value)}
                placeholder="Введите текст пропущенной реплики..."
                className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  {ROLE_ORDER.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setAddDraftGender(r)}
                      className={`rounded px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                        addDraftGender === r
                          ? r === 'female'
                            ? 'bg-[#EC4899] text-white'
                            : r === 'neutral'
                              ? 'bg-[#F59E0B] text-white'
                              : 'bg-[#2563EB] text-white'
                          : 'bg-[#161E2E] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {SHORT_ROLE_LABELS[r]}
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1 text-[10.5px] text-[#94A3B8]">
                  <span>№</span>
                  <input
                    type="number"
                    min={1}
                    max={(ocrResult?.groupedBlocks.length ?? 0) + 1}
                    value={addDraftPosition}
                    onChange={(e) => setAddDraftPosition(e.target.value)}
                    className="w-12 rounded border border-[#243044] bg-[#161E2E] px-1.5 py-0.5 text-center font-mono-tabular text-xs text-white focus:border-[#2563EB] focus:outline-none"
                  />
                </label>
              </div>

              <button
                type="button"
                disabled={!addDraftText.trim()}
                onClick={() => void handleInsertNewBlock()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Добавить и озвучить</span>
              </button>
            </div>
          )}

          {trainingStatus && (
            <div className="truncate font-mono-tabular text-[10px] text-[#93C5FD]">
              {trainingStatus}
            </div>
          )}
        </div>
      ) : (
        /* Card 1: Параметры диалогов */
        <div className="shrink-0 rounded-xl border border-[#243044] bg-[#161E2E] p-2.5">
          <div className="flex items-center gap-2 border-b border-[#243044] pb-1.5 text-xs font-semibold text-white">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#3B82F6]" />
            <span>Параметры диалогов</span>
          </div>

        <button
          type="button"
          disabled={!activePage || isPreparingReading}
          onClick={() => void handleToggleVoicePlayback()}
          className={`mt-2 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap transition-colors disabled:opacity-50 ${
            liveReadingActive
              ? 'bg-[#EF4444] hover:bg-[#DC2626]'
              : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
          }`}
        >
          {liveReadingActive ? (
            <>
              <Pause className="h-3.5 w-3.5 fill-current" />
              <span>Пауза озвучки</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{isPreparingReading ? 'Подготовка...' : 'Начать озвучку'}</span>
            </>
          )}
        </button>

        {(liveReadingActive || isPreparingReading || downloadProgress || playbackStatus) && (
          <div className="mt-1 truncate font-mono-tabular text-[10px] text-[#94A3B8]">
            {downloadProgress
              ? `Модель ${downloadProgress.voiceId}: ${downloadProgress.percent}%`
              : playbackStatus}
          </div>
        )}

        <div className="mt-2 space-y-1.5 text-xs text-[#E2E8F0]">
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

          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={autoScrollActive}
              onChange={(e) => {
                const next = e.target.checked;
                if (next && zoomMode === 'fit') {
                  setZoomMode('zoom');
                  setZoomPercent(100);
                }
                setAutoScrollActive(next);
              }}
              className="h-4 w-4 rounded accent-[#2563EB]"
            />
            <span>Автоскролл с паузой</span>
          </label>

          <div className="pt-0.5">
            <div className="text-[11px] text-[#94A3B8]">Скорость автоскролла:</div>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="range"
                aria-label="Скорость автоскролла"
                min="10"
                max="500"
                step="5"
                value={settings.autoScrollSpeed}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    autoScrollSpeed: parseInt(e.target.value, 10),
                  })
                }
                className="min-w-0 flex-1 accent-[#2563EB]"
              />
              <span className="font-mono-tabular shrink-0 whitespace-nowrap text-right text-xs font-semibold text-white">
                {settings.autoScrollSpeed} px/с
              </span>
            </div>
          </div>

          <div className="pt-0.5">
            <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
              <span>Пауза / замедление:</span>
              <span className="font-mono-tabular text-[10px] text-[#64748B] whitespace-nowrap">
                {settings.autoScrollPausePct >= 100
                  ? 'стоп'
                  : `→ ${(settings.autoScrollSpeed * (1 - settings.autoScrollPausePct / 100)).toFixed(1)} px/с`}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="range"
                aria-label="Пауза или замедление автоскролла во время речи"
                min="0"
                max="100"
                step="1"
                value={settings.autoScrollPausePct}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    autoScrollPausePct: parseInt(e.target.value, 10),
                  })
                }
                className="min-w-0 flex-1 accent-[#2563EB]"
              />
              <span className="font-mono-tabular shrink-0 whitespace-nowrap text-right text-xs font-semibold text-white">
                {settings.autoScrollPausePct}%
              </span>
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Card 2: Озвучивание Queue */}
      <div className="flex min-h-[140px] flex-1 flex-col overflow-hidden rounded-xl border border-[#243044] bg-[#161E2E] p-3">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#243044] pb-2">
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
              onClick={() => void handleRunSemanticCheck()}
              disabled={!ocrResult?.groupedBlocks.length || semanticBusy}
              title="Проверить смысл фраз, опечатки, обрезанный текст и шумы перед озвучкой"
              className="flex items-center gap-1 rounded border border-[#A855F7]/50 bg-[#A855F7]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#D8B4FE] hover:bg-[#A855F7]/30 disabled:opacity-40"
            >
              {semanticBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              <span>Смысл</span>
            </button>
            {isTrainingMode && (
              <button
                type="button"
                onClick={() => openAddBlockForm(null)}
                title="Добавить пропущенную реплику"
                className="flex items-center gap-0.5 rounded border border-[#2563EB]/60 bg-[#2563EB]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#93C5FD] hover:bg-[#2563EB]/30"
              >
                <Plus className="h-3 w-3" />
                <span>Добавить</span>
              </button>
            )}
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

        {semanticMeta && (
          <div className="mt-2 flex shrink-0 items-start justify-between gap-2 rounded-lg border border-[#A855F7]/30 bg-[#A855F7]/10 px-2.5 py-1.5 text-[10.5px] leading-snug text-[#E9D5FF]">
            <div className="min-w-0">
              <div className="font-semibold">
                {semanticMeta.mode === 'llm' ? 'Смысловая проверка (ИИ)' : 'Быстрая проверка (офлайн)'}:{' '}
                {Object.keys(semanticSuggestions).length > 0
                  ? `замечаний ${Object.keys(semanticSuggestions).length} из ${semanticMeta.checkedCount}`
                  : `всё выглядит чисто (${semanticMeta.checkedCount})`}
              </div>
              {semanticMeta.fallbackReason && (
                <div className="mt-0.5 text-[10px] text-[#C4B5FD]/90">
                  {semanticMeta.fallbackReason}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setSemanticMeta(null);
                setSemanticSuggestions({});
              }}
              aria-label="Скрыть результаты смысловой проверки"
              className="shrink-0 rounded p-0.5 text-[#C4B5FD] hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div ref={queueContainerRef} className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
          {!ocrResult || ocrResult.groupedBlocks.length === 0 ? (
            <div className="flex h-full min-h-[76px] flex-col items-center justify-center rounded-lg border border-dashed border-[#243044] p-3 text-center text-xs text-[#94A3B8]">
              <p>Очередь озвучивания пуста.</p>
              <p className="mt-1 text-[11px] text-[#64748B]">
                Нажмите «Сканировать страницу (ИИ)» слева.
              </p>
            </div>
          ) : (
            ocrResult.groupedBlocks.map((block, blockIdx) => {
              const isSpeaking = speakingBlockId === block.id;
              const isSelected = selectedBlockId === block.id && !isSpeaking;
              const isEditingThis = isTrainingMode && editingBlockId === block.id;
              const isResynthThis = resynthesizingId === block.id;
              const roleBadgeColor =
                block.gender === 'female'
                  ? 'bg-[#EC4899]/20 text-[#F472B6]'
                  : block.gender === 'neutral'
                    ? 'bg-[#F59E0B]/20 text-[#FBBF24]'
                    : 'bg-[#38BDF8]/20 text-[#7DD3FC]';

              if (isEditingThis) {
                return (
                  <div
                    key={block.id}
                    className="space-y-2 rounded-lg border border-[#2563EB] bg-[#0B0F17] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between text-[10.5px] font-semibold text-[#93C5FD]">
                      <span>Редактирование #{blockIdx + 1}</span>
                      <div className="flex items-center gap-1.5">
                        {block.bbox && (
                          <button
                            type="button"
                            disabled={singleCropOcrBusy}
                            onClick={() => void handleRunSingleCropOcr(block.bbox!, 'edit')}
                            className="flex items-center gap-1 rounded bg-[#2563EB]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#93C5FD] hover:bg-[#2563EB] hover:text-white disabled:opacity-50"
                          >
                            <ScanText className="h-3 w-3" />
                            <span>{singleCropOcrBusy ? 'Чтение...' : 'Распознать рамку'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingBlockId(null)}
                          aria-label="Отменить редактирование"
                          className="text-[#64748B] hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <AutoGrowTextarea
                      rows={2}
                      value={editDraftText}
                      onChange={(e) => setEditDraftText(e.target.value)}
                      autoFocus
                      className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex gap-1">
                        {ROLE_ORDER.map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setEditDraftGender(r)}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              editDraftGender === r
                                ? r === 'female'
                                  ? 'bg-[#EC4899] text-white'
                                  : r === 'neutral'
                                    ? 'bg-[#F59E0B] text-white'
                                    : 'bg-[#2563EB] text-white'
                                : 'bg-[#161E2E] text-[#94A3B8] hover:text-white'
                            }`}
                          >
                            {SHORT_ROLE_LABELS[r]}
                          </button>
                        ))}
                      </div>

                      <label className="flex items-center gap-1 text-[10.5px] text-[#94A3B8]">
                        <span>№</span>
                        <input
                          type="number"
                          min={1}
                          max={ocrResult.groupedBlocks.length}
                          value={editDraftPosition}
                          onChange={(e) => setEditDraftPosition(e.target.value)}
                          className="w-12 rounded border border-[#243044] bg-[#161E2E] px-1 py-0.5 text-center font-mono-tabular text-xs text-white focus:border-[#2563EB] focus:outline-none"
                        />
                      </label>
                    </div>

                    <label className="flex cursor-pointer items-start gap-1.5 text-[10px] leading-snug text-[#94A3B8]">
                      <input
                        type="checkbox"
                        checked={editRememberRule}
                        onChange={(e) => setEditRememberRule(e.target.checked)}
                        className="mt-0.5 accent-[#10B981]"
                      />
                      <span>
                        Запомнить как правило для похожих облаков (во всех мангах)
                      </span>
                    </label>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!editDraftText.trim()}
                        onClick={() => void handleSaveEditedBlock(block.id)}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md bg-[#2563EB] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
                      >
                        <Check className="h-3 w-3" />
                        <span>Сохранить и озвучить</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingBlockId(null)}
                        className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1 text-[11px] text-[#CBD5E1] hover:text-white"
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <React.Fragment key={block.id}>
                <div
                  ref={(el) => {
                    if (el) queueItemRefs.current.set(block.id, el);
                    else queueItemRefs.current.delete(block.id);
                  }}
                  onClick={() => {
                    if (isTrainingMode && trainingToolMode === 'merge') {
                      toggleMergeSelection(block.id);
                      return;
                    }
                    handleSpeakSingleBlock(block);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isTrainingMode && trainingToolMode === 'merge') {
                        toggleMergeSelection(block.id);
                        return;
                      }
                      handleSpeakSingleBlock(block);
                    }
                  }}
                  className={`group flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-2 text-xs transition-colors ${
                    isTrainingMode && trainingToolMode === 'merge' && mergeSelectedIds.includes(block.id)
                      ? 'border border-[#10B981] bg-[#10B981]/20 text-white'
                      : isSpeaking
                        ? 'bg-[#2563EB] text-white shadow-sm'
                        : isSelected
                          ? 'border border-[#2563EB]/60 bg-[#1B263B] text-white'
                          : 'border border-transparent bg-[#111722] text-[#E2E8F0] hover:bg-[#1B2436]'
                  }`}
                >
                  <span
                    className={`font-mono-tabular w-6 shrink-0 text-right text-[10px] font-semibold ${
                      isSpeaking ? 'text-white/85' : 'text-[#64748B]'
                    }`}
                  >
                    #{blockIdx + 1}
                  </span>

                  <span className="shrink-0">
                    {isSpeaking ? (
                      <AudioLines className="h-3.5 w-3.5 text-white" />
                    ) : (
                      <Play className="h-3 w-3 fill-current text-[#64748B] group-hover:text-white" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">
                      {isResynthThis
                        ? `Пересчёт: ${block.text}`
                        : isSpeaking
                          ? `Сейчас: ${block.text}`
                          : block.text}
                    </div>
                  </div>

                  {isTrainingMode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditBlock(block);
                      }}
                      aria-label={`Редактировать озвучку ${blockIdx + 1}`}
                      title="Редактировать текст, голос и номер"
                      className={`shrink-0 rounded p-1 transition-colors ${
                        isSpeaking
                          ? 'text-white/85 hover:bg-white/20 hover:text-white'
                          : 'text-[#60A5FA] hover:bg-[#2563EB]/20 hover:text-white'
                      }`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}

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
                    className={`font-mono-tabular shrink-0 text-[10.5px] ${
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
                {semanticSuggestions[block.id] && (() => {
                  const s = semanticSuggestions[block.id];
                  const hasTextFix = s.suggestedText.trim() !== block.text.trim();
                  return (
                    <div
                      className="ml-6 space-y-1 rounded-b-lg border border-t-0 border-[#A855F7]/30 bg-[#151326] px-2.5 py-1.5 text-[10.5px] text-[#E2E8F0]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <div className="flex flex-wrap items-center gap-1">
                          {s.issues.map((issue) => (
                            <span
                              key={issue}
                              className="rounded bg-[#A855F7]/20 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#D8B4FE]"
                            >
                              {semanticIssueLabel(issue)}
                            </span>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDismissSemanticSuggestion(block.id)}
                          aria-label="Скрыть подсказку"
                          className="rounded p-0.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                      {s.reason && (
                        <div className="text-[10px] leading-snug text-[#94A3B8]">{s.reason}</div>
                      )}
                      {hasTextFix && (
                        <div className="rounded border border-[#243044] bg-[#0B0F17] px-2 py-1 text-[10.5px] text-[#86EFAC]">
                          {s.suggestedText}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {hasTextFix && (
                          <button
                            type="button"
                            onClick={() => handleApplySemanticText(s)}
                            className="rounded bg-[#10B981]/20 px-2 py-0.5 text-[10px] font-semibold text-[#6EE7B7] hover:bg-[#10B981]/35"
                          >
                            Применить правку
                          </button>
                        )}
                        {s.suggestedRole && (
                          <button
                            type="button"
                            onClick={() => handleApplySemanticRole(s)}
                            className="rounded bg-[#38BDF8]/20 px-2 py-0.5 text-[10px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/35"
                          >
                            Роль: {semanticRoleLabel(s.suggestedRole)}
                          </button>
                        )}
                        {s.skipRecommended && (
                          <button
                            type="button"
                            onClick={() => handleSkipSemanticBlock(block.id)}
                            className="rounded bg-[#EF4444]/20 px-2 py-0.5 text-[10px] font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/35"
                          >
                            Пропустить
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}
                </React.Fragment>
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
          className="absolute left-1.5 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg border border-[#243044] bg-[#161E2E]/90 text-[#CBD5E1] shadow-lg transition-colors hover:bg-[#2563EB] hover:text-white disabled:opacity-30 sm:left-3 sm:h-9 sm:w-9"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        {/* Floating Right Page Navigation Button */}
        <button
          type="button"
          disabled={safePageIdx >= activeSeries.pages.length - 1}
          onClick={() => onChangePage(safePageIdx + 1)}
          aria-label="Следующая страница"
          className="absolute right-1.5 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg border border-[#243044] bg-[#161E2E]/90 text-[#CBD5E1] shadow-lg transition-colors hover:bg-[#2563EB] hover:text-white disabled:opacity-30 sm:right-3 sm:h-9 sm:w-9"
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
            if (!liveReadingRef.current) return;
            if (scrollWakeRafRef.current !== null) return;
            scrollWakeRafRef.current = window.requestAnimationFrame(() => {
              scrollWakeRafRef.current = null;
              liveWakeupRef.current?.();
            });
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
          className={`h-full w-full overflow-auto px-2 py-2 sm:px-9 sm:py-3 md:px-12 ${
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

              {/* Offline ONNX Visual Segmentation Overlay */}
              {settings.showVisualModelOverlay &&
                settings.detectionEngine === 'onnx_segmentation' &&
                visualModelRegions.length > 0 &&
                canvasDims.w > 0 &&
                canvasDims.h > 0 && (
                  <svg
                    viewBox={`0 0 ${canvasDims.w} ${canvasDims.h}`}
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    {visualModelRegions.map((reg) => {
                      const meta = VISUAL_SEG_META[reg.kind];
                      const w = Math.max(8, reg.bbox.x1 - reg.bbox.x0);
                      const h = Math.max(8, reg.bbox.y1 - reg.bbox.y0);
                      const isIgnored = reg.kind === 'ignore_region';
                      return (
                        <g key={reg.id}>
                          <rect
                            x={reg.bbox.x0}
                            y={reg.bbox.y0}
                            width={w}
                            height={h}
                            rx={4}
                            fill={isIgnored ? 'rgba(239,68,68,0.16)' : 'rgba(56,189,248,0.08)'}
                            stroke={meta.color}
                            strokeWidth={isIgnored ? 2 : 1.75}
                            strokeDasharray={isIgnored ? '6 4' : undefined}
                          />
                          <text
                            x={reg.bbox.x0 + 4}
                            y={Math.max(12, reg.bbox.y0 + 12)}
                            fill={meta.color}
                            fontSize={11}
                            fontWeight={600}
                          >
                            {meta.label} ({Math.round(reg.score * 100)}%)
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                )}

              {/* Reader Mode SVG Highlight Overlay (non-interactive) */}
              {!isTrainingMode &&
                ((settings.highlightCurrentLine && liveReadingActive) || (!liveReadingActive && selectedBlockId !== null)) &&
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
                          ? 'rgba(236, 72, 153, 0.72)'
                          : block.gender === 'neutral'
                            ? 'rgba(245, 158, 11, 0.72)'
                            : 'rgba(59, 130, 246, 0.72)';
                      const inkOutline = blockContourPaths.get(block.id) ?? null;
                      const bx = Math.max(0, block.bbox.x0 - 4);
                      const by = Math.max(0, block.bbox.y0 - 4);
                      if (inkOutline) {
                        return (
                          <g key={block.id}>
                            <path
                              d={inkOutline}
                              fill={isActive ? 'rgba(37, 99, 235, 0.16)' : 'rgba(37, 99, 235, 0.06)'}
                              stroke={strokeColor}
                              strokeWidth={isActive ? 2.6 : 1.5}
                              strokeLinejoin="round"
                              strokeLinecap="round"
                              strokeDasharray={
                                !isActive && block.gender === 'neutral' ? '6 3' : undefined
                              }
                              opacity={isActive ? 0.98 : 0.85}
                            />
                          </g>
                        );
                      }
                      return (
                        <rect
                          key={block.id}
                          x={bx}
                          y={by}
                          width={Math.max(12, block.bbox.x1 - block.bbox.x0 + 8)}
                          height={Math.max(12, block.bbox.y1 - block.bbox.y0 + 8)}
                          rx={6}
                          fill={isActive ? 'rgba(37, 99, 235, 0.22)' : 'transparent'}
                          stroke={strokeColor}
                          strokeWidth={isActive ? 3.5 : 1.25}
                          strokeDasharray={
                            !isActive && block.gender === 'neutral' ? '6 3' : undefined
                          }
                        />
                      );
                    })}
                  </svg>
                )}

              {/* Training Mode SVG Flowing Text Contours Layer (shows smooth line-hugging contours for ALL blocks + live add draft) */}
              {isTrainingMode &&
                canvasDims.w > 0 &&
                canvasDims.h > 0 && (
                  <svg
                    viewBox={`0 0 ${canvasDims.w} ${canvasDims.h}`}
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 z-[9] h-full w-full"
                  >
                    {ocrResult?.groupedBlocks.map((block) => {
                      const pathD = blockContourPaths.get(block.id);
                      if (!pathD) return null;
                      const isMergePicked =
                        trainingToolMode === 'merge' && mergeSelectedIds.includes(block.id);
                      const isActive =
                        isMergePicked ||
                        speakingBlockId === block.id ||
                        selectedBlockId === block.id ||
                        editingBlockId === block.id ||
                        draggedFramePreview?.blockId === block.id;
                      const strokeCol = isMergePicked
                        ? '#10B981'
                        : isActive
                          ? '#2563EB'
                          : block.gender === 'female'
                            ? 'rgba(236, 72, 153, 0.88)'
                            : block.gender === 'neutral'
                              ? 'rgba(245, 158, 11, 0.88)'
                              : 'rgba(59, 130, 246, 0.88)';
                      const fillCol = isMergePicked
                        ? 'rgba(16, 185, 129, 0.16)'
                        : isActive
                          ? 'rgba(37, 99, 235, 0.16)'
                          : block.gender === 'female'
                            ? 'rgba(236, 72, 153, 0.08)'
                            : block.gender === 'neutral'
                              ? 'rgba(245, 158, 11, 0.08)'
                              : 'rgba(59, 130, 246, 0.09)';
                      return (
                        <path
                          key={`tr-contour-${block.id}`}
                          d={pathD}
                          fill={fillCol}
                          stroke={strokeCol}
                          strokeWidth={isActive ? 2.6 : 1.9}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          strokeDasharray={
                            !isActive && block.gender === 'neutral' ? '6 3' : undefined
                          }
                          opacity={isActive ? 0.98 : 0.9}
                        />
                      );
                    })}
                    {addDraftContourPath && (
                      <path
                        d={addDraftContourPath}
                        fill="rgba(37, 99, 235, 0.16)"
                        stroke="#2563EB"
                        strokeWidth={2.6}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        opacity={0.98}
                      />
                    )}
                  </svg>
                )}

              {/* Training Mode Interactive Moveable & 8-Handle Resizable Frames + Ignored Regions */}
              {isTrainingMode &&
                canvasDims.w > 0 &&
                canvasDims.h > 0 && (
                  <div className="pointer-events-none absolute inset-0 z-10">
                    {activePage &&
                      tileSetRef.current &&
                      (() => {
                        const pageSnapKey = buildPageSnapshotKey(
                          activePage.title,
                          tileSetRef.current.width,
                          tileSetRef.current.totalHeight
                        );
                        return correctionsDb.ignoredRegions
                          .filter((ig) => isSamePageKey(ig.pageKey, pageSnapKey))
                          .map((ig) => (
                            <div
                              key={ig.id}
                              style={{
                                left: ig.bbox.x0 * displayScale,
                                top: ig.bbox.y0 * displayScale,
                                width: Math.max(12, (ig.bbox.x1 - ig.bbox.x0) * displayScale),
                                height: Math.max(12, (ig.bbox.y1 - ig.bbox.y0) * displayScale),
                              }}
                              className="pointer-events-none absolute rounded-[5px] border border-dashed border-[#EF4444]/80 bg-[#EF4444]/10"
                            >
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.stopPropagation();
                                  const nextDb = removeIgnoredRegion(ig.id);
                                  setCorrectionsDb(nextDb);
                                  void persistCorrectionsToServer(nextDb);
                                  setTrainingStatus('Зона убрана из игнорируемых');
                                }}
                                title="Нажмите, чтобы снова разрешить распознавание в этой области"
                                className="pointer-events-auto absolute -top-4 left-0 rounded bg-[#DC2626] px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-white shadow hover:bg-[#B91C1C]"
                              >
                                × игнор
                              </button>
                            </div>
                          ));
                      })()}
                    {ocrResult?.groupedBlocks.map((block, idx) => {
                      if (!block.bbox) return null;
                      const activeBox =
                        draggedFramePreview?.blockId === block.id
                          ? draggedFramePreview.bbox
                          : block.bbox;
                      const isMergePicked =
                        trainingToolMode === 'merge' && mergeSelectedIds.includes(block.id);
                      const isActive =
                        isMergePicked ||
                        speakingBlockId === block.id ||
                        selectedBlockId === block.id ||
                        editingBlockId === block.id ||
                        draggedFramePreview?.blockId === block.id;
                      const borderCol = isMergePicked
                        ? '#10B981'
                        : isActive
                          ? '#2563EB'
                          : block.gender === 'female'
                            ? 'rgba(236, 72, 153, 0.85)'
                            : block.gender === 'neutral'
                              ? 'rgba(245, 158, 11, 0.85)'
                              : 'rgba(59, 130, 246, 0.85)';
                      const badgeBg = isMergePicked
                        ? '#059669'
                        : isActive
                          ? '#2563EB'
                          : block.gender === 'female'
                            ? '#DB2777'
                            : block.gender === 'neutral'
                              ? '#D97706'
                              : '#2563EB';
                      const left = activeBox.x0 * displayScale;
                      const top = activeBox.y0 * displayScale;
                      const width = Math.max(18, (activeBox.x1 - activeBox.x0) * displayScale);
                      const height = Math.max(18, (activeBox.y1 - activeBox.y0) * displayScale);

                      const beginDrag = (
                        e: React.MouseEvent,
                        handle: 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
                      ) => {
                        if (trainingToolMode === 'merge' && e.button === 0) {
                          e.stopPropagation();
                          e.preventDefault();
                          toggleMergeSelection(block.id);
                          return;
                        }
                        if (trainingToolMode !== 'none' || snippingActive || e.button !== 0) {
                          return;
                        }
                        e.stopPropagation();
                        e.preventDefault();
                        setSelectedBlockId(block.id);
                        frameDragRef.current = {
                          blockId: block.id,
                          handle,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origBbox: { ...block.bbox! },
                          currentBbox: { ...block.bbox! },
                          didMove: false,
                        };
                      };

                      const handles: {
                        key: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
                        className: string;
                      }[] = [
                        { key: 'nw', className: '-left-1.5 -top-1.5 cursor-nwse-resize' },
                        { key: 'n', className: 'left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize' },
                        { key: 'ne', className: '-right-1.5 -top-1.5 cursor-nesw-resize' },
                        { key: 'e', className: '-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
                        { key: 'se', className: '-right-1.5 -bottom-1.5 cursor-nwse-resize' },
                        { key: 's', className: 'left-1/2 -bottom-1.5 -translate-x-1/2 cursor-ns-resize' },
                        { key: 'sw', className: '-left-1.5 -bottom-1.5 cursor-nesw-resize' },
                        { key: 'w', className: '-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
                      ];

                      const hasFlowingContour =
                        draggedFramePreview?.blockId !== block.id && blockContourPaths.has(block.id);

                      return (
                        <div
                          key={block.id}
                          onMouseDown={(e) => beginDrag(e, 'move')}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            openEditBlock(block);
                          }}
                          style={{
                            left,
                            top,
                            width,
                            height,
                            borderColor: hasFlowingContour ? 'transparent' : borderCol,
                            borderStyle:
                              hasFlowingContour || (!isActive && block.gender === 'neutral')
                                ? 'dashed'
                                : 'solid',
                            backgroundColor: hasFlowingContour
                              ? 'transparent'
                              : isActive
                                ? 'rgba(37, 99, 235, 0.18)'
                                : 'rgba(15, 23, 42, 0.08)',
                          }}
                          className={`group/frame absolute rounded-[5px] border-2 ${
                            hasFlowingContour
                              ? 'hover:border-[#2563EB]/45'
                              : ''
                          } ${
                            trainingToolMode === 'none' && !snippingActive
                              ? 'pointer-events-auto cursor-move'
                              : 'pointer-events-none'
                          }`}
                        >
                          <div
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              openEditBlock(block);
                            }}
                            style={{ backgroundColor: badgeBg }}
                            title="Нажмите для редактирования текста и кнопки «Распознать рамку»"
                            className="absolute -top-5 left-0 flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold leading-none text-white shadow"
                          >
                            <span>#{idx + 1}</span>
                          </div>

                          {trainingToolMode === 'none' && !snippingActive && (
                            <>
                              {handles.map((h) => (
                                <div
                                  key={h.key}
                                  onMouseDown={(e) => beginDrag(e, h.key)}
                                  className={`absolute h-3 w-3 rounded-xs border border-white bg-[#2563EB] shadow transition-opacity ${h.className} ${
                                    isActive
                                      ? 'opacity-100'
                                      : 'opacity-0 group-hover/frame:opacity-90'
                                  }`}
                                />
                              ))}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

              {/* Snipping Crop Overlay OR Training Tool Drawing Overlay */}
              {(snippingActive ||
                (trainingToolMode !== 'none' && trainingToolMode !== 'merge')) && (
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
                    const activeTool = trainingToolMode;
                    if (cropRect) {
                      const x = Math.min(cropRect.startX, cropRect.endX);
                      const y = Math.min(cropRect.startY, cropRect.endY);
                      const w = Math.abs(cropRect.endX - cropRect.startX);
                      const h = Math.abs(cropRect.endY - cropRect.startY);
                      if (w > 12 && h > 12) {
                        const norm = {
                          x: Math.max(0, x / box.width),
                          y: Math.max(0, y / box.height),
                          w: Math.min(1, w / box.width),
                          h: Math.min(1, h / box.height),
                        };
                        const bbox = {
                          x0: Math.round(norm.x * canvasDims.w),
                          y0: Math.round(norm.y * canvasDims.h),
                          x1: Math.round((norm.x + norm.w) * canvasDims.w),
                          y1: Math.round((norm.y + norm.h) * canvasDims.h),
                        };
                        if (activeTool === 'bubble') {
                          openAddBlockForm(bbox);
                          setTrainingToolMode('none');
                        } else if (activeTool === 'template') {
                          handleStartTemplateCapture(bbox);
                          setTrainingToolMode('none');
                        } else if (activeTool === 'text') {
                          setTrainingToolMode('none');
                          void handleStartTextTrainer(bbox);
                        } else {
                          await handleSaveSnapshot(norm);
                        }
                      }
                    }
                    setCropRect(null);
                    setSnippingActive(false);
                  }}
                  className="absolute inset-0 z-20 cursor-crosshair bg-black/25"
                >
                  {cropRect && (
                    <div
                      className={`pointer-events-none absolute border-2 ${
                        trainingToolMode === 'template'
                          ? 'border-[#10B981] bg-[#10B981]/20'
                          : trainingToolMode === 'text'
                            ? 'border-[#A855F7] bg-[#A855F7]/20'
                            : trainingToolMode === 'bubble'
                              ? 'border-[#F59E0B] bg-[#F59E0B]/20'
                              : 'border-[#2563EB] bg-[#2563EB]/20'
                      }`}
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

        {/* Live Subtitle Bar Overlay */}
        {settings.showSubtitles && liveReadingActive && activeSubtitleBlock && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 w-[min(90%,620px)] -translate-x-1/2 rounded-xl border border-[#243044] bg-[#0B0F17]/95 px-4 py-2.5 text-center shadow-2xl">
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

      {/* Bottom Pagination & Zoom Toolbar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 overflow-x-auto border-t border-[#1E293B] bg-[#111722] px-1.5 sm:px-2">
        {/* Left Compact Studio Utilities */}
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <button
            type="button"
            onClick={onOpenLibraryModal}
            title="Выбрать или добавить главу"
            className="flex shrink-0 items-center gap-1 rounded-md border border-[#243044] bg-[#161E2E] p-1 text-[11px] font-medium text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white 2xl:px-2"
          >
            <Library className="h-3.5 w-3.5 shrink-0 text-[#3B82F6]" />
            <span className="hidden max-w-[100px] truncate 2xl:inline">{activeSeries.title}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMagnifierActive((v) => !v);
              setMagnifierPos(null);
            }}
            title="Лупа"
            className={`shrink-0 rounded-md border p-1 transition-colors ${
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
            className={`shrink-0 rounded-md border p-1 transition-colors ${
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
            className="shrink-0 rounded-md border border-[#243044] bg-[#161E2E] p-1 text-[#94A3B8] hover:text-white"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleToggleAutoScroll}
            title={
              autoScrollActive && !liveReadingActive
                ? 'Автоскролл включён — запустится при нажатии «Начать озвучку»'
                : 'Автопрокрутка с паузой'
            }
            className={`shrink-0 rounded-md border p-1 transition-colors ${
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
                : isRecordingArmed
                  ? 'Ожидает запуск озвучки (нажмите для отмены)'
                  : 'Запись видео + звук'
            }
            className={`flex shrink-0 items-center gap-1 rounded-md border p-1 text-[11px] font-medium transition-colors ${
              isRecordingSession
                ? 'border-[#EF4444] bg-[#EF4444] px-1.5 text-white'
                : isRecordingArmed
                  ? 'border-[#F59E0B] bg-[#F59E0B]/20 px-1.5 text-[#FCD34D]'
                  : 'border-[#243044] bg-[#161E2E] text-[#94A3B8] hover:text-white'
            }`}
          >
            {isRecordingSession ? (
              <>
                <CircleDot className="h-3 w-3" />
                <span className="font-mono-tabular">
                  {isRecordingPaused ? 'Пауза ' : ''}
                  {formatDurationClock(recordingSec)}
                </span>
              </>
            ) : isRecordingArmed ? (
              <>
                <CircleDot className="h-3 w-3 text-[#FBBF24]" />
                <span>Ждёт</span>
              </>
            ) : (
              <Film className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Center Pagination: <  1 / N  > */}
        <div className="flex shrink-0 items-center gap-0.5 whitespace-nowrap sm:gap-1">
          <button
            type="button"
            disabled={safePageIdx <= 0}
            onClick={() => onChangePage(safePageIdx - 1)}
            aria-label="Предыдущая страница"
            className="shrink-0 rounded p-0.5 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white disabled:opacity-30"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <span className="font-mono-tabular whitespace-nowrap text-[11px] font-semibold text-white">
            {safePageIdx + 1} / {activeSeries.pages.length}
          </span>

          <button
            type="button"
            disabled={safePageIdx >= activeSeries.pages.length - 1}
            onClick={() => onChangePage(safePageIdx + 1)}
            aria-label="Следующая страница"
            className="shrink-0 rounded p-0.5 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white disabled:opacity-30"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Right Scroll-to-Top + Zoom + Fullscreen Controls */}
        <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
          <button
            type="button"
            onClick={() => {
              if (autoScrollActive) {
                setAutoScrollActive(false);
              }
              const vp = viewportRef.current;
              if (vp) {
                vp.scrollTop = 0;
              }
            }}
            title="Вернуться в самое начало манхвы"
            aria-label="Вернуться в самое начало манхвы"
            className="flex items-center gap-1 rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1 text-[11px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#3B82F6]/60 hover:bg-[#1E293B] hover:text-white"
          >
            <ArrowUpToLine className="h-3.5 w-3.5 text-[#60A5FA]" />
            <span className="hidden sm:inline">Наверх</span>
          </button>

          <div className="flex items-center gap-0.5 rounded-md border border-[#243044] bg-[#161E2E] px-1 py-0.5">
            <button
              type="button"
              onClick={() => stepZoom(-25)}
              aria-label="Уменьшить масштаб"
              className="rounded p-0.5 text-[#CBD5E1] hover:text-white"
            >
              <ZoomOut className="h-3 w-3" />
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
              className="font-mono-tabular px-1 text-[11px] font-semibold text-white"
            >
              {zoomMode === 'fit' ? 'Авто' : `${zoomPercent}%`}
            </button>

            <button
              type="button"
              onClick={() => stepZoom(25)}
              aria-label="Увеличить масштаб"
              className="rounded p-0.5 text-[#CBD5E1] hover:text-white"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            aria-label={isFullscreen ? 'Выйти из полного экрана' : 'Полноэкранный режим'}
            className="shrink-0 rounded-md border border-[#243044] bg-[#161E2E] p-1 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
      {catalogModal.open &&
        createPortal(
          <DictionaryAndWindowsModal
            open={catalogModal.open}
            initialTab={catalogModal.tab}
            correctionsDb={correctionsDb}
            userWords={getUserLearnedWordSet(correctionsDb)}
            onUpdateCorrectionsDb={handleCorrectionsDbUpdated}
            onStatus={(msg) => setTrainingStatus(msg)}
            onClose={() => setCatalogModal((prev) => ({ ...prev, open: false }))}
          />,
          document.body
        )}
    </div>
  );
};
