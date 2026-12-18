import type { SpeakerGender } from './voiceAi';

export interface TextCorrectionRule {
  id: string;
  from: string;
  to: string;
  gender?: SpeakerGender;
  note?: string;
  createdAt: number;
}

export interface MissedBubbleSample {
  id: string;
  pageTitle?: string;
  text: string;
  gender: SpeakerGender;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
  createdAt: number;
}

export interface OcrCorrectionsDatabase {
  version: 1;
  updatedAt: number;
  textRules: TextCorrectionRule[];
  missedBubbles: MissedBubbleSample[];
}

const STORAGE_KEY = 'mangareader_ocr_corrections_v1';

function createEmptyDb(): OcrCorrectionsDatabase {
  return {
    version: 1,
    updatedAt: Date.now(),
    textRules: [],
    missedBubbles: [],
  };
}

const listeners = new Set<() => void>();

export function subscribeCorrections(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function emitChange(): void {
  listeners.forEach((cb) => cb());
}

export function loadCorrectionsDb(): OcrCorrectionsDatabase {
  if (typeof window === 'undefined') return createEmptyDb();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyDb();
    const parsed = JSON.parse(raw) as Partial<OcrCorrectionsDatabase>;
    if (!parsed || typeof parsed !== 'object') return createEmptyDb();
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      textRules: Array.isArray(parsed.textRules)
        ? parsed.textRules.filter(
            (r): r is TextCorrectionRule =>
              Boolean(r && typeof r.from === 'string' && typeof r.to === 'string')
          )
        : [],
      missedBubbles: Array.isArray(parsed.missedBubbles)
        ? parsed.missedBubbles.filter(
            (m): m is MissedBubbleSample =>
              Boolean(m && typeof m.text === 'string' && typeof m.gender === 'string')
          )
        : [],
    };
  } catch {
    return createEmptyDb();
  }
}

