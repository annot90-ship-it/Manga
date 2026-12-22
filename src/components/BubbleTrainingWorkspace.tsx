import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronRight,
  CircleHelp,
  FolderSearch,
  Gauge,
  Layers3,
  Mic,
  ScanLine,
  ScanText,
  Save,
  Settings2,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { AppSettings, ComicSeries, ModelReadinessItem, OcrGroupedBlock } from '../types/manga';
import { loadMangaAiMemory, saveMangaAiMemory } from '../utils/mangaAiMemoryStore';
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
  extractFrameFingerprintFromCanvas,
  FRAME_SHAPE_LABELS,
  getUserLearnedWordSet,
  loadCorrectionsDb,
  matchStrictBehaviorTemplate,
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
  | 'ocr'
  | 'dictionaries'
  | 'voice'
  | 'hotkeys'
  | 'extras'
  | 'training';

type DetectedGeometry = 'speech' | 'spiky' | 'rect_box' | null;
type ManualAnnotationKind = 'speech_bubble' | 'spiky_bubble' | 'narrator_panel' | 'system_panel' | 'free_text' | 'text_glyphs' | 'face' | 'ignore_region' | 'unknown';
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
function readManualAnnotations(): ManualAnnotation[] {
  try {
    const value = JSON.parse(localStorage.getItem(MANUAL_ANNOTATIONS_KEY) || '[]');
    return Array.isArray(value) ? value as ManualAnnotation[] : [];
  } catch { return []; }
}
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Не удалось прочитать изображение.'));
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
  { id: 'ocr', label: 'OCR', icon: <ScanText className="h-3.5 w-3.5" /> },
  { id: 'dictionaries', label: 'Словари', icon: <BookOpen className="h-3.5 w-3.5" /> },
  { id: 'voice', label: 'Озвучка', icon: <Volume2 className="h-3.5 w-3.5" /> },
  { id: 'hotkeys', label: 'Горячие клавиши', icon: <CircleHelp className="h-3.5 w-3.5" /> },
  { id: 'extras', label: 'Дополнения', icon: <Settings2 className="h-3.5 w-3.5" /> },
  { id: 'training', label: 'Модель ИИ', icon: <Gauge className="h-3.5 w-3.5" /> },
];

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

function clampBoxToFrame(
  box: { x0: number; y0: number; x1: number; y1: number },
  frame: { x0: number; y0: number; x1: number; y1: number },
  width: number,
  height: number
) {
  const bounds = clampBox(frame, width, height);
  const x0 = Math.max(bounds.x0 + 3, Math.min(bounds.x1 - 8, Math.floor(box.x0)));
  const y0 = Math.max(bounds.y0 + 3, Math.min(bounds.y1 - 8, Math.floor(box.y0)));
  const x1 = Math.max(x0 + 8, Math.min(bounds.x1 - 3, Math.ceil(box.x1)));
  const y1 = Math.max(y0 + 8, Math.min(bounds.y1 - 3, Math.ceil(box.y1)));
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
  ) return 'rect';
  return 'oval';
}

function geometryForShape(shape: FrameShape): DetectedGeometry {
  if (
    ['rect', 'dark_box', 'angular_box', 'scroll_panel', 'floating_black', 'floating_color', 'chapter_title', 'caption', 'chat_blue', 'phone_message', 'radio_box', 'system', 'system_quest', 'system_alert', 'system_reward'].includes(shape)
  ) return 'rect_box';
  if (shape === 'spiky' || shape === 'jagged_burst') return 'spiky';
  return 'speech';
}

function roleForShape(shape: FrameShape): FrameTemplateRole {
  return geometryForShape(shape) === 'rect_box' ? 'neutral' : 'auto_character';
}

