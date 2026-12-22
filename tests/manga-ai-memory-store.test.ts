import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMangaAiMemory, normalizeMangaAiMemory } from '../src/utils/mangaAiMemoryStore';
import { createMangaAiArchive, verifyMangaAiArchive } from '../src/utils/mangaAiArchive';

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
