import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMangaAiArchive,
  validateMangaAiArchivePayload,
  verifyMangaAiArchive,
  mergeMangaAiConversation,
} from '../src/utils/mangaAiArchive';

const payload = () => ({
  format: 'manga-ai-memory',
  version: 2,
  memory: [{ id: 'm1', text: 'Проверенная заметка' }],
  conversation: [{ id: 'c1', role: 'user', text: 'Кто говорит?' }],
  structuredMemory: { characters: [], dialogues: [], confirmedExamples: [] },
  ocrCorrections: { textRules: [], missedBubbles: [], frameTemplates: [], ignoredRegions: [], pageSnapshots: {} },
  manualAnnotations: [{
    id: 'a1', seriesId: 's1', pageId: 'p1', kind: 'speech_bubble',
    polygon: [[0.1, 0.1], [0.8, 0.1], [0.8, 0.4]], text: 'Привет',
  }],
  actionLog: [],
  ocrUndoHistory: [],
  ocrRedoHistory: [],
  agentSettings: { temperature: 0.15, maxTokens: 300, maxToolCalls: 3, memoryItems: 12 },
});

test('v2 archive accepts new visual annotation kinds for training memory', async () => {
  const archive = await createMangaAiArchive({
    ...payload(),
    manualAnnotations: [
      { id: 'glyphs', seriesId: 's1', pageId: 'p1', kind: 'text_glyphs', polygon: [[0.1, 0.1], [0.8, 0.1], [0.8, 0.4]], text: 'Слово' },
      { id: 'ignore', seriesId: 's1', pageId: 'p1', kind: 'ignore_region', polygon: [[0.1, 0.5], [0.8, 0.5], [0.8, 0.8]], text: '' },
    ],
  });
  assert.equal(validateMangaAiArchivePayload(archive), true);
});

test('v2 archive checksum verifies and detects payload changes', async () => {
  const archive = await createMangaAiArchive(payload());
  assert.equal(validateMangaAiArchivePayload(archive), true);
  assert.equal(await verifyMangaAiArchive(archive), true);
  const altered = { ...archive, memory: [{ id: 'm1', text: 'Подмена' }] };
  assert.equal(await verifyMangaAiArchive(altered), false);
});

test('v2 archive rejects manual annotation coordinates outside normalized page bounds', async () => {
  const archive = await createMangaAiArchive({
    ...payload(),
    manualAnnotations: [{
      id: 'a1', seriesId: 's1', pageId: 'p1', kind: 'face',
      polygon: [[0, 0], [1.2, 0], [1, 1]], text: '',
    }],
  });
  assert.equal(validateMangaAiArchivePayload(archive), false);
});

test('v2 archive rejects unknown undo snapshot kinds', async () => {
  const archive = await createMangaAiArchive({
    ...payload(),
    actionLog: [{
      id: 'log1', timestamp: 1, actionType: 'memory_note_add',
      summary: 'test', status: 'confirmed', undoData: { kind: 'arbitrary_command', item: {} },
    }],
  });
  assert.equal(validateMangaAiArchivePayload(archive), false);
});

test('legacy v1 archive remains import-compatible without v2 checksum', async () => {
  const archive = { format: 'manga-ai-memory', version: 1, memory: [], conversation: [] };
  assert.equal(validateMangaAiArchivePayload(archive), true);
  assert.equal(await verifyMangaAiArchive(archive), true);
});


test('re-importing the same archive conversation is idempotent and preserves message IDs and timestamps', () => {
  const existing = [{ id: 'm1', role: 'user' as const, text: 'Кто говорит?', createdAt: 100 }];
  const imported = [
    { id: 'm1', role: 'user' as const, text: 'Кто говорит?', createdAt: 100 },
    { id: 'm2', role: 'assistant' as const, text: 'Это рассказчик.', createdAt: 110 },
  ];
  const once = mergeMangaAiConversation(existing, imported);
  const twice = mergeMangaAiConversation(once, imported);
  assert.equal(once.length, 2);
  assert.deepEqual(twice, once);
  assert.equal(twice[0].id, 'm1');
  assert.equal(twice[0].createdAt, 100);
});

test('legacy conversation entries without IDs deduplicate using stable content and timestamp', () => {
  const legacy = [{ role: 'user' as const, text: 'Продолжай', createdAt: 50 }];
  assert.equal(mergeMangaAiConversation(legacy, legacy).length, 1);
});
