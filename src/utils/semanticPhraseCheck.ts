import type { OcrGroupedBlock } from '../types/manga';
import { verifyAndRepairTextWithDictionary } from './russianMangaDict';
import { collapseOcrRepetitionLoops, joinHyphenatedWraps, type SpeakerGender } from './voiceAi';

export type SemanticIssueKind =
  | 'typo'
  | 'truncated'
  | 'sfx_or_noise'
  | 'watermark'
  | 'repetition'
  | 'role_mismatch';

export type SemanticPhraseRole = 'character' | 'narrator' | 'system';

export interface SemanticBlockSuggestion {
  blockId: number;
  originalText: string;
  suggestedText: string;
  issues: SemanticIssueKind[];
  skipRecommended: boolean;
  suggestedRole?: SemanticPhraseRole;
  reason: string;
  source: 'llm' | 'offline';
}

export interface SemanticCheckResult {
  mode: 'llm' | 'offline';
  fallbackReason?: string;
  checkedCount: number;
  suggestions: SemanticBlockSuggestion[];
}

const WATERMARK_RE =
  /(https?:\/\/|www\.|t\.me\/|vk\.com\/|discord\.gg|remanga|mangalib|readmanga|mintmanga|desu\.me|senkuro|переводчик|переведено\s+командой|тайпсеттер|клинер|редактор|корректор|сканлейт|подписывайся|наш\s+телеграм|спасибо\s+за\s+чтение|глава\s+выложена)/i;

const SFX_EXACT_RE =
  /^(?:бах|бум|вжух|вжих|хруст|хрусть|крак|тук(?:-тук)?|дзинь|бам|хлоп|шлёп|шлеп|щёлк|щелк|свист|треск|рык|шш+|сс+|фш+|ах+|ох+|эх+|грр+|кха|пф+|тсс+|хм+|э+|мм+|уф+|бульк|шмяк|цок|шаг|топ(?:-топ)?|кап(?:-кап)?|тишь|звен|грохот|вспых|клац|бип|динь|пип)[!?.…—\-\s]*$/i;

const DANGLING_END_WORDS = new Set([
  'и', 'а', 'но', 'или', 'да', 'в', 'во', 'на', 'к', 'ко', 'с', 'со', 'по', 'от', 'до', 'из', 'за',
  'при', 'про', 'для', 'без', 'над', 'под', 'перед', 'между', 'что', 'чтобы', 'если', 'хотя',
  'когда', 'потому', 'который', 'которая', 'которые', 'не', 'ни', 'уж', 'как', 'ведь', 'же', 'ли',
]);

const SYSTEM_TEXT_RE =
  /(?:^|[\s\[])(система|статус|уровень|лвл|квест|задание|награда|штраф|внимание|предупреждение|поздравляем|получено|выполнено|провалено|активирован|разблокирован|обнаружен|навык|характеристик|опыт|очков?|урон|ранг|здоровье|мана)(?:[\s:.,!?\]»—]|$)/i;

export function semanticRoleToGender(role: SemanticPhraseRole): SpeakerGender {
  return role === 'narrator' || role === 'system' ? 'neutral' : 'male';
}

export function semanticRoleLabel(role: SemanticPhraseRole): string {
  if (role === 'system') return 'система';
  if (role === 'narrator') return 'рассказчик';
  return 'персонаж';
}

export function semanticIssueLabel(issue: SemanticIssueKind): string {
  switch (issue) {
    case 'typo':
      return 'Опечатка OCR';
    case 'truncated':
      return 'Возможно обрезано';
    case 'sfx_or_noise':
      return 'Звук / шум';
    case 'watermark':
      return 'Водяной знак';
    case 'repetition':
      return 'Повтор / петля';
    case 'role_mismatch':
      return 'Роль озвучки';
  }
}