function DemoWindowCard({
  item,
}: {
  item: (typeof WINDOW_TYPES)[number];
}) {
  return (
    <div className="rounded-xl border border-[#243044] bg-[#111722] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-white">{item.label}</span>
        <span className="rounded-md bg-[#1E293B] px-2 py-0.5 text-[9px] text-[#94A3B8]">5 строк</span>
      </div>
      <div className="flex min-h-[178px] items-center justify-center rounded-lg bg-[#0B0F17] p-3">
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
              key={item.id + '-' + index}
              className="mx-auto my-1 break-words text-center text-[8px] font-semibold leading-[1.25] text-[#263244]"
              style={{ width: [88, 67, 96, 76, 56][index] + '%' }}
              aria-label={line}
              title={line}
            >
              {line}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 min-h-[34px] text-[10px] leading-relaxed text-[#94A3B8]">{item.description}</p>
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
  const [windows, setWindows] = useState<ScannedWindow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanPagesDone, setScanPagesDone] = useState(0);
  const [scanEtaSeconds, setScanEtaSeconds] = useState<number | null>(null);
  const scanStartedAtRef = useRef<number | null>(null);
  const [scanStatus, setScanStatus] = useState('Найдите текстовые окна во всей выбранной манге.');
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [recognitionStatus, setRecognitionStatus] = useState('');
  const [geometryMargins, setGeometryMargins] = useState<FrameGeometryMarginsPx>(DEFAULT_MARGINS);
  const [maxExpandPx, setMaxExpandPx] = useState<FrameMaxExpandPx>(DEFAULT_MAX_EXPAND_PX);
  const [minNeighborGapPx, setMinNeighborGapPx] = useState(DEFAULT_MIN_NEIGHBOR_GAP_PX);
  const [showSelectionFrame, setShowSelectionFrame] = useState(true);
  const [showMargins, setShowMargins] = useState(true);
  const [selectedShape, setSelectedShape] = useState<FrameShape>('oval');
  const [templateLabel, setTemplateLabel] = useState('Обычное облачко');
  const [initialRecognizedText, setInitialRecognizedText] = useState('');
  const [correctedText, setCorrectedText] = useState('');
  const [contourPolygon, setContourPolygon] = useState<Array<{ x: number; y: number }> | undefined>();
  const [correctionsDb, setCorrectionsDb] = useState(() => loadCorrectionsDb());
  const [trainingPageSource, setTrainingPageSource] = useState<CanvasTileSet | null>(null);
  const [trainingPagePreview, setTrainingPagePreview] = useState('');
  const [trainingPageY, setTrainingPageY] = useState(0);
  const [trainingPageIndex, setTrainingPageIndex] = useState(0);
  const [annotationKind, setAnnotationKind] = useState<ManualAnnotationKind>('speech_bubble');
  const [annotationText, setAnnotationText] = useState('');
  const [annotationSpeakerId, setAnnotationSpeakerId] = useState('');
  const [annotationSpeakerKind, setAnnotationSpeakerKind] = useState<'character' | 'narrator' | 'system' | 'unknown'>('character');
  const [annotationPersonId, setAnnotationPersonId] = useState('');
  const [annotationPoints, setAnnotationPoints] = useState<Array<[number, number]>>([]);
  const [editingAnnotationId, setEditingAnnotationId] = useState<string | null>(null);
  const [manualAnnotations, setManualAnnotations] = useState<ManualAnnotation[]>(readManualAnnotations);
  const [annotationStatus, setAnnotationStatus] = useState('Выберите страницу, поставьте минимум три точки по контуру и сохраните подтверждённую разметку.');
  const [knownCharacters] = useState(() => loadMangaAiMemory().characters.filter((character) => character.confirmed));
  const [trainingZoom, setTrainingZoom] = useState(3);
  const [trainingPageLoading, setTrainingPageLoading] = useState(false);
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
  const [packImportBusy, setPackImportBusy] = useState(false);
  const [packImportMode, setPackImportMode] = useState<'merge' | 'replace'>('merge');
  const [packImportMessage, setPackImportMessage] = useState('');
  const [exportOnnxBusy, setExportOnnxBusy] = useState(false);
  const [exportOnnxMessage, setExportOnnxMessage] = useState('');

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
      // Keep previous status if local server is restarting
    }
  };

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
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [section]);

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
      const data = (await resp.json()) as { error?: string; originalName?: string; sizeMb?: number };
      if (!resp.ok) throw new Error(data.error || 'Не удалось импортировать .onnx-модель.');
      resetVisualModelSession();
      setVisualModelMessage(`Модель «${data.originalName || file.name}» (${data.sizeMb ?? 0} МБ) сохранена локально.`);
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
    const page = activeSeries?.pages[trainingPageIndex] || activeSeries?.pages[0];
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
          `Прогон завершён за ${result.elapsedMs} мс (${result.tilesProcessed} тайл.). Найдено зон: ${result.regions.length}.`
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
      const bytes = await file.arrayBuffer();
      const resp = await fetch('/api/manga-ai/training/import-pack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Import-Mode': packImportMode,
        },
        body: bytes,
      });
      const data = (await resp.json()) as {
        error?: string;
        mode?: string;
        addedRows?: number;
        totalRows?: number;
        validatorWarning?: string;
        importer?: { rows?: number; confirmed?: number; needs_review?: number };
        dataset?: { splitGroupCount?: number; minimumSplitGroups?: number; readyForTraining?: boolean };
      };
      if (!resp.ok) throw new Error(data.error || 'Не удалось импортировать пакет разметки.');
      const statusResp = await fetch('/api/manga-ai/training/status');
      if (statusResp.ok) setAiTrainingStatus(await statusResp.json());
      const rows = data.importer?.rows ?? 0;
      const confirmed = data.importer?.confirmed ?? 0;
      const totalRows = data.totalRows ?? rows;
      const groups = data.dataset?.splitGroupCount ?? 0;
      const minGroups = data.dataset?.minimumSplitGroups ?? 3;
      const modeLabel = data.mode === 'merge' ? `объединено (всего: ${totalRows}, новых: ${data.addedRows ?? rows})` : `заменено (всего: ${totalRows})`;
      const readyText = data.dataset?.readyForTraining
        ? 'Набор готов к запуску обучения.'
        : `Для обучения нужно минимум ${minGroups} независимых групп (split_group), сейчас: ${groups}.`;
      setPackImportMessage(`Пакет обработан — ${modeLabel}, подтверждено в файле: ${confirmed}, групп: ${groups}/${minGroups}. ${readyText}`);
    } catch (err) {
      setPackImportMessage(err instanceof Error ? err.message : 'Ошибка импорта пакета разметки.');
    } finally {
      setPackImportBusy(false);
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
        parity?: { status?: string; max_absolute_difference?: number; image_size?: number };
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
          ? `Экспорт и проверка parity пройдены (макс. расхождение: ${diff}). Модель (${data.visualModel?.sizeMb ?? 0} МБ) установлена в читалку для офлайн-работы.`
          : `Экспорт shared-модели и проверка parity пройдены (макс. расхождение: ${diff}).`
      );
    } catch (err) {
      setExportOnnxMessage(err instanceof Error ? err.message : 'Ошибка экспорта ONNX.');
    } finally {
      setExportOnnxBusy(false);
    }
  };

  const scanAbortRef = useRef<AbortController | null>(null);
  const selectedSourceRef = useRef<{ pageId: string; source: CanvasTileSet } | null>(null);

  const selectedWindow = windows.find((window) => window.id === selectedId) || null;
  const learnedTemplates = useMemo(
    () => correctionsDb.frameTemplates.filter((template) => !template.isBuiltin),
    [correctionsDb.frameTemplates]
  );
  const learnedWordsCount = useMemo(
    () => getUserLearnedWordSet(correctionsDb).size,
    [correctionsDb]
  );

  useEffect(() => {
    return () => scanAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const page = activeSeries?.pages[trainingPageIndex];
    setTrainingPageSource(null);
    setTrainingPagePreview('');
    setTrainingPageY(0);
    if (!page || section !== 'clouds') return;
    setTrainingPageLoading(true);
    void renderPageToTiles(page, 'rus', settings.contrastMode)
      .then((source) => {
        if (!cancelled) setTrainingPageSource(source);
      })
      .catch(() => {
        if (!cancelled) setTrainingPagePreview('');
      })
      .finally(() => {
        if (!cancelled) setTrainingPageLoading(false);
      });
    return () => { cancelled = true; };
  }, [activeSeries?.id, activeSeries?.pages[trainingPageIndex]?.id, trainingPageIndex, section, settings.contrastMode]);

  useEffect(() => {
    localStorage.setItem(MANUAL_ANNOTATIONS_KEY, JSON.stringify(manualAnnotations.slice(-5000)));
  }, [manualAnnotations]);

  useEffect(() => {
    setTrainingPageIndex(0);
    setTrainingPageY(0);
    setAnnotationPoints([]);
  }, [activeSeries?.id]);

  const trainingCropHeight = Math.max(320, Math.round(1800 / trainingZoom));
  const trainingCropY = trainingPageSource ? Math.max(0, Math.min(
    Math.max(0, trainingPageSource.totalHeight - trainingCropHeight), trainingPageY
  )) : 0;
  const trainingCropActualHeight = trainingPageSource
    ? Math.min(trainingCropHeight, trainingPageSource.totalHeight - trainingCropY)
    : trainingCropHeight;

  useEffect(() => {
    if (!trainingPageSource || !editingAnnotationId) return;
    const annotation = manualAnnotations.find((item) => item.id === editingAnnotationId);
    const page = activeSeries?.pages[trainingPageIndex];
    if (!annotation || !page || annotation.pageId !== page.id) return;
    const centerY = annotation.polygon.reduce((sum, point) => sum + point[1], 0) /
      Math.max(1, annotation.polygon.length);
    setTrainingPageY(Math.max(0, Math.min(
      trainingPageSource.totalHeight - trainingCropHeight,
      Math.round(centerY * trainingPageSource.totalHeight - trainingCropHeight / 2)
    )));
  }, [trainingPageSource, editingAnnotationId, manualAnnotations, activeSeries?.id, trainingPageIndex, trainingCropHeight]);


  useEffect(() => {
    if (!trainingPageSource) return;
    const cropHeight = trainingCropHeight;
    const y0 = trainingCropY;
    const canvas = makeCropCanvas(trainingPageSource, {
      x0: 0,
      y0,
      x1: trainingPageSource.width,
      y1: Math.min(trainingPageSource.totalHeight, y0 + cropHeight),
    }, 1800);
    setTrainingPagePreview(canvas.toDataURL('image/webp', 0.88));
  }, [trainingPageSource, trainingPageY, trainingZoom, trainingCropHeight, trainingCropY]);



  useEffect(() => {
    scanAbortRef.current?.abort();
    selectedSourceRef.current = null;
    setWindows([]);
    setSelectedId(null);
    setScanProgress(0);
    setScanStatus('Выбрана другая манга. Запустите сканер заново.');
  }, [activeSeries?.id]);

  useEffect(() => {
    if (!selectedWindow) return;
    let cancelled = false;
    setGeometryMargins(DEFAULT_MARGINS);
    setMaxExpandPx(DEFAULT_MAX_EXPAND_PX);
    setMinNeighborGapPx(DEFAULT_MIN_NEIGHBOR_GAP_PX);
    setShowSelectionFrame(true);
    setShowMargins(true);
    setSelectedShape(selectedWindow.suggestedShape);
    setTemplateLabel(
      WINDOW_TYPES.find((item) => item.shape === selectedWindow.suggestedShape)?.label ||
      FRAME_SHAPE_LABELS[selectedWindow.suggestedShape]
    );
    setInitialRecognizedText(selectedWindow.text);
    setCorrectedText(selectedWindow.text);
    setContourPolygon(undefined);
    setRecognitionStatus('Проверка ранее сохранённого правила окна…');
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
          setTemplateLabel(savedRule.label);
          setGeometryMargins(savedRule.geometryMarginsPx ?? DEFAULT_MARGINS);
          setMaxExpandPx(savedRule.maxExpandPx ?? DEFAULT_MAX_EXPAND_PX);
          setMinNeighborGapPx(savedRule.minNeighborGapPx ?? DEFAULT_MIN_NEIGHBOR_GAP_PX);
          setRecognitionStatus('Загружено сохранённое правило: ' + savedRule.label + '. Нажмите «Распознать текст».');
        } else {
          setRecognitionStatus('Правило для такого окна ещё не сохранено. Нажмите «Распознать текст».');
        }
      } catch {
        if (!cancelled) {
          setRecognitionStatus('Нажмите «Распознать текст», чтобы проверить выбранное окно отдельно.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedWindow?.id, activeSeries?.id, correctionsDb.frameTemplates]);

  useEffect(() => {
    setCorrectionsDb(loadCorrectionsDb());
  }, [section]);

  const getPageSource = async (window: ScannedWindow): Promise<CanvasTileSet> => {
    const cached = selectedSourceRef.current;
    if (cached?.pageId === window.pageId) return cached.source;
    const page = activeSeries?.pages[window.pageIndex];
    if (!page) throw new Error('Исходная страница больше не доступна.');
    const source = await renderPageToTiles(page, 'rus', settings.contrastMode);
    selectedSourceRef.current = { pageId: window.pageId, source };
    return source;
  };

  const startWindowScan = async () => {
    if (!activeSeries || activeSeries.pages.length === 0 || isScanning) return;
    const controller = new AbortController();
    scanAbortRef.current?.abort();
    scanAbortRef.current = controller;
    setIsScanning(true);
    setScanProgress(0);
    setScanPagesDone(0);
    setScanEtaSeconds(null);
    scanStartedAtRef.current = Date.now();
    setWindows([]);
    setSelectedId(null);
    setRecognitionStatus('');
    setScanStatus('Подготовка сканера…');
    selectedSourceRef.current = null;
    const found: ScannedWindow[] = [];
    const db = loadCorrectionsDb();
    try {
      for (let pageIndex = 0; pageIndex < activeSeries.pages.length; pageIndex++) {
        if (controller.signal.aborted) throw new DOMException('Сканирование остановлено', 'AbortError');
        const page = activeSeries.pages[pageIndex];
        setScanStatus('Страница ' + (pageIndex + 1) + ' из ' + activeSeries.pages.length + ': подготовка изображения…');
        const source = await renderPageToTiles(page, 'rus', settings.contrastMode);
        const result = await runComicOcr({
          canvas: source,
          page,
          lang: 'rus',
          direction: activeSeries.direction,
          mode: settings.pipelineMode,
          selectionMode: 'combined',
          frameTemplates: db.frameTemplates,
          userWords: getUserLearnedWordSet(db),
          signal: controller.signal,
          onProgress: (status, progress) => {
            setScanStatus('Страница ' + (pageIndex + 1) + ' из ' + activeSeries.pages.length + ': ' + status);
            const normalizedProgress = progress > 1 ? progress / 100 : progress;
            setScanProgress(
              Math.round(
                ((pageIndex + Math.max(0, Math.min(1, normalizedProgress))) /
                  activeSeries.pages.length) * 100
              )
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
            id: page.id + '-' + block.id + '-' + found.length,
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
            (item) => item.pageId === candidate.pageId && getOverlapRatio(item.frameBbox, candidate.frameBbox) > 0.72
          );
          if (duplicateAt >= 0) {
            if (candidate.text.length > found[duplicateAt].text.length) found[duplicateAt] = candidate;
          } else {
            found.push(candidate);
          }
        }
        setWindows([...found]);
        const pagesDone = pageIndex + 1;
        setScanPagesDone(pagesDone);
        setScanProgress(Math.round((pagesDone / activeSeries.pages.length) * 100));
        const elapsedMs = Date.now() - (scanStartedAtRef.current ?? Date.now());
        const averagePageMs = elapsedMs / Math.max(1, pagesDone);
        setScanEtaSeconds(Math.max(0, Math.ceil(((activeSeries.pages.length - pagesDone) * averagePageMs) / 1000)));
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
      setScanPagesDone(activeSeries.pages.length);
      setScanEtaSeconds(0);
      setScanProgress(100);
      setScanStatus('Сканирование завершено. Обработано страниц: ' + activeSeries.pages.length + '. Найдено окон: ' + found.length + '.');
      if (found.length > 0) setSelectedId(found[0].id);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setScanStatus('Сканирование остановлено. Уже найденные окна сохранены в списке.');
      } else {
        setScanStatus(error instanceof Error ? error.message : 'Ошибка сканирования манги.');
      }
    } finally {
      if (scanAbortRef.current === controller) scanAbortRef.current = null;
      setIsScanning(false);
    }
  };

  const stopWindowScan = () => scanAbortRef.current?.abort();

  const selectionConstraints = selectedWindow ? {
    maxExpandPx,
    minNeighborGapPx,
    otherBoxes: selectedWindow.otherBoxes,
  } : undefined;
  const currentAdjustedBox = selectedWindow
    ? applyFrameGeometryMargins(
        selectedWindow.textBbox, geometryMargins,
        selectedWindow.sourceWidth, selectedWindow.sourceHeight, selectionConstraints
      )
    : null;
  const searchLimitBox = selectedWindow
    ? applyFrameGeometryMargins(
        selectedWindow.textBbox,
        { left: maxExpandPx.width, right: maxExpandPx.width, top: maxExpandPx.height, bottom: maxExpandPx.height },
        selectedWindow.sourceWidth, selectedWindow.sourceHeight, selectionConstraints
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
        source, bbox, 'rus', getUserLearnedWordSet(),
        { expandPx: 0, maxExpandPx, minNeighborGapPx, otherBoxes: selectedWindow.otherBoxes }
      );
      setInitialRecognizedText(result.text);
      setCorrectedText(result.text);
      setContourPolygon(result.contourPolygon);
      setRecognitionStatus(
        result.text.trim()
          ? 'Текст распознан. При необходимости измените отступы и повторите распознавание.'
          : 'Текст не найден в выбранной области. Увеличьте отступы или сдвиньте границы.'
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
    setRecognitionStatus('Сохранение геометрического правила…');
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
        role: roleForShape(selectedShape),
        shape: selectedShape,
        description: 'Геометрия выделения сохранена в сканере окон. Положительные отступы расширяют захват, отрицательные сужают его.',
        previewDataUrl: frameCanvas.toDataURL('image/webp', 0.72),
        geometryMarginsPx: geometryMargins,
        maxExpandPx,
        minNeighborGapPx,
        fingerprint,
      });
      const synced = await persistCorrectionsToServer(loadCorrectionsDb());
      const before = (initialRecognizedText || selectedWindow.text).replace(/\s+/g, ' ').trim();
      const after = correctedText.replace(/\s+/g, ' ').trim();
      if (before && after && before !== after) {
        recordTextCorrection({
          from: before,
          to: after,
          gender: selectedWindow.gender,
          note: 'Исправление добавлено из сканера окон.',
        });
      }
      setCorrectionsDb(loadCorrectionsDb());
      setRecognitionStatus(
        (existing ? 'Правило похожего окна обновлено.' : 'Новое правило окна сохранено.') +
        (before && after && before !== after ? ' Исправление текста также добавлено в обучение.' : '') +
        (synced ? ' Синхронизировано с сервером.' : ' Сохранено локально; серверная синхронизация недоступна.')
      );
    } catch (error) {
      setRecognitionStatus(error instanceof Error ? error.message : 'Не удалось сохранить правило окна.');
    } finally {
      setIsSaving(false);
    }
  };

  const transferTextCorrection = () => {
    const before = (initialRecognizedText || selectedWindow?.text || '').replace(/\s+/g, ' ').trim();
    const after = correctedText.replace(/\s+/g, ' ').trim();
    if (!before || !after || before === after) {
      setRecognitionStatus('Сначала исправьте распознанный текст в поле справа — затем сохраните его как правило обучения.');
      return;
    }
    recordTextCorrection({
      from: before,
      to: after,
      gender: selectedWindow?.gender,
      note: 'Исправление добавлено из сканера окон.',
    });
    setCorrectionsDb(loadCorrectionsDb());
    setRecognitionStatus('Исправленный вариант перенесён в обучение текста и словарь OCR.');
  };

  const addAnnotationPoint = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!trainingPageSource) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    setAnnotationPoints((current) => [...current, [
      x,
      (trainingCropY + y * trainingCropActualHeight) / trainingPageSource.totalHeight,
    ]]);
  };

  const editManualAnnotation = (annotation: ManualAnnotation) => {
    const pageIndex = activeSeries?.pages.findIndex((page) => page.id === annotation.pageId) ?? -1;
    if (!activeSeries || pageIndex < 0) return;
    setEditingAnnotationId(annotation.id);
    setTrainingPageIndex(pageIndex);
    setTrainingPageY(0);
    setAnnotationKind(annotation.kind);
    setAnnotationText(annotation.text);
    setAnnotationSpeakerId(annotation.speakerId);
    setAnnotationSpeakerKind(annotation.speakerKind);
    setAnnotationPersonId(annotation.personId);
    setAnnotationPoints(annotation.polygon);
    setAnnotationStatus('Разметка загружена для правки. После проверки нажмите «Сохранить изменения».');
  };

  const cancelAnnotationEdit = () => {
    setEditingAnnotationId(null);
    setAnnotationPoints([]);
    setAnnotationText('');
    setAnnotationStatus('Режим редактирования отменён.');
  };

  const saveManualAnnotation = () => {
    const page = activeSeries?.pages[trainingPageIndex];
    if (!activeSeries || !page || annotationPoints.length < 3) {
      setAnnotationStatus('Для сохранения области нужно минимум три точки контура.');
      return;
    }
    if (!['face', 'ignore_region'].includes(annotationKind) && !annotationText.trim()) {
      setAnnotationStatus('Для текстовой области введите подтверждённую русскую транскрипцию. Для лица и игнорируемой области текст не требуется.');
      return;
    }
    const now = Date.now();
    const nextAnnotation: ManualAnnotation = {
      id: editingAnnotationId || crypto.randomUUID(), seriesId: activeSeries.id, pageId: page.id, pageTitle: page.title,
      kind: annotationKind, polygon: annotationPoints, text: annotationText.trim(),
      speakerId: annotationSpeakerId.trim(), speakerKind: annotationSpeakerKind, personId: annotationPersonId.trim(),
      createdAt: editingAnnotationId ? manualAnnotations.find((item) => item.id === editingAnnotationId)?.createdAt ?? now : now,
    };
    setManualAnnotations((current) => editingAnnotationId
      ? current.map((item) => item.id === editingAnnotationId ? nextAnnotation : item)
      : [...current, nextAnnotation]);
    if (!editingAnnotationId) {
      const memoryDb = loadMangaAiMemory();
      saveMangaAiMemory({
        ...memoryDb,
        confirmedExamples: [...memoryDb.confirmedExamples, {
          id: crypto.randomUUID(), sampleId: 'annotation-' + now, pageId: page.id,
          status: 'confirmed', createdAt: now,
        }],
      });
    }
    setAnnotationPoints([]);
    setAnnotationText('');
    setEditingAnnotationId(null);
    setAnnotationStatus(editingAnnotationId ? 'Подтверждённая разметка обновлена.' : 'Разметка сохранена локально как подтверждённая пользователем. Весы модели не изменялись.');
  };

  const exportManualAnnotations = async () => {
    if (!manualAnnotations.length) {
      setAnnotationStatus('Пока нет сохранённых ручных аннотаций.');
      return;
    }
    try {
      const pageIds = [...new Set(manualAnnotations.map((item) => item.pageId))];
      const images: Array<{ id: string; file_name: string; width: number; height: number; split_group: string; data_url: string }> = [];
      let totalImageBytes = 0;
      for (const pageId of pageIds) {
        const pageSeries = seriesList.find((series) => series.pages.some((item) => item.id === pageId));
        const page = pageSeries?.pages.find((item) => item.id === pageId);
        if (!page || !pageSeries) continue;
        const response = await fetch(page.imageSrc);
        if (!response.ok) throw new Error('Не удалось получить изображение страницы ' + page.title);
        const blob = await response.blob();
        totalImageBytes += blob.size;
        if (totalImageBytes > 60 * 1024 * 1024) throw new Error('Пакет изображений превышает 60 МБ. Экспортируйте главы отдельными пакетами, чтобы не перегружать память компьютера.');
        const bitmap = await createImageBitmap(blob);
        const width = bitmap.width;
        const height = bitmap.height;
        let imageBlob = blob;
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Не удалось подготовить изображение для экспорта: ' + page.title);
          context.drawImage(bitmap, 0, 0);
          imageBlob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Не удалось перекодировать изображение.')), 'image/png'));
        }
        bitmap.close();
        const mime = imageBlob.type === 'image/jpeg' ? 'image/jpeg' : imageBlob.type === 'image/webp' ? 'image/webp' : 'image/png';
        const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
        images.push({
          id: page.id,
          file_name: 'pages/' + page.id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.' + extension,
          width, height, split_group: pageSeries.id, data_url: await blobToDataUrl(imageBlob),
        });
      }
      const imageById = new Map(images.map((item) => [item.id, item]));
      const annotations = manualAnnotations.flatMap((item) => {
        const image = imageById.get(item.pageId);
        if (!image) return [];
        return [{
          id: item.id, image_id: item.pageId, kind: item.kind,
          polygon: item.polygon.map(([x, y]) => [
            Math.max(0, Math.min(image.width, x * image.width)),
            Math.max(0, Math.min(image.height, y * image.height)),
          ]),
          text: item.text, confirmed_by_user: true, source_kind: 'user_annotation',
          source_reference: 'Manga UI manual annotation',
          speaker: item.speakerKind === 'character' && item.speakerId ? { kind: 'character', id: item.speakerId, status: 'confirmed' } : { kind: item.speakerKind || (item.speakerId ? 'character' : 'unknown'), id: null, status: (item.speakerKind || (item.speakerId ? 'character' : 'unknown')) === 'unknown' ? 'unknown' : 'confirmed' },
          person: item.personId ? { id: item.personId, status: 'confirmed', age_category: 'unknown' } : { id: null, status: 'unknown', age_category: 'unknown' },
        }];
      });
      const splitGroupCount = new Set(images.map((item) => item.split_group)).size;
      const pack = { format: 'manga-ai-annotation-pack', version: 1, exportedAt: new Date().toISOString(), images, annotations };
      const blob = new Blob([JSON.stringify(pack)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'Manga-AI-annotations-' + new Date().toISOString().slice(0, 10) + '.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      const groupNote = splitGroupCount < 3
        ? ` Внимание: независимых групп (split_group): ${splitGroupCount} из 3 — добавьте разметку ещё из ${3 - splitGroupCount} других манг.`
        : ` Независимых групп (split_group): ${splitGroupCount} — достаточно для обучения.`;
      setAnnotationStatus('Экспортировано: ' + images.length + ' изображений и ' + annotations.length + ' подтверждённых областей.' + groupNote);
    } catch (error) {
      setAnnotationStatus(error instanceof Error ? error.message : 'Не удалось экспортировать аннотации.');
    }
  };

  const updateMargin = (side: keyof FrameGeometryMarginsPx, value: number) => {
    setGeometryMargins((current) => ({ ...current, [side]: value }));
    setContourPolygon(undefined);
  };

  const renderCloudScanner = () => (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[#243044] bg-[#111722] p-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <FolderSearch className="h-4 w-4 text-[#60A5FA]" />
            Сканер окон манги
          </div>
          <p className="mt-1 text-[10px] text-[#94A3B8]">
            {activeSeries ? activeSeries.title + ' · страниц: ' + activeSeries.pages.length : 'Сначала выберите мангу в библиотеке.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={activeSeries?.id || ''}
            onChange={(event) => onSelectSeries(event.target.value)}
            className="max-w-[220px] rounded-lg border border-[#334155] bg-[#111722] px-2 py-2 text-[10px] text-white"
            aria-label="Выбрать мангу для обучения"
          >
            {seriesList.map((series) => (
              <option key={series.id} value={series.id}>{series.title} · {series.pages.length} стр.</option>
            ))}
          </select>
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
              className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
            >
              <ScanLine className="h-3.5 w-3.5" /> Запустить сканер
            </button>
          )}
          <span className="rounded-md border border-[#243044] bg-[#0B0F17] px-2 py-1.5 font-mono-tabular text-[10px] text-[#CBD5E1]">
            {windows.length} окон
          </span>
        </div>
      </div>

      {(isScanning || scanStatus) && (
        <div className="shrink-0 rounded-lg border border-[#243044] bg-[#0F1623] px-3 py-2">
          <div className="flex items-center justify-between gap-2 text-[10px] text-[#CBD5E1]">
            <span className="truncate">{scanStatus}</span>
            <span className="font-mono-tabular">{scanProgress}%</span>
          </div>
          <div className="mt-1 text-[9px] text-[#94A3B8]">Страниц: {scanPagesDone}/{activeSeries?.pages.length ?? 0} · найдено окон: {windows.length}{isScanning && scanEtaSeconds !== null ? ' · осталось примерно: ' + (scanEtaSeconds < 60 ? scanEtaSeconds + ' с' : Math.ceil(scanEtaSeconds / 60) + ' мин') : ''}</div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#243044]">
            <div className="h-full rounded-full bg-[#3B82F6] transition-[width]" style={{ width: scanProgress + '%' }} />
          </div>
        </div>
      )}

      {activeSeries?.pages[trainingPageIndex] && (
        <div className="shrink-0 rounded-xl border border-[#31506F] bg-[#0F1B2A] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-white">Увеличительный просмотр и ручная разметка</div>
              <p className="mt-1 text-[10px] text-[#94A3B8]">Страница не растягивается. Показывается последовательный фрагмент исходника с перекрытием соседних участков.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select value={trainingPageIndex} onChange={(event) => { setTrainingPageIndex(Number(event.target.value)); setTrainingPageY(0); setAnnotationPoints([]); setEditingAnnotationId(null); }} className="rounded-md border border-[#334155] bg-[#111722] px-2 py-1.5 text-[10px] text-white">
                {activeSeries?.pages.map((page, index) => <option key={page.id} value={index}>Страница {index + 1}: {page.title}</option>)}
              </select>
              {[1, 2, 3].map((zoom) => (
                <button key={zoom} type="button" onClick={() => { setTrainingZoom(zoom); setTrainingPageY(0); }} className={'rounded-md px-2.5 py-1.5 text-[10px] font-semibold ' + (trainingZoom === zoom ? 'bg-[#2563EB] text-white' : 'bg-[#1E293B] text-[#CBD5E1]')}>
                  {zoom}×
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <button type="button" disabled={!trainingPageSource || trainingPageY <= 0} onClick={() => setTrainingPageY((value) => Math.max(0, value - Math.round(1350 / trainingZoom)))} className="rounded-md border border-[#334155] px-3 py-2 text-xs text-white disabled:opacity-40">↑ Предыдущий участок</button>
            <span className="font-mono-tabular text-[10px] text-[#CBD5E1]">{trainingPageSource ? Math.round(trainingPageY / Math.max(1, trainingPageSource.totalHeight) * 100) + '% страницы' : 'Загрузка…'}</span>
            <button type="button" disabled={!trainingPageSource || trainingPageY + Math.round(1800 / trainingZoom) >= trainingPageSource.totalHeight} onClick={() => setTrainingPageY((value) => Math.min(Math.max(0, (trainingPageSource?.totalHeight ?? 0) - Math.round(1800 / trainingZoom)), value + Math.round(1350 / trainingZoom)))} className="rounded-md border border-[#334155] px-3 py-2 text-xs text-white disabled:opacity-40">Следующий участок ↓</button>
          </div>
          <div className="mt-2 flex min-h-[240px] max-h-[68vh] items-center justify-center overflow-hidden rounded-lg bg-[#080C12] p-2">
            {trainingPageLoading ? (
              <span className="text-xs text-[#94A3B8]">Подготовка исходной страницы без изменения пропорций…</span>
            ) : trainingPagePreview && trainingPageSource ? (
              <div className="relative inline-block max-h-[64vh] max-w-full">
                <img src={trainingPagePreview} alt="Увеличенный фрагмент исходной страницы" className="block max-h-[64vh] max-w-full object-contain" />
                <svg
                  viewBox={`0 0 ${trainingPageSource.width} ${trainingCropActualHeight}`}
                  preserveAspectRatio="none"
                  className="absolute inset-0 h-full w-full cursor-crosshair"
                  onClick={addAnnotationPoint}
                >
                  {annotationPoints.length > 0 && (
                    <>
                      <polyline
                        points={annotationPoints.map(([x, y]) => `${x * trainingPageSource.width},${y * trainingPageSource.totalHeight - trainingCropY}`).join(' ')}
                        fill="none" stroke="#22D3EE" strokeWidth={Math.max(2, trainingPageSource.width / 500)}
                      />
                      {annotationPoints.map(([x, y], index) => <circle key={index} cx={x * trainingPageSource.width} cy={y * trainingPageSource.totalHeight - trainingCropY} r={Math.max(4, trainingPageSource.width / 180)} fill="#F59E0B" />)}
                    </>
                  )}
                </svg>
              </div>
            ) : (
              <span className="text-xs text-[#FCA5A5]">Не удалось подготовить увеличенный фрагмент.</span>
            )}
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            <select value={annotationKind} onChange={(event) => setAnnotationKind(event.target.value as ManualAnnotationKind)} className="rounded-md border border-[#334155] bg-[#111722] px-2 py-2 text-[10px] text-white">
              <option value="speech_bubble">Обычное облачко</option><option value="spiky_bubble">Шипастое облачко</option><option value="narrator_panel">Рассказчик</option><option value="system_panel">Системное окно</option><option value="free_text">Свободный текст</option><option value="text_glyphs">Контур букв внутри облачка</option><option value="face">Лицо персонажа</option><option value="ignore_region">Не учитывать (фон/значок/эффект)</option><option value="unknown">Неизвестная область</option>
            </select>
            <select value={annotationSpeakerKind} onChange={(event) => setAnnotationSpeakerKind(event.target.value as typeof annotationSpeakerKind)} className="rounded-md border border-[#334155] bg-[#111722] px-2 py-2 text-[10px] text-white"><option value="character">Говорит персонаж</option><option value="narrator">Рассказчик</option><option value="system">Система</option><option value="unknown">Неизвестно</option></select>
            <select value={annotationSpeakerId} onChange={(event) => setAnnotationSpeakerId(event.target.value)} disabled={annotationSpeakerKind !== 'character'} className="rounded-md border border-[#334155] bg-[#111722] px-2 py-2 text-[10px] text-white disabled:opacity-40"><option value="">Персонаж не выбран</option>{knownCharacters.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}</select>
            <textarea value={annotationText} onChange={(event) => setAnnotationText(event.target.value)} rows={2} placeholder={annotationKind === 'face' || annotationKind === 'ignore_region' ? 'Для этого типа текст не нужен' : 'Точная русская транскрипция без догадок'} className="rounded-md border border-[#334155] bg-[#111722] px-2 py-2 text-[10px] text-white" />
            <select value={annotationPersonId} onChange={(event) => setAnnotationPersonId(event.target.value)} className="rounded-md border border-[#334155] bg-[#111722] px-2 py-2 text-[10px] text-white"><option value="">Персонаж не определён</option>{knownCharacters.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}</select>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => setAnnotationPoints((current) => current.slice(0, -1))} disabled={!annotationPoints.length} className="rounded-md border border-[#334155] px-3 py-1.5 text-[10px] text-white disabled:opacity-40">Убрать точку</button>
            <button type="button" onClick={() => setAnnotationPoints([])} disabled={!annotationPoints.length} className="rounded-md border border-[#334155] px-3 py-1.5 text-[10px] text-white disabled:opacity-40">Очистить контур</button>
            <button type="button" onClick={saveManualAnnotation} disabled={annotationPoints.length < 3} className="rounded-md bg-[#2563EB] px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40">{editingAnnotationId ? 'Сохранить изменения' : 'Подтвердить область'}</button>
            {editingAnnotationId && <button type="button" onClick={cancelAnnotationEdit} className="rounded-md border border-[#334155] px-3 py-1.5 text-[10px] text-white">Отменить правку</button>}
            <button type="button" onClick={() => void exportManualAnnotations()} disabled={!manualAnnotations.length} className="rounded-md border border-[#0F766E] px-3 py-1.5 text-[10px] text-[#99F6E4] disabled:opacity-40">Экспорт набора разметки</button>
          </div>
          <p className="mt-2 text-[9px] leading-relaxed text-[#94A3B8]">Точки ставятся по увеличенному фрагменту, но сохраняются в нормализованных координатах исходной страницы. Шаг прокрутки — 75% высоты фрагмента: перекрытие соседних участков 25%. {annotationStatus}</p>
          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
            {manualAnnotations.filter((item) => item.seriesId === activeSeries?.id).map((item) => (
              <div key={item.id} className={'flex items-center gap-2 rounded-md px-2 py-1 text-[9px] ' + (editingAnnotationId === item.id ? 'bg-[#17345B] text-white' : 'bg-[#080C12] text-[#CBD5E1]')}>
                <span className="min-w-0 flex-1 truncate">Стр. {activeSeries?.pages.findIndex((page) => page.id === item.pageId) + 1} · {item.kind} · {item.text || (item.kind === 'face' ? 'область лица' : item.kind === 'ignore_region' ? 'область для игнорирования' : 'контур без транскрипции')}</span>
                <button type="button" onClick={() => editManualAnnotation(item)} className="shrink-0 text-[#93C5FD]">Править</button>
                <button type="button" onClick={() => { setManualAnnotations((current) => current.filter((entry) => entry.id !== item.id)); if (editingAnnotationId === item.id) cancelAnnotationEdit(); }} className="shrink-0 text-[#FCA5A5]">Удалить</button>
              </div>
            ))}
            {manualAnnotations.every((item) => item.seriesId !== activeSeries?.id) && <p className="text-[9px] text-[#64748B]">Для этой манги пока нет сохранённых областей.</p>}
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {windows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F1623] p-4">
            <div className="mb-3 text-sm font-semibold text-white">Примеры шести типов окон</div>
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              {WINDOW_TYPES.map((item) => <DemoWindowCard key={item.id} item={item} />)}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-[#64748B]">
              После запуска сканера демонстрационные образцы сменятся найденными окнами выбранной манги. Сканер сохраняет только области, которые обнаружил OCR; полностью пропущенные движком окна останутся вне списка.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {windows.map((item, index) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                className={
                  'group min-w-0 rounded-xl border p-2.5 text-left transition-colors ' +
                  (selectedId === item.id
                    ? 'border-[#3B82F6] bg-[#152238] shadow-lg shadow-blue-950/20'
                    : 'border-[#243044] bg-[#111722] hover:border-[#475569] hover:bg-[#151E2B]')
                }
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-mono-tabular text-[10px] text-[#64748B]">Окно #{index + 1}</span>
                  <span className="max-w-[65%] truncate rounded-md bg-[#1E293B] px-2 py-0.5 text-[9px] text-[#CBD5E1]">
                    {FRAME_SHAPE_LABELS[item.suggestedShape]}
                  </span>
                </div>
                <div className="flex h-[205px] items-center justify-center overflow-hidden rounded-lg bg-[#080C12] p-2">
                  <img src={item.previewDataUrl} alt="Найденное окно манги" className="max-h-full max-w-full object-contain" />
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] text-[#94A3B8]">
                    {item.pageTitle || 'Страница ' + (item.pageIndex + 1)}
                  </span>
                  <span className="shrink-0 text-[10px] text-[#60A5FA]">
                    {selectedId === item.id ? 'Выбрано' : 'Настроить'} <ChevronRight className="inline h-3 w-3" />
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#E2E8F0]">{item.text}</p>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const renderRightEditor = () => {
    if (!selectedWindow) {
      return (
        <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-[#334155] bg-[#0F1623] p-4 text-center">
          <Layers3 className="h-8 w-8 text-[#475569]" />
          <div className="mt-3 text-sm font-semibold text-white">Окно не выбрано</div>
          <p className="mt-1 text-[10px] leading-relaxed text-[#94A3B8]">Просканируйте мангу и выберите одно из найденных окон. Здесь появятся распознавание, геометрия и сохранение правил.</p>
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
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto pr-0.5 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.85fr)] xl:grid-rows-[minmax(0,1fr)_auto]">
        <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3 xl:row-span-2">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-white">Выбранное окно</div>
            <span className="font-mono-tabular text-[9px] text-[#64748B]">Стр. {selectedWindow.pageIndex + 1}</span>
          </div>
          <div
            className="relative flex min-h-[360px] max-h-[68vh] w-full items-center justify-center overflow-hidden rounded-lg bg-[#080C12] p-2"
            style={{ aspectRatio: previewWidth + ' / ' + previewHeight }}
          >
            <img src={selectedWindow.previewDataUrl} alt="Область выбранного окна" className="absolute inset-0 h-full w-full object-fill" />
            {showSelectionFrame && frameOverlay && <div className="pointer-events-none absolute border-2 border-[#2563EB] bg-[#2563EB]/5" style={{ left: frameOverlay.left + '%', top: frameOverlay.top + '%', width: frameOverlay.width + '%', height: frameOverlay.height + '%' }}>
              <span className="absolute -top-5 left-0 rounded bg-[#1D4ED8] px-1.5 py-0.5 text-[9px] font-semibold text-white">Область поиска (ограничение)</span>
              <i className="absolute -left-1 -top-1 h-2 w-2 border-l-2 border-t-2 border-[#60A5FA]" /><i className="absolute -right-1 -top-1 h-2 w-2 border-r-2 border-t-2 border-[#60A5FA]" />
              <i className="absolute -bottom-1 -left-1 h-2 w-2 border-b-2 border-l-2 border-[#60A5FA]" /><i className="absolute -bottom-1 -right-1 h-2 w-2 border-b-2 border-r-2 border-[#60A5FA]" />
            </div>}
            {showMargins && overlay && <>
              <div className="pointer-events-none absolute border-2 border-dashed border-[#38BDF8] bg-[#38BDF8]/10" style={{ left: overlay.left + '%', top: overlay.top + '%', width: overlay.width + '%', height: overlay.height + '%' }}>
                <span className="absolute -top-5 right-0 rounded bg-[#075985] px-1.5 py-0.5 text-[9px] font-semibold text-white">Область чтения (текст OCR)</span>
              </div>
              {frameOverlay && <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
                <defs><marker id="margin-arrow" markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 Z" fill="#FBBF24" /></marker></defs>
                <line x1={overlay.left + overlay.width/2} y1={frameOverlay.top} x2={overlay.left + overlay.width/2} y2={overlay.top} stroke="#FBBF24" strokeWidth="0.45" markerEnd="url(#margin-arrow)" />
                <line x1={overlay.left + overlay.width/2} y1={frameOverlay.top + frameOverlay.height} x2={overlay.left + overlay.width/2} y2={overlay.top + overlay.height} stroke="#FBBF24" strokeWidth="0.45" markerEnd="url(#margin-arrow)" />
                <line x1={frameOverlay.left} y1={overlay.top + overlay.height/2} x2={overlay.left} y2={overlay.top + overlay.height/2} stroke="#FBBF24" strokeWidth="0.45" markerEnd="url(#margin-arrow)" />
                <line x1={frameOverlay.left + frameOverlay.width} y1={overlay.top + overlay.height/2} x2={overlay.left + overlay.width} y2={overlay.top + overlay.height/2} stroke="#FBBF24" strokeWidth="0.45" markerEnd="url(#margin-arrow)" />
              </svg>}
              <span className="pointer-events-none absolute rounded bg-[#422006]/90 px-1 py-0.5 text-[9px] font-mono text-amber-200" style={{ left: (overlay.left+overlay.width/2)+'%', top: (frameOverlay?.top ?? overlay.top)+(overlay.top-(frameOverlay?.top ?? overlay.top))/2+'%' }}>{geometryMargins.top} px</span>
              <span className="pointer-events-none absolute rounded bg-[#422006]/90 px-1 py-0.5 text-[9px] font-mono text-amber-200" style={{ left: (overlay.left+overlay.width/2)+'%', top: ((frameOverlay?.top ?? overlay.top)+(frameOverlay?.height ?? overlay.height)+overlay.top+overlay.height)/2+'%' }}>{geometryMargins.bottom} px</span>
              <span className="pointer-events-none absolute rounded bg-[#422006]/90 px-1 py-0.5 text-[9px] font-mono text-amber-200" style={{ left: ((frameOverlay?.left ?? overlay.left)+overlay.left)/2+'%', top: (overlay.top+overlay.height/2)+'%' }}>{geometryMargins.left} px</span>
              <span className="pointer-events-none absolute rounded bg-[#422006]/90 px-1 py-0.5 text-[9px] font-mono text-amber-200" style={{ left: ((frameOverlay?.left ?? overlay.left)+(frameOverlay?.width ?? overlay.width)+overlay.left+overlay.width)/2+'%', top: (overlay.top+overlay.height/2)+'%' }}>{geometryMargins.right} px</span>
            </>}
            {contourPolygon && contourPolygon.length > 2 && (
              <svg
                viewBox={
                  selectedWindow.previewBbox.x0 + ' ' +
                  selectedWindow.previewBbox.y0 + ' ' +
                  previewWidth + ' ' + previewHeight
                }
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                <polygon
                  points={contourPolygon.map((point) => point.x + ',' + point.y).join(' ')}
                  fill="rgba(34,197,94,0.08)"
                  stroke="#22C55E"
                  strokeWidth="2"
                />
              </svg>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-[#CBD5E1]">
            {showSelectionFrame && <span className="inline-flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm border-2 border-[#2563EB]" /> Область поиска (ограничение)</span>}
            {showMargins && <span className="inline-flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm border-2 border-dashed border-[#38BDF8]" /> Область чтения (текст OCR)</span>}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="text-[10px] text-[#94A3B8]">
              Тип окна
              <select
                value={selectedShape}
                onChange={(event) => {
                  const shape = event.target.value as FrameShape;
                  setSelectedShape(shape);
                  setTemplateLabel(FRAME_SHAPE_LABELS[shape]);
                }}
                className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[10px] text-white outline-none"
              >
                {WINDOW_TYPES.map((item) => (
                  <option key={item.id} value={item.shape}>{item.label}</option>
                ))}
                <option value="dark_box">Тёмная плашка рассказчика</option>
                <option value="angular_box">Угловая рамка</option>
                <option value="thought">Облачко мыслей</option>
                <option value="whisper">Шёпот / пунктир</option>
              </select>
            </label>
            <label className="text-[10px] text-[#94A3B8]">
              Название правила
              <input
                value={templateLabel}
                onChange={(event) => setTemplateLabel(event.target.value)}
                className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[10px] text-white outline-none focus:border-[#3B82F6]"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={isRecognizing}
            onClick={() => void recognizeSelectedWindow()}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-45"
          >
            <ScanText className="h-3.5 w-3.5" />
            {isRecognizing ? 'Распознавание…' : 'Распознать текст'}
          </button>
        </div>

        <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-white"><SlidersHorizontal className="h-3.5 w-3.5 text-[#60A5FA]" />Настройка выделения</div>
          <p className="mb-3 text-[9px] leading-relaxed text-[#94A3B8]">Отступы задают внутреннюю область чтения; max expansion задаёт жёсткую внешнюю границу, а соседние облачка удерживают промежуток.</p>
          <label className="block text-[10px] text-[#94A3B8]">Тип облачка / окна
            <select value={selectedShape} onChange={(event) => { const shape = event.target.value as FrameShape; setSelectedShape(shape); setTemplateLabel(FRAME_SHAPE_LABELS[shape]); }} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 text-[10px] text-white outline-none">
              {Object.entries(FRAME_SHAPE_LABELS).map(([shape,label]) => <option key={shape} value={shape}>{label}</option>)}
            </select>
          </label>
          <div className="mt-3 text-[10px] font-semibold text-[#CBD5E1]">Отступы от текста (px)</div>
          <div className="mt-2 grid grid-cols-2 gap-2">{([['top','Сверху'],['bottom','Снизу'],['left','Слева'],['right','Справа']] as [keyof FrameGeometryMarginsPx,string][]).map(([side,label]) => (
            <label key={side} className="text-[10px] text-[#94A3B8]">{label}
              <input type="number" min="-80" max="160" step="1" value={geometryMargins[side]} onChange={(event) => updateMargin(side,Math.max(-80,Math.min(160,Number(event.target.value)||0)))} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 font-mono-tabular text-xs text-white" />
            </label>
          ))}</div>
          <div className="mt-3 text-[10px] font-semibold text-[#CBD5E1]">Макс. расширение (px)</div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="text-[10px] text-[#94A3B8]">По ширине
              <input type="number" min="0" max="160" value={maxExpandPx.width} onChange={(event) => { setMaxExpandPx((v) => ({...v,width:Math.max(0,Math.min(160,Number(event.target.value)||0))})); setContourPolygon(undefined); }} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 font-mono-tabular text-xs text-white" />
            </label>
            <label className="text-[10px] text-[#94A3B8]">По высоте
              <input type="number" min="0" max="160" value={maxExpandPx.height} onChange={(event) => { setMaxExpandPx((v) => ({...v,height:Math.max(0,Math.min(160,Number(event.target.value)||0))})); setContourPolygon(undefined); }} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 font-mono-tabular text-xs text-white" />
            </label>
          </div>
          <label className="mt-3 block text-[10px] text-[#94A3B8]">Минимальный зазор до другого облачка (px)
            <input type="number" min="0" max="160" value={minNeighborGapPx} onChange={(event) => { setMinNeighborGapPx(Math.max(0,Math.min(160,Number(event.target.value)||0))); setContourPolygon(undefined); }} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-1.5 font-mono-tabular text-xs text-white" />
          </label>
          <div className="mt-3 space-y-2">
            <label className="flex items-center gap-2 text-[10px] text-[#CBD5E1]"><input type="checkbox" checked={showSelectionFrame} onChange={(event) => setShowSelectionFrame(event.target.checked)} className="accent-[#2563EB]" />Показывать рамку выделения</label>
            <label className="flex items-center gap-2 text-[10px] text-[#CBD5E1]"><input type="checkbox" checked={showMargins} onChange={(event) => setShowMargins(event.target.checked)} className="accent-[#2563EB]" />Показывать отступы</label>
          </div>
          <button type="button" disabled={isRecognizing} onClick={() => void recognizeSelectedWindow()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-45"><ScanText className="h-3.5 w-3.5" />{isRecognizing ? 'Распознавание…' : 'Распознать текст'}</button>
          <button type="button" onClick={() => { setGeometryMargins(DEFAULT_MARGINS); setMaxExpandPx(DEFAULT_MAX_EXPAND_PX); setMinNeighborGapPx(DEFAULT_MIN_NEIGHBOR_GAP_PX); setShowSelectionFrame(true); setShowMargins(true); setContourPolygon(undefined); }} className="mt-2 w-full rounded-md border border-[#334155] px-2 py-1.5 text-[10px] text-[#CBD5E1] hover:bg-[#1E293B]">Сбросить</button>
        </div>

        <div className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
          <div className="mb-2 text-xs font-semibold text-white">Распознанный текст</div>
          <textarea
            value={correctedText}
            onChange={(event) => setCorrectedText(event.target.value)}
            rows={5}
            placeholder="Здесь появится текст после распознавания…"
            className="w-full resize-y rounded-lg border border-[#334155] bg-[#161E2E] px-2.5 py-2 text-xs leading-relaxed text-white outline-none focus:border-[#3B82F6]"
          />
          <div className="mt-2 flex flex-col gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void saveWindowRule()}
              className="flex items-center justify-center gap-2 rounded-lg bg-[#15803D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              {isSaving ? 'Сохранение…' : 'Сохранить правило'}
            </button>
            <button
              type="button"
              onClick={transferTextCorrection}
              className="flex items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-[10px] font-semibold text-[#CBD5E1] hover:border-[#3B82F6] hover:text-white"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Перенести в обучение текста
            </button>
          </div>
          {recognitionStatus && (
            <p className="mt-2 text-[10px] leading-relaxed text-[#93C5FD]">{recognitionStatus}</p>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#080C12]">
      <div className="shrink-0 border-b border-[#243044] bg-[#0B101A] px-3 py-3 lg:px-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-white">Обучение распознаванию облачков</div>
            <div className="mt-0.5 text-[10px] text-[#94A3B8]">
              Настройка геометрии выделения и правил OCR для похожих окон.
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenClassicTraining}
            className="rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-[10px] font-semibold text-[#CBD5E1] hover:border-[#3B82F6] hover:text-white"
          >
            Открыть обычное обучение текста
          </button>
        </div>
        <div className="flex gap-1 overflow-x-auto pb-0.5">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={
                'flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[10px] font-semibold transition-colors ' +
                (section === item.id
                  ? 'bg-[#2563EB] text-white'
                  : 'border border-[#243044] bg-[#111722] text-[#94A3B8] hover:text-white')
              }
            >
              {item.icon}{item.label}
            </button>
          ))}
        </div>
      </div>

      {section === 'clouds' && (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3 lg:p-4">
          <div className="min-h-0 flex-[1.7] overflow-hidden">{renderRightEditor()}</div>
          <div className="min-h-[230px] flex-1 overflow-hidden border-t border-[#1E293B] pt-3">{renderCloudScanner()}</div>
        </div>
      )}

      {section === 'frames' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="mb-3 rounded-xl border border-[#243044] bg-[#111722] p-3">
            <h2 className="text-sm font-semibold text-white">Сохранённые правила рамок</h2>
            <p className="mt-1 text-[10px] text-[#94A3B8]">Правило сопоставляется по форме и визуальным признакам окна. Точное совпадение ширины и высоты не требуется.</p>
          </div>
          {learnedTemplates.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#334155] p-6 text-center text-xs text-[#94A3B8]">Пока нет пользовательских правил. Просканируйте мангу, настройте окно и нажмите «Сохранить изменения».</div>
          ) : (
            <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">
              {learnedTemplates.map((template) => (
                <div key={template.id} className="flex min-w-0 items-center gap-3 rounded-xl border border-[#243044] bg-[#111722] p-3">
                  {template.previewDataUrl ? (
                    <img src={template.previewDataUrl} alt="" className="h-16 w-20 shrink-0 rounded-md bg-[#080C12] object-contain" />
                  ) : <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-md bg-[#080C12]"><Square className="h-5 w-5 text-[#64748B]" /></div>}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-white">{template.label}</div>
                    <div className="mt-1 text-[9px] text-[#94A3B8]">{template.shape ? FRAME_SHAPE_LABELS[template.shape] : 'Тип не указан'}</div>
                    <div className="mt-1 font-mono-tabular text-[9px] text-[#60A5FA]">
                      {template.geometryMarginsPx
                        ? 'Л ' + template.geometryMarginsPx.left + ' · П ' + template.geometryMarginsPx.right + ' · В ' + template.geometryMarginsPx.top + ' · Н ' + template.geometryMarginsPx.bottom + ' px'
                        : 'Сторонние отступы не заданы'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('Удалить правило «' + template.label + '»?')) {
                        removeFrameTemplate(template.id);
                        setCorrectionsDb(loadCorrectionsDb());
                      }
                    }}
                    title="Удалить правило"
                    className="rounded-md p-2 text-[#64748B] hover:bg-[#7F1D1D]/20 hover:text-[#FCA5A5]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'ocr' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="max-w-3xl space-y-3">
            <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
              <h2 className="text-sm font-semibold text-white">Параметры OCR</h2>
              <p className="mt-1 text-[10px] text-[#94A3B8]">Эти значения используются и сканером окон, и обычным распознаванием страниц.</p>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-[10px] text-[#94A3B8]">
                  Режим поиска окон
                  <select
                    value={settings.ocrSelectionMode}
                    onChange={(event) => onUpdateSettings({ ...settings, ocrSelectionMode: event.target.value as AppSettings['ocrSelectionMode'] })}
                    className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white"
                  >
                    <option value="combined">Облачка и рамки</option>
                    <option value="bubbles">Только облачка</option>
                    <option value="rectangles">Только прямоугольные окна</option>
                  </select>
                </label>
                <label className="text-[10px] text-[#94A3B8]">
                  Точность обработки изображения
                  <select
                    value={settings.contrastMode}
                    onChange={(event) => onUpdateSettings({ ...settings, contrastMode: event.target.value as AppSettings['contrastMode'] })}
                    className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white"
                  >
                    <option value="normal">Обычная</option>
                    <option value="adaptive">Адаптивный контраст</option>
                    <option value="legacy178">Порог 178</option>
                  </select>
                </label>
              </div>
              <div className="mt-4 flex items-center gap-2 rounded-lg bg-[#0B0F17] p-3 text-[10px] leading-relaxed text-[#94A3B8]">
                <Gauge className="h-4 w-4 shrink-0 text-[#60A5FA]" />
                Правила геометрии применяются к окнам, которые совпали с сохранённым типом и визуальным шаблоном. Остальные области проходят прежние фильтры.
              </div>
            </div>
          </div>
        </div>
      )}

      {section === 'dictionaries' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="max-w-3xl rounded-xl border border-[#243044] bg-[#111722] p-4">
            <h2 className="text-sm font-semibold text-white">Словари и исправления OCR</h2>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-lg bg-[#0B0F17] p-3"><div className="text-[9px] text-[#94A3B8]">Правила исправления</div><div className="mt-1 font-mono-tabular text-xl font-bold text-white">{correctionsDb.textRules.length}</div></div>
              <div className="rounded-lg bg-[#0B0F17] p-3"><div className="text-[9px] text-[#94A3B8]">Выученные слова</div><div className="mt-1 font-mono-tabular text-xl font-bold text-white">{learnedWordsCount}</div></div>
              <div className="rounded-lg bg-[#0B0F17] p-3"><div className="text-[9px] text-[#94A3B8]">Пропущенные облака</div><div className="mt-1 font-mono-tabular text-xl font-bold text-white">{correctionsDb.missedBubbles.length}</div></div>
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-[#94A3B8]">Исправление текста из правой панели сканера добавляется в общие правила OCR. Для подробной ручной коррекции откройте существующий режим обучения.</p>
            <button type="button" onClick={onOpenClassicTraining} className="mt-3 rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-xs font-semibold text-white hover:border-[#3B82F6]">Перейти к словарям и обучению текста</button>
          </div>
        </div>
      )}

      {section === 'voice' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="max-w-3xl rounded-xl border border-[#243044] bg-[#111722] p-4">
            <h2 className="text-sm font-semibold text-white">Параметры озвучки</h2>
            <label className="mt-4 block text-[10px] text-[#CBD5E1]">
              Скорость речи: <span className="font-mono-tabular text-white">{settings.speechRate.toFixed(2)}×</span>
              <input type="range" min="0.75" max="1.4" step="0.05" value={settings.speechRate} onChange={(event) => onUpdateSettings({ ...settings, speechRate: Number(event.target.value) })} className="mt-2 w-full accent-[#3B82F6]" />
            </label>
            <label className="mt-4 block text-[10px] text-[#CBD5E1]">
              Предпочитаемый голос
              <select value={settings.voiceMode} onChange={(event) => onUpdateSettings({ ...settings, voiceMode: event.target.value as AppSettings['voiceMode'] })} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white">
                <option value="auto">Автоматически по персонажу</option>
                <option value="female">Женский</option>
                <option value="male">Мужской</option>
              </select>
            </label>
            <label className="mt-4 flex items-center gap-2 text-xs text-[#CBD5E1]">
              <input type="checkbox" checked={settings.expressiveMode} onChange={(event) => onUpdateSettings({ ...settings, expressiveMode: event.target.checked })} className="accent-[#2563EB]" />
              Выразительная озвучка
            </label>
            <div className="mt-4 flex items-center gap-2 rounded-lg bg-[#0B0F17] p-3 text-[10px] text-[#94A3B8]">
              <Mic className="h-4 w-4 text-[#60A5FA]" /> Используется установленный офлайн-движок озвучки. Эта вкладка меняет параметры существующей читалки.
            </div>
          </div>
        </div>
      )}

      {section === 'hotkeys' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="max-w-3xl rounded-xl border border-[#243044] bg-[#111722] p-4">
            <h2 className="text-sm font-semibold text-white">Горячие клавиши и управление</h2>
            <div className="mt-3 space-y-2 text-xs text-[#CBD5E1]">
              <div className="flex items-center justify-between rounded-lg bg-[#0B0F17] p-3"><span>Запуск выбранной реплики из очереди</span><kbd className="rounded border border-[#334155] px-2 py-1 text-[10px]">Enter / Space</kbd></div>
              <div className="flex items-center justify-between rounded-lg bg-[#0B0F17] p-3"><span>Изменение масштаба страницы</span><kbd className="rounded border border-[#334155] px-2 py-1 text-[10px]">Ctrl + колесо</kbd></div>
              <div className="rounded-lg border border-[#334155] bg-[#0B0F17] p-3 text-[10px] leading-relaxed text-[#94A3B8]">Это существующие действия интерфейса. Здесь они показаны как справка; текущие клавиши программы не переназначаются.</div>
            </div>
          </div>
        </div>
      )}

      {section === 'training' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4"><div className="max-w-4xl space-y-3">
          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">Офлайн-готовность программы</h2>
                <p className="mt-1 text-[10px] leading-relaxed text-[#94A3B8]">Показывает, какие локальные файлы уже лежат внутри приложения и работают без интернета.</p>
              </div>
              <button
                type="button"
                onClick={() => void refreshOfflineStatus()}
                className="rounded-lg border border-[#334155] bg-[#161E2E] px-2.5 py-1.5 text-[10px] font-medium text-[#CBD5E1] hover:text-white"
              >
                Обновить статус
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {offlineItems.length === 0 ? (
                <div className="text-[10px] text-[#64748B]">Проверка локальных файлов...</div>
              ) : (
                offlineItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-2 text-[10px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#E2E8F0]">{item.label}</div>
                      <div className="text-[9px] text-[#64748B]">{item.group}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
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

          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
            <h2 className="text-sm font-semibold text-white">Визуальная ONNX-модель (офлайн, без интернета)</h2>
            <p className="mt-1 text-[10px] leading-relaxed text-[#94A3B8]">
              Импортируйте обученный файл <span className="font-mono text-[#CBD5E1]">.onnx</span> с диска. Модель запускается локально через встроенный WASM (<span className="font-mono text-[#CBD5E1]">/ort/</span>), находит облачка, рассказчика, лица и отбрасывает игнорируемый фон.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="text-[10px] text-[#94A3B8]">
                Движок обнаружения в читалке
                <select
                  value={settings.detectionEngine}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      detectionEngine: e.target.value as AppSettings['detectionEngine'],
                    })
                  }
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white"
                >
                  <option value="classic_ocr">Классический OCR (Tesseract, запасной)</option>
                  <option value="onnx_segmentation">Офлайн ONNX-сегментация (единая модель)</option>
                </select>
              </label>
              <label className="text-[10px] text-[#94A3B8]">
                Размер входа при импорте .onnx
                <select
                  value={visualImportInputSize}
                  onChange={(e) => setVisualImportInputSize(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white"
                >
                  <option value={128}>128 px — самый быстрый</option>
                  <option value={192}>192 px</option>
                  <option value={256}>256 px — рекомендуемый</option>
                  <option value={320}>320 px</option>
                  <option value={384}>384 px</option>
                  <option value={512}>512 px — высокая детализация</option>
                </select>
              </label>
            </div>
            <label className="mt-2.5 flex items-center gap-2 text-[10px] text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={settings.showVisualModelOverlay}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, showVisualModelOverlay: e.target.checked })
                }
                className="accent-[#2563EB]"
              />
              Показывать найденные области (облачка, рассказчик, лица, игнорируемый фон) поверх страницы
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
                className="rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
              >
                Импортировать .onnx с диска
              </button>
              <button
                type="button"
                disabled={visualModelBusy || !visualModelStatus?.available}
                onClick={() => void handleTestVisualModelOnPage()}
                className="rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-xs font-semibold text-[#E2E8F0] disabled:opacity-40"
              >
                Проверить на текущей странице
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

            <div className="mt-3 rounded-lg bg-[#0B0F17] p-3 text-[10px] leading-relaxed text-[#94A3B8]">
              {visualModelStatus?.available ? (
                <>
                  <div className="text-[#6EE7B7]">
                    Модель готова ({visualModelStatus.source === 'bundled' ? 'встроенная' : 'импортирована с диска'}):{' '}
                    <span className="font-mono text-white">{visualModelStatus.originalName || visualModelStatus.filename}</span> · {visualModelStatus.sizeMb} МБ · вход {visualModelStatus.inputSize}×{visualModelStatus.inputSize}
                  </div>
                  {visualModelStatus.sha256 && (
                    <div className="mt-1 break-all font-mono text-[9px] text-[#64748B]">SHA-256: {visualModelStatus.sha256}</div>
                  )}
                </>
              ) : (
                <div>Локальный файл <span className="font-mono text-[#CBD5E1]">.onnx</span> ещё не загружен. Пока его нет, читалка безопасно использует запасной классический OCR.</div>
              )}
            </div>

            {visualModelMessage && <p className="mt-2 text-[10px] text-[#93C5FD]">{visualModelMessage}</p>}
            {visualTestResult?.ok && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {Object.entries(visualTestResult.counts).map(([kind, count]) => (
                  <span
                    key={kind}
                    className="rounded border border-[#243044] bg-[#0B0F17] px-2 py-0.5 text-[9.5px] text-[#E2E8F0]"
                  >
                    {VISUAL_SEG_META[kind as keyof typeof VISUAL_SEG_META]?.label || kind}: {count}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">Локальное обучение визуальной модели</h2>
                <p className="mt-1 text-[10px] leading-relaxed text-[#94A3B8]">Запуск обучения на подтверждённой разметке (<span className="font-mono text-[#CBD5E1]">split_group ≥ 3</span>). Не меняет текущий OCR или озвучку до явного импорта и переключения.</p>
              </div>
              <a
                href="/api/manga-ai/training/colab-notebook"
                download="MangaSegNet_Colab.ipynb"
                className="rounded-lg border border-[#3B82F6]/40 bg-[#1E3A8A]/25 px-2.5 py-1.5 text-[10px] font-semibold text-[#93C5FD] hover:bg-[#1E3A8A]/45"
              >
                Скачать блокнот Google Colab (.ipynb)
              </a>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {[
                { label: '1. Разметка ≥ 3 групп', done: Boolean(aiTrainingStatus?.dataset?.readyForTraining) },
                { label: '2. Обучен чекпоинт', done: Boolean(aiTrainingStatus?.segCheckpointExists || aiTrainingStatus?.segReport) },
                { label: '3. Экспорт и parity', done: aiTrainingStatus?.parityReport?.status === 'PARITY_PASSED' },
                { label: '4. Офлайн .onnx готов', done: Boolean(visualModelStatus?.available) },
              ].map((step) => (
                <div
                  key={step.label}
                  className={`rounded-lg border px-2 py-1.5 text-[9.5px] font-medium ${
                    step.done
                      ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#6EE7B7]'
                      : 'border-[#243044] bg-[#0B0F17] text-[#64748B]'
                  }`}
                >
                  {step.done ? '✓ ' : '○ '}{step.label}
                </div>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="text-[10px] text-[#94A3B8]">
                Режим обучения
                <select
                  value={aiTrainingMode}
                  onChange={(e) => setAiTrainingMode(e.target.value as 'segmentation' | 'shared')}
                  className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white"
                >
                  <option value="segmentation">Полностраничная сегментация (MangaSegNet-v1)</option>
                  <option value="shared">Классификатор вырезанных областей (shared v1)</option>
                </select>
              </label>
              <label className="flex items-end gap-2 pb-2 text-[10px] text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={aiTrainingAugment}
                  onChange={(e) => setAiTrainingAugment(e.target.checked)}
                  className="accent-[#2563EB]"
                />
                Аугментации (зеркало H/V, повороты, растяжение, масштаб, контраст)
              </label>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="text-[10px] text-[#94A3B8]">Эпохи<input type="number" min="1" max="100" value={aiTrainingEpochs} onChange={e => setAiTrainingEpochs(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white" /></label>
              <label className="text-[10px] text-[#94A3B8]">Размер пакета<select value={aiTrainingBatchSize} onChange={e => setAiTrainingBatchSize(Number(e.target.value))} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white"><option value={1}>1 — слабый ПК</option><option value={2}>2</option><option value={4}>4</option></select></label>
              <label className="text-[10px] text-[#94A3B8]">Размер изображения<select value={aiTrainingImageSize} onChange={e => setAiTrainingImageSize(Number(e.target.value))} className="mt-1 w-full rounded-md border border-[#334155] bg-[#161E2E] px-2 py-2 text-xs text-white"><option value={128}>128 — низкая нагрузка</option><option value={192}>192</option><option value={256}>256</option></select></label>
            </div>
            <input
              ref={packFileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void handleImportAnnotationPack(e)}
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select
                value={packImportMode}
                onChange={(e) => setPackImportMode(e.target.value as 'merge' | 'replace')}
                aria-label="Режим импорта пакета разметки"
                className="rounded-lg border border-[#334155] bg-[#161E2E] px-2 py-2 text-[10px] text-[#CBD5E1]"
              >
                <option value="merge">Объединить с текущим</option>
                <option value="replace">Заменить датасет</option>
              </select>
              <button
                type="button"
                disabled={packImportBusy || aiTrainingStatus?.running}
                onClick={() => packFileInputRef.current?.click()}
                className="rounded-lg border border-[#0F766E] bg-[#0F766E]/20 px-3 py-2 text-xs font-semibold text-[#99F6E4] hover:bg-[#0F766E]/35 disabled:opacity-40"
              >
                {packImportBusy ? 'Импорт...' : 'Импортировать пакет (.json)'}
              </button>
              <button
                type="button"
                disabled={
                  aiTrainingBusy ||
                  aiTrainingStatus?.running ||
                  !aiTrainingStatus?.manifestExists ||
                  aiTrainingStatus?.dataset?.readyForTraining === false
                }
                onClick={() => void startAiTraining()}
                className="rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
              >
                Начать обучение
              </button>
              <button type="button" disabled={!aiTrainingStatus?.running} onClick={() => void stopAiTraining()} className="rounded-lg border border-[#7F1D1D] bg-[#7F1D1D]/20 px-3 py-2 text-xs font-semibold text-[#FCA5A5] disabled:opacity-40">Остановить</button>
              <button
                type="button"
                disabled={exportOnnxBusy || aiTrainingStatus?.running || !aiTrainingStatus?.segCheckpointExists}
                onClick={() => void handleExportOnnx('segmentation')}
                className="rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-xs font-semibold text-[#E2E8F0] hover:border-[#3B82F6] disabled:opacity-40"
              >
                {exportOnnxBusy ? 'Экспорт ONNX...' : 'Экспортировать чекпоинт в .onnx'}
              </button>
              <span className="text-[10px] text-[#94A3B8]">
                {aiTrainingStatus?.running
                  ? 'Обучение выполняется'
                  : aiTrainingStatus?.segCheckpointExists || aiTrainingStatus?.checkpointExists
                    ? 'Контрольная точка существует'
                    : 'Ожидание данных'}
              </span>
            </div>
            {packImportMessage && <p className="mt-2 text-[10px] text-[#99F6E4]">{packImportMessage}</p>}
            {exportOnnxMessage && <p className="mt-2 text-[10px] text-[#6EE7B7]">{exportOnnxMessage}</p>}
            <div className="mt-3 rounded-lg bg-[#0B0F17] p-3 text-[10px] leading-relaxed text-[#94A3B8]">
              {aiTrainingStatus?.manifestExists && aiTrainingStatus?.dataset ? (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={aiTrainingStatus.dataset.readyForTraining ? 'font-semibold text-[#6EE7B7]' : 'font-semibold text-[#FCD34D]'}>
                      {aiTrainingStatus.dataset.readyForTraining
                        ? 'Датасет готов к обучению'
                        : 'Нужно больше независимых групп (split_group)'}
                    </span>
                    <span className="font-mono text-[9px] text-[#CBD5E1]">
                      Строк: {aiTrainingStatus.dataset.rowCount} · Подтверждено: {aiTrainingStatus.dataset.confirmedCount} · Страниц: {aiTrainingStatus.dataset.pagesCount} · Групп: {aiTrainingStatus.dataset.splitGroupCount}/{aiTrainingStatus.dataset.minimumSplitGroups ?? 3}
                    </span>
                  </div>
                  {Array.isArray(aiTrainingStatus.dataset.splitGroups) && aiTrainingStatus.dataset.splitGroups.length > 0 && (
                    <div className="break-all text-[9px] text-[#64748B]">
                      Группы: {aiTrainingStatus.dataset.splitGroups.join(', ')}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {Object.entries(VISUAL_SEG_META)
                      .filter(([key]) => key !== 'background')
                      .map(([key, meta]) => {
                        const count = Number(aiTrainingStatus.dataset.classCounts?.[key] || 0);
                        return (
                          <span
                            key={key}
                            className={`rounded border px-1.5 py-0.5 text-[9px] ${
                              count > 0
                                ? 'border-[#334155] bg-[#161E2E] text-[#E2E8F0]'
                                : 'border-[#1E293B] bg-transparent text-[#475569]'
                            }`}
                          >
                            {meta.label}: {count}
                          </span>
                        );
                      })}
                  </div>
                  {!aiTrainingStatus.dataset.readyForTraining && (
                    <div className="text-[9.5px] text-[#FCD34D]">
                      Для честного разделения train/val/test требуется подтверждённая разметка минимум из 3 разных манг/серий. Используйте режим «Объединить с текущим», чтобы загрузить пакеты по очереди.
                    </div>
                  )}
                </div>
              ) : (
                <div>Набор данных не импортирован. Разметьте страницы во вкладке «Облачка», нажмите «Экспорт набора разметки» и загрузите <span className="font-mono text-[#CBD5E1]">.json</span> кнопкой выше (несколько манг можно объединять по очереди).</div>
              )}
              {aiTrainingStatus?.segReport?.held_out_metrics && (
                <div className="mt-2 rounded border border-[#1E293B] bg-[#111722] p-2">
                  <div className="font-semibold text-[#93C5FD]">
                    Последний отчёт сегментации (held-out IoU):{' '}
                    <span className="font-mono text-white">
                      {Number(aiTrainingStatus.segReport.held_out_metrics.mean_foreground_iou || 0).toFixed(3)}
                    </span>
                    <span className="ml-2 font-normal text-[#94A3B8]">
                      val loss: {Number(aiTrainingStatus.segReport.best_validation_loss || 0).toFixed(4)} ·
                      test loss: {Number(aiTrainingStatus.segReport.held_out_test_loss || 0).toFixed(4)} ·
                      тайлов: {aiTrainingStatus.segReport.held_out_test_tiles ?? 0} ·
                      {aiTrainingStatus.segReport.augment ? ' с аугментациями' : ' без аугментаций'}
                    </span>
                  </div>
                  {aiTrainingStatus.segReport.held_out_metrics.per_class_iou && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {Object.entries(aiTrainingStatus.segReport.held_out_metrics.per_class_iou as Record<string, number>).map(
                        ([cls, val]) => (
                          <span key={cls} className="rounded bg-[#0B0F17] px-1.5 py-0.5 font-mono text-[9px] text-[#CBD5E1]">
                            {VISUAL_SEG_META[cls as keyof typeof VISUAL_SEG_META]?.label || cls}: {(Number(val) * 100).toFixed(1)}%
                          </span>
                        )
                      )}
                    </div>
                  )}
                </div>
              )}
              {aiTrainingStatus?.manifestPath && <div className="mt-1 break-all font-mono text-[#CBD5E1]">Данные: {aiTrainingStatus.manifestPath}</div>}
              {aiTrainingStatus?.segCheckpointPath && aiTrainingStatus?.segCheckpointExists && <div className="mt-1 break-all font-mono text-[#6EE7B7]">Сегментация готова: {aiTrainingStatus.segCheckpointPath}</div>}
              {aiTrainingStatus?.checkpointPath && aiTrainingStatus?.checkpointExists && <div className="mt-1 break-all font-mono text-[#CBD5E1]">Shared готов: {aiTrainingStatus.checkpointPath}</div>}
              {aiTrainingStatus?.parityReport?.status && (
                <div className="mt-1 font-mono text-[9px] text-[#93C5FD]">
                  ONNX parity: {aiTrainingStatus.parityReport.status}
                  {typeof aiTrainingStatus.parityReport.max_absolute_difference === 'number'
                    ? ` · max diff ${aiTrainingStatus.parityReport.max_absolute_difference.toExponential(2)}`
                    : ''}
                </div>
              )}
            </div>
            {aiTrainingMessage && <p className="mt-2 text-[10px] text-[#93C5FD]">{aiTrainingMessage}</p>}
            {aiTrainingStatus?.error && <p className="mt-2 text-[10px] text-[#FCA5A5]">{aiTrainingStatus.error}</p>}
          </div>
          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4"><div className="text-xs font-semibold text-white">Журнал обучения</div><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#080C12] p-3 font-mono text-[9px] leading-relaxed text-[#CBD5E1]">{aiTrainingStatus?.output || 'Здесь появятся этапы обучения, ошибки и итоговые метрики.'}</pre></div>
          <div className="rounded-xl border border-[#243044] bg-[#111722] p-4 text-[10px] leading-relaxed text-[#94A3B8]">Для слабого ПК начните с пакета 1 и размера 128. Нужны Python, PyTorch, NumPy и Pillow. PyTorch не включён в установщик, чтобы не увеличивать его размер и расход памяти. Готовый файл после экспорта (<span className="font-mono text-[#CBD5E1]">training/export_onnx_and_check_parity.py</span>) импортируйте в карточке выше.</div>
        </div></div>
      )}

      {section === 'extras' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="max-w-3xl rounded-xl border border-[#243044] bg-[#111722] p-4">
            <h2 className="text-sm font-semibold text-white">Дополнительные параметры читалки</h2>
            <div className="mt-4 space-y-3 text-xs text-[#CBD5E1]">
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.autoScrollEnabled} onChange={(event) => onUpdateSettings({ ...settings, autoScrollEnabled: event.target.checked })} className="accent-[#2563EB]" /> Автоматическая прокрутка во время чтения</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.showSubtitles} onChange={(event) => onUpdateSettings({ ...settings, showSubtitles: event.target.checked })} className="accent-[#2563EB]" /> Показывать субтитры</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.highlightCurrentLine} onChange={(event) => onUpdateSettings({ ...settings, highlightCurrentLine: event.target.checked })} className="accent-[#2563EB]" /> Подсвечивать текущую реплику на странице</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.autoSaveCapturedImages} onChange={(event) => onUpdateSettings({ ...settings, autoSaveCapturedImages: event.target.checked })} className="accent-[#2563EB]" /> Сохранять захваченные изображения автоматически</label>
            </div>
            <div className="mt-4 text-[10px] leading-relaxed text-[#94A3B8]">Подсветка текущей реплики отключается здесь. Когда она выключена, автопереход между репликами не окрашивает окно в синий цвет.</div>
          </div>
        </div>
      )}
    </div>
  );
};
