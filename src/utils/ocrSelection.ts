import type { OcrSelectionMode } from '../types/manga';

export function includeOcrFrame(
  frameKind: string | undefined,
  selectionMode: OcrSelectionMode
): boolean {
  if (selectionMode === 'combined') return true;
  const isBubble = frameKind === 'speech' || frameKind === 'spiky';
  return selectionMode === 'bubbles' ? isBubble : !isBubble;
}
