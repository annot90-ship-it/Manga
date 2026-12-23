import {
  flushMangaAiUnifiedStore,
  readAllMangaAiData,
  writeMangaAiDataBatch,
  type MangaAiUnifiedStore,
} from './mangaAiUnifiedStore';

export interface MangaAiPackImage {
  id: string;
  file_name: string;
  width: number;
  height: number;
  split_group: string;
  data_url: string;
}
export interface MangaAiPackAnnotation {
  id: string;
  image_id: string;
  kind: string;
  polygon: number[][];
  text: string;
  confirmed_by_user: boolean;
  [key: string]: unknown;
}
export interface MangaAiAnnotationPack {
  format: 'manga-ai-annotation-pack';
  version: 2;
  exportedAt: string;
  images: MangaAiPackImage[];
  annotations: MangaAiPackAnnotation[];
  sharedData: MangaAiUnifiedStore;
}

export function createMangaAiAnnotationPack(
  images: MangaAiPackImage[],
  annotations: MangaAiPackAnnotation[],
): MangaAiAnnotationPack {
  return {
    format: 'manga-ai-annotation-pack',
    version: 2,
    exportedAt: new Date().toISOString(),
    images,
    annotations,
    sharedData: readAllMangaAiData(),
  };
}

export function downloadMangaAiSharedDataPack(): void {
  downloadMangaAiAnnotationPack([], []);
}

export function downloadMangaAiAnnotationPack(
  images: MangaAiPackImage[],
  annotations: MangaAiPackAnnotation[],
): void {
  const pack = createMangaAiAnnotationPack(images, annotations);
  const blob = new Blob([JSON.stringify(pack)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Manga-AI-annotations.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function legacyDataFromPack(pack: Record<string, unknown>): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (pack.agentMemory && typeof pack.agentMemory === 'object') data['manga-ai-structured-memory-v1'] = pack.agentMemory;
  if (pack.structuredMemory && typeof pack.structuredMemory === 'object') data['manga-ai-structured-memory-v1'] = pack.structuredMemory;
  if (pack.ocrCorrections && typeof pack.ocrCorrections === 'object') data['mangareader_ocr_corrections_v1'] = pack.ocrCorrections;
  if (Array.isArray(pack.manualAnnotations)) data['manga-ai-manual-annotations-v1'] = pack.manualAnnotations;
  const agent = pack.agent && typeof pack.agent === 'object' ? pack.agent as Record<string, unknown> : {};
  const mappings: Array<[string, unknown]> = [
    ['manga-ai-memory-v1', agent.memory ?? pack.memory],
    ['manga-ai-chat-v1', agent.conversation ?? pack.conversation],
    ['manga-ai-agent-settings-v1', agent.agentSettings ?? pack.agentSettings],
    ['manga-ai-action-log-v1', agent.actionLog ?? pack.actionLog],
    ['manga-ai-ocr-undo-v1', agent.ocrUndoHistory ?? pack.ocrUndoHistory],
    ['manga-ai-ocr-redo-v1', agent.ocrRedoHistory ?? pack.ocrRedoHistory],
    ['manga-ai-auto-speak-v1', agent.autoSpeak ?? pack.autoSpeak],
  ];
  for (const [key, value] of mappings) if (value !== undefined) data[key] = value;
  return data;
}

export interface MangaAiPackImportResult {
  mode: 'merge' | 'replace';
  training: {
    mode?: string;
    addedRows?: number;
    totalRows?: number;
    importer?: { rows?: number; confirmed?: number };
    dataset?: { splitGroupCount?: number; minimumSplitGroups?: number; readyForTraining?: boolean };
  } | null;
  sharedDataKeys: number;
  imageCount: number;
  annotationCount: number;
}

export async function importMangaAiAnnotationPack(
  file: File,
  mode: 'merge' | 'replace' = 'merge',
): Promise<MangaAiPackImportResult> {
  if (file.size > 150 * 1024 * 1024) throw new Error('Общий пакет больше допустимых 150 МБ.');
  const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
  if (parsed.format !== 'manga-ai-annotation-pack' ||
      !Array.isArray(parsed.images) || !Array.isArray(parsed.annotations)) {
    throw new Error('Файл не является общим пакетом Manga-AI-annotations.json.');
  }
  const images = parsed.images as unknown[];
  const annotations = parsed.annotations as unknown[];
  if (Boolean(images.length) !== Boolean(annotations.length)) {
    throw new Error('Обучающий пакет должен содержать одновременно исходные изображения и аннотации.');
  }

  const shared = parsed.sharedData && typeof parsed.sharedData === 'object'
    ? parsed.sharedData as Partial<MangaAiUnifiedStore>
    : null;
  const incomingData = shared?.data && typeof shared.data === 'object' && !Array.isArray(shared.data)
    ? shared.data
    : legacyDataFromPack(parsed);
  if (Object.prototype.hasOwnProperty.call(incomingData, 'manga-ai-custom-dictionary-v1')) {
    incomingData['manga-ai-custom-dictionary-migrated-v1'] = true;
  } else if (mode === 'replace') {
    incomingData['manga-ai-custom-dictionary-v1'] = '';
    incomingData['manga-ai-custom-dictionary-migrated-v1'] = true;
  }
  const previous = readAllMangaAiData();
  if (!writeMangaAiDataBatch(incomingData, mode) || !(await flushMangaAiUnifiedStore())) {
    writeMangaAiDataBatch(previous.data, 'replace');
    await flushMangaAiUnifiedStore();
    throw new Error('Не удалось надёжно сохранить общий набор Manga AI. Старые данные оставлены без изменений.');
  }

  let training: MangaAiPackImportResult['training'] = null;
  if (images.length && annotations.length) {
    try {
      const response = await fetch('/api/manga-ai/training/import-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Import-Mode': mode },
        body: await file.arrayBuffer(),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Не удалось импортировать обучающую проекцию.');
      training = result;
    } catch (error) {
      if (!writeMangaAiDataBatch(previous.data, 'replace') || !(await flushMangaAiUnifiedStore())) {
        throw new Error('Обучающий импорт завершился ошибкой, а восстановить прежний общий набор не удалось. Сохраните резервную копию и не продолжайте импорт.');
      }
      throw error;
    }
  }

  return {
    mode,
    training,
    sharedDataKeys: Object.keys(incomingData).length,
    imageCount: images.length,
    annotationCount: annotations.length,
  };
}
