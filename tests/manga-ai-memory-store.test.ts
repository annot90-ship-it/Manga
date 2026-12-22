import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMangaAiMemory, normalizeMangaAiMemory } from '../src/utils/mangaAiMemoryStore';
import { createMangaAiArchive, validateMangaAiArchivePayload, verifyMangaAiArchive } from '../src/utils/mangaAiArchive';

test('normalizes malformed structured memory and bounds fields', () => {
  const db = normalizeMangaAiMemory({ characters: [{ id: 'c1', name: '  Артём  ', aliases: ['Арт'], description: 'герой', createdAt: 1, updatedAt: 2, confirmed: true }] });
  assert.equal(db.characters[0].name, 'Артём');
  assert.equal(db.characters[0].confirmed, true);
  assert.deepEqual(db.dialogues, []);
});

test('merges characters by stable id and case-insensitive name', () => {
  const base = normalizeMangaAiMemory({ characters: [{ id: 'c1', name: 'Артём', aliases: [], description: 'old', createdAt: 1, updatedAt: 1, confirmed: true }] });
  const incoming = normalizeMangaAiMemory({ characters: [{ id: 'c2', name: 'артём', aliases: ['Герой'], description: 'updated', createdAt: 2, updatedAt: 3, confirmed: true }] });
  const merged = mergeMangaAiMemory(base, incoming);
  assert.equal(merged.characters.length, 1);
  assert.equal(merged.characters[0].description, 'updated');
});

test('keeps dialogue and confirmed training examples as separate records', () => {
  const merged = mergeMangaAiMemory(
    normalizeMangaAiMemory({}),
    normalizeMangaAiMemory({
      dialogues: [{ id: 'd1', seriesId: 's1', pageId: 'p1', pageTitle: 'Страница', text: 'Я вернулся', speakerId: 'c1', confirmed: true, createdAt: 1 }],
      confirmedExamples: [{ id: 'e1', sampleId: 'sample-1', pageId: 'p1', status: 'confirmed', createdAt: 2 }],
    }),
  );
  assert.equal(merged.dialogues[0].speakerId, 'c1');
  assert.equal(merged.confirmedExamples[0].status, 'confirmed');
});


test('mangaai v2 checksum verifies and detects tampering', async () => {
  const archive = await createMangaAiArchive({ format: 'manga-ai-memory', version: 2, memory: [{ text: 'Факт' }] });
  assert.equal(await verifyMangaAiArchive(archive), true);
  const tampered = { ...archive, memory: [{ text: 'Подмена' }] };
  assert.equal(await verifyMangaAiArchive(tampered), false);
});

test('legacy mangaai v1 remains importable without checksum', async () => {
  assert.equal(await verifyMangaAiArchive({ format: 'manga-ai-memory', version: 1, memory: [], conversation: [] }), true);
  assert.equal(await verifyMangaAiArchive({ format: 'wrong-format', version: 1 }), false);
});


test('mangaai v2 schema rejects malformed polygons and corrections payloads', () => {
  const valid = {
    format: 'manga-ai-memory', version: 2, memory: [], conversation: [],
    structuredMemory: { characters: [], dialogues: [], confirmedExamples: [] },
    ocrCorrections: { textRules: [], missedBubbles: [], frameTemplates: [], ignoredRegions: [], pageSnapshots: {} },
    manualAnnotations: [{
      id: 'a1', seriesId: 's1', pageId: 'p1', kind: 'speech_bubble',
      polygon: [[0, 0], [1, 0], [1, 1]], text: 'Текст',
    }],
    agentSettings: { temperature: 0.15, maxTokens: 300, maxToolCalls: 3, memoryItems: 12 },
  };
  assert.equal(validateMangaAiArchivePayload(valid), true);
  const invalid = structuredClone(valid);
  (invalid.manualAnnotations[0].polygon as number[][])[0][0] = 2;
  assert.equal(validateMangaAiArchivePayload(invalid), false);
  const brokenCorrections = { ...valid, ocrCorrections: { textRules: [] } };
  assert.equal(validateMangaAiArchivePayload(brokenCorrections), false);
});

test('mangaai v2 validates optional action journal and persistent OCR undo snapshots', () => {
  const valid = { format: 'manga-ai-memory', version: 2, memory: [], conversation: [],
    actionLog: [{ id: 'a1', timestamp: 1, actionType: 'run_ocr_page', status: 'confirmed', summary: 'OCR' }],
    ocrUndoHistory: [{ seriesId: 's1', pageId: 'p1', bubbles: [] }], ocrRedoHistory: [] };
  assert.equal(validateMangaAiArchivePayload(valid), true);
  const invalid = structuredClone(valid);
  (invalid.actionLog[0] as { status: string }).status = 'unknown';
  assert.equal(validateMangaAiArchivePayload(invalid), false);
});

test('mangaai v2 accepts allowlisted undo snapshots and rejects unknown undo kinds', () => {
  const valid = { format: 'manga-ai-memory', version: 2, memory: [], conversation: [],
    actionLog: [{ id: 'a1', timestamp: 1, actionType: 'memory_note_add', status: 'confirmed', summary: 'Добавлена заметка',
      undoData: { kind: 'memory_note_add', item: { id: 'm1', text: 'Правило', createdAt: 1 } } }] };
  assert.equal(validateMangaAiArchivePayload(valid), true);
  const invalid = structuredClone(valid);
  (invalid.actionLog[0] as { undoData: { kind: string } }).undoData.kind = 'arbitrary';
  assert.equal(validateMangaAiArchivePayload(invalid), false);
});
