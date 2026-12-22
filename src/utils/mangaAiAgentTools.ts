export interface MangaAiAgentPage {
  id?: string;
  index?: number;
  title?: string;
  caption?: string;
  bubbles?: Array<{ speaker?: string; text?: string }>;
}
export interface MangaAiAgentContext {
  series?: { id?: string; title?: string; direction?: string; pageCount?: number; pages?: MangaAiAgentPage[] } | null;
  currentPage?: { id?: string; index?: number; title?: string; caption?: string; bubbles?: Array<{ speaker?: string; text?: string }> } | null;
  readerSnapshot?: {
    seriesId?: string;
    seriesTitle?: string;
    pageId?: string;
    pageTitle?: string;
    blocks?: Array<{ id?: number; text?: string; frameKind?: string; confidence?: number; bbox?: { x0: number; y0: number; x1: number; y1: number } }>;
  } | null;
  settings?: Record<string, unknown>;
  visualAnnotations?: Array<{ id: string; seriesId: string; pageId: string; pageTitle?: string; kind: string; text?: string; speakerId?: string; speakerKind?: string; personId?: string }>;
}
export type MangaAiPendingAction =
  | { type: 'save_memory_note'; text: string }
  | { type: 'save_character'; name: string; description: string }
  | { type: 'save_text_correction'; from: string; to: string }
  | { type: 'save_dialogue'; text: string; speakerId: string | null; seriesId: string; pageId: string; pageTitle: string }
  | { type: 'save_missed_bubble'; text: string; gender: 'female' | 'male' | 'neutral'; pageKey: string; pageTitle: string }
  | { type: 'run_ocr_page'; seriesId: string; pageId: string; pageTitle: string }
  | { type: 'update_agent_settings'; settings: { temperature: number; maxTokens: number; maxToolCalls: number; memoryItems: number } }
  | { type: 'navigate_to_page'; seriesId: string; pageIndex: number; pageId: string; pageTitle: string };

export const MANGA_AI_TOOL_NAMES = [
  'get_current_page_context',
  'get_current_settings',
  'get_ocr_corrections',
  'get_training_examples',
  'get_visual_training_annotations',
  'get_manga_overview',
  'search_manga_pages',
  'search_ocr_text',
  'get_user_memory',
  'get_character_memory',
  'search_character_dialogues',
  'propose_character',
  'propose_dialogue',
  'propose_missed_bubble',
  'propose_run_ocr',
  'propose_agent_settings',
  'propose_navigate_page',
  'propose_memory_note',
  'propose_text_correction',
] as const;

