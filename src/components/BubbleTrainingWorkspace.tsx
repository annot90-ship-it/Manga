import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderSearch,
  Gauge,
  HelpCircle,
  Layers3,
  PenTool,
  RefreshCw,
  Save,
  ScanLine,
  ScanText,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AppSettings, ComicSeries, ModelReadinessItem, OcrGroupedBlock } from '../types/manga';
import { loadMangaAiMemory, mergeMangaAiMemory, saveMangaAiMemory } from '../utils/mangaAiMemoryStore';
import { importCorrectionsJsonText } from '../utils/ocrCorrectionsStore';
import { flushMangaAiUnifiedStore, readMangaAiData, writeMangaAiData } from '../utils/mangaAiUnifiedStore';
import { createMangaAiAnnotationPack, downloadMangaAiAnnotationPack, importMangaAiAnnotationPack, type MangaAiPackAnnotation } from '../utils/mangaAiAnnotationPack';
import {
  VISUAL_SEG_META,
  fetchVisualModelStatus,
  resetVisualModelSession,
  runVisualSegmentationOnCanvas,
  type VisualModelStatus,
  type VisualSegmentationResult,
} from '../utils/visualModelInference';
import {
  drawTileSetRegion,
  renderPageToTiles,
  type CanvasTileSet,
} from '../utils/canvasCompositor';
import {
  applyFrameGeometryMargins,
  buildPageSnapshotKey,
  extractFrameFingerprintFromCanvas,
  findPageSnapshot,
  FRAME_SHAPE_LABELS,
  getUserLearnedWordSet,
  loadCorrectionsDb,
  matchStrictBehaviorTemplate,
  normalizePageTitle,
  recordFrameTemplate,
  persistCorrectionsToServer,
  recordTextCorrection,
  removeFrameTemplate,
  type FrameGeometryMarginsPx,
  type FrameMaxExpandPx,
  DEFAULT_FRAME_GEOMETRY_MARGINS,
  DEFAULT_MAX_EXPAND_PX,
  DEFAULT_MIN_NEIGHBOR_GAP_PX,
  type FrameShape,
  type FrameTemplateRole,
  type OcrCorrectionsDatabase,
} from '../utils/ocrCorrectionsStore';
import {
  expandBboxToEnclosingFrame,
  runComicOcr,
  runOcrOnSingleCropWithMeta,
} from '../utils/ocrEngine';

interface BubbleTrainingWorkspaceProps {
  seriesList: ComicSeries[];
  selectedSeriesId: string;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onSelectSeries: (seriesId: string) => void;
  onOpenClassicTraining: () => void;
}

type WorkspaceSection =
  | 'clouds'
  | 'frames'
  | 'dictionaries'
  | 'training';

type CloudSubMode = 'scanner' | 'manual' | 'examples';
type PageScope = 'all' | number;

type DetectedGeometry = 'speech' | 'spiky' | 'rect_box' | null;
type ManualAnnotationKind =
  | 'speech_bubble'
  | 'spiky_bubble'
  | 'narrator_panel'
  | 'system_panel'
  | 'free_text'
  | 'text_glyphs'
  | 'face'
  | 'ignore_region'
  | 'unknown';

interface ManualAnnotation {
  id: string;
  seriesId: string;
  pageId: string;
  pageTitle: string;
  kind: ManualAnnotationKind;
  polygon: Array<[number, number]>;
  text: string;
  speakerId: string;
  speakerKind: 'character' | 'narrator' | 'system' | 'unknown';
  personId: string;
  createdAt: number;
}

const MANUAL_ANNOTATIONS_KEY = 'manga-ai-manual-annotations-v1';

const ANNOTATION_KIND_LABELS: Record<ManualAnnotationKind, string> = {
  speech_bubble: 'Обычное облачко',
  spiky_bubble: 'Шипастое облачко',
  narrator_panel: 'Рассказчик',
  system_panel: 'Системное окно',
  free_text: 'Свободный текст',
  text_glyphs: 'Контур букв внутри облачка',
  face: 'Лицо персонажа',
  ignore_region: 'Не учитывать (фон/эффект)',
  unknown: 'Неизвестная область',
};

function readStoredJson<T>(key: string, fallback: T): T {
  try {
    return readMangaAiData<T>(key, fallback);
  } catch {
    return fallback;
  }
}

function readManualAnnotations(): ManualAnnotation[] {
  try {
    const value = readMangaAiData<unknown>(MANUAL_ANNOTATIONS_KEY, []);
    return Array.isArray(value) ? (value as ManualAnnotation[]) : [];
  } catch {
    return [];
  }
}

function safeSaveManualAnnotations(items: ManualAnnotation[]): string | null {
  try {
    if (!writeMangaAiData(MANUAL_ANNOTATIONS_KEY, items.slice(-5000))) {
      return 'Недостаточно памяти для сохранения общего набора Manga AI. Экспортируйте Manga-AI-annotations.json.';
    }
    return null;
  } catch {
    return 'Недостаточно памяти браузера для сохранения разметки. Экспортируйте набор (.json) и удалите лишние записи.';
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Не удалось прочитать изображение.'));
    reader.onerror = () => reject(new Error('Ошибка чтения изображения.'));
    reader.readAsDataURL(blob);
  });
}

interface ScannedWindow {
  id: string;
  pageId: string;
  pageIndex: number;
  pageTitle: string;
  text: string;
  gender: OcrGroupedBlock['gender'];
  frameKind?: OcrGroupedBlock['frameKind'];
  detectedGeometry: DetectedGeometry;
  suggestedShape: FrameShape;
  textBbox: { x0: number; y0: number; x1: number; y1: number };
  frameBbox: { x0: number; y0: number; x1: number; y1: number };
  previewBbox: { x0: number; y0: number; x1: number; y1: number };
  previewDataUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  otherBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }>;
}

const DEFAULT_MARGINS: FrameGeometryMarginsPx = DEFAULT_FRAME_GEOMETRY_MARGINS;

const WINDOW_TYPES: {
  id: string;
  label: string;
  shape: FrameShape;
  role: FrameTemplateRole;
  geometry: DetectedGeometry;
  description: string;
  lines: string[];
}[] = [
  {
    id: 'system',
    label: 'Системное окно',
    shape: 'system',
    role: 'neutral',
    geometry: 'rect_box',
    description: 'Задания, характеристики, уведомления и системные сообщения.',
    lines: ['СИСТЕМА ОБНАРУЖИЛА', 'НОВОЕ ЗАДАНИЕ', 'НАГРАДА ДОСТУПНА', 'ПРОВЕРЬТЕ СВОЙ СТАТУС', 'ПРОДОЛЖИТЬ'],
  },
  {
    id: 'narration',
    label: 'Прямоугольная рамка',
    shape: 'rect',
    role: 'neutral',
    geometry: 'rect_box',
    description: 'Текст рассказчика и описание событий.',
    lines: ['В ТОТ ДЕНЬ', 'ГОРОД ПОГРУЗИЛСЯ В ТИШИНУ', 'НИКТО НЕ ЗНАЛ', 'ЧТО ПРОИЗОЙДЁТ ДАЛЬШЕ', 'НО ВРЕМЯ УЖЕ ШЛО'],
  },
  {
    id: 'oval',
    label: 'Обычное облачко',
    shape: 'oval',
    role: 'auto_character',
    geometry: 'speech',
    description: 'Обычная реплика персонажа.',
    lines: ['Ты видел это?', 'Я думал, что', 'мы уже закончили', 'с этим заданием.', 'Похоже, ошибался.'],
  },
  {
    id: 'spiky',
    label: 'Шипастое облачко',
    shape: 'spiky',
    role: 'auto_character',
    geometry: 'spiky',
    description: 'Крик или резкая эмоциональная реплика.',
    lines: ['СТОЙ!', 'НЕ ПОДХОДИ', 'К ЭТОМУ МЕСТУ', 'ТЫ НЕ ПОНИМАЕШЬ', 'НАС СЛИШКОМ МАЛО'],
  },
  {
    id: 'hedgehog',
    label: 'Облачко-ёжик',
    shape: 'jagged_burst',
    role: 'auto_character',
    geometry: 'spiky',
    description: 'Частые мелкие выступы по всему контуру.',
    lines: ['ЭТО', 'НЕВОЗМОЖНО', 'Я НЕ МОГУ', 'ПОВЕРИТЬ', 'ЧТО ЭТО СРАБОТАЛО'],
  },
  {
    id: 'tail',
    label: 'Облачко с указателем',
    shape: 'tailed',
    role: 'auto_character',
    geometry: 'speech',
    description: 'Реплика с хвостиком, направленным к персонажу.',
    lines: ['Послушай меня,', 'я хочу объяснить', 'что произошло', 'на самом деле.', 'Не перебивай.'],
  },
];

const SECTIONS: { id: WorkspaceSection; label: string; icon: React.ReactNode }[] = [
  { id: 'clouds', label: 'Облачка', icon: <ScanLine className="h-3.5 w-3.5" /> },
  { id: 'frames', label: 'Рамки', icon: <Square className="h-3.5 w-3.5" /> },
  { id: 'dictionaries', label: 'Словари', icon: <BookOpen className="h-3.5 w-3.5" /> },
  { id: 'training', label: 'Модель ИИ', icon: <Gauge className="h-3.5 w-3.5" /> },
];

function mapFrameKindToTrainingKind(frameKind?: OcrGroupedBlock['frameKind']): ManualAnnotationKind {
  switch (frameKind) {
    case 'spiky':
      return 'spiky_bubble';
    case 'rect_box':
    case 'dark_box':
      return 'narrator_panel';
    case 'title_banner':
      return 'system_panel';
    case 'floating_caption':
      return 'free_text';
    case 'speech':
    default:
      return 'speech_bubble';
  }
}

function getBoxFromPoly(poly: Array<[number, number]>) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of poly) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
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
  const areaB = Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
  return inter / Math.min(areaA, areaB);
}

function isTrainableSnapshotBlock(block: OcrGroupedBlock): boolean {
  if (!block.text || !block.text.trim()) return false;
  if (Array.isArray(block.contourPolygon) && block.contourPolygon.length >= 3) return true;
  if (block.bbox && block.bbox.x1 > block.bbox.x0 + 2 && block.bbox.y1 > block.bbox.y0 + 2) return true;
  return false;
}

function countValidSnapshotBlocks(db: OcrCorrectionsDatabase): number {
  let count = 0;
  for (const snap of Object.values(db.pageSnapshots)) {
    if (!snap || !Array.isArray(snap.blocks)) continue;
    for (const block of snap.blocks) {
      if (isTrainableSnapshotBlock(block)) count += 1;
    }
  }
  return count;
}

function getSnapshotDimsLabel(pageKey: string): string {
  const sep = pageKey.lastIndexOf('::');
  return sep >= 0 ? pageKey.slice(sep + 2) : '';
}

function inferSplitGroupFromFilename(fileName: string): string {
  const base = normalizePageTitle(fileName);
  const stripped = base
    .replace(/\b(стр|страница|page|ch|chapter|глава|гл)\s*\d+\b/gi, '')
    .replace(/\s+\d+$/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `uploaded-${stripped || base.replace(/\s+/g, '-') || 'manga'}`;
}

interface UploadedSnapshotFile {
  id: string;
  fileName: string;
  title: string;
  size: number;
  splitGroup: string;
  objectUrl: string;
}

function clampBox(
  box: { x0: number; y0: number; x1: number; y1: number },
  width: number,
  height: number
) {
  const x0 = Math.max(0, Math.min(width - 8, Math.floor(box.x0)));
  const y0 = Math.max(0, Math.min(height - 8, Math.floor(box.y0)));
  const x1 = Math.max(x0 + 8, Math.min(width, Math.ceil(box.x1)));
  const y1 = Math.max(y0 + 8, Math.min(height, Math.ceil(box.y1)));
  return { x0, y0, x1, y1 };
}

function paddedBox(
  box: { x0: number; y0: number; x1: number; y1: number },
  width: number,
  height: number,
  padX = 64,
  padY = 48
) {
  return clampBox(
    {
      x0: box.x0 - padX,
      y0: box.y0 - padY,
      x1: box.x1 + padX,
      y1: box.y1 + padY,
    },
    width,
    height
  );
}

function makeCropCanvas(
  source: CanvasTileSet,
  box: { x0: number; y0: number; x1: number; y1: number },
  maxSide = 560
): HTMLCanvasElement {
  const region = clampBox(box, source.width, source.totalHeight);
  const sourceWidth = Math.max(8, region.x1 - region.x0);
  const sourceHeight = Math.max(8, region.y1 - region.y0);
  const scale = Math.min(4, maxSide / sourceWidth, maxSide / sourceHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(8, Math.round(sourceWidth * scale));
  canvas.height = Math.max(8, Math.round(sourceHeight * scale));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    drawTileSetRegion(
      source,
      region.x0,
      region.y0,
      sourceWidth,
      sourceHeight,
      ctx,
      0,
      0,
      canvas.width,
      canvas.height
    );
  }
  return canvas;
}

function getOverlapRatio(
  a: ScannedWindow['frameBbox'],
  b: ScannedWindow['frameBbox']
): number {
  const iw = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const ih = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const intersection = iw * ih;
  if (intersection <= 0) return 0;
  const areaA = Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0));
  const areaB = Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
  return intersection / Math.min(areaA, areaB);
}

function guessShape(block: OcrGroupedBlock, geometry: DetectedGeometry): FrameShape {
  if (geometry === 'spiky' || block.frameKind === 'spiky') return 'spiky';
  if (
    geometry === 'rect_box' ||
    block.frameKind === 'rect_box' ||
    block.frameKind === 'dark_box' ||
    block.frameKind === 'title_banner' ||
    block.frameKind === 'floating_caption'
  ) {
    return 'rect';
  }
  return 'oval';
}

function geometryForShape(shape: FrameShape): DetectedGeometry {
  if (
    [
      'rect',
      'dark_box',
      'angular_box',
      'scroll_panel',
      'floating_black',
      'floating_color',
      'chapter_title',
      'caption',
      'chat_blue',
      'phone_message',
      'radio_box',
      'system',
      'system_quest',
      'system_alert',
      'system_reward',
    ].includes(shape)
  ) {
    return 'rect_box';
  }
  if (shape === 'spiky' || shape === 'jagged_burst') return 'spiky';
  return 'speech';
}

function roleForShape(shape: FrameShape): FrameTemplateRole {
  return geometryForShape(shape) === 'rect_box' ? 'neutral' : 'auto_character';
}