function normalizeForCompare(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function countLetters(text: string): number {
  return (text.match(/[А-Яа-яЁёA-Za-z]/g) || []).length;
}

function countCyrillic(text: string): number {
  return (text.match(/[А-Яа-яЁё]/g) || []).length;
}

function analyzeBlockOffline(block: OcrGroupedBlock): SemanticBlockSuggestion | null {
  const original = normalizeForCompare(block.text || '');
  if (!original) return null;

  const issues: SemanticIssueKind[] = [];
  const reasons: string[] = [];
  let skipRecommended = false;

  // 1. Dictionary / OCR loop / hyphen repair
  const deduped = collapseOcrRepetitionLoops(original);
  if (deduped.collapsedCount > 0 || deduped.text !== original) {
    issues.push('repetition');
    reasons.push('похоже на зацикленный повтор символов');
  }
  const joined = joinHyphenatedWraps(deduped.text);
  const repaired = verifyAndRepairTextWithDictionary(joined, { fontStyle: 'print' });
  const suggestedText = normalizeForCompare(repaired.text || joined);

  if (suggestedText && suggestedText !== original && !issues.includes('repetition')) {
    issues.push('typo');
    reasons.push(
      repaired.repairedCount > 0
        ? `исправлены OCR-ошибки по словарю (${repaired.repairedCount})`
        : 'убраны разрывы строк/переносы'
    );
  }

  // 2. Watermark / translator credits
  if (WATERMARK_RE.test(original)) {
    issues.push('watermark');
    reasons.push('похоже на подпись переводчика / водяной знак');
    skipRecommended = true;
  }

  // 3. SFX / pure symbols / Latin noise
  const letterCount = countLetters(original);
  const cyrCount = countCyrillic(original);
  const hasDigits = /\d/.test(original);
  if (!skipRecommended) {
    if (SFX_EXACT_RE.test(original)) {
      issues.push('sfx_or_noise');
      reasons.push('похоже на звукоподражание или вздох');
      skipRecommended = true;
    } else if (letterCount === 0 && !hasDigits) {
      issues.push('sfx_or_noise');
      reasons.push('только знаки препинания / шум');
      skipRecommended = true;
    } else if (letterCount >= 3 && cyrCount === 0 && !/^(HP|MP|LV|LVL|EXP|SS|SSS|OK)$/i.test(original.replace(/[^A-Za-z]/g, ''))) {
      issues.push('sfx_or_noise');
      reasons.push('нет кириллицы — возможно нерусский текст или шум');
      skipRecommended = true;
    }
  }

  // 4. Truncation / incomplete capture heuristics
  if (!skipRecommended) {
    const cleanedEnd = original.replace(/[»"')\]\s]+$/g, '');
    const tokens = cleanedEnd.split(/\s+/).filter(Boolean);
    const lastWordRaw = tokens[tokens.length - 1] || '';
    const lastWord = lastWordRaw.replace(/[^А-Яа-яЁёA-Za-z-]/g, '').toLowerCase();
    const endsWithPunct = /[.!?…:;)]$/.test(cleanedEnd);
    const endsWithHyphen = /[-–—]$/.test(cleanedEnd) && cleanedEnd.length > 3;

    if (endsWithHyphen) {
      issues.push('truncated');
      reasons.push('строка обрывается дефисом — проверьте рамку выделения');
    } else if (
      tokens.length >= 2 &&
      !endsWithPunct &&
      DANGLING_END_WORDS.has(lastWord)
    ) {
      issues.push('truncated');
      reasons.push(`фраза обрывается на «${lastWord}» — возможно текст не до конца выделен`);
    } else if (/^[,;:.)\]—–]/.test(original)) {
      issues.push('truncated');
      reasons.push('начинается со знака продолжения — возможно пропущено начало');
    } else if (
      tokens.length === 1 &&
      original.length >= 2 &&
      /^[а-яё]/.test(original) &&
      !endsWithPunct
    ) {
      issues.push('truncated');
      reasons.push('короткий обрывок со строчной буквы — проверьте границы облачка');
    }
  }

  // 5. Role hint (system / narrator vs character)
  let suggestedRole: SemanticPhraseRole | undefined;
  const isSystemText = SYSTEM_TEXT_RE.test(original);
  if (!skipRecommended) {
    if (isSystemText && block.gender !== 'neutral') {
      suggestedRole = 'system';
      issues.push('role_mismatch');
      reasons.push('похоже на системное окно — лучше озвучивать нейтральным голосом');
    } else if (block.frameKind === 'rect_box' && block.gender !== 'neutral' && original.length >= 25) {
      suggestedRole = 'narrator';
      issues.push('role_mismatch');
      reasons.push('длинная прямоугольная плашка — возможно это рассказчик');
    }
  }

  if (issues.length === 0) return null;

  return {
    blockId: block.id,
    originalText: original,
    suggestedText: suggestedText || original,
    issues,
    skipRecommended,
    suggestedRole,
    reason: reasons.join('; '),
    source: 'offline',
  };
}

export function runOfflineSemanticCheck(blocks: OcrGroupedBlock[]): SemanticCheckResult {
  const suggestions: SemanticBlockSuggestion[] = [];
  for (const block of blocks) {
    const s = analyzeBlockOffline(block);
    if (s) suggestions.push(s);
  }
  return {
    mode: 'offline',
    checkedCount: blocks.length,
    suggestions,
  };
}

