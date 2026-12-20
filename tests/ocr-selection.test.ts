import assert from 'node:assert/strict';
import test from 'node:test';
import { includeOcrFrame } from '../src/utils/ocrSelection';

test('bubble-only mode keeps speech and spiky frames', () => {
  assert.equal(includeOcrFrame('speech', 'bubbles'), true);
  assert.equal(includeOcrFrame('spiky', 'bubbles'), true);
  assert.equal(includeOcrFrame('rect_box', 'bubbles'), false);
  assert.equal(includeOcrFrame('dark_box', 'bubbles'), false);
  assert.equal(includeOcrFrame('floating_caption', 'bubbles'), false);
  assert.equal(includeOcrFrame(undefined, 'bubbles'), false);
});

test('rectangle-only mode keeps narrator and unframed text', () => {
  for (const kind of ['rect_box', 'dark_box', 'title_banner', 'floating_caption', undefined]) {
    assert.equal(includeOcrFrame(kind, 'rectangles'), true);
  }
  assert.equal(includeOcrFrame('speech', 'rectangles'), false);
});

test('combined mode keeps every detected frame type', () => {
  for (const kind of ['speech', 'spiky', 'rect_box', 'dark_box', 'title_banner', 'floating_caption', undefined]) {
    assert.equal(includeOcrFrame(kind, 'combined'), true);
  }
});

test('all-windows rectangle mode includes every frame type as a fallback', () => {
  for (const kind of ['speech', 'spiky', 'rect_box', 'dark_box', 'title_banner', 'floating_caption', undefined]) {
    assert.equal(includeOcrFrame(kind, 'all_rectangles'), true);
  }
});
