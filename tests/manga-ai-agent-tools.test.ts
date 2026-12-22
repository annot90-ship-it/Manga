import test from 'node:test';
import assert from 'node:assert/strict';
import { executeMangaAiAgentTool, MANGA_AI_TOOL_NAMES } from '../src/utils/mangaAiAgentTools';

const context = {
  series: {
    id: 'series-1',
    title: 'Путь некроманта',
    direction: 'vertical',
    pageCount: 2,
    pages: [
      { id: 'p1', index: 0, title: 'Начало', caption: 'Первая встреча', bubbles: [{ speaker: 'Артём', text: 'Я вернулся домой' }] },
      { id: 'p2', index: 1, title: 'Сражение', caption: 'Лесная поляна', bubbles: [{ speaker: 'Система', text: 'Уровень повышен' }] },
    ],
  },
  currentPage: { id: 'p1', index: 0, title: 'Начало', caption: 'Первая встреча', bubbles: [] },
  readerSnapshot: {
    pageTitle: 'Начало',
    blocks: [{ id: 4, text: 'Я вернулся домой', frameKind: 'speech', confidence: 91, bbox: { x0: 1, y0: 2, x1: 3, y1: 4 } }],
  },
  settings: { ocrSelectionMode: 'combined' },
};

test('tool registry is explicit and includes only declared tools', () => {
  assert.ok(MANGA_AI_TOOL_NAMES.includes('search_ocr_text'));
  assert.ok(MANGA_AI_TOOL_NAMES.includes('get_visual_training_annotations'));
  assert.equal(MANGA_AI_TOOL_NAMES.includes('delete_all_data' as never), false);
});

test('visual annotation tool returns page-scoped labels including face and ignore classes', () => {
  const visualContext = { ...context, visualAnnotations: [
    { id: 'a1', seriesId: 'series-1', pageId: 'p1', kind: 'face', personId: 'c1' },
    { id: 'a2', seriesId: 'series-1', pageId: 'p1', kind: 'ignore_region' },
    { id: 'a3', seriesId: 'series-1', pageId: 'p2', kind: 'text_glyphs' },
  ] };
  const result = executeMangaAiAgentTool('get_visual_training_annotations', {}, visualContext, []);
  assert.equal((result.result as { count: number }).count, 2);
  assert.equal((result.result as { counts: Record<string, number> }).counts.face, 1);
  assert.equal((result.result as { annotations: Array<{ personId?: string }> }).annotations[0].personId, 'c1');
});

test('current page tool returns the actual supplied page', () => {
  const result = executeMangaAiAgentTool('get_current_page_context', {}, context, []);
  assert.deepEqual(result.result, context.currentPage);
});

test('page search returns grounded matching page and no unrelated page', () => {
  const result = executeMangaAiAgentTool('search_manga_pages', { query: 'уровень повышен' }, context, []);
  assert.equal((result.result as { matchCount: number }).matchCount, 1);
  assert.equal((result.result as { hits: Array<{ id: string }> }).hits[0].id, 'p2');
});

test('OCR search returns the real OCR block and its geometry', () => {
  const result = executeMangaAiAgentTool('search_ocr_text', { query: 'вернулся' }, context, []);
  const hit = (result.result as { hits: Array<{ id: number; confidence: number }> }).hits[0];
  assert.equal(hit.id, 4);
  assert.equal(hit.confidence, 91);
});

test('memory and correction writes are proposals, never silently executed', () => {
  const memory = executeMangaAiAgentTool('propose_memory_note', { text: 'Артём — главный герой' }, context, []);
  assert.equal(memory.pendingAction?.type, 'save_memory_note');
  const correction = executeMangaAiAgentTool('propose_text_correction', { from: 'уровен', to: 'уровень' }, context, []);
  assert.equal(correction.pendingAction?.type, 'save_text_correction');
});

test('unknown tool is rejected', () => {
  const result = executeMangaAiAgentTool('delete_all_data', {}, context, []);
  assert.deepEqual(result.result, { error: 'Инструмент не разрешён.' });
});


test('character memory tool exposes confirmed records and proposal waits for confirmation', () => {
  const structured = {
    characters: [{ id: 'c1', name: 'Артём', aliases: ['Герой'], description: 'Главный герой', confirmed: true }],
    dialogues: [{ id: 'd1', text: 'Я вернулся', pageTitle: 'Начало', speakerId: 'c1', confirmed: true }],
  };
  const read = executeMangaAiAgentTool('get_character_memory', {}, context, [], structured);
  assert.equal((read.result as { characters: Array<{ id: string }> }).characters[0].id, 'c1');
  const proposed = executeMangaAiAgentTool('propose_character', { name: 'Лия', description: 'Подтверждённая карточка' }, context, [], structured);
  assert.equal(proposed.pendingAction?.type, 'save_character');
});