export function saveCorrectionsDb(db: OcrCorrectionsDatabase): void {
  if (typeof window === 'undefined') return;
  try {
    const next: OcrCorrectionsDatabase = {
      ...db,
      version: 1,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    emitChange();
  } catch {
    // ignore storage quota errors
  }
}

let bundledLoaded = false;

export async function loadBundledCorrectionsOnce(): Promise<void> {
  if (bundledLoaded || typeof window === 'undefined') return;
  bundledLoaded = true;
  try {
    const res = await fetch('/ocr-corrections.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const bundled = (await res.json()) as Partial<OcrCorrectionsDatabase>;
    if (!bundled || !Array.isArray(bundled.textRules)) return;
    const local = loadCorrectionsDb();
    const existingKeys = new Set(
      local.textRules.map((r) => r.from.trim().toLowerCase())
    );
    let added = false;
    for (const rule of bundled.textRules) {
      if (!rule || typeof rule.from !== 'string' || typeof rule.to !== 'string') continue;
      const key = rule.from.trim().toLowerCase();
      if (!key || existingKeys.has(key)) continue;
      local.textRules.push({
        id: rule.id || `bundled-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        from: rule.from.trim(),
        to: rule.to.trim(),
        gender: rule.gender,
        note: rule.note,
        createdAt: rule.createdAt || Date.now(),
      });
      existingKeys.add(key);
      added = true;
    }
    if (added) saveCorrectionsDb(local);
  } catch {
    // Offline or no bundled file yet — completely harmless
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSingleWordDiff(from: string, to: string): { fromWord: string; toWord: string } | null {
  const a = from.trim().split(/\s+/).filter(Boolean);
  const b = to.trim().split(/\s+/).filter(Boolean);
  if (a.length !== b.length || a.length < 2) return null;
  let diffIdx = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i].toLowerCase() !== b[i].toLowerCase()) {
      if (diffIdx !== -1) return null;
      diffIdx = i;
    }
  }
  if (diffIdx === -1) return null;
  const fromWord = a[diffIdx].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const toWord = b[diffIdx].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (fromWord.length < 2 || toWord.length < 1) return null;
  return { fromWord, toWord };
}

export function recordTextCorrection(params: {
  from: string;
  to: string;
  gender?: SpeakerGender;
  note?: string;
}): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  const cleanFrom = params.from.trim();
  const cleanTo = params.to.trim();
  if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) return db;

  const upsertRule = (fromVal: string, toVal: string, gender?: SpeakerGender) => {
    const key = fromVal.trim().toLowerCase();
    const idx = db.textRules.findIndex((r) => r.from.trim().toLowerCase() === key);
    const rule: TextCorrectionRule = {
      id: idx >= 0 ? db.textRules[idx].id : `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      from: fromVal.trim(),
      to: toVal.trim(),
      gender,
      note: params.note,
      createdAt: Date.now(),
    };
    if (idx >= 0) db.textRules[idx] = rule;
    else db.textRules.unshift(rule);
  };

  // Learn full corrected phrase + optional single-word diff (e.g. "Мах" -> "Маг")
  upsertRule(cleanFrom, cleanTo, params.gender);
  const wordDiff = extractSingleWordDiff(cleanFrom, cleanTo);
  if (wordDiff) {
    upsertRule(wordDiff.fromWord, wordDiff.toWord);
  }

  saveCorrectionsDb(db);
  return db;
}

export function recordMissedBubble(sample: Omit<MissedBubbleSample, 'id' | 'createdAt'>): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  db.missedBubbles.unshift({
    ...sample,
    id: `missed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  });
  if (db.missedBubbles.length > 500) {
    db.missedBubbles = db.missedBubbles.slice(0, 500);
  }
  saveCorrectionsDb(db);
  return db;
}

export function applyCorrectionsToText(rawText: string): {
  text: string;
  genderOverride?: SpeakerGender;
  applied: boolean;
} {
  if (!rawText.trim()) return { text: rawText, applied: false };
  const db = loadCorrectionsDb();
  if (db.textRules.length === 0) return { text: rawText, applied: false };

  let next = rawText;
  let genderOverride: SpeakerGender | undefined;
  let applied = false;

  const sorted = [...db.textRules].sort((a, b) => b.from.length - a.from.length);
  for (const rule of sorted) {
    const cleanFrom = rule.from.trim();
    if (!cleanFrom) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(cleanFrom)}(?![\\p{L}\\p{N}])`, 'giu');
    if (re.test(next)) {
      next = next.replace(re, (match) => {
        // Preserve ALL-CAPS style when original OCR word was all uppercase
        if (match === match.toUpperCase() && match !== match.toLowerCase()) {
          return rule.to.toUpperCase();
        }
        if (match[0] === match[0].toUpperCase() && match[0] !== match[0].toLowerCase()) {
          return rule.to.charAt(0).toUpperCase() + rule.to.slice(1);
        }
        return rule.to;
      });
      applied = true;
      if (rule.gender && cleanFrom.toLowerCase() === rawText.trim().toLowerCase()) {
        genderOverride = rule.gender;
      }
    }
  }

  return { text: next, genderOverride, applied };
}

export function exportCorrectionsJsonFile(): void {
  if (typeof window === 'undefined') return;
  const db = loadCorrectionsDb();
  const payload = JSON.stringify(db, null, 2);
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ocr-corrections.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function importCorrectionsJsonText(rawJson: string): OcrCorrectionsDatabase {
  const parsed = JSON.parse(rawJson) as Partial<OcrCorrectionsDatabase>;
  const current = loadCorrectionsDb();
  const byFrom = new Map<string, TextCorrectionRule>();
  for (const r of current.textRules) byFrom.set(r.from.trim().toLowerCase(), r);
  if (Array.isArray(parsed.textRules)) {
    for (const r of parsed.textRules) {
      if (!r || typeof r.from !== 'string' || typeof r.to !== 'string') continue;
      const key = r.from.trim().toLowerCase();
      if (!key) continue;
      byFrom.set(key, {
        id: r.id || `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        from: r.from.trim(),
        to: r.to.trim(),
        gender: r.gender,
        note: r.note,
        createdAt: r.createdAt || Date.now(),
      });
    }
  }
  const existingMissedIds = new Set(current.missedBubbles.map((m) => m.id));
  const mergedMissed = [...current.missedBubbles];
  if (Array.isArray(parsed.missedBubbles)) {
    for (const m of parsed.missedBubbles) {
      if (!m || typeof m.text !== 'string' || typeof m.gender !== 'string') continue;
      const id = m.id || `missed-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      if (existingMissedIds.has(id)) continue;
      mergedMissed.push({
        id,
        pageTitle: m.pageTitle,
        text: m.text,
        gender: m.gender,
        bbox: m.bbox,
        createdAt: m.createdAt || Date.now(),
      });
      existingMissedIds.add(id);
    }
  }

  const next: OcrCorrectionsDatabase = {
    version: 1,
    updatedAt: Date.now(),
    textRules: Array.from(byFrom.values()),
    missedBubbles: mergedMissed.slice(0, 500),
  };
  saveCorrectionsDb(next);
  return next;
}

export function clearCorrectionsDb(): void {
  saveCorrectionsDb(createEmptyDb());
}
