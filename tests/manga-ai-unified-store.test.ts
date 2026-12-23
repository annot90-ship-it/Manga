import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MANGA_AI_UNIFIED_STORE_KEY,
  readAllMangaAiData,
  readMangaAiData,
  writeMangaAiData,
  writeMangaAiDataBatch,
} from '../src/utils/mangaAiUnifiedStore';
import { createMangaAiAnnotationPack, importMangaAiAnnotationPack } from '../src/utils/mangaAiAnnotationPack';

function installStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: storage } });
  return values;
}

test('migrates all legacy Manga AI datasets into one canonical document without losing records', () => {
  const legacyAnnotations = JSON.stringify([{ id: 'ann-1', text: 'Реплика' }]);
  const legacyCorrections = JSON.stringify({ version: 2, textRules: [{ id: 'rule-1', from: 'тест', to: 'текст' }] });
  const legacyMemory = JSON.stringify({ version: 1, characters: [{ id: 'char-1', name: 'Герой' }], dialogues: [], confirmedExamples: [] });
  const values = installStorage({
    'manga-ai-manual-annotations-v1': legacyAnnotations,
    'mangareader_ocr_corrections_v1': legacyCorrections,
    'manga-ai-structured-memory-v1': legacyMemory,
    'manga-ai-chat-v1': JSON.stringify([{ id: 'chat-1', role: 'user', text: 'Привет' }]),
    'manga-ai-memory-v1': JSON.stringify([{ id: 'memory-1', text: 'Правило' }]),
    'manga-ai-agent-settings-v1': JSON.stringify({ temperature: 0.2 }),
    'manga-ai-auto-speak-v1': 'false',
    'manga-ai-action-log-v1': JSON.stringify([{ id: 'action-1' }]),
    'manga-ai-ocr-undo-v1': JSON.stringify([{ seriesId: 's1', pageId: 'p1' }]),
    'manga-ai-ocr-redo-v1': JSON.stringify([{ seriesId: 's1', pageId: 'p2' }]),
  });

  assert.equal(readMangaAiData<Array<{ id: string }>>('manga-ai-manual-annotations-v1', []).length, 1);
  const all = readAllMangaAiData();
  assert.equal((all.data['mangareader_ocr_corrections_v1'] as { textRules: unknown[] }).textRules.length, 1);
  assert.equal((all.data['manga-ai-structured-memory-v1'] as { characters: unknown[] }).characters.length, 1);
  assert.equal((all.data['manga-ai-chat-v1'] as unknown[]).length, 1);
  assert.ok(values.has(MANGA_AI_UNIFIED_STORE_KEY));
  assert.equal(values.has('manga-ai-manual-annotations-v1'), false);
  assert.equal(values.has('mangareader_ocr_corrections_v1'), false);
  assert.equal(values.has('manga-ai-structured-memory-v1'), false);
  assert.equal(values.has('manga-ai-chat-v1'), false);
  for (const key of ['manga-ai-memory-v1', 'manga-ai-agent-settings-v1', 'manga-ai-auto-speak-v1', 'manga-ai-action-log-v1', 'manga-ai-ocr-undo-v1', 'manga-ai-ocr-redo-v1']) {
    assert.equal(values.has(key), false);
    assert.ok(Object.prototype.hasOwnProperty.call(readAllMangaAiData().data, key));
  }
});

test('all components read and write through the same canonical data document', () => {
  const values = installStorage();
  assert.equal(writeMangaAiData('manga-ai-memory-v1', [{ id: 'memory-1', text: 'Правило' }]), true);
  assert.deepEqual(readMangaAiData('manga-ai-memory-v1', []), [{ id: 'memory-1', text: 'Правило' }]);
  assert.deepEqual(readAllMangaAiData().data['manga-ai-memory-v1'], [{ id: 'memory-1', text: 'Правило' }]);
  assert.equal([...values.keys()].filter((key) => key.startsWith('manga-ai-') || key.startsWith('mangareader_')).length, 1);
});

test('repeated reads do not duplicate or overwrite migrated data', () => {
  installStorage({ 'manga-ai-action-log-v1': JSON.stringify([{ id: 'action-1' }]) });
  assert.equal(readMangaAiData<Array<{ id: string }>>('manga-ai-action-log-v1', []).length, 1);
  assert.equal(readMangaAiData<Array<{ id: string }>>('manga-ai-action-log-v1', []).length, 1);
  assert.equal(readAllMangaAiData().data['manga-ai-action-log-v1'] instanceof Array, true);
});