function mergeSuggestions(
  offlineList: SemanticBlockSuggestion[],
  llmList: SemanticBlockSuggestion[],
  blocksById: Map<number, OcrGroupedBlock>
): SemanticBlockSuggestion[] {
  const merged = new Map<number, SemanticBlockSuggestion>();
  for (const item of offlineList) {
    merged.set(item.blockId, item);
  }
  for (const llmItem of llmList) {
    const block = blocksById.get(llmItem.blockId);
    if (!block) continue;
    const orig = normalizeForCompare(block.text || '');
    const safeSuggested = normalizeForCompare(llmItem.suggestedText || orig) || orig;
    const prev = merged.get(llmItem.blockId);
    if (!prev) {
      if (
        llmItem.issues.length === 0 &&
        safeSuggested === orig &&
        !llmItem.skipRecommended &&
        !llmItem.suggestedRole
      ) {
        continue;
      }
      merged.set(llmItem.blockId, {
        ...llmItem,
        originalText: orig,
        suggestedText: safeSuggested,
        source: 'llm',
      });
      continue;
    }
    const issueSet = new Set<SemanticIssueKind>([...prev.issues, ...llmItem.issues]);
    if (safeSuggested !== orig) issueSet.add('typo');
    const reasonParts = [llmItem.reason || prev.reason].filter(Boolean);
    merged.set(llmItem.blockId, {
      blockId: llmItem.blockId,
      originalText: orig,
      suggestedText: safeSuggested !== orig ? safeSuggested : prev.suggestedText,
      issues: [...issueSet],
      skipRecommended: Boolean(prev.skipRecommended || llmItem.skipRecommended),
      suggestedRole: llmItem.suggestedRole || prev.suggestedRole,
      reason: reasonParts[0] || 'проверено смысловым помощником',
      source: 'llm',
    });
  }
  return [...merged.values()];
}

const VALID_ISSUES = new Set<SemanticIssueKind>([
  'typo',
  'truncated',
  'sfx_or_noise',
  'watermark',
  'repetition',
  'role_mismatch',
]);

const VALID_ROLES = new Set<SemanticPhraseRole>(['character', 'narrator', 'system']);

export async function runSemanticCheck(
  blocks: OcrGroupedBlock[],
  signal?: AbortSignal
): Promise<SemanticCheckResult> {
  const offline = runOfflineSemanticCheck(blocks);
  if (blocks.length === 0) return offline;

  const blocksById = new Map<number, OcrGroupedBlock>();
  for (const b of blocks) blocksById.set(b.id, b);

  // Send compact batch (max 15 blocks) to local Qwen2.5-0.5B if available.
  const payloadBlocks = blocks.slice(0, 15).map((b) => ({
    id: b.id,
    text: normalizeForCompare(b.text || '').slice(0, 260),
    frameKind: b.frameKind,
    gender: b.gender,
  }));

  try {
    const resp = await fetch('/api/manga-ai/semantic-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blocks: payloadBlocks }),
      signal,
    });
    if (!resp.ok) {
      const errData = (await resp.json().catch(() => null)) as { error?: string; modelMissing?: boolean } | null;
      return {
        ...offline,
        mode: 'offline',
        fallbackReason: errData?.modelMissing
          ? 'Локальная ИИ-модель не установлена — выполнена быстрая офлайн-проверка.'
          : errData?.error || 'Выполнена быстрая офлайн-проверка.',
      };
    }
    const data = (await resp.json()) as {
      ok?: boolean;
      suggestions?: Array<{
        id?: number;
        suggestedText?: string;
        issues?: string[];
        skipRecommended?: boolean;
        suggestedRole?: string;
        reason?: string;
      }>;
    };
    const llmSuggestions: SemanticBlockSuggestion[] = [];
    for (const raw of Array.isArray(data?.suggestions) ? data.suggestions : []) {
      const blockId = typeof raw?.id === 'number' ? raw.id : NaN;
      const block = blocksById.get(blockId);
      if (!block) continue;
      const orig = normalizeForCompare(block.text || '');
      const suggested =
        typeof raw.suggestedText === 'string' && raw.suggestedText.trim()
          ? normalizeForCompare(raw.suggestedText).slice(0, 320)
          : orig;
      const issues = Array.isArray(raw.issues)
        ? raw.issues.filter((k): k is SemanticIssueKind => VALID_ISSUES.has(k as SemanticIssueKind))
        : [];
      const suggestedRole =
        typeof raw.suggestedRole === 'string' && VALID_ROLES.has(raw.suggestedRole as SemanticPhraseRole)
          ? (raw.suggestedRole as SemanticPhraseRole)
          : undefined;
      llmSuggestions.push({
        blockId,
        originalText: orig,
        suggestedText: suggested,
        issues,
        skipRecommended: Boolean(raw.skipRecommended),
        suggestedRole,
        reason: typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 180) : '',
        source: 'llm',
      });
    }
    return {
      mode: 'llm',
      checkedCount: blocks.length,
      suggestions: mergeSuggestions(offline.suggestions, llmSuggestions, blocksById),
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    return {
      ...offline,
      mode: 'offline',
      fallbackReason: 'Локальный ИИ недоступен — выполнена быстрая офлайн-проверка.',
    };
  }
}