function DemoWindowCard({ item }: { item: (typeof WINDOW_TYPES)[number] }) {
  return (
    <div className="rounded-xl border border-[#243044] bg-[#111722] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-white">{item.label}</span>
        <span className="rounded-md bg-[#1E293B] px-2 py-0.5 text-[9.5px] text-[#94A3B8]">
          {item.role === 'neutral' ? 'Нейтральное' : 'Персонаж'}
        </span>
      </div>
      <div className="flex min-h-[168px] items-center justify-center rounded-lg bg-[#080C12] p-3">
        <div
          className={
            item.id === 'system' || item.id === 'narration'
              ? 'w-[88%] rounded-md border-2 border-[#B38A4A] bg-[#F5E8C9] px-3 py-3 shadow-lg'
              : item.id === 'spiky'
                ? 'w-[88%] border-2 border-white bg-[#F8FAFC] px-4 py-3 text-[#111827] [clip-path:polygon(7%_5%,18%_0%,27%_7%,39%_0%,51%_6%,64%_0%,77%_7%,94%_3%,91%_19%,100%_31%,93%_46%,100%_60%,91%_76%,95%_93%,77%_91%,63%_100%,50%_92%,35%_100%,21%_92%,5%_96%,9%_78%,0%_63%,8%_47%,0%_30%,9%_18%)]'
                : item.id === 'hedgehog'
                  ? 'w-[88%] rounded-[42%] border-2 border-white bg-[#F8FAFC] px-4 py-3 text-[#111827] [clip-path:polygon(50%_0%,56%_7%,64%_1%,69%_10%,78%_5%,81%_15%,91%_13%,91%_24%,100%_31%,94%_40%,100%_50%,94%_60%,100%_69%,90%_77%,93%_87%,81%_86%,76%_97%,66%_91%,58%_100%,50%_93%,42%_100%,34%_91%,24%_97%,19%_86%,7%_87%,10%_77%,0%_69%,6%_60%,0%_50%,6%_40%,0%_31%,9%_24%,9%_13%,19%_15%,22%_5%,31%_10%,36%_1%,44%_7%)]'
                  : item.id === 'tail'
                    ? 'relative w-[84%] rounded-[42%] border-2 border-white bg-[#F8FAFC] px-4 py-3 text-[#111827] after:absolute after:-bottom-3 after:left-[68%] after:h-5 after:w-5 after:rotate-45 after:border-b-2 after:border-r-2 after:border-white after:bg-[#F8FAFC]'
                    : 'w-[88%] rounded-[46%] border-2 border-white bg-[#F8FAFC] px-4 py-3 text-[#111827]'
          }
        >
          {item.lines.map((line, index) => (
            <div
              key={`${item.id}-${index}`}
              className="mx-auto my-1 break-words text-center text-[8px] font-semibold leading-[1.25] text-[#263244]"
              style={{ width: `${[88, 67, 96, 76, 56][index]}%` }}
            >
              {line}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 text-[10.5px] leading-relaxed text-[#94A3B8]">{item.description}</p>
    </div>
  );
}

export const BubbleTrainingWorkspace: React.FC<BubbleTrainingWorkspaceProps> = ({
  seriesList,
  selectedSeriesId,
  settings,
  onUpdateSettings,
  onSelectSeries,
  onOpenClassicTraining,
}) => {
  const activeSeries =
    seriesList.find((series) => series.id === selectedSeriesId) || seriesList[0] || null;

  const [section, setSection] = useState<WorkspaceSection>('clouds');
  const [cloudSubMode, setCloudSubMode] = useState<CloudSubMode>('scanner');
  const [selectedPageScope, setSelectedPageScope] = useState<PageScope>('all');

  const [windows, setWindows] = useState<ScannedWindow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanPagesDone, setScanPagesDone] = useState(0);
  const [scanPagesTotal, setScanPagesTotal] = useState(0);
  const [scanEtaSeconds, setScanEtaSeconds] = useState<number | null>(null);
  const scanStartedAtRef = useRef<number | null>(null);
  const [scanStatus, setScanStatus] = useState('Выберите «Все страницы» или одну страницу и запустите сканер.');

  const [isRecognizing, setIsRecognizing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [recognitionStatus, setRecognitionStatus] = useState('');
  const [geometryMargins, setGeometryMargins] = useState<FrameGeometryMarginsPx>(DEFAULT_MARGINS);
  const [maxExpandPx, setMaxExpandPx] = useState<FrameMaxExpandPx>(DEFAULT_MAX_EXPAND_PX);
  const [minNeighborGapPx, setMinNeighborGapPx] = useState(DEFAULT_MIN_NEIGHBOR_GAP_PX);
  const [showSelectionFrame, setShowSelectionFrame] = useState(true);
  const [showMargins, setShowMargins] = useState(true);
  const [selectedShape, setSelectedShape] = useState<FrameShape>('oval');
  const [selectedRole, setSelectedRole] = useState<FrameTemplateRole>('auto_character');
  const [templateLabel, setTemplateLabel] = useState('Обычное облачко');
  const [initialRecognizedText, setInitialRecognizedText] = useState('');
  const [correctedText, setCorrectedText] = useState('');
  const [contourPolygon, setContourPolygon] = useState<Array<{ x: number; y: number }> | undefined>();
  const [correctionsDb, setCorrectionsDb] = useState(() => loadCorrectionsDb());

  const [pendingDeleteRuleId, setPendingDeleteRuleId] = useState<string | null>(null);
  const [pendingDeleteAnnotationId, setPendingDeleteAnnotationId] = useState<string | null>(null);

  // Manual polygon annotation state
  const [trainingPageSource, setTrainingPageSource] = useState<CanvasTileSet | null>(null);
  const [trainingPagePreview, setTrainingPagePreview] = useState('');
  const [trainingPageY, setTrainingPageY] = useState(0);
  const [trainingZoom, setTrainingZoom] = useState(2);
  const [trainingPageLoading, setTrainingPageLoading] = useState(false);
  const [annotationKind, setAnnotationKind] = useState<ManualAnnotationKind>('speech_bubble');
  const [annotationText, setAnnotationText] = useState('');
  const [annotationSpeakerId, setAnnotationSpeakerId] = useState('');
  const [annotationSpeakerKind, setAnnotationSpeakerKind] = useState<'character' | 'narrator' | 'system' | 'unknown'>('character');
  const [annotationPersonId, setAnnotationPersonId] = useState('');
  const [annotationPoints, setAnnotationPoints] = useState<Array<[number, number]>>([]);
  const [editingAnnotationId, setEditingAnnotationId] = useState<string | null>(null);
  const [manualAnnotations, setManualAnnotations] = useState<ManualAnnotation[]>(readManualAnnotations);
  const [annotationStatus, setAnnotationStatus] = useState('Поставьте минимум 3 точки по контуру области и сохраните её.');
  const [knownCharacters, setKnownCharacters] = useState(() => loadMangaAiMemory().characters.filter((character) => character.confirmed));

  // Local AI training state
  const [aiTrainingStatus, setAiTrainingStatus] = useState<any>(null);
  const [aiTrainingEpochs, setAiTrainingEpochs] = useState(10);
  const [aiTrainingBatchSize, setAiTrainingBatchSize] = useState(1);
  const [aiTrainingImageSize, setAiTrainingImageSize] = useState(128);
  const [aiTrainingMode, setAiTrainingMode] = useState<'segmentation' | 'shared'>('segmentation');
  const [aiTrainingAugment, setAiTrainingAugment] = useState(true);
  const [aiTrainingBusy, setAiTrainingBusy] = useState(false);
  const [aiTrainingMessage, setAiTrainingMessage] = useState('');

  const [offlineItems, setOfflineItems] = useState<ModelReadinessItem[]>([]);
  const [visualModelStatus, setVisualModelStatus] = useState<VisualModelStatus | null>(null);
  const [visualImportInputSize, setVisualImportInputSize] = useState<number>(256);
  const [visualModelBusy, setVisualModelBusy] = useState(false);
  const [visualModelMessage, setVisualModelMessage] = useState('');
  const [visualTestResult, setVisualTestResult] = useState<VisualSegmentationResult | null>(null);
  const onnxFileInputRef = useRef<HTMLInputElement | null>(null);
  const packFileInputRef = useRef<HTMLInputElement | null>(null);
  const snapshotImagesInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedSnapshotFiles, setUploadedSnapshotFiles] = useState<UploadedSnapshotFile[]>([]);
  const uploadedSnapshotUrlsRef = useRef<string[]>([]);
  const [packImportBusy, setPackImportBusy] = useState(false);
  const [packImportMode, setPackImportMode] = useState<'merge' | 'replace'>('merge');
  const [packImportMessage, setPackImportMessage] = useState('');
  const [syncDatasetBusy, setSyncDatasetBusy] = useState(false);
  const [exportOnnxBusy, setExportOnnxBusy] = useState(false);
  const [exportOnnxMessage, setExportOnnxMessage] = useState('');
  const [showGuide, setShowGuide] = useState(true);

  useEffect(() => {
    return () => {
      for (const url of uploadedSnapshotUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      uploadedSnapshotUrlsRef.current = [];
    };
  }, []);

  const allAvailableSeries = useMemo<ComicSeries[]>(() => {
    if (!uploadedSnapshotFiles.length) return seriesList;
    const byGroup = new Map<string, UploadedSnapshotFile[]>();
    for (const item of uploadedSnapshotFiles) {
      const list = byGroup.get(item.splitGroup) ?? [];
      list.push(item);
      byGroup.set(item.splitGroup, list);
    }
    const extra: ComicSeries[] = [...byGroup.entries()].map(([groupId, items]) => ({
      id: groupId,
      title: groupId.replace(/^uploaded-/, '') || 'Загруженные страницы',
      nativeTitle: '',
      origin: 'custom',
      originLabel: 'Загружено для обучения',
      direction: 'vertical',
      defaultLang: 'rus',
      description: '',
      pages: items.map((item) => ({
        id: item.id,
        title: item.title,
        imageSrc: item.objectUrl,
        caption: item.fileName,
      })),
    }));
    return [...seriesList, ...extra];
  }, [seriesList, uploadedSnapshotFiles]);

  const scanAbortRef = useRef<AbortController | null>(null);
  const selectedSourceRef = useRef<{ pageId: string; source: CanvasTileSet } | null>(null);

  const activePageIndex =
    typeof selectedPageScope === 'number' &&
    activeSeries &&
    selectedPageScope >= 0 &&
    selectedPageScope < activeSeries.pages.length
      ? selectedPageScope
      : null;

  const activeSinglePage =
    activeSeries && activePageIndex !== null ? activeSeries.pages[activePageIndex] : null;

  const scopedWindows = useMemo(() => {
    if (activePageIndex === null) return windows;
    return windows.filter((item) => item.pageIndex === activePageIndex);
  }, [windows, activePageIndex]);

  const selectedWindow =
    scopedWindows.find((item) => item.id === selectedId) ||
    windows.find((item) => item.id === selectedId) ||
    null;

  const windowCountByPage = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of windows) {
      map.set(w.pageId, (map.get(w.pageId) ?? 0) + 1);
    }
    return map;
  }, [windows]);

  const annotationCountByPage = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of manualAnnotations) {
      map.set(a.pageId, (map.get(a.pageId) ?? 0) + 1);
    }
    return map;
  }, [manualAnnotations]);

  const seriesAnnotations = useMemo(() => {
    if (!activeSeries) return [];
    return manualAnnotations.filter((item) => item.seriesId === activeSeries.id);
  }, [manualAnnotations, activeSeries]);

  const scopedAnnotations = useMemo(() => {
    if (!activeSinglePage) return seriesAnnotations;
    return seriesAnnotations.filter((item) => item.pageId === activeSinglePage.id);
  }, [seriesAnnotations, activeSinglePage]);

  const learnedTemplates = useMemo(
    () => correctionsDb.frameTemplates.filter((template) => !template.isBuiltin),
    [correctionsDb.frameTemplates]
  );
  const learnedWordsCount = useMemo(
    () => getUserLearnedWordSet(correctionsDb).size,
    [correctionsDb]
  );

  const localDatasetStats = useMemo(() => {
    const groupMap = new Map<string, { id: string; title: string; count: number; pages: Set<string> }>();
    const pages = new Set<string>();
    let exportableCount = 0;
    const knownPageIds = new Set<string>();
    const seriesTitleById = new Map<string, string>();
    for (const s of seriesList) {
      seriesTitleById.set(s.id, s.title);
      for (const p of s.pages) knownPageIds.add(p.id);
    }
    for (const item of manualAnnotations) {
      pages.add(item.pageId);
      if (knownPageIds.has(item.pageId)) exportableCount += 1;
      const existing = groupMap.get(item.seriesId);
      if (existing) {
        existing.count += 1;
        existing.pages.add(item.pageId);
      } else {
        groupMap.set(item.seriesId, {
          id: item.seriesId,
          title: seriesTitleById.get(item.seriesId) || item.seriesId,
          count: 1,
          pages: new Set([item.pageId]),
        });
      }
    }
    const ocrSnapshotBlocksCount = countValidSnapshotBlocks(correctionsDb);
    const availablePageTitlesMap = new Map<string, string[]>();
    for (const s of allAvailableSeries) {
      for (const p of s.pages) {
        const norm = normalizePageTitle(p.title);
        const list = availablePageTitlesMap.get(norm) ?? [];
        list.push(s.id);
        availablePageTitlesMap.set(norm, list);
      }
    }
    const matchedSnapshotSeriesIds = new Set<string>();
    const snapshotItems = Object.values(correctionsDb.pageSnapshots)
      .filter((snap) => snap && Array.isArray(snap.blocks))
      .map((snap) => {
        const rawTitle = snap.pageTitle || snap.pageKey.split('::')[0] || 'page';
        const norm = normalizePageTitle(rawTitle);
        const matchedSeries = availablePageTitlesMap.get(norm) ?? [];
        const matched = matchedSeries.length > 0;
        const blockCount = snap.blocks.filter(isTrainableSnapshotBlock).length;
        if (matched && blockCount > 0) {
          for (const sid of matchedSeries) matchedSnapshotSeriesIds.add(sid);
        }
        return {
          pageKey: snap.pageKey,
          pageTitle: rawTitle,
          dims: getSnapshotDimsLabel(snap.pageKey),
          blockCount,
          matched,
        };
      })
      .sort((a, b) => a.pageTitle.localeCompare(b.pageTitle, 'ru'));

    const matchedSnapshotPagesCount = snapshotItems.filter((item) => item.matched && item.blockCount > 0).length;
    const missingSnapshotPagesCount = snapshotItems.filter((item) => !item.matched && item.blockCount > 0).length;
    const groups = [...groupMap.values()].sort((a, b) => b.count - a.count);
    const totalSeriesIds = new Set([...groupMap.keys(), ...matchedSnapshotSeriesIds]);
    return {
      groups,
      groupCount: groups.length,
      combinedGroupCount: totalSeriesIds.size,
      pagesCount: pages.size,
      totalAnnotations: manualAnnotations.length,
      exportableCount,
      ocrSnapshotsCount: snapshotItems.length,
      ocrSnapshotBlocksCount,
      matchedSnapshotPagesCount,
      missingSnapshotPagesCount,
      snapshotItems,
      totalTrainableCount: manualAnnotations.length + ocrSnapshotBlocksCount,
      ocrRulesCount: correctionsDb.textRules.length,
      templatesCount: learnedTemplates.length,
      ignoredCount: correctionsDb.ignoredRegions.length,
    };
  }, [manualAnnotations, allAvailableSeries, correctionsDb, learnedTemplates.length]);

  // Reset scope when series changes
  useEffect(() => {
    scanAbortRef.current?.abort();
    selectedSourceRef.current = null;
    setSelectedPageScope('all');
    setWindows([]);
    setSelectedId(null);
    setScanProgress(0);
    setScanPagesDone(0);
    setScanPagesTotal(0);
    setTrainingPageY(0);
    setAnnotationPoints([]);
    setEditingAnnotationId(null);
    setScanStatus('Выберите «Все страницы» или конкретную страницу и запустите сканер.');
  }, [activeSeries?.id]);

  // Keep selected window in scope
  useEffect(() => {
    if (selectedId && !scopedWindows.some((w) => w.id === selectedId)) {
      setSelectedId(scopedWindows[0]?.id ?? null);
    }
  }, [selectedPageScope, scopedWindows, selectedId]);

  useEffect(() => {
    return () => scanAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    const syncUnifiedData = () => {
      setManualAnnotations(readManualAnnotations());
      setCorrectionsDb(loadCorrectionsDb());
      setKnownCharacters(loadMangaAiMemory().characters.filter((character) => character.confirmed));
    };
    window.addEventListener('manga-ai-unified-store-imported', syncUnifiedData);
    return () => window.removeEventListener('manga-ai-unified-store-imported', syncUnifiedData);
  }, []);

  useEffect(() => {
    const saveError = safeSaveManualAnnotations(manualAnnotations);
    if (saveError) setAnnotationStatus(saveError);
  }, [manualAnnotations]);

  useEffect(() => {
    setCorrectionsDb(loadCorrectionsDb());
    setPendingDeleteRuleId(null);
    setPendingDeleteAnnotationId(null);
  }, [section]);

  // Refresh training & offline model status
  const refreshOfflineStatus = async () => {
    try {
      const [modelsResp, visualStatus] = await Promise.all([
        fetch('/api/models/status', { cache: 'no-store' }),
        fetchVisualModelStatus(),
      ]);
      if (modelsResp.ok) {
        const data = (await modelsResp.json()) as { items?: ModelReadinessItem[] };
        setOfflineItems(Array.isArray(data.items) ? data.items : []);
      }
      setVisualModelStatus(visualStatus);
    } catch {
      // Keep previous state while local server restarts
    }
  };

  useEffect(() => {
    void refreshOfflineStatus();
  }, []);

  useEffect(() => {
    if (section !== 'training') return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch('/api/manga-ai/training/status');
        const data = await response.json();
        if (!cancelled && response.ok) setAiTrainingStatus(data);
      } catch {
        if (!cancelled) setAiTrainingMessage('Нет связи с локальным модулем обучения.');
      }
    };
    void refresh();
    void refreshOfflineStatus();
    const timer = window.setInterval(() => {
      void refresh();
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [section]);

  // Load page for manual polygon annotation
  useEffect(() => {
    let cancelled = false;
    setTrainingPageSource(null);
    setTrainingPagePreview('');
    setTrainingPageY(0);
    if (section !== 'clouds' || cloudSubMode !== 'manual' || !activeSinglePage) return;
    setTrainingPageLoading(true);
    void renderPageToTiles(activeSinglePage, 'rus', settings.contrastMode)
      .then((source) => {
        if (!cancelled) setTrainingPageSource(source);
      })
      .catch(() => {
        if (!cancelled) setTrainingPagePreview('');
      })
      .finally(() => {
        if (!cancelled) setTrainingPageLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSeries?.id, activeSinglePage?.id, section, cloudSubMode, settings.contrastMode]);

  const trainingCropHeight = Math.max(320, Math.round(1800 / trainingZoom));
  const trainingCropY = trainingPageSource
    ? Math.max(0, Math.min(Math.max(0, trainingPageSource.totalHeight - trainingCropHeight), trainingPageY))
    : 0;
  const trainingCropActualHeight = trainingPageSource
    ? Math.min(trainingCropHeight, trainingPageSource.totalHeight - trainingCropY)
    : trainingCropHeight;

  useEffect(() => {
    if (!trainingPageSource || !editingAnnotationId) return;
    const annotation = manualAnnotations.find((item) => item.id === editingAnnotationId);
    if (!annotation || !activeSinglePage || annotation.pageId !== activeSinglePage.id) return;
    const centerY =
      annotation.polygon.reduce((sum, point) => sum + point[1], 0) /
      Math.max(1, annotation.polygon.length);
    setTrainingPageY(
      Math.max(
        0,
        Math.min(
          trainingPageSource.totalHeight - trainingCropHeight,
          Math.round(centerY * trainingPageSource.totalHeight - trainingCropHeight / 2)
        )
      )
    );
  }, [trainingPageSource, editingAnnotationId, manualAnnotations, activeSinglePage, trainingCropHeight]);

  useEffect(() => {
    if (!trainingPageSource) return;
    const canvas = makeCropCanvas(
      trainingPageSource,
      {
        x0: 0,
        y0: trainingCropY,
        x1: trainingPageSource.width,
        y1: Math.min(trainingPageSource.totalHeight, trainingCropY + trainingCropHeight),
      },
      1800
    );
    setTrainingPagePreview(canvas.toDataURL('image/webp', 0.88));
  }, [trainingPageSource, trainingCropY, trainingCropHeight]);

  // Load saved rule when selecting a scanned window
  useEffect(() => {
    if (!selectedWindow) return;
    let cancelled = false;
    setGeometryMargins(DEFAULT_MARGINS);
    setMaxExpandPx(DEFAULT_MAX_EXPAND_PX);
    setMinNeighborGapPx(DEFAULT_MIN_NEIGHBOR_GAP_PX);
    setShowSelectionFrame(true);
    setShowMargins(true);
    setSelectedShape(selectedWindow.suggestedShape);
    setSelectedRole(roleForShape(selectedWindow.suggestedShape));
    setTemplateLabel(
      WINDOW_TYPES.find((item) => item.shape === selectedWindow.suggestedShape)?.label ||
        FRAME_SHAPE_LABELS[selectedWindow.suggestedShape]
    );
    setInitialRecognizedText(selectedWindow.text);
    setCorrectedText(selectedWindow.text);
    setContourPolygon(undefined);
    setRecognitionStatus('Проверка ранее сохранённого правила…');
    void (async () => {
      try {
        const page = activeSeries?.pages[selectedWindow.pageIndex];
        if (!page) return;
        const source = await renderPageToTiles(page, 'rus', settings.contrastMode);
        const frameCanvas = makeCropCanvas(source, selectedWindow.frameBbox, 480);
        const fingerprint = extractFrameFingerprintFromCanvas(frameCanvas);
        const savedRule = matchStrictBehaviorTemplate(
          fingerprint,
          correctionsDb.frameTemplates,
          selectedWindow.detectedGeometry
        );
        if (cancelled) return;
        if (savedRule) {
          setGeometryMargins(savedRule.geometryMarginsPx ?? DEFAULT_MARGINS);
          setSelectedShape(savedRule.shape ?? selectedWindow.suggestedShape);
          setSelectedRole(savedRule.role);
          setTemplateLabel(savedRule.label);
          setMaxExpandPx(savedRule.maxExpandPx ?? DEFAULT_MAX_EXPAND_PX);
          setMinNeighborGapPx(savedRule.minNeighborGapPx ?? DEFAULT_MIN_NEIGHBOR_GAP_PX);
          setRecognitionStatus(`Найдено сохранённое правило: «${savedRule.label}».`);
        } else {
          setRecognitionStatus('Для этого окна правило ещё не сохранено. При необходимости подправьте отступы и сохраните.');
        }
      } catch {
        if (!cancelled) {
          setRecognitionStatus('Нажмите «Распознать текст», чтобы проверить окно отдельно.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedWindow?.id, activeSeries?.id, correctionsDb.frameTemplates, settings.contrastMode]);

  const getPageSource = async (windowItem: ScannedWindow): Promise<CanvasTileSet> => {
    const cached = selectedSourceRef.current;
    if (cached?.pageId === windowItem.pageId) return cached.source;
    const page = activeSeries?.pages[windowItem.pageIndex];
    if (!page) throw new Error('Исходная страница больше не доступна.');
    const source = await renderPageToTiles(page, 'rus', settings.contrastMode);
    selectedSourceRef.current = { pageId: windowItem.pageId, source };
    return source;
  };

  const startWindowScan = async () => {
    if (!activeSeries || activeSeries.pages.length === 0 || isScanning) return;
    const targetIndices =
      activePageIndex !== null
        ? [activePageIndex]
        : activeSeries.pages.map((_, idx) => idx);

    const controller = new AbortController();
    scanAbortRef.current?.abort();
    scanAbortRef.current = controller;
    setIsScanning(true);
    setScanProgress(0);
    setScanPagesDone(0);
    setScanPagesTotal(targetIndices.length);
    setScanEtaSeconds(null);
    scanStartedAtRef.current = Date.now();
    setRecognitionStatus('');
    setScanStatus(
      activePageIndex !== null
        ? `Подготовка сканера для страницы ${activePageIndex + 1}…`
        : `Подготовка сканера для всех страниц (${targetIndices.length})…`
    );
    selectedSourceRef.current = null;

    // When scanning a single page, keep windows from other pages and replace only target page
    const keptWindows =
      activePageIndex !== null
        ? windows.filter((item) => item.pageIndex !== activePageIndex)
        : [];
    const found: ScannedWindow[] = [...keptWindows];
    const newlyFound: ScannedWindow[] = [];
    const db = loadCorrectionsDb();

    try {
      for (let i = 0; i < targetIndices.length; i++) {
        const pageIndex = targetIndices[i];
        if (controller.signal.aborted) {
          throw new DOMException('Сканирование остановлено', 'AbortError');
        }
        const page = activeSeries.pages[pageIndex];
        setScanStatus(
          `Страница ${pageIndex + 1} (${i + 1} из ${targetIndices.length}): подготовка изображения…`
        );
        const source = await renderPageToTiles(page, 'rus', settings.contrastMode);
        const result = await runComicOcr({
          canvas: source,
          page,
          lang: 'rus',
          direction: activeSeries.direction,
          mode: settings.pipelineMode,
          selectionMode: settings.ocrSelectionMode || 'combined',
          frameTemplates: db.frameTemplates,
          userWords: getUserLearnedWordSet(db),
          signal: controller.signal,
          onProgress: (status, progress) => {
            setScanStatus(`Страница ${pageIndex + 1}: ${status}`);
            const normalizedProgress = progress > 1 ? progress / 100 : progress;
            setScanProgress(
              Math.round(((i + Math.max(0, Math.min(1, normalizedProgress))) / targetIndices.length) * 100)
            );
          },
        });

        for (const block of result.groupedBlocks) {
          if (!block.bbox || !block.text.trim()) continue;
          const expanded = expandBboxToEnclosingFrame(source, block.bbox);
          const frameBbox = clampBox(expanded.bbox, source.width, source.totalHeight);
          const previewBbox = paddedBox(frameBbox, source.width, source.totalHeight, 180, 180);
          const previewCanvas = makeCropCanvas(source, previewBbox, 500);
          const detectedGeometry = expanded.detectedShape;
          const candidate: ScannedWindow = {
            id: `${page.id}-${block.id}-${found.length}`,
            pageId: page.id,
            pageIndex,
            pageTitle: page.title,
            text: block.text,
            gender: block.gender,
            frameKind: block.frameKind,
            detectedGeometry,
            suggestedShape: guessShape(block, detectedGeometry),
            textBbox: clampBox(block.bbox, source.width, source.totalHeight),
            frameBbox,
            previewBbox,
            previewDataUrl: previewCanvas.toDataURL('image/webp', 0.72),
            sourceWidth: source.width,
            sourceHeight: source.totalHeight,
            otherBoxes: result.groupedBlocks
              .filter((other) => other.id !== block.id && Boolean(other.bbox))
              .map((other) => clampBox(other.bbox!, source.width, source.totalHeight)),
          };
          const duplicateAt = found.findIndex(
            (item) =>
              item.pageId === candidate.pageId &&
              getOverlapRatio(item.frameBbox, candidate.frameBbox) > 0.72
          );
          if (duplicateAt >= 0) {
            if (candidate.text.length > found[duplicateAt].text.length) {
              found[duplicateAt] = candidate;
            }
          } else {
            found.push(candidate);
            newlyFound.push(candidate);
          }
        }
        setWindows([...found]);
        const done = i + 1;
        setScanPagesDone(done);
        setScanProgress(Math.round((done / targetIndices.length) * 100));
        const elapsedMs = Date.now() - (scanStartedAtRef.current ?? Date.now());
        const avgPageMs = elapsedMs / Math.max(1, done);
        setScanEtaSeconds(Math.max(0, Math.ceil(((targetIndices.length - done) * avgPageMs) / 1000)));
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
      setScanPagesDone(targetIndices.length);
      setScanEtaSeconds(0);
      setScanProgress(100);
      setScanStatus(
        activePageIndex !== null
          ? `Страница ${activePageIndex + 1} проверена. Найдено окон на странице: ${newlyFound.length}.`
          : `Готово. Проверено страниц: ${targetIndices.length}. Всего найдено окон: ${found.length}.`
      );
      if (newlyFound.length > 0) {
        setSelectedId(newlyFound[0].id);
      } else if (found.length > 0 && activePageIndex === null) {
        setSelectedId(found[0].id);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setScanStatus('Сканирование остановлено. Уже найденные окна сохранены.');
      } else {
        setScanStatus(error instanceof Error ? error.message : 'Ошибка сканирования манги.');
      }
    } finally {
      if (scanAbortRef.current === controller) scanAbortRef.current = null;
      setIsScanning(false);
    }
  };

  const stopWindowScan = () => scanAbortRef.current?.abort();

  const selectionConstraints = selectedWindow
    ? {
        maxExpandPx,
        minNeighborGapPx,
        otherBoxes: selectedWindow.otherBoxes,
      }
    : undefined;
  const currentAdjustedBox = selectedWindow
    ? applyFrameGeometryMargins(
        selectedWindow.textBbox,
        geometryMargins,
        selectedWindow.sourceWidth,
        selectedWindow.sourceHeight,
        selectionConstraints
      )
    : null;
  const searchLimitBox = selectedWindow
    ? applyFrameGeometryMargins(
        selectedWindow.textBbox,
        {
          left: maxExpandPx.width,
          right: maxExpandPx.width,
          top: maxExpandPx.height,
          bottom: maxExpandPx.height,
        },
        selectedWindow.sourceWidth,
        selectedWindow.sourceHeight,
        selectionConstraints
      )
    : null;

  const recognizeSelectedWindow = async () => {
    if (!selectedWindow || isRecognizing) return;
    setIsRecognizing(true);
    setRecognitionStatus('Распознавание выбранного окна…');
    setContourPolygon(undefined);
    try {
      const source = await getPageSource(selectedWindow);
      const bbox = currentAdjustedBox ?? selectedWindow.textBbox;
      const result = await runOcrOnSingleCropWithMeta(
        source,
        bbox,
        'rus',
        getUserLearnedWordSet(),
        {
          expandPx: 0,
          maxExpandPx,
          minNeighborGapPx,
          otherBoxes: selectedWindow.otherBoxes,
        }
      );
      setInitialRecognizedText(result.text);
      setCorrectedText(result.text);
      setContourPolygon(result.contourPolygon);
      setRecognitionStatus(
        result.text.trim()
          ? 'Текст распознан. Подправьте его при необходимости и сохраните правило.'
          : 'Текст не найден в заданной области. Увеличьте отступы или расширение.'
      );
    } catch (error) {
      setRecognitionStatus(error instanceof Error ? error.message : 'Не удалось распознать выбранное окно.');
    } finally {
      setIsRecognizing(false);
    }
  };

  const saveWindowRule = async () => {
    if (!selectedWindow || isSaving) return;
    setIsSaving(true);
    setRecognitionStatus('Сохранение правила окна…');
    try {
      const source = await getPageSource(selectedWindow);
      const frameCanvas = makeCropCanvas(source, selectedWindow.frameBbox, 480);
      const fingerprint = extractFrameFingerprintFromCanvas(frameCanvas);
      const geometry = geometryForShape(selectedShape);
      const existing = matchStrictBehaviorTemplate(
        fingerprint,
        loadCorrectionsDb().frameTemplates,
        geometry
      );
      recordFrameTemplate({
        id: existing?.id,
        label: templateLabel.trim() || FRAME_SHAPE_LABELS[selectedShape],
        role: selectedRole,
        shape: selectedShape,
        description:
          'Геометрия и роль окна сохранены пользователем в обучении. Применяются сразу при следующем сканировании.',
        previewDataUrl: frameCanvas.toDataURL('image/webp', 0.72),
        geometryMarginsPx: geometryMargins,
        maxExpandPx,
        minNeighborGapPx,
        fingerprint,
      });
      const before = (initialRecognizedText || selectedWindow.text).replace(/\s+/g, ' ').trim();
      const after = correctedText.replace(/\s+/g, ' ').trim();
      const effectiveGender =
        selectedRole === 'male'
          ? 'male'
          : selectedRole === 'female'
            ? 'female'
            : selectedRole === 'neutral'
              ? 'neutral'
              : selectedWindow.gender;
      if (before && after && before !== after) {
        recordTextCorrection({
          from: before,
          to: after,
          gender: effectiveGender,
          note: 'Исправление добавлено из обучения окон.',
        });
      }
      const memoryDb = loadMangaAiMemory();
      const now = Date.now();
      saveMangaAiMemory({
        ...memoryDb,
        confirmedExamples: [
          ...memoryDb.confirmedExamples,
          {
            id: crypto.randomUUID(),
            sampleId: `rule-${selectedShape}-${selectedRole}-${now}`,
            pageId: selectedWindow.pageId,
            status: 'confirmed',
            createdAt: now,
          },
        ],
      });
      const synced = await persistCorrectionsToServer(loadCorrectionsDb());
      setCorrectionsDb(loadCorrectionsDb());
      const roleTitle =
        selectedRole === 'neutral'
          ? 'Рассказчик'
          : selectedRole === 'male'
            ? 'Мужской'
            : selectedRole === 'female'
              ? 'Женский'
              : 'Авто М/Ж';
      setRecognitionStatus(
        (existing ? 'Правило обновлено' : 'Новое правило сохранено') +
          ` (роль: ${roleTitle}).` +
          (before && after && before !== after ? ' Исправление текста добавлено в словарь OCR.' : '') +
          ' Знания сразу доступны сканеру и Manga AI.' +
          (synced ? ' Синхронизировано с сервером.' : ' Сохранено локально.')
      );
    } catch (error) {
      setRecognitionStatus(error instanceof Error ? error.message : 'Не удалось сохранить правило окна.');
    } finally {
      setIsSaving(false);
    }
  };

  const transferTextCorrection = async () => {
    const before = (initialRecognizedText || selectedWindow?.text || '').replace(/\s+/g, ' ').trim();
    const after = correctedText.replace(/\s+/g, ' ').trim();
    if (!before || !after || before === after) {
      setRecognitionStatus('Сначала измените распознанный текст в поле — затем сохраните его как правило исправления.');
      return;
    }
    const effectiveGender =
      selectedRole === 'male'
        ? 'male'
        : selectedRole === 'female'
          ? 'female'
          : selectedRole === 'neutral'
            ? 'neutral'
            : selectedWindow?.gender;
    const nextDb = recordTextCorrection({
      from: before,
      to: after,
      gender: effectiveGender,
      note: 'Исправление добавлено из сканера окон.',
    });
    const synced = await persistCorrectionsToServer(nextDb);
    setCorrectionsDb(loadCorrectionsDb());
    setRecognitionStatus(
      synced
        ? 'Исправление добавлено в словарь OCR и синхронизировано с сервером.'
        : 'Исправление добавлено локально в словарь OCR (сервер недоступен).'
    );
  };

  // Manual polygon handlers
  const addAnnotationPoint = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!trainingPageSource) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    setAnnotationPoints((current) => [
      ...current,
      [x, (trainingCropY + y * trainingCropActualHeight) / trainingPageSource.totalHeight],
    ]);
  };

  const editManualAnnotation = (annotation: ManualAnnotation) => {
    const pageIndex = activeSeries?.pages.findIndex((page) => page.id === annotation.pageId) ?? -1;
    if (!activeSeries || pageIndex < 0) return;
    setEditingAnnotationId(annotation.id);
    setSelectedPageScope(pageIndex);
    setCloudSubMode('manual');
    setTrainingPageY(0);
    setAnnotationKind(annotation.kind);
    setAnnotationText(annotation.text);
    setAnnotationSpeakerId(annotation.speakerId);
    setAnnotationSpeakerKind(annotation.speakerKind);
    setAnnotationPersonId(annotation.personId);
    setAnnotationPoints(annotation.polygon);
    setAnnotationStatus('Разметка открыта для правки. После изменений нажмите «Сохранить изменения».');
  };

  const cancelAnnotationEdit = () => {
    setEditingAnnotationId(null);
    setAnnotationPoints([]);
    setAnnotationText('');
    setAnnotationStatus('Редактирование отменено.');
  };

  const saveManualAnnotation = async () => {
    if (!activeSeries || !activeSinglePage || annotationPoints.length < 3) {
      setAnnotationStatus('Для сохранения области нужно минимум три точки контура.');
      return;
    }
    if (!['face', 'ignore_region'].includes(annotationKind) && !annotationText.trim()) {
      setAnnotationStatus('Введите точную русскую транскрипцию. Для лица и игнорируемого фона текст не нужен.');
      return;
    }
    const now = Date.now();
    const nextAnnotation: ManualAnnotation = {
      id: editingAnnotationId || crypto.randomUUID(),
      seriesId: activeSeries.id,
      pageId: activeSinglePage.id,
      pageTitle: activeSinglePage.title,
      kind: annotationKind,
      polygon: annotationPoints,
      text: annotationText.trim(),
      speakerId: annotationSpeakerId.trim(),
      speakerKind: annotationSpeakerKind,
      personId: annotationPersonId.trim(),
      createdAt: editingAnnotationId
        ? manualAnnotations.find((item) => item.id === editingAnnotationId)?.createdAt ?? now
        : now,
    };
    const nextAnnotations = editingAnnotationId
      ? manualAnnotations.map((item) => (item.id === editingAnnotationId ? nextAnnotation : item))
      : [...manualAnnotations, nextAnnotation];
    const saveError = safeSaveManualAnnotations(nextAnnotations);
    if (saveError) {
      setAnnotationStatus(saveError);
    }
    setManualAnnotations(nextAnnotations);
    const memoryDb = loadMangaAiMemory();
    const nextDialogues = nextAnnotation.text
      ? [
          ...memoryDb.dialogues.filter((item) => item.id !== nextAnnotation.id),
          { id: nextAnnotation.id, seriesId: nextAnnotation.seriesId, pageId: nextAnnotation.pageId,
            pageTitle: nextAnnotation.pageTitle, text: nextAnnotation.text,
            speakerId: nextAnnotation.speakerId || null, confirmed: true, createdAt: now },
        ]
      : memoryDb.dialogues.filter((item) => item.id !== nextAnnotation.id);
    saveMangaAiMemory({
      ...memoryDb,
      dialogues: nextDialogues,
      confirmedExamples: editingAnnotationId ? memoryDb.confirmedExamples : [
        ...memoryDb.confirmedExamples,
        { id: crypto.randomUUID(), sampleId: nextAnnotation.id, pageId: activeSinglePage.id, status: 'confirmed', createdAt: now },
      ],
    });
    setAnnotationPoints([]);
    setAnnotationText('');
    setEditingAnnotationId(null);
    setAnnotationStatus('Разметка сохранена локально. Синхронизация с общим набором Manga AI…');
    try {
      await flushMangaAiUnifiedStore();
      const imageResponse = await fetch(activeSinglePage.imageSrc);
      if (!imageResponse.ok) throw new Error('Не удалось прочитать исходную страницу для общего набора.');
      const rawBlob = await imageResponse.blob();
      const bitmap = await createImageBitmap(rawBlob);
      const imageWidth = bitmap.width;
      const imageHeight = bitmap.height;
      let imageBlob = rawBlob;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(rawBlob.type)) {
        const canvas = document.createElement('canvas');
        canvas.width = imageWidth;
        canvas.height = imageHeight;
        const context = canvas.getContext('2d');
        if (!context) {
          bitmap.close();
          throw new Error('Не удалось подготовить изображение для обучающего набора.');
        }
        context.drawImage(bitmap, 0, 0);
        imageBlob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (value) => (value ? resolve(value) : reject(new Error('Не удалось перекодировать изображение.'))),
            'image/png'
          )
        );
      }
      bitmap.close();
      const mime = imageBlob.type === 'image/jpeg' ? 'image/jpeg' : imageBlob.type === 'image/webp' ? 'image/webp' : 'image/png';
      const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
      const pack = createMangaAiAnnotationPack(
        [{
          id: activeSinglePage.id,
          file_name: `pages/${activeSinglePage.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.${extension}`,
          width: imageWidth, height: imageHeight, split_group: activeSeries.id,
          data_url: await blobToDataUrl(imageBlob),
        }],
        [{
          id: nextAnnotation.id, image_id: activeSinglePage.id, kind: nextAnnotation.kind,
          polygon: nextAnnotation.polygon.map(([x, y]) => [
            Math.max(0, Math.min(imageWidth, x * imageWidth)),
            Math.max(0, Math.min(imageHeight, y * imageHeight)),
          ]),
          text: nextAnnotation.text, confirmed_by_user: true, source_kind: 'user_annotation',
          source_reference: 'Manga UI confirmed annotation',
          speaker: { kind: nextAnnotation.speakerKind, id: nextAnnotation.speakerId || null,
            status: nextAnnotation.speakerKind === 'unknown' ? 'unknown' : 'confirmed' },
          person: { id: nextAnnotation.personId || null, status: nextAnnotation.personId ? 'confirmed' : 'unknown', age_category: 'unknown' },
        }],
      );
      const response = await fetch('/api/manga-ai/training/import-pack', {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Import-Mode': 'merge' },
        body: JSON.stringify(pack),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Не удалось синхронизировать разметку с общим набором.');
      const status = await fetch('/api/manga-ai/training/status');
      if (status.ok) setAiTrainingStatus(await status.json());
      setAnnotationStatus('Разметка сохранена и добавлена в единый обучающий набор Manga AI.');
    } catch (error) {
      setAnnotationStatus('Разметка сохранена локально, но серверная синхронизация не выполнена: ' +
        (error instanceof Error ? error.message : 'неизвестная ошибка'));
    }
  };

  const buildManualAnnotationPackPayload = async (options?: {
    manualList?: ManualAnnotation[];
    corrections?: OcrCorrectionsDatabase;
    includeSnapshots?: boolean;
    onlySnapshots?: boolean;
    extraSeries?: ComicSeries[];
  }) => {
    const activeManualList = options?.onlySnapshots ? [] : (options?.manualList ?? manualAnnotations);
    const activeCorrections = options?.corrections ?? correctionsDb;
    const includeSnapshots = options?.includeSnapshots !== false;
    const sourceSeries = options?.extraSeries ?? allAvailableSeries;

    const candidatePageIds = new Set<string>(activeManualList.map((item) => item.pageId));
    if (includeSnapshots && Object.keys(activeCorrections.pageSnapshots).length > 0) {
      const normalizedSnapTitles = new Set(
        Object.values(activeCorrections.pageSnapshots)
          .filter((snap) => snap?.blocks?.some(isTrainableSnapshotBlock))
          .map((snap) => normalizePageTitle(snap.pageTitle || snap.pageKey.split('::')[0]))
      );
      for (const s of sourceSeries) {
        for (const p of s.pages) {
          if (normalizedSnapTitles.has(normalizePageTitle(p.title))) {
            candidatePageIds.add(p.id);
          }
        }
      }
    }

    const manualPageIdSet = new Set(activeManualList.map((item) => item.pageId));
    const images: Array<{
      id: string;
      file_name: string;
      width: number;
      height: number;
      split_group: string;
      data_url: string;
    }> = [];
    const snapshotAnnotations: MangaAiPackAnnotation[] = [];
    let totalImageBytes = 0;

    for (const pageId of candidatePageIds) {
      const pageSeries = sourceSeries.find((series) =>
        series.pages.some((item) => item.id === pageId)
      );
      const page = pageSeries?.pages.find((item) => item.id === pageId);
      if (!page || !pageSeries) continue;
      const response = await fetch(page.imageSrc);
      if (!response.ok) {
        if (manualPageIdSet.has(pageId)) {
          throw new Error(`Не удалось загрузить страницу ${page.title}`);
        }
        continue;
      }
      const blob = await response.blob();
      if (totalImageBytes + blob.size > 60 * 1024 * 1024) {
        if (manualPageIdSet.has(pageId)) {
          throw new Error('Пакет изображений превышает 60 МБ. Экспортируйте главы отдельными файлами.');
        }
        break;
      }
      const bitmap = await createImageBitmap(blob);
      const width = bitmap.width;
      const height = bitmap.height;

      const pageSnapAnnotations: MangaAiPackAnnotation[] = [];
      if (includeSnapshots) {
        const snap = findPageSnapshot(
          activeCorrections,
          buildPageSnapshotKey(page.title, width, height)
        );
        if (snap && Array.isArray(snap.blocks) && snap.blocks.length > 0) {
          const manualBoxes = activeManualList
            .filter((item) => item.pageId === page.id)
            .map((item) =>
              getBoxFromPoly(
                item.polygon.map(([x, y]) => [
                  Math.max(0, Math.min(width, x * width)),
                  Math.max(0, Math.min(height, y * height)),
                ])
              )
            );
          const safePageId = page.id.replace(/[^a-zA-Z0-9_-]/g, '_');
          for (let i = 0; i < snap.blocks.length; i += 1) {
            const block = snap.blocks[i];
            if (!isTrainableSnapshotBlock(block)) continue;
            const rawPoly: Array<[number, number]> =
              Array.isArray(block.contourPolygon) && block.contourPolygon.length >= 3
                ? block.contourPolygon.map((pt) => [
                    Math.max(0, Math.min(width, pt.x)),
                    Math.max(0, Math.min(height, pt.y)),
                  ])
                : block.bbox
                  ? [
                      [Math.max(0, Math.min(width, block.bbox.x0)), Math.max(0, Math.min(height, block.bbox.y0))],
                      [Math.max(0, Math.min(width, block.bbox.x1)), Math.max(0, Math.min(height, block.bbox.y0))],
                      [Math.max(0, Math.min(width, block.bbox.x1)), Math.max(0, Math.min(height, block.bbox.y1))],
                      [Math.max(0, Math.min(width, block.bbox.x0)), Math.max(0, Math.min(height, block.bbox.y1))],
                    ]
                  : [];
            if (rawPoly.length < 3) continue;
            const box = getBoxFromPoly(rawPoly);
            if (box.x1 <= box.x0 + 2 || box.y1 <= box.y0 + 2) continue;
            if (manualBoxes.some((mb) => boxesOverlapRatio(mb, box) >= 0.45)) continue;
            const blockId = Number.isFinite(block.id) ? block.id : i + 1;
            pageSnapAnnotations.push({
              id: `ocr-snap-${safePageId}-${blockId}`,
              image_id: page.id,
              kind: mapFrameKindToTrainingKind(block.frameKind),
              polygon: rawPoly,
              text: block.text.trim(),
              confirmed_by_user: true,
              source_kind: 'user_correction',
              source_reference: `OCR snapshot (${snap.pageKey})`,
              speaker:
                block.gender === 'neutral'
                  ? { kind: 'narrator', id: null, status: 'confirmed' }
                  : { kind: 'unknown', id: null, status: 'unknown' },
              person: { id: null, status: 'unknown', age_category: 'unknown' },
            });
          }
        }
      }

      if (!manualPageIdSet.has(pageId) && pageSnapAnnotations.length === 0) {
        bitmap.close();
        continue;
      }

      totalImageBytes += blob.size;
      let imageBlob = blob;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          bitmap.close();
          throw new Error(`Не удалось подготовить изображение: ${page.title}`);
        }
        context.drawImage(bitmap, 0, 0);
        imageBlob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (value) =>
              value ? resolve(value) : reject(new Error('Не удалось перекодировать изображение.')),
            'image/png'
          )
        );
      }
      bitmap.close();
      const mime =
        imageBlob.type === 'image/jpeg'
          ? 'image/jpeg'
          : imageBlob.type === 'image/webp'
            ? 'image/webp'
            : 'image/png';
      const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
      images.push({
        id: page.id,
        file_name: `pages/${page.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.${extension}`,
        width,
        height,
        split_group: pageSeries.id,
        data_url: await blobToDataUrl(imageBlob),
      });
      snapshotAnnotations.push(...pageSnapAnnotations);
    }

    const imageById = new Map(images.map((item) => [item.id, item]));
    const manualPackAnnotations = activeManualList.flatMap((item) => {
      const image = imageById.get(item.pageId);
      if (!image) return [];
      return [
        {
          id: item.id,
          image_id: item.pageId,
          kind: item.kind,
          polygon: item.polygon.map(([x, y]) => [
            Math.max(0, Math.min(image.width, x * image.width)),
            Math.max(0, Math.min(image.height, y * image.height)),
          ]),
          text: item.text,
          confirmed_by_user: true,
          source_kind: 'user_annotation',
          source_reference: 'Manga UI manual annotation',
          speaker:
            item.speakerKind === 'character' && item.speakerId
              ? { kind: 'character', id: item.speakerId, status: 'confirmed' }
              : {
                  kind: item.speakerKind || (item.speakerId ? 'character' : 'unknown'),
                  id: null,
                  status:
                    (item.speakerKind || (item.speakerId ? 'character' : 'unknown')) === 'unknown'
                      ? 'unknown'
                      : 'confirmed',
                },
          person: item.personId
            ? { id: item.personId, status: 'confirmed', age_category: 'unknown' }
            : { id: null, status: 'unknown', age_category: 'unknown' },
        },
      ];
    });
    const annotations = [...manualPackAnnotations, ...snapshotAnnotations];
    return {
      images,
      annotations,
      manualCount: manualPackAnnotations.length,
      snapshotCount: snapshotAnnotations.length,
      splitGroupCount: new Set(images.map((item) => item.split_group)).size,
    };
  };

  const syncAllManualAnnotationsToDataset = async () => {
    if (!manualAnnotations.length && !localDatasetStats.ocrSnapshotBlocksCount) {
      setPackImportMessage('Пока нет ни ручных полигонов, ни снимков OCR с блоками. Просканируйте страницу или разметьте области во вкладке «Облачка → Ручная разметка».');
      setAnnotationStatus('Сначала добавьте хотя бы одну ручную область или сохраните снимок OCR.');
      return;
    }
    setSyncDatasetBusy(true);
    setPackImportMessage('Отправка ручной разметки и снимков OCR в датасет нейросети (объединение без потери старых)…');
    setAnnotationStatus('Синхронизация разметки и снимков OCR с датасетом нейросети…');
    try {
      await flushMangaAiUnifiedStore();
      const { images, annotations, manualCount, snapshotCount, splitGroupCount } =
        await buildManualAnnotationPackPayload({ includeSnapshots: true });
      if (!images.length || !annotations.length) {
        throw new Error(
          'Исходные картинки для снимков OCR пока не добавлены. Нажмите «Добавить исходные страницы» прямо здесь и выберите нужные файлы.'
        );
      }
      const pack = createMangaAiAnnotationPack(images, annotations);
      const response = await fetch('/api/manga-ai/training/import-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Import-Mode': 'merge' },
        body: JSON.stringify(pack),
      });
      const result = (await response.json()) as {
        error?: string;
        addedRows?: number;
        totalRows?: number;
        dataset?: { splitGroupCount?: number; minimumSplitGroups?: number; readyForTraining?: boolean };
      };
      if (!response.ok) {
        throw new Error(result.error || 'Не удалось загрузить разметку в датасет нейросети.');
      }
      const statusResp = await fetch('/api/manga-ai/training/status');
      if (statusResp.ok) setAiTrainingStatus(await statusResp.json());
      const groupsNow = result.dataset?.splitGroupCount ?? splitGroupCount;
      const minGroups = result.dataset?.minimumSplitGroups ?? 3;
      const readyNote = result.dataset?.readyForTraining
        ? 'Датасет готов к обучению!'
        : `Нужно ещё ${Math.max(0, minGroups - groupsNow)} разных серий (сейчас ${groupsNow}/${minGroups}).`;
      const msg = `В датасет отправлено (ручных: ${manualCount}, из снимков OCR: ${snapshotCount}): всего ${result.totalRows ?? annotations.length} областей (+${result.addedRows ?? 0} новых), серий: ${groupsNow}/${minGroups}. ${readyNote}`;
      setPackImportMessage(msg);
      setAnnotationStatus(msg);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Ошибка отправки разметки в датасет.';
      setPackImportMessage(msg);
      setAnnotationStatus(msg);
    } finally {
      setSyncDatasetBusy(false);
    }
  };

  const exportManualAnnotations = async () => {
    try {
      const { images, annotations, manualCount, snapshotCount, splitGroupCount } =
        await buildManualAnnotationPackPayload({ includeSnapshots: true });
      if (!images.length || !annotations.length) {
        throw new Error('Исходные страницы для разметки и снимков OCR не найдены в текущей библиотеке.');
      }
      downloadMangaAiAnnotationPack(images, annotations);
      const groupNote =
        splitGroupCount < 3
          ? ` Независимых манг (split_group): ${splitGroupCount} из 3 — добавьте данные ещё из ${3 - splitGroupCount}.`
          : ` Независимых манг (split_group): ${splitGroupCount} — достаточно для обучения.`;
      setAnnotationStatus(
        `Экспортировано: ${images.length} стр. и ${annotations.length} областей (ручных: ${manualCount}, из снимков OCR: ${snapshotCount}).${groupNote}`
      );
    } catch (error) {
      setAnnotationStatus(error instanceof Error ? error.message : 'Не удалось экспортировать аннотации.');
    }
  };

  // Visual model & training handlers
  const handleImportOnnxFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setVisualModelBusy(true);
    setVisualModelMessage('');
    try {
      const bytes = await file.arrayBuffer();
      const resp = await fetch('/api/visual-model/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Model-Filename': encodeURIComponent(file.name),
          'X-Model-Input-Size': String(visualImportInputSize),
        },
        body: bytes,
      });
      const data = (await resp.json()) as {
        error?: string;
        originalName?: string;
        sizeMb?: number;
      };
      if (!resp.ok) throw new Error(data.error || 'Не удалось импортировать .onnx-модель.');
      resetVisualModelSession();
      setVisualModelMessage(
        `Модель «${data.originalName || file.name}» (${data.sizeMb ?? 0} МБ) сохранена локально.`
      );
      await refreshOfflineStatus();
    } catch (err) {
      setVisualModelMessage(err instanceof Error ? err.message : 'Ошибка импорта файла .onnx.');
    } finally {
      setVisualModelBusy(false);
    }
  };

  const handleDeleteVisualModel = async () => {
    setVisualModelBusy(true);
    setVisualModelMessage('');
    try {
      const resp = await fetch('/api/visual-model', { method: 'DELETE' });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Не удалось удалить модель.');
      resetVisualModelSession();
      setVisualTestResult(null);
      setVisualModelMessage('Импортированная визуальная модель удалена.');
      if (settings.detectionEngine === 'onnx_segmentation') {
        onUpdateSettings({ ...settings, detectionEngine: 'classic_ocr' });
      }
      await refreshOfflineStatus();
    } catch (err) {
      setVisualModelMessage(err instanceof Error ? err.message : 'Ошибка удаления модели.');
    } finally {
      setVisualModelBusy(false);
    }
  };

  const handleTestVisualModelOnPage = async () => {
    const page = activeSinglePage || activeSeries?.pages[0];
    if (!page) {
      setVisualModelMessage('Сначала откройте любую серию манги.');
      return;
    }
    setVisualModelBusy(true);
    setVisualModelMessage('');
    setVisualTestResult(null);
    try {
      const tileSet = await renderPageToTiles(page, 'rus', settings.contrastMode);
      const result = await runVisualSegmentationOnCanvas({
        sourceWidth: tileSet.width,
        sourceHeight: tileSet.totalHeight,
        drawRegionTo: (sx, sy, sw, sh, ctx, dx, dy, dw, dh) =>
          drawTileSetRegion(tileSet, sx, sy, sw, sh, ctx, dx, dy, dw, dh),
      });
      setVisualTestResult(result);
      if (!result.ok) {
        setVisualModelMessage(result.error || 'Не удалось выполнить прогон модели.');
      } else {
        setVisualModelMessage(
          `Страница «${page.title}» проверена за ${result.elapsedMs} мс (${result.tilesProcessed} тайл.). Найдено зон: ${result.regions.length}.`
        );
      }
    } catch (err) {
      setVisualModelMessage(err instanceof Error ? err.message : 'Ошибка тестового прогона ONNX.');
    } finally {
      setVisualModelBusy(false);
    }
  };

  const startAiTraining = async () => {
    setAiTrainingBusy(true);
    setAiTrainingMessage('');
    try {
      const response = await fetch('/api/manga-ai/training/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: aiTrainingMode,
          augment: aiTrainingAugment,
          epochs: aiTrainingEpochs,
          batchSize: aiTrainingBatchSize,
          imageSize: aiTrainingImageSize,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось запустить обучение.');
      setAiTrainingMessage(
        `Обучение запущено (${aiTrainingMode === 'segmentation' ? 'сегментация' : 'shared baseline'}${aiTrainingAugment ? ', с аугментациями' : ''}).`
      );
    } catch (error) {
      setAiTrainingMessage(error instanceof Error ? error.message : 'Ошибка запуска обучения.');
    } finally {
      setAiTrainingBusy(false);
    }
  };

  const stopAiTraining = async () => {
    try {
      const response = await fetch('/api/manga-ai/training/stop', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось остановить обучение.');
      setAiTrainingMessage(data.message || 'Команда остановки отправлена.');
    } catch (error) {
      setAiTrainingMessage(error instanceof Error ? error.message : 'Ошибка остановки обучения.');
    }
  };

  const handleImportAnnotationPack = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPackImportBusy(true);
    setPackImportMessage('');
    try {
      const result = await importMangaAiAnnotationPack(file, packImportMode);
      const nextManual = readManualAnnotations();
      const nextCorrections = loadCorrectionsDb();
      setManualAnnotations(nextManual);
      setCorrectionsDb(nextCorrections);

      let snapshotTraining: { addedRows?: number; totalRows?: number; dataset?: { splitGroupCount?: number; minimumSplitGroups?: number; readyForTraining?: boolean } } | null = null;
      let syncedSnapshotBlocks = 0;
      const snapshotBlocksTotal = countValidSnapshotBlocks(nextCorrections);
      if (snapshotBlocksTotal > 0) {
        try {
          const snapPayload = await buildManualAnnotationPackPayload({
            manualList: nextManual,
            corrections: nextCorrections,
            includeSnapshots: true,
            onlySnapshots: true,
          });
          if (snapPayload.images.length > 0 && snapPayload.snapshotCount > 0) {
            const snapPack = createMangaAiAnnotationPack(snapPayload.images, snapPayload.annotations);
            const snapResp = await fetch('/api/manga-ai/training/import-pack', {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream', 'X-Import-Mode': 'merge' },
              body: JSON.stringify(snapPack),
            });
            if (snapResp.ok) {
              snapshotTraining = await snapResp.json();
              syncedSnapshotBlocks = snapPayload.snapshotCount;
            }
          }
        } catch {
          // Non-fatal: snapshots are already saved locally and can be synced after loading matching pages
        }
      }

      const statusResp = await fetch('/api/manga-ai/training/status');
      if (statusResp.ok) setAiTrainingStatus(await statusResp.json());

      const training = snapshotTraining ?? result.training;
      const rows = result.training?.importer?.rows ?? 0;
      const confirmed = result.training?.importer?.confirmed ?? 0;
      const totalRows = training?.totalRows ?? rows;
      const groups = training?.dataset?.splitGroupCount ?? 0;
      const minGroups = training?.dataset?.minimumSplitGroups ?? 3;
      const snapNote = syncedSnapshotBlocks > 0
        ? ` Из снимков OCR в обучение .onnx добавлено блоков: ${syncedSnapshotBlocks}.`
        : snapshotBlocksTotal > 0
          ? ` Найдены снимки OCR (блоков: ${snapshotBlocksTotal}) — нажмите кнопку «Добавить исходные страницы» ниже и выберите файлы страниц, указанные в списке.`
          : '';
      if (training) {
        const modeLabel = result.training?.mode === 'merge' || snapshotTraining
          ? `объединено (всего: ${totalRows}, новых: ${(result.training?.addedRows ?? 0) + (snapshotTraining?.addedRows ?? 0)})`
          : `заменено (всего: ${totalRows})`;
        const readyText = training.dataset?.readyForTraining
          ? 'Набор готов к обучению.'
          : `Нужно минимум ${minGroups} независимых манг (split_group), сейчас: ${groups}.`;
        setPackImportMessage(
          `Общий пакет Manga AI загружен — ${modeLabel}, подтверждено: ${confirmed + syncedSnapshotBlocks}.${snapNote} ${readyText}`
        );
      } else {
        setPackImportMessage(
          `Общий набор данных Manga AI импортирован.${snapNote || ' Обучающие изображения в пакете отсутствуют.'}`
        );
      }
    } catch (err) {
      setPackImportMessage(err instanceof Error ? err.message : 'Ошибка импорта пакета разметки.');
    } finally {
      setPackImportBusy(false);
    }
  };

  const handleUploadSnapshotSourceImages = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    setSyncDatasetBusy(true);
    setPackImportMessage('Подбор исходных страниц для снимков OCR и отправка в датасет…');
    try {
      const nextItems: UploadedSnapshotFile[] = [...uploadedSnapshotFiles];
      for (const file of files) {
        const already = nextItems.some(
          (item) => item.fileName === file.name && item.size === file.size
        );
        if (already) continue;
        const objectUrl = URL.createObjectURL(file);
        uploadedSnapshotUrlsRef.current.push(objectUrl);
        nextItems.push({
          id: `snap-src-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          fileName: file.name,
          title: file.name.replace(/\.[^.]+$/, ''),
          size: file.size,
          splitGroup: inferSplitGroupFromFilename(file.name),
          objectUrl,
        });
      }
      setUploadedSnapshotFiles(nextItems);

      const byGroup = new Map<string, UploadedSnapshotFile[]>();
      for (const item of nextItems) {
        const list = byGroup.get(item.splitGroup) ?? [];
        list.push(item);
        byGroup.set(item.splitGroup, list);
      }
      const mergedSeries: ComicSeries[] = [
        ...seriesList,
        ...[...byGroup.entries()].map(([groupId, items]) => ({
          id: groupId,
          title: groupId.replace(/^uploaded-/, '') || 'Загруженные страницы',
          nativeTitle: '',
          origin: 'custom' as const,
          originLabel: 'Загружено для обучения',
          direction: 'vertical' as const,
          defaultLang: 'rus' as const,
          description: '',
          pages: items.map((item) => ({
            id: item.id,
            title: item.title,
            imageSrc: item.objectUrl,
            caption: item.fileName,
          })),
        })),
      ];

      const payload = await buildManualAnnotationPackPayload({
        includeSnapshots: true,
        extraSeries: mergedSeries,
      });
      if (!payload.images.length || !payload.annotations.length) {
        setPackImportMessage(
          `Файлы добавлены (${files.length}), но их имена/размеры не совпали ни с одним снимком OCR. Сверьте названия в списке снимков ниже.`
        );
        return;
      }
      const pack = createMangaAiAnnotationPack(payload.images, payload.annotations);
      const response = await fetch('/api/manga-ai/training/import-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Import-Mode': 'merge' },
        body: JSON.stringify(pack),
      });
      const result = (await response.json()) as {
        error?: string;
        addedRows?: number;
        totalRows?: number;
        dataset?: { splitGroupCount?: number; minimumSplitGroups?: number; readyForTraining?: boolean };
      };
      if (!response.ok) {
        throw new Error(result.error || 'Не удалось загрузить страницы в датасет нейросети.');
      }
      const statusResp = await fetch('/api/manga-ai/training/status');
      if (statusResp.ok) setAiTrainingStatus(await statusResp.json());
      const groupsNow = result.dataset?.splitGroupCount ?? payload.splitGroupCount;
      const minGroups = result.dataset?.minimumSplitGroups ?? 3;
      const readyNote = result.dataset?.readyForTraining
        ? 'Датасет готов к обучению!'
        : `Нужно ещё ${Math.max(0, minGroups - groupsNow)} разных серий (сейчас ${groupsNow}/${minGroups}).`;
      setPackImportMessage(
        `Исходные страницы добавлены (${payload.images.length} стр.): в датасет отправлено блоков из снимков OCR: ${payload.snapshotCount}, ручных: ${payload.manualCount} (всего в датасете: ${result.totalRows ?? payload.annotations.length}). ${readyNote}`
      );
    } catch (err) {
      setPackImportMessage(
        err instanceof Error ? err.message : 'Ошибка добавления исходных страниц.'
      );
    } finally {
      setSyncDatasetBusy(false);
    }
  };

  const handleExportOnnx = async (target: 'segmentation' | 'shared') => {
    setExportOnnxBusy(true);
    setExportOnnxMessage('');
    try {
      const resp = await fetch('/api/manga-ai/training/export-onnx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      const data = (await resp.json()) as {
        error?: string;
        installedToReader?: boolean;
        parity?: { max_absolute_difference?: number };
        visualModel?: { sizeMb?: number };
      };
      if (!resp.ok) throw new Error(data.error || 'Не удалось экспортировать модель в ONNX.');
      const statusResp = await fetch('/api/manga-ai/training/status');
      if (statusResp.ok) setAiTrainingStatus(await statusResp.json());
      if (data.installedToReader) {
        resetVisualModelSession();
        await refreshOfflineStatus();
      }
      const diff =
        typeof data.parity?.max_absolute_difference === 'number'
          ? data.parity.max_absolute_difference.toExponential(2)
          : '—';
      setExportOnnxMessage(
        data.installedToReader
          ? `Экспорт и проверка пройдены (расхождение: ${diff}). Модель (${data.visualModel?.sizeMb ?? 0} МБ) установлена в читалку.`
          : `Экспорт shared-модели пройден (расхождение: ${diff}).`
      );
    } catch (err) {
      setExportOnnxMessage(err instanceof Error ? err.message : 'Ошибка экспорта ONNX.');
    } finally {
      setExportOnnxBusy(false);
    }
  };

  const updateMargin = (side: keyof FrameGeometryMarginsPx, value: number) => {
    setGeometryMargins((current) => ({ ...current, [side]: value }));
    setContourPolygon(undefined);
  };

  const renderPageScopeBar = () => {
    if (!activeSeries) return null;
    const totalPages = activeSeries.pages.length;
    return (
      <div className="shrink-0 rounded-xl border border-[#243044] bg-[#0F1623] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
              Серия:
            </span>
            <select
              value={activeSeries.id}
              onChange={(event) => onSelectSeries(event.target.value)}
              className="max-w-[260px] rounded-lg border border-[#334155] bg-[#161E2E] px-2.5 py-1.5 text-xs font-medium text-white outline-none focus:border-[#3B82F6]"
              aria-label="Выбрать мангу"
            >
              {seriesList.map((series) => (
                <option key={series.id} value={series.id}>
                  {series.title} ({series.pages.length} стр.)
                </option>
              ))}
            </select>
          </div>
          <div className="text-[10.5px] text-[#94A3B8]">
            {activePageIndex === null ? (
              <span>
                Выбраны <strong className="text-white">все страницы ({totalPages})</strong>
              </span>
            ) : (
              <span>
                Выбрана <strong className="text-white">страница {activePageIndex + 1}</strong>
                {activeSinglePage?.title ? ` · ${activeSinglePage.title}` : ''}
              </span>
            )}
          </div>
        </div>

        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => {
              setSelectedPageScope('all');
              setAnnotationPoints([]);
              setEditingAnnotationId(null);
            }}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition-colors ${
              selectedPageScope === 'all'
                ? 'bg-[#2563EB] text-white shadow-sm'
                : 'border border-[#243044] bg-[#161E2E] text-[#CBD5E1] hover:border-[#475569] hover:text-white'
            }`}
          >
            Все страницы
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] ${
                selectedPageScope === 'all'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#0B0F17] text-[#94A3B8]'
              }`}
            >
              {totalPages}
            </span>
          </button>

          {activeSeries.pages.map((page, idx) => {
            const winCount = windowCountByPage.get(page.id) ?? 0;
            const annCount = annotationCountByPage.get(page.id) ?? 0;
            const isSelected = selectedPageScope === idx;
            return (
              <button
                key={page.id}
                type="button"
                title={page.title || `Страница ${idx + 1}`}
                onClick={() => {
                  setSelectedPageScope(idx);
                  setAnnotationPoints([]);
                  setEditingAnnotationId(null);
                  setTrainingPageY(0);
                }}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                  isSelected
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'border border-[#243044] bg-[#161E2E] text-[#CBD5E1] hover:border-[#475569] hover:text-white'
                }`}
              >
                <span>Стр. {idx + 1}</span>
                {(winCount > 0 || annCount > 0) && (
                  <span
                    className={`rounded px-1 font-mono text-[9px] ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-[#0B0F17] text-[#60A5FA]'
                    }`}
                  >
                    {cloudSubMode === 'manual' ? annCount : winCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderWindowEditor = () => {
    if (!selectedWindow) {
      return (
        <div className="flex min-h-[300px] flex-col items-center justify-center rounded-xl border border-dashed border-[#334155] bg-[#0F1623] p-6 text-center">
          <Layers3 className="h-9 w-9 text-[#475569]" />
          <div className="mt-3 text-sm font-semibold text-white">Окно не выбрано</div>
          <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[#94A3B8]">
            Запустите сканер для всех страниц или одной выбранной страницы, затем нажмите на любое найденное окно слева — здесь появятся рамки, отступы, распознавание и сохранение правила.
          </p>
        </div>
      );
    }

    const previewWidth = selectedWindow.previewBbox.x1 - selectedWindow.previewBbox.x0;
    const previewHeight = selectedWindow.previewBbox.y1 - selectedWindow.previewBbox.y0;
    const toPreviewOverlay = (box: ScannedWindow['frameBbox']) => ({
      left: ((box.x0 - selectedWindow.previewBbox.x0) / previewWidth) * 100,
      top: ((box.y0 - selectedWindow.previewBbox.y0) / previewHeight) * 100,
      width: ((box.x1 - box.x0) / previewWidth) * 100,
      height: ((box.y1 - box.y0) / previewHeight) * 100,
    });
    const frameOverlay = searchLimitBox ? toPreviewOverlay(searchLimitBox) : null;
    const overlay = currentAdjustedBox ? toPreviewOverlay(currentAdjustedBox) : null;

    return (
      <div className="space-y-3">
        {/* Visual Preview Card */}
        <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-white">
                Предпросмотр и границы окна
              </div>
              <div className="text-[10px] text-[#94A3B8]">
                Страница {selectedWindow.pageIndex + 1} · {selectedWindow.pageTitle || 'Без названия'}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[10px] text-[#CBD5E1]">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showSelectionFrame}
                  onChange={(event) => setShowSelectionFrame(event.target.checked)}
                  className="accent-[#2563EB]"
                />
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-3.5 rounded-sm border border-[#2563EB]" />
                  Предел поиска
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showMargins}
                  onChange={(event) => setShowMargins(event.target.checked)}
                  className="accent-[#38BDF8]"
                />
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-3.5 rounded-sm border border-dashed border-[#38BDF8]" />
                  Область OCR
                </span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-center rounded-lg bg-[#080C12] p-2">
            <div
              className="relative max-h-[420px] w-full max-w-[520px] overflow-hidden rounded"
              style={{ aspectRatio: `${previewWidth} / ${previewHeight}` }}
            >
              <img
                src={selectedWindow.previewDataUrl}
                alt="Выбранное окно манги"
                className="absolute inset-0 h-full w-full object-fill"
              />
              {showSelectionFrame && frameOverlay && (
                <div
                  className="pointer-events-none absolute border-2 border-[#2563EB] bg-[#2563EB]/5"
                  style={{
                    left: `${frameOverlay.left}%`,
                    top: `${frameOverlay.top}%`,
                    width: `${frameOverlay.width}%`,
                    height: `${frameOverlay.height}%`,
                  }}
                />
              )}
              {showMargins && overlay && (
                <div
                  className="pointer-events-none absolute border-2 border-dashed border-[#38BDF8] bg-[#38BDF8]/10"
                  style={{
                    left: `${overlay.left}%`,
                    top: `${overlay.top}%`,
                    width: `${overlay.width}%`,
                    height: `${overlay.height}%`,
                  }}
                />
              )}
              {contourPolygon && contourPolygon.length > 2 && (
                <svg
                  viewBox={`${selectedWindow.previewBbox.x0} ${selectedWindow.previewBbox.y0} ${previewWidth} ${previewHeight}`}
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                >
                  <polygon
                    points={contourPolygon.map((point) => `${point.x},${point.y}`).join(' ')}
                    fill="rgba(34,197,94,0.08)"
                    stroke="#22C55E"
                    strokeWidth="2"
                  />
                </svg>
              )}
            </div>
          </div>
        </div>

        {/* Settings + OCR Result Grid */}
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#60A5FA]" />
                Геометрия и тип правила
              </div>
              <button
                type="button"
                onClick={() => {
                  setGeometryMargins(DEFAULT_MARGINS);
                  setMaxExpandPx(DEFAULT_MAX_EXPAND_PX);
                  setMinNeighborGapPx(DEFAULT_MIN_NEIGHBOR_GAP_PX);
                  setShowSelectionFrame(true);
                  setShowMargins(true);
                  setContourPolygon(undefined);
                }}
                className="text-[10px] text-[#94A3B8] hover:text-white"
              >
                Сбросить
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="text-[10px] text-[#94A3B8]">
                Тип окна
                <select
                  value={selectedShape}
                  onChange={(event) => {
                    const shape = event.target.value as FrameShape;
                    setSelectedShape(shape);
                    setSelectedRole(roleForShape(shape));
                    setTemplateLabel(FRAME_SHAPE_LABELS[shape]);
                  }}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[11px] text-white outline-none focus:border-[#3B82F6]"
                >
                  {Object.entries(FRAME_SHAPE_LABELS).map(([shape, label]) => (
                    <option key={shape} value={shape}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[10px] text-[#94A3B8]">
                Название правила
                <input
                  value={templateLabel}
                  onChange={(event) => setTemplateLabel(event.target.value)}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[11px] text-white outline-none focus:border-[#3B82F6]"
                />
              </label>
            </div>

            <label className="mt-2.5 block text-[10px] text-[#94A3B8]">
              Кто говорит в этом окне (применяется сразу к похожим рамкам)
              <select
                value={selectedRole}
                onChange={(event) => setSelectedRole(event.target.value as FrameTemplateRole)}
                className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[11px] font-medium text-white outline-none focus:border-[#3B82F6]"
              >
                <option value="auto_character">Авто (персонаж — по словарю М/Ж)</option>
                <option value="neutral">Рассказчик / Система (нейтральный)</option>
                <option value="male">Мужской персонаж</option>
                <option value="female">Женский персонаж</option>
              </select>
            </label>

            <div className="mt-3 text-[10px] font-semibold text-[#CBD5E1]">
              Отступы от текста (px)
            </div>
            <div className="mt-1.5 grid grid-cols-4 gap-2">
              {(
                [
                  ['top', 'Сверху'],
                  ['bottom', 'Снизу'],
                  ['left', 'Слева'],
                  ['right', 'Справа'],
                ] as [keyof FrameGeometryMarginsPx, string][]
              ).map(([side, label]) => (
                <label key={side} className="text-[9.5px] text-[#94A3B8]">
                  {label}
                  <input
                    type="number"
                    min="-80"
                    max="160"
                    step="1"
                    value={geometryMargins[side]}
                    onChange={(event) =>
                      updateMargin(side, Math.max(-80, Math.min(160, Number(event.target.value) || 0)))
                    }
                    className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1 font-mono text-xs text-white"
                  />
                </label>
              ))}
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <label className="text-[9.5px] text-[#94A3B8]">
                Расш. ширина
                <input
                  type="number"
                  min="0"
                  max="160"
                  value={maxExpandPx.width}
                  onChange={(event) => {
                    setMaxExpandPx((v) => ({
                      ...v,
                      width: Math.max(0, Math.min(160, Number(event.target.value) || 0)),
                    }));
                    setContourPolygon(undefined);
                  }}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1 font-mono text-xs text-white"
                />
              </label>
              <label className="text-[9.5px] text-[#94A3B8]">
                Расш. высота
                <input
                  type="number"
                  min="0"
                  max="160"
                  value={maxExpandPx.height}
                  onChange={(event) => {
                    setMaxExpandPx((v) => ({
                      ...v,
                      height: Math.max(0, Math.min(160, Number(event.target.value) || 0)),
                    }));
                    setContourPolygon(undefined);
                  }}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1 font-mono text-xs text-white"
                />
              </label>
              <label className="text-[9.5px] text-[#94A3B8]">
                Зазор соседей
                <input
                  type="number"
                  min="0"
                  max="160"
                  value={minNeighborGapPx}
                  onChange={(event) => {
                    setMinNeighborGapPx(Math.max(0, Math.min(160, Number(event.target.value) || 0)));
                    setContourPolygon(undefined);
                  }}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1 font-mono text-xs text-white"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-col rounded-xl border border-[#243044] bg-[#0F1623] p-3">
            <div className="mb-2 text-xs font-semibold text-white">Распознанный текст</div>
            <textarea
              value={correctedText}
              onChange={(event) => setCorrectedText(event.target.value)}
              rows={5}
              placeholder="Нажмите «Распознать текст» или исправьте здесь…"
              className="flex-1 resize-y rounded-lg border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-xs leading-relaxed text-white outline-none focus:border-[#3B82F6]"
            />
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={isRecognizing}
                onClick={() => void recognizeSelectedWindow()}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-45"
              >
                <ScanText className="h-3.5 w-3.5" />
                {isRecognizing ? 'Чтение…' : 'Распознать текст'}
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void saveWindowRule()}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-[#15803D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-45"
              >
                <Save className="h-3.5 w-3.5" />
                {isSaving ? 'Сохранение…' : 'Сохранить правило'}
              </button>
            </div>
            <button
              type="button"
              onClick={transferTextCorrection}
              className="mt-2 flex items-center justify-center gap-1.5 rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-1.5 text-[10.5px] font-medium text-[#CBD5E1] hover:border-[#3B82F6] hover:text-white"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Перенести исправление в словарь OCR
            </button>
            <p className="mt-1.5 text-[9.5px] leading-snug text-[#64748B]">
              Кнопка «Сохранить правило» сразу улучшает OCR-сканер. Для обучения весов нейросети (.onnx) обведите области во вкладке <strong>«Ручная разметка»</strong> минимум в 3 разных сериях.
            </p>
            {recognitionStatus && (
              <p className="mt-2 text-[10px] leading-relaxed text-[#93C5FD]">{recognitionStatus}</p>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderManualAnnotationMode = () => {
    if (!activeSeries || activeSeries.pages.length === 0) {
      return (
        <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F1623] p-8 text-center text-xs text-[#94A3B8]">
          Сначала загрузите мангу в библиотеке, чтобы начать ручную разметку.
        </div>
      );
    }

    // Overview grid when "Все страницы" is selected
    if (!activeSinglePage) {
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#243044] bg-[#0F1623] p-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                <span>Выберите страницу для ручной разметки</span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                    localDatasetStats.groupCount >= 3
                      ? 'bg-[#10B981]/20 text-[#6EE7B7]'
                      : 'bg-[#F59E0B]/20 text-[#FCD34D]'
                  }`}
                >
                  Серий: {localDatasetStats.groupCount}/3
                </span>
              </div>
              <p className="mt-0.5 text-[10.5px] text-[#94A3B8]">
                В этой серии: <strong className="text-white">{seriesAnnotations.length}</strong> обл. · Всего: <strong className="text-white">{localDatasetStats.pagesCount}</strong> стр. / <strong className="text-white">{manualAnnotations.length}</strong> обл.
                {localDatasetStats.groupCount < 3 && (
                  <span className="ml-1 text-[#FCD34D]">
                    (для обучения нужно ещё {3 - localDatasetStats.groupCount} разные серии/манги)
                  </span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void syncAllManualAnnotationsToDataset()}
                disabled={!manualAnnotations.length || syncDatasetBusy}
                className="flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                {syncDatasetBusy ? 'Отправка…' : `В датасет нейросети (${manualAnnotations.length})`}
              </button>
              <button
                type="button"
                onClick={() => void exportManualAnnotations()}
                disabled={!manualAnnotations.length}
                className="flex items-center gap-1.5 rounded-lg border border-[#0F766E] bg-[#0F766E]/20 px-3 py-2 text-xs font-semibold text-[#99F6E4] hover:bg-[#0F766E]/35 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Скачать для Colab (.json)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {activeSeries.pages.map((page, idx) => {
              const count = annotationCountByPage.get(page.id) ?? 0;
              return (
                <div
                  key={page.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#243044] bg-[#111722] p-3 hover:border-[#3B82F6]/60"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white">
                      Страница {idx + 1}
                    </div>
                    <div className="truncate text-[10.5px] text-[#94A3B8]">
                      {page.title || `Без названия`}
                    </div>
                    <div className={`mt-1 text-[10px] font-medium ${count > 0 ? 'text-[#6EE7B7]' : 'text-[#64748B]'}`}>
                      {count > 0 ? `Размечено областей: ${count}` : 'Пока не размечена'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPageScope(idx);
                      setAnnotationPoints([]);
                      setEditingAnnotationId(null);
                    }}
                    className="shrink-0 rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
                  >
                    Размечать
                  </button>
                </div>
              );
            })}
          </div>
          {annotationStatus && (
            <p className="text-[10.5px] text-[#93C5FD]">{annotationStatus}</p>
          )}
        </div>
      );
    }

    // Single-page polygon annotator
    return (
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.45fr)_minmax(310px,0.85fr)]">
        {/* Left: Zoomed Canvas */}
        <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedPageScope('all');
                  setAnnotationPoints([]);
                  setEditingAnnotationId(null);
                }}
                className="flex items-center gap-1 rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1 text-[10.5px] text-[#CBD5E1] hover:text-white"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Все стр.
              </button>
              <span className="text-xs font-semibold text-white">
                Стр. {(activePageIndex ?? 0) + 1} · {activeSinglePage.title}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {[1, 2, 3].map((zoom) => (
                <button
                  key={zoom}
                  type="button"
                  onClick={() => {
                    setTrainingZoom(zoom);
                    setTrainingPageY(0);
                  }}
                  className={`rounded-md px-2.5 py-1 text-[10.5px] font-semibold ${
                    trainingZoom === zoom
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#1E293B] text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  {zoom}×
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={!trainingPageSource || trainingPageY <= 0}
              onClick={() =>
                setTrainingPageY((value) => Math.max(0, value - Math.round(1350 / trainingZoom)))
              }
              className="rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-1.5 text-[11px] text-white disabled:opacity-40"
            >
              ↑ Выше
            </button>
            <span className="font-mono text-[10.5px] text-[#94A3B8]">
              {trainingPageSource
                ? `${Math.round((trainingPageY / Math.max(1, trainingPageSource.totalHeight)) * 100)}% высоты (шаг 75%, перекрытие 25%)`
                : 'Загрузка…'}
            </span>
            <button
              type="button"
              disabled={
                !trainingPageSource ||
                trainingPageY + Math.round(1800 / trainingZoom) >= trainingPageSource.totalHeight
              }
              onClick={() =>
                setTrainingPageY((value) =>
                  Math.min(
                    Math.max(0, (trainingPageSource?.totalHeight ?? 0) - Math.round(1800 / trainingZoom)),
                    value + Math.round(1350 / trainingZoom)
                  )
                )
              }
              className="rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-1.5 text-[11px] text-white disabled:opacity-40"
            >
              Ниже ↓
            </button>
          </div>

          <div className="mt-2 flex min-h-[280px] max-h-[66vh] items-center justify-center overflow-hidden rounded-lg bg-[#080C12] p-2">
            {trainingPageLoading ? (
              <span className="text-xs text-[#94A3B8]">Подготовка страницы…</span>
            ) : trainingPagePreview && trainingPageSource ? (
              <div className="relative inline-block max-h-[62vh] max-w-full">
                <img
                  src={trainingPagePreview}
                  alt="Увеличенный фрагмент страницы для разметки"
                  className="block max-h-[62vh] max-w-full object-contain"
                />
                <svg
                  viewBox={`0 0 ${trainingPageSource.width} ${trainingCropActualHeight}`}
                  preserveAspectRatio="none"
                  className="absolute inset-0 h-full w-full cursor-crosshair"
                  onClick={addAnnotationPoint}
                >
                  {/* Existing annotations on this page */}
                  {scopedAnnotations.map((ann) => (
                    <polygon
                      key={ann.id}
                      points={ann.polygon
                        .map(([x, y]) => `${x * trainingPageSource.width},${y * trainingPageSource.totalHeight - trainingCropY}`)
                        .join(' ')}
                      fill={editingAnnotationId === ann.id ? 'rgba(59,130,246,0.18)' : 'rgba(16,185,129,0.10)'}
                      stroke={editingAnnotationId === ann.id ? '#60A5FA' : '#10B981'}
                      strokeWidth={Math.max(1.5, trainingPageSource.width / 650)}
                    />
                  ))}
                  {/* Active draft polygon */}
                  {annotationPoints.length > 0 && (
                    <>
                      <polyline
                        points={annotationPoints
                          .map(([x, y]) => `${x * trainingPageSource.width},${y * trainingPageSource.totalHeight - trainingCropY}`)
                          .join(' ')}
                        fill="none"
                        stroke="#22D3EE"
                        strokeWidth={Math.max(2, trainingPageSource.width / 500)}
                      />
                      {annotationPoints.map(([x, y], index) => (
                        <circle
                          key={index}
                          cx={x * trainingPageSource.width}
                          cy={y * trainingPageSource.totalHeight - trainingCropY}
                          r={Math.max(4, trainingPageSource.width / 180)}
                          fill="#F59E0B"
                        />
                      ))}
                    </>
                  )}
                </svg>
              </div>
            ) : (
              <span className="text-xs text-[#FCA5A5]">Не удалось загрузить изображение страницы.</span>
            )}
          </div>
          <p className="mt-2 text-[10px] text-[#94A3B8]">
            Кликайте по контуру нужного облачка, рамки или лица. Точек в текущем контуре: <strong className="text-white">{annotationPoints.length}</strong> (минимум 3).
          </p>
        </div>

        {/* Right: Annotation form & list */}
        <div className="flex flex-col gap-3">
          <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-white">
              <PenTool className="h-3.5 w-3.5 text-[#60A5FA]" />
              {editingAnnotationId ? 'Правка области' : 'Новая область'}
            </div>

            <div className="space-y-2">
              <label className="block text-[10px] text-[#94A3B8]">
                Класс области
                <select
                  value={annotationKind}
                  onChange={(event) => setAnnotationKind(event.target.value as ManualAnnotationKind)}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-xs text-white"
                >
                  {Object.entries(ANNOTATION_KIND_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[10px] text-[#94A3B8]">
                  Кто говорит
                  <select
                    value={annotationSpeakerKind}
                    onChange={(event) =>
                      setAnnotationSpeakerKind(event.target.value as typeof annotationSpeakerKind)
                    }
                    className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[11px] text-white"
                  >
                    <option value="character">Персонаж</option>
                    <option value="narrator">Рассказчик</option>
                    <option value="system">Система</option>
                    <option value="unknown">Неизвестно</option>
                  </select>
                </label>
                <label className="block text-[10px] text-[#94A3B8]">
                  Говорящий
                  <select
                    value={annotationSpeakerId}
                    onChange={(event) => setAnnotationSpeakerId(event.target.value)}
                    disabled={annotationSpeakerKind !== 'character'}
                    className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[11px] text-white disabled:opacity-40"
                  >
                    <option value="">Не выбран</option>
                    {knownCharacters.map((character) => (
                      <option key={character.id} value={character.id}>
                        {character.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block text-[10px] text-[#94A3B8]">
                Персонаж на кадре (для лица/области)
                <select
                  value={annotationPersonId}
                  onChange={(event) => setAnnotationPersonId(event.target.value)}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[11px] text-white"
                >
                  <option value="">Не определён</option>
                  {knownCharacters.map((character) => (
                    <option key={character.id} value={character.id}>
                      {character.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-[10px] text-[#94A3B8]">
                Точный текст (транскрипция)
                <textarea
                  value={annotationText}
                  onChange={(event) => setAnnotationText(event.target.value)}
                  rows={2}
                  placeholder={
                    annotationKind === 'face' || annotationKind === 'ignore_region'
                      ? 'Для этого класса текст не требуется'
                      : 'Введите текст внутри области…'
                  }
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-xs text-white"
                />
              </label>

              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setAnnotationPoints((current) => current.slice(0, -1))}
                  disabled={!annotationPoints.length}
                  className="rounded-md border border-[#334155] px-2.5 py-1.5 text-[10.5px] text-white disabled:opacity-40"
                >
                  Шаг назад
                </button>
                <button
                  type="button"
                  onClick={() => setAnnotationPoints([])}
                  disabled={!annotationPoints.length}
                  className="rounded-md border border-[#334155] px-2.5 py-1.5 text-[10.5px] text-white disabled:opacity-40"
                >
                  Очистить
                </button>
                <button
                  type="button"
                  onClick={saveManualAnnotation}
                  disabled={annotationPoints.length < 3}
                  className="flex-1 rounded-md bg-[#2563EB] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
                >
                  {editingAnnotationId ? 'Сохранить' : 'Подтвердить область'}
                </button>
                {editingAnnotationId && (
                  <button
                    type="button"
                    onClick={cancelAnnotationEdit}
                    className="rounded-md border border-[#334155] px-2.5 py-1.5 text-[10.5px] text-[#CBD5E1]"
                  >
                    Отмена
                  </button>
                )}
              </div>

              <div className="rounded-lg border border-[#1E293B] bg-[#0B0F17] p-2.5 text-[10px]">
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className="text-[#CBD5E1]">Готовность к обучению нейросети</span>
                  <span className={localDatasetStats.groupCount >= 3 ? 'text-[#6EE7B7]' : 'text-[#FCD34D]'}>
                    Серий: {localDatasetStats.groupCount} / 3
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#1E293B]">
                  <div
                    className={`h-full rounded-full transition-all ${localDatasetStats.groupCount >= 3 ? 'bg-[#10B981]' : 'bg-[#F59E0B]'}`}
                    style={{ width: `${Math.min(100, (localDatasetStats.groupCount / 3) * 100)}%` }}
                  />
                </div>
                <div className="mt-1.5 text-[#94A3B8]">
                  Страниц с полигонами: <strong className="text-white">{localDatasetStats.pagesCount}</strong> · Обл.: <strong className="text-white">{localDatasetStats.totalAnnotations}</strong>
                  {localDatasetStats.ocrSnapshotsCount > 0 && (
                    <span className="block text-[#6EE7B7]">
                      Снимков OCR: {localDatasetStats.ocrSnapshotsCount} (блоков: {localDatasetStats.ocrSnapshotBlocksCount} — участвуют в обучении .onnx).
                    </span>
                  )}
                  {localDatasetStats.combinedGroupCount > 0 && localDatasetStats.combinedGroupCount < 3 && (
                    <span className="mt-0.5 block text-[#FCD34D]">
                      Нужно ещё {3 - localDatasetStats.combinedGroupCount} разные серии/манги (несколько страниц в одной серии = 1 группа).
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void syncAllManualAnnotationsToDataset()}
                disabled={localDatasetStats.totalTrainableCount === 0 || syncDatasetBusy}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#15803D] px-3 py-2 text-[11px] font-semibold text-white hover:bg-[#166534] disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                {syncDatasetBusy ? 'Отправка…' : `Отправить в датасет нейросети (${localDatasetStats.totalTrainableCount})`}
              </button>

              <button
                type="button"
                onClick={() => void exportManualAnnotations()}
                disabled={!manualAnnotations.length}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#0F766E] bg-[#0F766E]/20 px-3 py-2 text-[11px] font-semibold text-[#99F6E4] hover:bg-[#0F766E]/35 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Скачать файл для Colab (.json)
              </button>

              {annotationStatus && (
                <p className="text-[10px] leading-relaxed text-[#93C5FD]">{annotationStatus}</p>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
            <div className="mb-2 text-xs font-semibold text-white">
              Области на стр. {(activePageIndex ?? 0) + 1} ({scopedAnnotations.length})
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {scopedAnnotations.length === 0 ? (
                <p className="text-[10.5px] text-[#64748B]">На этой странице пока нет сохранённых областей.</p>
              ) : (
                scopedAnnotations.map((item) => (
                  <div
                    key={item.id}
                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[10.5px] ${
                      editingAnnotationId === item.id
                        ? 'border-[#3B82F6] bg-[#17345B] text-white'
                        : 'border-[#1E293B] bg-[#080C12] text-[#CBD5E1]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">
                        {ANNOTATION_KIND_LABELS[item.kind] || item.kind}
                      </div>
                      <div className="truncate text-[9.5px] text-[#94A3B8]">
                        {item.text || (item.kind === 'face' ? 'Лицо' : item.kind === 'ignore_region' ? 'Фон/игнор' : 'Без текста')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => editManualAnnotation(item)}
                      className="shrink-0 text-[10px] text-[#93C5FD] hover:underline"
                    >
                      Править
                    </button>
                    {pendingDeleteAnnotationId === item.id ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setManualAnnotations((current) => current.filter((entry) => entry.id !== item.id));
                            if (editingAnnotationId === item.id) cancelAnnotationEdit();
                            setPendingDeleteAnnotationId(null);
                          }}
                          className="rounded bg-[#7F1D1D] px-1.5 py-0.5 text-[9.5px] text-white"
                        >
                          Да
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteAnnotationId(null)}
                          className="rounded bg-[#1E293B] px-1.5 py-0.5 text-[9.5px] text-[#CBD5E1]"
                        >
                          Нет
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteAnnotationId(item.id)}
                        className="shrink-0 text-[10px] text-[#FCA5A5] hover:underline"
                      >
                        Удалить
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderCloudsSection = () => (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 lg:p-5">
      {renderPageScopeBar()}

      {/* Sub-mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-[#243044] bg-[#0F1623] p-1">
          {(
            [
              { id: 'scanner', label: 'Сканер и окна', icon: <ScanLine className="h-3.5 w-3.5" />, badge: scopedWindows.length || undefined },
              { id: 'manual', label: 'Ручная разметка', icon: <PenTool className="h-3.5 w-3.5" />, badge: scopedAnnotations.length || undefined },
              { id: 'examples', label: 'Примеры окон', icon: <Layers3 className="h-3.5 w-3.5" /> },
            ] as { id: CloudSubMode; label: string; icon: React.ReactNode; badge?: number }[]
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setCloudSubMode(mode.id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                cloudSubMode === mode.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              {mode.icon}
              <span>{mode.label}</span>
              {mode.badge !== undefined && (
                <span className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] ${cloudSubMode === mode.id ? 'bg-white/20 text-white' : 'bg-[#1E293B] text-[#CBD5E1]'}`}>
                  {mode.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {cloudSubMode === 'scanner' && (
          <div className="flex items-center gap-2">
            {isScanning ? (
              <button
                type="button"
                onClick={stopWindowScan}
                className="flex items-center gap-1.5 rounded-lg border border-[#7F1D1D] bg-[#7F1D1D]/30 px-3 py-2 text-xs font-semibold text-[#FCA5A5] hover:bg-[#7F1D1D]/50"
              >
                <X className="h-3.5 w-3.5" /> Остановить
              </button>
            ) : (
              <button
                type="button"
                disabled={!activeSeries || activeSeries.pages.length === 0}
                onClick={() => void startWindowScan()}
                className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
              >
                <FolderSearch className="h-3.5 w-3.5" />
                {activePageIndex !== null
                  ? `Сканировать стр. ${activePageIndex + 1}`
                  : `Сканировать все страницы (${activeSeries?.pages.length ?? 0})`}
              </button>
            )}
          </div>
        )}
      </div>

      {cloudSubMode === 'scanner' && (
        <>
          {(isScanning || scanStatus) && (
            <div className="rounded-lg border border-[#243044] bg-[#0F1623] px-3 py-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#CBD5E1]">
                <span className="truncate">{scanStatus}</span>
                <span className="font-mono text-[#60A5FA]">{scanProgress}%</span>
              </div>
              {isScanning && (
                <div className="mt-1 text-[10px] text-[#94A3B8]">
                  Страниц: {scanPagesDone}/{scanPagesTotal || activeSeries?.pages.length || 0} · Найдено окон: {windows.length}
                  {scanEtaSeconds !== null
                    ? ` · осталось ~${scanEtaSeconds < 60 ? `${scanEtaSeconds} с` : `${Math.ceil(scanEtaSeconds / 60)} мин`}`
                    : ''}
                </div>
              )}
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#1E293B]">
                <div className="h-full rounded-full bg-[#3B82F6] transition-[width]" style={{ width: `${scanProgress}%` }} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.45fr)]">
            {/* Left: Scanned windows list */}
            <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-white">
                  Найденные окна ({scopedWindows.length})
                </div>
                {activePageIndex !== null && windows.length > scopedWindows.length && (
                  <button
                    type="button"
                    onClick={() => setSelectedPageScope('all')}
                    className="text-[10px] text-[#60A5FA] hover:underline"
                  >
                    Показать все ({windows.length})
                  </button>
                )}
              </div>

              {scopedWindows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#334155] bg-[#080C12] p-5 text-center">
                  <ScanLine className="mx-auto h-7 w-7 text-[#475569]" />
                  <p className="mt-2 text-xs font-medium text-[#CBD5E1]">
                    {activePageIndex !== null
                      ? `На странице ${activePageIndex + 1} пока нет отсканированных окон`
                      : 'Список окон пуст'}
                  </p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-[#64748B]">
                    Нажмите «Сканировать» сверху, чтобы автоматически найти текстовые облачка и рамки.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCloudSubMode('examples')}
                    className="mt-3 rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-1.5 text-[10.5px] text-[#CBD5E1] hover:text-white"
                  >
                    Посмотреть примеры 6 типов окон
                  </button>
                </div>
              ) : (
                <div className="max-h-[68vh] space-y-2 overflow-y-auto pr-1">
                  {scopedWindows.map((item, index) => (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={`w-full rounded-xl border p-2 text-left transition-colors ${
                        selectedId === item.id
                          ? 'border-[#3B82F6] bg-[#152238]'
                          : 'border-[#243044] bg-[#111722] hover:border-[#475569]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#080C12] p-1">
                          <img
                            src={item.previewDataUrl}
                            alt="Найденное окно"
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono text-[10px] text-[#94A3B8]">
                              Стр. {item.pageIndex + 1} · #{index + 1}
                            </span>
                            <span className="truncate rounded bg-[#1E293B] px-1.5 py-0.5 text-[9px] text-[#CBD5E1]">
                              {FRAME_SHAPE_LABELS[item.suggestedShape]}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[#E2E8F0]">
                            {item.text}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Right: Selected Window Editor */}
            <div>{renderWindowEditor()}</div>
          </div>
        </>
      )}

      {cloudSubMode === 'manual' && renderManualAnnotationMode()}

      {cloudSubMode === 'examples' && (
        <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-4">
          <h2 className="text-sm font-semibold text-white">Шесть базовых типов окон манги</h2>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Ориентируйтесь на эти образцы при настройке правил выделения и ручной разметке.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {WINDOW_TYPES.map((item) => (
              <DemoWindowCard key={item.id} item={item} />
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const renderTrainingSection = () => {
    const step1Done = Boolean(aiTrainingStatus?.dataset?.readyForTraining);
    const step2Done = Boolean(aiTrainingStatus?.segCheckpointExists || aiTrainingStatus?.segReport);
    const step3Done = aiTrainingStatus?.parityReport?.status === 'PARITY_PASSED';
    const step4Done = Boolean(visualModelStatus?.available);

    return (
      <div className="min-h-0 flex-1 overflow-y-auto p-3 lg:p-5">
        <div className="mx-auto max-w-4xl space-y-4">
          {/* Plain-Russian Guide */}
          <div className="rounded-xl border border-[#2563EB]/40 bg-[#0F1B2E] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HelpCircle className="h-4 w-4 shrink-0 text-[#60A5FA]" />
                <h2 className="text-sm font-semibold text-white">
                  Справочник: как обучить визуальную модель (visual-model.onnx)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="text-[11px] font-medium text-[#93C5FD] hover:underline"
              >
                {showGuide ? 'Скрыть подсказку' : 'Показать подсказку'}
              </button>
            </div>

            {showGuide && (
              <div className="mt-3 space-y-3 text-xs leading-relaxed text-[#CBD5E1]">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-[#243044] bg-[#0B101A] p-2.5">
                    <div className="text-[11px] font-semibold text-[#60A5FA]">visual-model.onnx</div>
                    <p className="mt-1 text-[10.5px] text-[#94A3B8]">
                      «Глаза» читалки: находит облачка, рамки, рассказчика и лица. Необязательная — без неё работает классический OCR.
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#243044] bg-[#0B101A] p-2.5">
                    <div className="text-[11px] font-semibold text-[#6EE7B7]">Qwen2.5 (чат ИИ)</div>
                    <p className="mt-1 text-[10.5px] text-[#94A3B8]">
                      Встроенная текстовая модель (~409 МБ). Сразу учитывает ваши правила окон, исправления текста и память без переписывания весов.
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#243044] bg-[#0B101A] p-2.5">
                    <div className="text-[11px] font-semibold text-[#FCD34D]">Vosk + Silero RU</div>
                    <p className="mt-1 text-[10.5px] text-[#94A3B8]">
                      Офлайн-диктовка микрофоном (Vosk, 44 МБ) и голоса озвучки (Silero v5 RU, 97 МБ) уже встроены в программу и установщик.
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-[#243044] bg-[#0B101A] p-3">
                  <div className="mb-2 text-[11px] font-semibold text-white">Порядок действий по шагам:</div>
                  <ol className="list-decimal space-y-1.5 pl-4 text-[11px] text-[#CBD5E1]">
                    <li>
                      Во вкладке <strong>«Облачка → Ручная разметка»</strong> обведите контуры облачков и подписей минимум на <strong>3 разных мангах</strong> (требование <span className="font-mono">split_group ≥ 3</span>).
                    </li>
                    <li>
                      Нажмите <strong>«Экспорт всех аннотаций (.json)»</strong> и сохраните файл на диск.
                    </li>
                    <li>
                      Загрузите файл <span className="font-mono">.json</span> в карточке обучения ниже (при нескольких файлах выбирайте <strong>«Объединить с текущим»</strong>).
                    </li>
                    <li>
                      Запустите обучение <strong>локально</strong> (если установлены Python, PyTorch, NumPy и Pillow) <em>или</em> бесплатно в <strong>Google Colab</strong> — скачайте готовый блокнот <span className="font-mono">MangaSegNet_Colab.ipynb</span>.
                    </li>
                    <li>
                      Экспортируйте чекпоинт в <span className="font-mono">.onnx</span> (или импортируйте готовый файл из Colab) и переключите движок в читалке на <strong>«Офлайн ONNX-сегментация»</strong>.
                    </li>
                  </ol>
                </div>
              </div>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: '1. Разметка ≥ 3 групп', done: step1Done },
                { label: '2. Обучен чекпоинт', done: step2Done },
                { label: '3. Экспорт и parity', done: step3Done },
                { label: '4. Офлайн .onnx готов', done: step4Done },
              ].map((step) => (
                <div
                  key={step.label}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-[10px] font-semibold ${
                    step.done
                      ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#6EE7B7]'
                      : 'border-[#243044] bg-[#0B0F17] text-[#94A3B8]'
                  }`}
                >
                  {step.done ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
                  )}
                  <span className="truncate">{step.label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Card 1: Dataset & Training */}
          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  1. Подготовка данных и обучение
                </h3>
                <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Загрузите экспорт ручной разметки (.json) и запустите обучение локально или в Google Colab.
                </p>
              </div>
              <a
                href="/api/manga-ai/training/colab-notebook"
                download="MangaSegNet_Colab.ipynb"
                className="flex items-center gap-1.5 rounded-lg border border-[#3B82F6]/40 bg-[#1E3A8A]/25 px-3 py-1.5 text-[11px] font-semibold text-[#93C5FD] hover:bg-[#1E3A8A]/45"
              >
                <Download className="h-3.5 w-3.5" />
                Блокнот Google Colab (.ipynb)
              </a>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="text-[10.5px] text-[#94A3B8]">
                Режим обучения
                <select
                  value={aiTrainingMode}
                  onChange={(e) => setAiTrainingMode(e.target.value as 'segmentation' | 'shared')}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-xs text-white"
                >
                  <option value="segmentation">Полностраничная сегментация (MangaSegNet-v1)</option>
                  <option value="shared">Классификатор вырезанных областей (shared v1)</option>
                </select>
              </label>
              <label className="flex items-end gap-2 pb-2 text-[11px] text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={aiTrainingAugment}
                  onChange={(e) => setAiTrainingAugment(e.target.checked)}
                  className="accent-[#2563EB]"
                />
                Аугментации (зеркало, повороты, масштаб, контраст)
              </label>
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-2.5">
              <label className="text-[10.5px] text-[#94A3B8]">
                Эпохи
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={aiTrainingEpochs}
                  onChange={(e) =>
                    setAiTrainingEpochs(Math.max(1, Math.min(100, Number(e.target.value) || 1)))
                  }
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-xs text-white"
                />
              </label>
              <label className="text-[10.5px] text-[#94A3B8]">
                Размер пакета
                <select
                  value={aiTrainingBatchSize}
                  onChange={(e) => setAiTrainingBatchSize(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-xs text-white"
                >
                  <option value={1}>1 — слабый ПК</option>
                  <option value={2}>2 — средний ПК</option>
                  <option value={4}>4 — мощный ПК / GPU</option>
                </select>
              </label>
              <label className="text-[10.5px] text-[#94A3B8]">
                Размер картинки
                <select
                  value={aiTrainingImageSize}
                  onChange={(e) => setAiTrainingImageSize(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-xs text-white"
                >
                  <option value={128}>128 px (быстро)</option>
                  <option value={192}>192 px</option>
                  <option value={256}>256 px (точнее)</option>
                </select>
              </label>
            </div>

            <input
              ref={packFileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void handleImportAnnotationPack(e)}
            />
            <input
              ref={snapshotImagesInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => void handleUploadSnapshotSourceImages(e)}
            />

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncDatasetBusy || aiTrainingStatus?.running || localDatasetStats.totalTrainableCount === 0}
                onClick={() => void syncAllManualAnnotationsToDataset()}
                className="flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                {syncDatasetBusy ? 'Отправка…' : `Отправить разметку из программы (${localDatasetStats.totalTrainableCount})`}
              </button>
              <button
                type="button"
                disabled={syncDatasetBusy || aiTrainingStatus?.running}
                onClick={() => snapshotImagesInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-[#3B82F6]/60 bg-[#1E3A8A]/25 px-3 py-2 text-xs font-semibold text-[#BFDBFE] hover:bg-[#1E3A8A]/45 disabled:opacity-40"
              >
                <FolderSearch className="h-3.5 w-3.5" />
                {localDatasetStats.missingSnapshotPagesCount > 0
                  ? `Добавить исходные страницы (нужно: ${localDatasetStats.missingSnapshotPagesCount})`
                  : 'Добавить исходные страницы'}
              </button>
              <select
                value={packImportMode}
                onChange={(e) => setPackImportMode(e.target.value as 'merge' | 'replace')}
                aria-label="Режим импорта пакета разметки"
                className="rounded-lg border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-[11px] text-[#CBD5E1]"
              >
                <option value="merge">Объединить с текущим</option>
                <option value="replace">Заменить датасет</option>
              </select>
              <button
                type="button"
                disabled={packImportBusy || aiTrainingStatus?.running}
                onClick={() => packFileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-[#0F766E] bg-[#0F766E]/20 px-3 py-2 text-xs font-semibold text-[#99F6E4] hover:bg-[#0F766E]/35 disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                {packImportBusy ? 'Импорт…' : 'Загрузить пакет (.json)'}
              </button>
              <button
                type="button"
                title={
                  !aiTrainingStatus?.manifestExists || aiTrainingStatus?.dataset?.readyForTraining === false
                    ? 'Кнопка активируется, когда в серверном датасете будет ≥ 3 разных серий с исходными страницами'
                    : 'Запустить обучение модели по собранному датасету'
                }
                disabled={
                  aiTrainingBusy ||
                  aiTrainingStatus?.running ||
                  !aiTrainingStatus?.manifestExists ||
                  aiTrainingStatus?.dataset?.readyForTraining === false
                }
                onClick={() => void startAiTraining()}
                className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Начать обучение
              </button>
              <button
                type="button"
                disabled={!aiTrainingStatus?.running}
                onClick={() => void stopAiTraining()}
                className="rounded-lg border border-[#7F1D1D] bg-[#7F1D1D]/20 px-3 py-2 text-xs font-semibold text-[#FCA5A5] disabled:opacity-40"
              >
                Остановить
              </button>
              <button
                type="button"
                disabled={
                  exportOnnxBusy || aiTrainingStatus?.running || !aiTrainingStatus?.segCheckpointExists
                }
                onClick={() => void handleExportOnnx('segmentation')}
                className="rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-xs font-semibold text-[#E2E8F0] hover:border-[#3B82F6] disabled:opacity-40"
              >
                {exportOnnxBusy ? 'Экспорт…' : 'Экспортировать в .onnx'}
              </button>
            </div>

            {(!aiTrainingStatus?.manifestExists || aiTrainingStatus?.dataset?.readyForTraining === false) && (
              <p className="mt-2 text-[10.5px] text-[#94A3B8]">
                Кнопка <strong className="text-[#CBD5E1]">«Начать обучение»</strong> запускает обучение нейросети по серверному датасету — она станет активной, когда в датасет попадут изображения и разметка минимум из <strong className="text-white">3 разных серий</strong> (сейчас: {aiTrainingStatus?.dataset?.splitGroupCount ?? 0}/3).
              </p>
            )}

            {packImportMessage && <p className="mt-2 text-[11px] text-[#99F6E4]">{packImportMessage}</p>}
            {exportOnnxMessage && <p className="mt-2 text-[11px] text-[#6EE7B7]">{exportOnnxMessage}</p>}
            {aiTrainingMessage && <p className="mt-2 text-[11px] text-[#93C5FD]">{aiTrainingMessage}</p>}
            {aiTrainingStatus?.error && <p className="mt-2 text-[11px] text-[#FCA5A5]">{aiTrainingStatus.error}</p>}

            {/* Live counter comparing local annotations vs server dataset vs instant OCR rules */}
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-[#1E293B] bg-[#0B0F17] p-2.5 text-[10.5px]">
                <div className="font-semibold text-[#93C5FD]">Разметка в программе</div>
                <div className="mt-1 font-mono text-xs text-white">
                  Серий: {localDatasetStats.groupCount}/3 · Стр.: {localDatasetStats.pagesCount}
                </div>
                <div className="mt-0.5 text-[10px] text-[#94A3B8]">
                  Полигонов: {localDatasetStats.totalAnnotations}
                  {localDatasetStats.totalAnnotations > localDatasetStats.exportableCount && (
                    <span className="ml-1 text-[#FCA5A5]">
                      (нет в библиотеке: {localDatasetStats.totalAnnotations - localDatasetStats.exportableCount})
                    </span>
                  )}
                </div>
              </div>
              <div className="rounded-lg border border-[#1E293B] bg-[#0B0F17] p-2.5 text-[10.5px]">
                <div className="font-semibold text-[#6EE7B7]">Датасет нейросети (сервер)</div>
                <div className="mt-1 font-mono text-xs text-white">
                  Серий: {aiTrainingStatus?.dataset?.splitGroupCount ?? 0}/{aiTrainingStatus?.dataset?.minimumSplitGroups ?? 3} · Стр.: {aiTrainingStatus?.dataset?.pagesCount ?? 0}
                </div>
                <div className="mt-0.5 text-[10px] text-[#94A3B8]">
                  Подтвержд. строк: {aiTrainingStatus?.dataset?.confirmedCount ?? 0} из {aiTrainingStatus?.dataset?.rowCount ?? 0}
                </div>
              </div>
              <div className="rounded-lg border border-[#1E293B] bg-[#0B0F17] p-2.5 text-[10.5px]">
                <div className="font-semibold text-[#FCD34D]">Снимки и правила OCR</div>
                <div className="mt-1 font-mono text-xs text-white">
                  Правил: {localDatasetStats.ocrRulesCount} · Окон: {localDatasetStats.templatesCount}
                </div>
                <div className="mt-0.5 text-[10px] text-[#6EE7B7]">
                  Снимков OCR: {localDatasetStats.ocrSnapshotsCount} (блоков: {localDatasetStats.ocrSnapshotBlocksCount} — участвуют в обучении .onnx)
                </div>
              </div>
            </div>

            {localDatasetStats.snapshotItems.length > 0 && (
              <div className="mt-3 rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-[#E2E8F0]">
                    Исходные страницы для снимков OCR ({localDatasetStats.matchedSnapshotPagesCount} из {localDatasetStats.snapshotItems.filter((i) => i.blockCount > 0).length} найдено)
                  </span>
                  {localDatasetStats.missingSnapshotPagesCount > 0 && (
                    <button
                      type="button"
                      disabled={syncDatasetBusy || aiTrainingStatus?.running}
                      onClick={() => snapshotImagesInputRef.current?.click()}
                      className="rounded border border-[#3B82F6]/50 bg-[#1E3A8A]/25 px-2 py-1 text-[10px] font-semibold text-[#BFDBFE] hover:bg-[#1E3A8A]/45 disabled:opacity-40"
                    >
                      Выбрать недостающие файлы
                    </button>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {localDatasetStats.snapshotItems.map((snap) => (
                    <div
                      key={snap.pageKey}
                      className="flex items-center justify-between gap-2 rounded border border-[#1E293B] bg-[#111722] px-2.5 py-1.5 text-[10.5px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-medium text-[#E2E8F0]">{snap.pageTitle}</span>
                        <span className="ml-1.5 font-mono text-[9.5px] text-[#64748B]">
                          {snap.dims ? `${snap.dims} · ` : ''}{snap.blockCount} обл.
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                          snap.matched
                            ? 'bg-[#10B981]/15 text-[#6EE7B7]'
                            : 'bg-[#F59E0B]/15 text-[#FCD34D]'
                        }`}
                      >
                        {snap.matched ? 'Найдена' : 'Нужен файл'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {localDatasetStats.groups.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                {localDatasetStats.groups.map((g) => (
                  <span
                    key={g.id}
                    className="rounded border border-[#334155] bg-[#161E2E] px-2 py-0.5 text-[#CBD5E1]"
                  >
                    {g.title}: {g.pages.size} стр. / {g.count} обл.
                  </span>
                ))}
              </div>
            )}

            <div className="mt-3 rounded-lg border border-[#1E293B] bg-[#0B0F17] p-3 text-[11px] leading-relaxed text-[#94A3B8]">
              {aiTrainingStatus?.manifestExists && aiTrainingStatus?.dataset ? (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={
                        aiTrainingStatus.dataset.readyForTraining
                          ? 'font-semibold text-[#6EE7B7]'
                          : 'font-semibold text-[#FCD34D]'
                      }
                    >
                      {aiTrainingStatus.dataset.readyForTraining
                        ? 'Датасет готов к обучению (≥ 3 независимых серий)'
                        : `Нужно ещё ${Math.max(0, (aiTrainingStatus.dataset.minimumSplitGroups ?? 3) - (aiTrainingStatus.dataset.splitGroupCount ?? 0))} разных серий (страницы одной серии считаются как 1 группа)`}
                    </span>
                    <span className="font-mono text-[10px] text-[#CBD5E1]">
                      Строк: {aiTrainingStatus.dataset.rowCount} · Страниц: {aiTrainingStatus.dataset.pagesCount} · Групп: {aiTrainingStatus.dataset.splitGroupCount}/{aiTrainingStatus.dataset.minimumSplitGroups ?? 3}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {Object.entries(VISUAL_SEG_META)
                      .filter(([key]) => key !== 'background')
                      .map(([key, meta]) => {
                        const count = Number(aiTrainingStatus.dataset.classCounts?.[key] || 0);
                        return (
                          <span
                            key={key}
                            className={`rounded border px-1.5 py-0.5 text-[9.5px] ${
                              count > 0
                                ? 'border-[#334155] bg-[#161E2E] text-[#E2E8F0]'
                                : 'border-[#1E293B] text-[#475569]'
                            }`}
                          >
                            {meta.label}: {count}
                          </span>
                        );
                      })}
                  </div>
                </div>
              ) : (
                <div>
                  Датасет нейросети ещё пуст. Нажмите <strong>«Добавить исходные страницы»</strong> (чтобы прикрепить картинки к снимкам OCR) или загрузите полный файл <span className="font-mono">Manga-AI-annotations.json</span>.
                  {localDatasetStats.totalAnnotations === 0 && localDatasetStats.ocrSnapshotsCount > 0 && (
                    <span className="mt-1 block text-[#6EE7B7]">
                      Найдено {localDatasetStats.ocrSnapshotsCount} снимков OCR (блоков: {localDatasetStats.ocrSnapshotBlocksCount}). Выберите их картинки кнопкой <strong>«Добавить исходные страницы»</strong> выше, чтобы сразу отправить их в обучение весов <span className="font-mono">.onnx</span>.
                    </span>
                  )}
                </div>
              )}

              {aiTrainingStatus?.segReport?.held_out_metrics && (
                <div className="mt-2 rounded border border-[#1E293B] bg-[#111722] p-2">
                  <div className="font-semibold text-[#93C5FD]">
                    Последний отчёт (held-out IoU):{' '}
                    <span className="font-mono text-white">
                      {Number(aiTrainingStatus.segReport.held_out_metrics.mean_foreground_iou || 0).toFixed(3)}
                    </span>
                    <span className="ml-2 font-normal text-[#94A3B8]">
                      val loss: {Number(aiTrainingStatus.segReport.best_validation_loss || 0).toFixed(4)} · test loss: {Number(aiTrainingStatus.segReport.held_out_test_loss || 0).toFixed(4)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Card 2: Ready Offline ONNX model */}
          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
            <h3 className="text-sm font-semibold text-white">
              2. Готовая офлайн-модель (visual-model.onnx)
            </h3>
            <p className="mt-0.5 text-[11px] text-[#94A3B8]">
              Импортируйте обученный файл <span className="font-mono text-[#CBD5E1]">.onnx</span> — он запускается локально без интернета.
            </p>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="text-[10.5px] text-[#94A3B8]">
                Движок обнаружения в читалке
                <select
                  value={settings.detectionEngine}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      detectionEngine: e.target.value as AppSettings['detectionEngine'],
                    })
                  }
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-xs text-white"
                >
                  <option value="classic_ocr">Классический OCR (Tesseract, запасной)</option>
                  <option value="onnx_segmentation">Офлайн ONNX-сегментация (единая модель)</option>
                </select>
              </label>
              <label className="text-[10.5px] text-[#94A3B8]">
                Размер входа при импорте .onnx
                <select
                  value={visualImportInputSize}
                  onChange={(e) => setVisualImportInputSize(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-xs text-white"
                >
                  <option value={128}>128 px — быстрый</option>
                  <option value={192}>192 px</option>
                  <option value={256}>256 px — рекомендуемый</option>
                  <option value={320}>320 px</option>
                  <option value={384}>384 px</option>
                  <option value={512}>512 px — высокая детализация</option>
                </select>
              </label>
            </div>

            <label className="mt-2.5 flex items-center gap-2 text-[11px] text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={settings.showVisualModelOverlay}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, showVisualModelOverlay: e.target.checked })
                }
                className="accent-[#2563EB]"
              />
              Показывать найденные области (облачка, рассказчик, лица, фон) поверх страницы
            </label>

            <input
              ref={onnxFileInputRef}
              type="file"
              accept=".onnx"
              className="hidden"
              onChange={(e) => void handleImportOnnxFile(e)}
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={visualModelBusy}
                onClick={() => onnxFileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                Импортировать .onnx с диска
              </button>
              <button
                type="button"
                disabled={visualModelBusy || !visualModelStatus?.available}
                onClick={() => void handleTestVisualModelOnPage()}
                className="rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-xs font-semibold text-[#E2E8F0] hover:border-[#3B82F6] disabled:opacity-40"
              >
                {activePageIndex !== null
                  ? `Проверить на стр. ${activePageIndex + 1}`
                  : 'Проверить на 1-й странице'}
              </button>
              {visualModelStatus?.source === 'imported' && (
                <button
                  type="button"
                  disabled={visualModelBusy}
                  onClick={() => void handleDeleteVisualModel()}
                  className="rounded-lg border border-[#7F1D1D] bg-[#7F1D1D]/20 px-3 py-2 text-xs font-semibold text-[#FCA5A5] disabled:opacity-40"
                >
                  Удалить импортированную
                </button>
              )}
            </div>

            <div className="mt-3 rounded-lg bg-[#0B0F17] p-3 text-[11px] text-[#94A3B8]">
              {visualModelStatus?.available ? (
                <>
                  <div className="text-[#6EE7B7]">
                    Модель готова ({visualModelStatus.source === 'bundled' ? 'встроенная' : 'импортирована'}):{' '}
                    <span className="font-mono text-white">
                      {visualModelStatus.originalName || visualModelStatus.filename}
                    </span>{' '}
                    · {visualModelStatus.sizeMb} МБ · вход {visualModelStatus.inputSize}×{visualModelStatus.inputSize}
                  </div>
                  {visualModelStatus.sha256 && (
                    <div className="mt-1 break-all font-mono text-[9.5px] text-[#64748B]">
                      SHA-256: {visualModelStatus.sha256}
                    </div>
                  )}
                </>
              ) : (
                <div>
                  Файл <span className="font-mono text-[#CBD5E1]">.onnx</span> ещё не загружен. Пока его нет, читалка использует классический OCR.
                </div>
              )}
            </div>

            {visualModelMessage && <p className="mt-2 text-[11px] text-[#93C5FD]">{visualModelMessage}</p>}
            {visualTestResult?.ok && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {Object.entries(visualTestResult.counts).map(([kind, count]) => (
                  <span
                    key={kind}
                    className="rounded border border-[#243044] bg-[#0B0F17] px-2 py-0.5 text-[10px] text-[#E2E8F0]"
                  >
                    {VISUAL_SEG_META[kind as keyof typeof VISUAL_SEG_META]?.label || kind}: {count}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Card 3: Training Log */}
          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
            <div className="text-xs font-semibold text-white">Журнал обучения</div>
            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#080C12] p-3 font-mono text-[10px] leading-relaxed text-[#CBD5E1]">
              {aiTrainingStatus?.output || 'Здесь появятся этапы обучения, ошибки и итоговые метрики.'}
            </pre>
          </div>

          {/* Card 4: Offline Readiness */}
          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">Офлайн-готовность файлов программы</h3>
                <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Показывает, какие локальные модели доступны без интернета.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void refreshOfflineStatus()}
                className="flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#161E2E] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Обновить
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {offlineItems.length === 0 ? (
                <div className="text-[11px] text-[#64748B]">Проверка локальных файлов…</div>
              ) : (
                offlineItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#E2E8F0]">{item.label}</div>
                      <div className="text-[9.5px] text-[#64748B]">{item.group}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold ${
                        item.ready
                          ? 'bg-[#10B981]/15 text-[#6EE7B7]'
                          : 'bg-[#F59E0B]/15 text-[#FCD34D]'
                      }`}
                    >
                      {item.ready ? `${item.sizeMb} МБ` : 'Нет файла'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#080C12]">
      {/* Header & Section Tabs */}
      <div className="shrink-0 border-b border-[#243044] bg-[#0B101A] px-3 py-3 lg:px-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-white">Обучение распознаванию облачков</div>
            <div className="mt-0.5 text-[11px] text-[#94A3B8]">
              Выбор страниц, геометрия выделения, ручная разметка, словари и визуальная модель ИИ.
            </div>
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {SECTIONS.map((item) => {
            let badge: React.ReactNode = null;
            if (item.id === 'clouds' && windows.length > 0) {
              badge = (
                <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] ${section === item.id ? 'bg-white/20 text-white' : 'bg-[#1E293B] text-[#94A3B8]'}`}>
                  {windows.length}
                </span>
              );
            } else if (item.id === 'frames' && learnedTemplates.length > 0) {
              badge = (
                <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] ${section === item.id ? 'bg-white/20 text-white' : 'bg-[#1E293B] text-[#94A3B8]'}`}>
                  {learnedTemplates.length}
                </span>
              );
            } else if (item.id === 'dictionaries' && correctionsDb.textRules.length > 0) {
              badge = (
                <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] ${section === item.id ? 'bg-white/20 text-white' : 'bg-[#1E293B] text-[#94A3B8]'}`}>
                  {correctionsDb.textRules.length}
                </span>
              );
            } else if (item.id === 'training') {
              badge = (
                <span
                  className={`h-2 w-2 rounded-full ${
                    visualModelStatus?.available ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
                  }`}
                />
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-semibold transition-colors ${
                  section === item.id
                    ? 'bg-[#2563EB] text-white'
                    : 'border border-[#243044] bg-[#111722] text-[#94A3B8] hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                {badge}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Section Content */}
      {section === 'clouds' && renderCloudsSection()}

      {section === 'frames' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 lg:p-5">
          <div className="mx-auto max-w-4xl space-y-3">
            <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
              <h2 className="text-sm font-semibold text-white">Сохранённые правила рамок ({learnedTemplates.length})</h2>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Правила сопоставляются по форме и визуальным признакам окна — точное совпадение размеров не требуется.
              </p>
            </div>
            {learnedTemplates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F1623] p-8 text-center text-xs text-[#94A3B8]">
                Пока нет пользовательских правил. Просканируйте страницу во вкладке «Облачка», подберите отступы и нажмите «Сохранить правило».
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {learnedTemplates.map((template) => (
                  <div
                    key={template.id}
                    className="flex min-w-0 items-center gap-3 rounded-xl border border-[#243044] bg-[#111722] p-3"
                  >
                    {template.previewDataUrl ? (
                      <img
                        src={template.previewDataUrl}
                        alt=""
                        className="h-16 w-20 shrink-0 rounded-lg bg-[#080C12] object-contain"
                      />
                    ) : (
                      <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-lg bg-[#080C12]">
                        <Square className="h-5 w-5 text-[#64748B]" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-white">{template.label}</span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                            template.role === 'neutral'
                              ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                              : template.role === 'female'
                                ? 'bg-[#EC4899]/20 text-[#F9A8D4]'
                                : template.role === 'male'
                                  ? 'bg-[#38BDF8]/20 text-[#7DD3FC]'
                                  : 'bg-[#3B82F6]/20 text-[#93C5FD]'
                          }`}
                        >
                          {template.role === 'neutral'
                            ? 'Рассказчик'
                            : template.role === 'female'
                              ? 'Женский'
                              : template.role === 'male'
                                ? 'Мужской'
                                : 'Авто М/Ж'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-[#94A3B8]">
                        {template.shape ? FRAME_SHAPE_LABELS[template.shape] : 'Тип не указан'}
                      </div>
                      <div className="mt-1 font-mono text-[10px] text-[#60A5FA]">
                        {template.geometryMarginsPx
                          ? `Л ${template.geometryMarginsPx.left} · П ${template.geometryMarginsPx.right} · В ${template.geometryMarginsPx.top} · Н ${template.geometryMarginsPx.bottom} px`
                          : 'Стандартные отступы'}
                      </div>
                    </div>
                    {pendingDeleteRuleId === template.id ? (
                      <div className="flex shrink-0 flex-col gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nextDb = removeFrameTemplate(template.id);
                            void persistCorrectionsToServer(nextDb);
                            setCorrectionsDb(nextDb);
                            setPendingDeleteRuleId(null);
                          }}
                          className="rounded-md bg-[#991B1B] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#B91C1C]"
                        >
                          Удалить
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteRuleId(null)}
                          className="rounded-md bg-[#1E293B] px-2 py-1 text-[10px] text-[#CBD5E1]"
                        >
                          Отмена
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteRuleId(template.id)}
                        title="Удалить правило"
                        className="shrink-0 rounded-md p-2 text-[#64748B] hover:bg-[#7F1D1D]/20 hover:text-[#FCA5A5]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'dictionaries' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 lg:p-5">
          <div className="mx-auto max-w-3xl space-y-3">
            <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
              <h2 className="text-sm font-semibold text-white">Словари и исправления OCR</h2>
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg bg-[#0B0F17] p-3">
                  <div className="text-[10.5px] text-[#94A3B8]">Правила исправления</div>
                  <div className="mt-1 font-mono text-2xl font-bold text-white">
                    {correctionsDb.textRules.length}
                  </div>
                </div>
                <div className="rounded-lg bg-[#0B0F17] p-3">
                  <div className="text-[10.5px] text-[#94A3B8]">Выученные слова</div>
                  <div className="mt-1 font-mono text-2xl font-bold text-white">
                    {learnedWordsCount}
                  </div>
                </div>
                <div className="rounded-lg bg-[#0B0F17] p-3">
                  <div className="text-[10.5px] text-[#94A3B8]">Пропущенные облачка</div>
                  <div className="mt-1 font-mono text-2xl font-bold text-white">
                    {correctionsDb.missedBubbles.length}
                  </div>
                </div>
              </div>

              {correctionsDb.textRules.length > 0 && (
                <div className="mt-4">
                  <div className="mb-2 text-[11px] font-semibold text-[#CBD5E1]">
                    Последние правила замены (показаны до 12)
                  </div>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                    {correctionsDb.textRules.slice(0, 12).map((rule) => (
                      <div
                        key={rule.id}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0B0F17] px-3 py-2 text-[11px]"
                      >
                        <span className="truncate text-[#FCA5A5] line-through">{rule.from}</span>
                        <span className="text-[#64748B]">→</span>
                        <span className="truncate font-medium text-[#6EE7B7]">{rule.to}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={onOpenClassicTraining}
                className="mt-4 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Открыть редактор словарей и правил текста
              </button>
            </div>
          </div>
        </div>
      )}

      {section === 'training' && renderTrainingSection()}
    </div>
  );
};