test('batch import commits all component data in one canonical write', () => {
  const values = installStorage();
  assert.equal(writeMangaAiDataBatch({
    'manga-ai-manual-annotations-v1': [{ id: 'ann-1', text: 'Первая' }],
    'manga-ai-structured-memory-v1': { characters: [{ id: 'char-1', name: 'Герой' }] },
    'mangareader_ocr_corrections_v1': { textRules: [{ id: 'rule-1', from: 'а', to: 'я' }] },
  }, 'replace'), true);
  const storedKeys = [...values.keys()];
  assert.deepEqual(storedKeys, [MANGA_AI_UNIFIED_STORE_KEY]);
  const data = readAllMangaAiData().data;
  assert.equal((data['manga-ai-manual-annotations-v1'] as unknown[]).length, 1);
  assert.equal(((data['manga-ai-structured-memory-v1'] as { characters: unknown[] }).characters).length, 1);
  assert.equal(((data['mangareader_ocr_corrections_v1'] as { textRules: unknown[] }).textRules).length, 1);
});

test('one canonical annotation package carries the entire shared dataset', () => {
  installStorage();
  writeMangaAiDataBatch({
    'manga-ai-manual-annotations-v1': [{ id: 'ann-1', text: 'Текст' }],
    'manga-ai-structured-memory-v1': { characters: [{ id: 'char-1', name: 'Герой' }] },
    'manga-ai-auto-speak-v1': true,
  }, 'replace');
  const pack = createMangaAiAnnotationPack([], []);
  assert.equal(pack.format, 'manga-ai-annotation-pack');
  assert.equal(pack.version, 2);
  assert.equal(pack.sharedData.data['manga-ai-auto-speak-v1'], true);
  assert.equal('manualAnnotations' in pack, false);
  assert.equal('agentMemory' in pack, false);
  assert.equal('ocrCorrections' in pack, false);
});

test('same annotation package import restores all shared records and remains idempotent', async () => {
  installStorage();
  const source = createMangaAiAnnotationPack([], []);
  const file = {
    size: 512,
    text: async () => JSON.stringify({
      ...source,
      sharedData: {
        version: 1,
        updatedAt: 1,
        data: {
          'manga-ai-manual-annotations-v1': [{ id: 'ann-1', text: 'Текст' }],
          'manga-ai-memory-v1': [{ id: 'memory-1', text: 'Правило' }],
        },
      },
    }),
    arrayBuffer: async () => new ArrayBuffer(0),
  } as File;
  await importMangaAiAnnotationPack(file, 'merge');
  await importMangaAiAnnotationPack(file, 'merge');
  const secondMemoryFile = {
    size: 512,
    text: async () => JSON.stringify({
      ...source,
      sharedData: {
        version: 1,
        updatedAt: 2,
        data: { 'manga-ai-memory-v1': [{ id: 'memory-2', text: 'Правило' }] },
      },
    }),
    arrayBuffer: async () => new ArrayBuffer(0),
  } as File;
  await importMangaAiAnnotationPack(secondMemoryFile, 'merge');
  assert.equal(readMangaAiData<Array<{ id: string }>>('manga-ai-manual-annotations-v1', []).length, 1);
  assert.equal(readMangaAiData<Array<{ id: string }>>('manga-ai-memory-v1', []).length, 1);
});

test('large custom dictionary is included in and restored from the shared annotation package', async () => {
  installStorage();
  const words = Array.from({ length: 350_000 }, (_, index) => 'слово' + index);
  const dictionary = words.join('\n');
  assert.equal(writeMangaAiData('manga-ai-custom-dictionary-v1', dictionary), true);
  assert.equal(writeMangaAiData('manga-ai-custom-dictionary-migrated-v1', true), true);
  const pack = createMangaAiAnnotationPack([], []);
  const exportedWords = pack.sharedData.data['manga-ai-custom-dictionary-v1'] as string;
  assert.equal(exportedWords.split('\n').length, 350_000);
  const file = {
    size: dictionary.length,
    text: async () => JSON.stringify(pack),
    arrayBuffer: async () => new ArrayBuffer(0),
  } as File;
  await importMangaAiAnnotationPack(file, 'replace');
  assert.equal((readMangaAiData<string>('manga-ai-custom-dictionary-v1', '')).split('\n').length, 350_000);
  assert.equal(readMangaAiData('manga-ai-custom-dictionary-migrated-v1', false), true);
});

test('failed training projection import rolls back the unified store', async () => {
  installStorage();
  writeMangaAiData('manga-ai-memory-v1', [{ id: 'old', text: 'Старые данные' }]);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'test failure' }), { status: 500 })) as typeof fetch;
  const file = {
    size: 1024,
    text: async () => JSON.stringify({
      format: 'manga-ai-annotation-pack',
      version: 2,
      images: [{ id: 'p1' }],
      annotations: [{ id: 'a1' }],
      sharedData: { version: 1, updatedAt: 1, data: { 'manga-ai-memory-v1': [{ id: 'new', text: 'Новые данные' }] } },
    }),
    arrayBuffer: async () => new ArrayBuffer(8),
  } as File;
  try {
    await assert.rejects(importMangaAiAnnotationPack(file, 'replace'), /test failure/);
    assert.deepEqual(readMangaAiData('manga-ai-memory-v1', []), [{ id: 'old', text: 'Старые данные' }]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
