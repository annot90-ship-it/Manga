import test from 'node:test';
import assert from 'node:assert/strict';
import { appendMangaAiActionLog, mergeMangaAiActionLog, normalizeMangaAiActionLog } from '../src/utils/mangaAiActionLog';
const entry = (id: string, timestamp: number) => ({ id, timestamp, actionType: 'run_ocr_page', status: 'confirmed' as const, summary: 'OCR страницы' });
test('action log validates entries and drops malformed records', () => {
  const result = normalizeMangaAiActionLog([entry('a', 1), { id: 'bad' }, null]);
  assert.equal(result.length, 1); assert.equal(result[0].id, 'a');
});
test('action log append is idempotent and bounded to latest 500 events', () => {
  const first = appendMangaAiActionLog([], entry('a', 1));
  assert.equal(appendMangaAiActionLog(first, entry('a', 1)).length, 1);
  const bounded = normalizeMangaAiActionLog(Array.from({ length: 510 }, (_, i) => entry(String(i), i)));
  assert.equal(bounded.length, 500); assert.equal(bounded[0].id, '10');
});
test('action log merge keeps unique events in timestamp order', () => {
  const merged = mergeMangaAiActionLog([entry('a', 3)], [entry('b', 1), entry('a', 3)]);
  assert.deepEqual(merged.map((item) => item.id), ['b', 'a']);
});