export function executeMangaAiAgentTool(
  name: string,
  args: Record<string, unknown>,
  context: MangaAiAgentContext,
  memory: string[],
  structuredMemory?: { characters?: Array<{ id: string; name: string; aliases?: string[]; description?: string; confirmed?: boolean }>; dialogues?: Array<{ id: string; text: string; pageTitle?: string; speakerId?: string | null; confirmed?: boolean }>; confirmedExamples?: Array<{ id: string; sampleId: string; pageId: string; status: string; createdAt: number }> },
  ocrCorrections?: { textRules?: unknown[]; frameTemplates?: unknown[]; missedBubbles?: unknown[]; ignoredRegions?: unknown[] },
): { result: unknown; pendingAction?: MangaAiPendingAction } {
  const series = context.series || null;
  const pages = Array.isArray(series?.pages) ? series.pages.slice(0, 300) : [];
  const currentPage = context.currentPage || null;
  const settings = context.settings || {};
  if (name === 'get_current_page_context') {
    return { result: currentPage || { available: false, message: 'Страница не выбрана.' } };
  }
  if (name === 'get_current_settings') return { result: settings };
  if (name === 'get_ocr_corrections') return { result: {
    textRules: (ocrCorrections?.textRules || []).slice(-50),
    frameTemplates: (ocrCorrections?.frameTemplates || []).slice(-50),
    missedBubbles: (ocrCorrections?.missedBubbles || []).slice(-50),
    ignoredRegionsCount: (ocrCorrections?.ignoredRegions || []).length,
  } };
  if (name === 'get_visual_training_annotations') {
    const annotations = (context.visualAnnotations || []).filter((item) => !currentPage?.id || item.pageId === currentPage.id).slice(-100);
    const counts = annotations.reduce<Record<string, number>>((result, item) => { result[item.kind] = (result[item.kind] || 0) + 1; return result; }, {});
    return { result: { pageTitle: currentPage?.title || null, count: annotations.length, counts, annotations, note: 'Это пользовательская подтверждённая разметка, а не результат работы обученной visual model.' } };
  }
  if (name === 'get_training_examples') return { result: {
    note: 'Это только метаданные подтверждённых примеров; файлы изображений и обучающие веса здесь не представлены.',
    confirmedExamples: (structuredMemory?.confirmedExamples || []).filter((item) => item.status === 'confirmed').slice(-100),
  } };
  if (name === 'get_manga_overview') {
    return {
      result: {
        seriesTitle: series?.title || 'Манга не выбрана',
        direction: series?.direction || null,
        pageCount: series?.pageCount ?? pages.length,
        currentPageIndex: currentPage?.index ?? null,
        pages: pages.slice(0, 60).map((page) => ({ index: page.index, id: page.id, title: page.title })),
      },
    };
  }
  if (name === 'search_manga_pages') {
    const query = typeof args.query === 'string' ? args.query.trim().toLocaleLowerCase('ru').slice(0, 120) : '';
    if (!query) return { result: { error: 'Для поиска требуется непустой query.' } };
    const hits = pages.flatMap((page) => {
      const text = [page.title, page.caption, ...(Array.isArray(page.bubbles) ? page.bubbles.map((bubble) => bubble.text) : [])]
        .filter((value): value is string => typeof value === 'string').join(' ').toLocaleLowerCase('ru');
      const at = text.indexOf(query);
      return at >= 0 ? [{ index: page.index, id: page.id, title: page.title, excerpt: text.slice(Math.max(0, at - 90), Math.min(text.length, at + query.length + 130)) }] : [];
    }).slice(0, 10);
    return { result: { query, matchCount: hits.length, hits } };
  }
  if (name === 'search_ocr_text') {
    const query = typeof args.query === 'string' ? args.query.trim().toLocaleLowerCase('ru').slice(0, 120) : '';
    if (!query) return { result: { error: 'Для поиска требуется непустой query.' } };
    const blocks = Array.isArray(context.readerSnapshot?.blocks) ? context.readerSnapshot.blocks : [];
    const hits = blocks.filter((block) => typeof block.text === 'string' && block.text.toLocaleLowerCase('ru').includes(query))
      .slice(0, 20).map((block) => ({ id: block.id, text: block.text, frameKind: block.frameKind, confidence: block.confidence, bbox: block.bbox }));
    return { result: { pageTitle: context.readerSnapshot?.pageTitle || null, query, matchCount: hits.length, hits } };
  }
  if (name === 'get_user_memory') return { result: memory.slice(-20) };
  if (name === 'search_character_dialogues') {
    const query = typeof args.query === 'string' ? args.query.trim().toLocaleLowerCase('ru').slice(0, 120) : '';
    const characterId = typeof args.characterId === 'string' ? args.characterId : '';
    if (!query && !characterId) return { result: { error: 'Укажите текст поиска или ID персонажа.' } };
    const dialogues = (structuredMemory?.dialogues || []).filter((item) => item.confirmed === true &&
      (!query || item.text.toLocaleLowerCase('ru').includes(query)) &&
      (!characterId || item.speakerId === characterId)
    ).slice(-30);
    return { result: { matchCount: dialogues.length, dialogues } };
  }
  if (name === 'get_character_memory') {
    return { result: {
      characters: (structuredMemory?.characters || []).filter((item) => item.confirmed === true).slice(-100),
      dialogues: (structuredMemory?.dialogues || []).filter((item) => item.confirmed === true).slice(-100),
      needsReviewCount: (structuredMemory?.characters || []).filter((item) => item.confirmed !== true).length + (structuredMemory?.dialogues || []).filter((item) => item.confirmed !== true).length,
    } };
  }
  if (name === 'propose_navigate_page') {
    const pageId = typeof args.pageId === 'string' ? args.pageId : '';
    const page = (series?.pages || []).find((item) => item.id === pageId);
    if (!series?.id || !page || typeof page.index !== 'number') {
      return { result: { error: 'Указанная страница не найдена в текущей манге.' } };
    }
    const action: MangaAiPendingAction = {
      type: 'navigate_to_page', seriesId: series.id, pageIndex: page.index,
      pageId, pageTitle: page.title || '',
    };
    return { result: { requiresUserConfirmation: true, proposedAction: 'navigate_to_page', pageIndex: page.index, pageTitle: page.title }, pendingAction: action };
  }
  if (name === 'propose_agent_settings') {
    const current = context.settings || {};
    const getNumber = (key: string, argKey: string, min: number, max: number, fallback: number) => {
      const proposed = args[argKey];
      const existing = current[key];
      const value = typeof proposed === 'number' ? proposed : typeof existing === 'number' ? existing : fallback;
      return Math.round(Math.max(min, Math.min(max, value)) * (argKey === 'temperature' ? 100 : 1)) / (argKey === 'temperature' ? 100 : 1);
    };
    const settings = {
      temperature: getNumber('agentTemperature', 'temperature', 0.05, 0.8, 0.15),
      maxTokens: getNumber('agentMaxTokens', 'maxTokens', 120, 400, 300),
      maxToolCalls: getNumber('agentMaxToolCalls', 'maxToolCalls', 1, 5, 3),
      memoryItems: getNumber('agentMemoryItems', 'memoryItems', 4, 20, 12),
    };
    const action: MangaAiPendingAction = { type: 'update_agent_settings', settings };
    return { result: { requiresUserConfirmation: true, proposedAction: 'update_agent_settings', settings }, pendingAction: action };
  }
  if (name === 'propose_run_ocr') {
    const pageId = context.currentPage?.id || context.readerSnapshot?.pageId || '';
    const seriesId = context.series?.id || '';
    if (!pageId || !seriesId) return { result: { error: 'Не выбрана текущая страница манги.' } };
    const action: MangaAiPendingAction = {
      type: 'run_ocr_page', seriesId, pageId,
      pageTitle: context.currentPage?.title || context.readerSnapshot?.pageTitle || '',
    };
    return { result: { requiresUserConfirmation: true, proposedAction: 'run_ocr_page', pageTitle: action.pageTitle, warning: 'Текущие OCR-блоки страницы будут заменены результатом нового сканирования.' }, pendingAction: action };
  }
  if (name === 'propose_missed_bubble') {
    const text = typeof args.text === 'string' ? args.text.trim().slice(0, 1000) : '';
    const pageId = context.readerSnapshot?.pageId || context.currentPage?.id || '';
    if (!text || !pageId) return { result: { error: 'Для записи пропущенной реплики нужны текст и выбранная страница.' } };
    const gender = args.gender === 'female' || args.gender === 'male' ? args.gender : 'neutral';
    const action: MangaAiPendingAction = {
      type: 'save_missed_bubble', text, gender,
      pageKey: (context.series?.id || '') + ':' + pageId,
      pageTitle: context.readerSnapshot?.pageTitle || context.currentPage?.title || '',
    };
    return { result: { requiresUserConfirmation: true, proposedAction: 'save_missed_bubble', text, pageTitle: action.pageTitle }, pendingAction: action };
  }
  if (name === 'propose_dialogue') {
    const text = typeof args.text === 'string' ? args.text.trim().slice(0, 4000) : '';
    const snapshot = context.readerSnapshot;
    if (!text || !snapshot?.pageId) return { result: { error: 'Для сохранения реплики нужны текст и текущая страница.' } };
    const speakerId = typeof args.speakerId === 'string' ? args.speakerId : null;
    const speakerExists = speakerId && (structuredMemory?.characters || []).some((character) => character.id === speakerId && character.confirmed === true);
    if (speakerId && !speakerExists) return { result: { error: 'Указанный ID персонажа отсутствует в памяти.' } };
    const action: MangaAiPendingAction = {
      type: 'save_dialogue', text, speakerId,
      seriesId: snapshot.seriesId || context.series?.id || '',
      pageId: snapshot.pageId,
      pageTitle: snapshot.pageTitle || context.currentPage?.title || '',
    };
    return { result: { requiresUserConfirmation: true, proposedAction: 'save_dialogue', text, speakerId, pageTitle: action.pageTitle }, pendingAction: action };
  }
  if (name === 'propose_character') {
    const nameValue = typeof args.name === 'string' ? args.name.trim().slice(0, 160) : '';
    const description = typeof args.description === 'string' ? args.description.trim().slice(0, 1000) : '';
    if (!nameValue) return { result: { error: 'Для карточки персонажа требуется имя.' } };
    return {
      result: { requiresUserConfirmation: true, proposedAction: 'save_character', name: nameValue, description },
      pendingAction: { type: 'save_character', name: nameValue, description },
    };
  }
  if (name === 'propose_memory_note') {
    const text = typeof args.text === 'string' ? args.text.trim().slice(0, 1000) : '';
    if (!text) return { result: { error: 'Текст записи памяти пуст.' } };
    return { result: { requiresUserConfirmation: true, proposedAction: 'save_memory_note', text }, pendingAction: { type: 'save_memory_note', text } };
  }
  if (name === 'propose_text_correction') {
    const from = typeof args.from === 'string' ? args.from.trim().slice(0, 300) : '';
    const to = typeof args.to === 'string' ? args.to.trim().slice(0, 300) : '';
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) {
      return { result: { error: 'Нужны разные непустые исходный и исправленный тексты.' } };
    }
    return { result: { requiresUserConfirmation: true, proposedAction: 'save_text_correction', from, to }, pendingAction: { type: 'save_text_correction', from, to } };
  }
  return { result: { error: 'Инструмент не разрешён.' } };
}
