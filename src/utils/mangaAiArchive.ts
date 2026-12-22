export interface MangaAiArchiveIntegrity {
  algorithm: 'SHA-256';
  checksum: string;
}
export interface MangaAiArchive<T extends Record<string, unknown> = Record<string, unknown>> extends Record<string, unknown> {
  format: string;
  version: number;
  integrity?: MangaAiArchiveIntegrity;
  payload?: T;
}

async function sha256(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createMangaAiArchive<T extends Record<string, unknown>>(payload: T): Promise<T & { integrity: MangaAiArchiveIntegrity }> {
  const serialized = JSON.stringify(payload);
  const checksum = await sha256(serialized);
  return { ...payload, integrity: { algorithm: 'SHA-256', checksum } };
}

export async function verifyMangaAiArchive(value: unknown): Promise<boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const archive = value as Record<string, unknown>;
  if (archive.format !== 'manga-ai-memory') return false;
  if (archive.version === 1) return true;
  if (archive.version !== 2 || !archive.integrity || typeof archive.integrity !== 'object') return false;
  const integrity = archive.integrity as Record<string, unknown>;
  if (integrity.algorithm !== 'SHA-256' || typeof integrity.checksum !== 'string') return false;
  const { integrity: _integrity, ...payload } = archive;
  return await sha256(JSON.stringify(payload)) === integrity.checksum;
}