test('dialogue proposal is tied to the current page and waits for confirmation', () => {
  const contextWithSnapshot = {
    ...context,
    readerSnapshot: { seriesId: 'series-1', pageId: 'p1', pageTitle: 'Начало', blocks: [] },
  };
  const result = executeMangaAiAgentTool('propose_dialogue', { text: 'Я вернулся', speakerId: 'c1' }, contextWithSnapshot, [], {
    characters: [{ id: 'c1', name: 'Артём', confirmed: true }],
  });
  assert.equal(result.pendingAction?.type, 'save_dialogue');
  assert.equal((result.pendingAction as { pageId: string }).pageId, 'p1');
});


test('character dialogue search filters by confirmed speaker ID', () => {
  const structured = {
    characters: [{ id: 'c1', name: 'Артём' }],
    dialogues: [
      { id: 'd1', text: 'Я вернулся домой', pageTitle: 'Начало', speakerId: 'c1', confirmed: true },
      { id: 'd2', text: 'Уровень повышен', pageTitle: 'Система', speakerId: null, confirmed: true },
    ],
  };
  const result = executeMangaAiAgentTool('search_character_dialogues', { characterId: 'c1' }, context, [], structured);
  assert.equal((result.result as { matchCount: number }).matchCount, 1);
  assert.equal((result.result as { dialogues: Array<{ id: string }> }).dialogues[0].id, 'd1');
});


test('unconfirmed character and dialogue data are not returned as trusted facts', () => {
  const structured = {
    characters: [{ id: 'c2', name: 'Не проверен', confirmed: false }],
    dialogues: [{ id: 'd2', text: 'Предположение', pageTitle: 'Черновик', speakerId: 'c2', confirmed: false }],
  };
  const read = executeMangaAiAgentTool('get_character_memory', {}, context, [], structured);
  assert.equal((read.result as { characters: unknown[] }).characters.length, 0);
  const search = executeMangaAiAgentTool('search_character_dialogues', { query: 'предположение' }, context, [], structured);
  assert.equal((search.result as { matchCount: number }).matchCount, 0);
});


test('agent can inspect OCR correction rules and confirmed training metadata', () => {
  const corrections = {
    textRules: [{ from: 'уровен', to: 'уровень' }],
    missedBubbles: [{ id: 'm1', text: 'Пропущенная реплика' }],
    ignoredRegions: [{ id: 'i1' }],
    frameTemplates: [{ id: 'f1', label: 'Обычное облачко', role: 'auto_character', shape: 'oval' }],
  };
  const examples = {
    characters: [], dialogues: [],
    confirmedExamples: [{ id: 'e1', sampleId: 'sample-1', pageId: 'p1', status: 'confirmed', createdAt: 1 }],
  };
  const rules = executeMangaAiAgentTool('get_ocr_corrections', {}, context, [], examples, corrections);
  assert.equal((rules.result as { textRules: unknown[] }).textRules.length, 1);
  assert.equal((rules.result as { missedBubbles: unknown[] }).missedBubbles.length, 1);
  assert.equal((rules.result as { ignoredRegionsCount: number }).ignoredRegionsCount, 1);
  const training = executeMangaAiAgentTool('get_training_examples', {}, context, [], examples);
  assert.equal((training.result as { confirmedExamples: unknown[] }).confirmedExamples.length, 1);
});


test('missed bubble proposals require current page and user confirmation', () => {
  const result = executeMangaAiAgentTool('propose_missed_bubble', { text: 'Пропущенная строка', gender: 'female' }, context, []);
  assert.equal(result.pendingAction?.type, 'save_missed_bubble');
  assert.equal((result.pendingAction as { pageKey: string }).pageKey, 'series-1:p1');
  const noPage = executeMangaAiAgentTool('propose_missed_bubble', { text: 'Нет страницы' }, { series: context.series }, []);
  assert.deepEqual(noPage.result, { error: 'Для записи пропущенной реплики нужны текст и выбранная страница.' });
});


test('current-page OCR execution is proposed and never starts without confirmation', () => {
  const result = executeMangaAiAgentTool('propose_run_ocr', {}, context, []);
  assert.equal(result.pendingAction?.type, 'run_ocr_page');
  assert.equal((result.pendingAction as { pageId: string }).pageId, 'p1');
});


test('agent settings changes are proposals and are clamped to safe ranges', () => {
  const result = executeMangaAiAgentTool('propose_agent_settings', {
    temperature: 4, maxTokens: 900, maxToolCalls: 99, memoryItems: 50,
  }, { settings: {} }, []);
  assert.deepEqual((result.pendingAction as unknown as { settings: unknown }).settings, {
    temperature: 0.8, maxTokens: 400, maxToolCalls: 5, memoryItems: 20,
  });
});


test('page navigation proposal is restricted to pages in the current series', () => {
  const result = executeMangaAiAgentTool('propose_navigate_page', { pageId: 'p2' }, context, []);
  assert.equal(result.pendingAction?.type, 'navigate_to_page');
  assert.equal((result.pendingAction as { pageIndex: number }).pageIndex, 1);
  const missing = executeMangaAiAgentTool('propose_navigate_page', { pageId: 'not-found' }, context, []);
  assert.deepEqual(missing.result, { error: 'Указанная страница не найдена в текущей манге.' });
});
