/**
 * Dual Russian Gender Rule Reference Catalogs (Male & Female)
 * used by voiceAi.ts to decide whether a character speech bubble is spoken
 * by a male ('male') or female ('female') character.
 *
 * Strictly defaults to 'male' when there is no clear female 1st-person evidence.
 * Persisted locally in localStorage + public/gender-rules.json via GET/POST /api/gender-rules.
 */

export type GenderRuleCategory =
  | 'selfVerbs'
  | 'selfAdjectives'
  | 'selfIdentities'
  | 'names'
  | 'phrases';

export interface SingleGenderCatalog {
  selfVerbs: string[];
  selfAdjectives: string[];
  selfIdentities: string[];
  names: string[];
  phrases: string[];
}

export interface GenderRulesDatabase {
  format: 'mangareader-gender-rules';
  version: 1;
  updatedAt: number;
  male: SingleGenderCatalog;
  female: SingleGenderCatalog;
}

export const GENDER_RULE_CATEGORY_LABELS: Record<GenderRuleCategory, string> = {
  selfVerbs: 'Глаголы (1-е лицо прош. вр.)',
  selfAdjectives: 'Краткие прилагательные и состояния',
  selfIdentities: 'Самоидентификация («я ...»)',
  names: 'Имена персонажей',
  phrases: 'Свои слова и фразы',
};

export const DEFAULT_MALE_RULES: SingleGenderCatalog = {
  selfVerbs: [
    'сказал', 'подумал', 'сделал', 'ответил', 'спросил', 'улыбнулся',
    'посмотрел', 'решил', 'прошептал', 'крикнул', 'был', 'думал',
    'знал', 'хотел', 'устал', 'ждал', 'мог', 'смог', 'понял',
    'увидел', 'услышал', 'забыл', 'остался', 'пришёл', 'пришел',
    'ушёл', 'ушел', 'пошёл', 'пошел', 'нашёл', 'нашел', 'вернулся',
    'опоздал', 'проиграл', 'победил', 'оставил', 'выжил', 'погиб',
    'спас', 'убил', 'помог', 'взял', 'отдал', 'получил', 'открыл',
    'закрыл', 'начал', 'закончил', 'перестал', 'рассмеялся', 'закричал',
    'вздохнул', 'кивнул', 'подошёл', 'подошел', 'отступил', 'ударил',
    'потерял', 'выбрал', 'поверил', 'боялся', 'ненавидел', 'любил',
    'обещал', 'клялся', 'согласился', 'отказался', 'испугался', 'удивился',
    'проснулся', 'уснул', 'проверил', 'стал', 'видел', 'слышал',
  ],
  selfAdjectives: [
    'готов', 'уверен', 'рад', 'должен', 'согласен', 'виноват', 'жив',
    'обязан', 'способен', 'достоин', 'прав', 'свободен', 'сыт', 'пьян',
    'болен', 'здоров', 'счастлив', 'доволен', 'благодарен', 'зол', 'глуп',
    'слаб', 'силён', 'силен', 'стар', 'молод', 'вынужден', 'намерен',
    'сам', 'один', 'мёртв', 'мертв', 'убит', 'ранен', 'упрям', 'глух',
  ],
  selfIdentities: [
    'я парень', 'я мужчина', 'я мужик', 'я мальчик', 'я юноша',
    'я король', 'я принц', 'я император', 'я герцог', 'я лорд',
    'я рыцарь', 'я герой', 'я злодей', 'я воин', 'я мечник',
    'я брат', 'я твой брат', 'я отец', 'я твой отец', 'я папа',
    'я муж', 'я твой муж', 'я сын', 'я твой сын', 'я друг', 'я твой друг',
    'я мастер', 'я твой мастер', 'я учитель', 'я наставник', 'я старик',
    'я ваш господин', 'я сам', 'я один',
  ],
  names: [
    'минхо', 'кэндзи', 'сюань', 'такаси', 'рэн', 'чон', 'джун',
    'иван', 'алексей', 'дмитрий', 'артём', 'артем', 'максим',
    'кирилл', 'андрей', 'сергей', 'влад', 'данил', 'роман',
  ],
  phrases: [
    'мужики', 'братан', 'чувак', 'едрить',
  ],
};

export const DEFAULT_FEMALE_RULES: SingleGenderCatalog = {
  selfVerbs: [
    'сказала', 'подумала', 'сделала', 'ответила', 'спросила', 'улыбнулась',
    'посмотрела', 'решила', 'прошептала', 'крикнула', 'была', 'думала',
    'знала', 'хотела', 'устала', 'ждала', 'могла', 'смогла', 'поняла',
    'увидела', 'услышала', 'забыла', 'осталась', 'пришла', 'ушла',
    'пошла', 'нашла', 'вернулась', 'опоздала', 'проиграла', 'победила',
    'оставила', 'выжила', 'погибла', 'спасла', 'убила', 'помогла',
    'взяла', 'отдала', 'получила', 'открыла', 'закрыла', 'начала',
    'закончила', 'перестала', 'рассмеялась', 'закричала', 'вздохнула',
    'кивнула', 'подошла', 'отступила', 'ударила', 'потеряла', 'выбрала',
    'поверила', 'боялась', 'ненавидела', 'любила', 'надеялась', 'обещала',
    'клялась', 'согласилась', 'отказалась', 'испугалась', 'удивилась',
    'проснулась', 'уснула', 'проверила', 'стала', 'видела', 'слышала',
  ],
  selfAdjectives: [
    'готова', 'уверена', 'рада', 'должна', 'согласна', 'виновата', 'жива',
    'обязана', 'способна', 'достойна', 'права', 'свободна', 'сыта', 'пьяна',
    'больна', 'здорова', 'счастлива', 'довольна', 'благодарна', 'зла', 'глупа',
    'слаба', 'сильна', 'стара', 'молода', 'вынуждена', 'намерена',
    'сама', 'одна', 'мертва', 'убита', 'ранена', 'упряма', 'глуха',
  ],
  selfIdentities: [
    'я девочка', 'я девушка', 'я женщина', 'я девчонка', 'я дама',
    'я королева', 'я принцесса', 'я императрица', 'я герцогиня', 'я леди',
    'я героиня', 'я злодейка', 'я святая', 'я ведьма', 'я служанка',
    'я сестра', 'я твоя сестра', 'я мама', 'я мать', 'я твоя мама',
    'я жена', 'я твоя жена', 'я дочь', 'я твоя дочь', 'я подруга',
    'я ваша госпожа', 'я сама', 'я одна',
  ],
  names: [
    'соён', 'харука', 'юэ', 'линь', 'сакура', 'аой', 'юна', 'мина', 'хина',
    'анна', 'мария', 'елена', 'алиса', 'катя', 'вика', 'даша', 'оля', 'наташа',
  ],
  phrases: [],
};

const STORAGE_KEY = 'mangareader_gender_rules_v1';

function createDefaultDb(): GenderRulesDatabase {
  return {
    format: 'mangareader-gender-rules',
    version: 1,
    updatedAt: 0,
    male: {
      selfVerbs: [...DEFAULT_MALE_RULES.selfVerbs],
      selfAdjectives: [...DEFAULT_MALE_RULES.selfAdjectives],
      selfIdentities: [...DEFAULT_MALE_RULES.selfIdentities],
      names: [...DEFAULT_MALE_RULES.names],
      phrases: [...DEFAULT_MALE_RULES.phrases],
    },
    female: {
      selfVerbs: [...DEFAULT_FEMALE_RULES.selfVerbs],
      selfAdjectives: [...DEFAULT_FEMALE_RULES.selfAdjectives],
      selfIdentities: [...DEFAULT_FEMALE_RULES.selfIdentities],
      names: [...DEFAULT_FEMALE_RULES.names],
      phrases: [...DEFAULT_FEMALE_RULES.phrases],
    },
  };
}

function cleanList(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const norm = item.trim().toLowerCase().replace(/\s+/g, ' ');
    if (norm.length < 2 || norm.length > 60 || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

function normalizeDb(raw: Partial<GenderRulesDatabase> | null | undefined): GenderRulesDatabase {
  if (!raw || typeof raw !== 'object') return createDefaultDb();
  const maleRaw = raw.male && typeof raw.male === 'object' ? raw.male : undefined;
  const femaleRaw = raw.female && typeof raw.female === 'object' ? raw.female : undefined;
  return {
    format: 'mangareader-gender-rules',
    version: 1,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    male: {
      selfVerbs: cleanList(maleRaw?.selfVerbs, DEFAULT_MALE_RULES.selfVerbs),
      selfAdjectives: cleanList(maleRaw?.selfAdjectives, DEFAULT_MALE_RULES.selfAdjectives),
      selfIdentities: cleanList(maleRaw?.selfIdentities, DEFAULT_MALE_RULES.selfIdentities),
      names: cleanList(maleRaw?.names, DEFAULT_MALE_RULES.names),
      phrases: cleanList(maleRaw?.phrases, DEFAULT_MALE_RULES.phrases),
    },
    female: {
      selfVerbs: cleanList(femaleRaw?.selfVerbs, DEFAULT_FEMALE_RULES.selfVerbs),
      selfAdjectives: cleanList(femaleRaw?.selfAdjectives, DEFAULT_FEMALE_RULES.selfAdjectives),
      selfIdentities: cleanList(femaleRaw?.selfIdentities, DEFAULT_FEMALE_RULES.selfIdentities),
      names: cleanList(femaleRaw?.names, DEFAULT_FEMALE_RULES.names),
      phrases: cleanList(femaleRaw?.phrases, DEFAULT_FEMALE_RULES.phrases),
    },
  };
}

let memoryCache: GenderRulesDatabase | null = null;
const listeners = new Set<() => void>();

export function subscribeGenderRules(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function emitChange(): void {
  listeners.forEach((cb) => cb());
}

export function getGenderRulesDb(): GenderRulesDatabase {
  if (memoryCache) return memoryCache;
  if (typeof window === 'undefined') {
    memoryCache = createDefaultDb();
    return memoryCache;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryCache = createDefaultDb();
      return memoryCache;
    }
    memoryCache = normalizeDb(JSON.parse(raw) as Partial<GenderRulesDatabase>);
    return memoryCache;
  } catch {
    memoryCache = createDefaultDb();
    return memoryCache;
  }
}

export function getGenderRulesStats(db?: GenderRulesDatabase): {
  maleCount: number;
  femaleCount: number;
} {
  const d = db ?? getGenderRulesDb();
  const count = (c: SingleGenderCatalog) =>
    c.selfVerbs.length +
    c.selfAdjectives.length +
    c.selfIdentities.length +
    c.names.length +
    c.phrases.length;
  return {
    maleCount: count(d.male),
    femaleCount: count(d.female),
  };
}

export function saveGenderRulesDb(
  next: GenderRulesDatabase,
  persistToServer = true
): GenderRulesDatabase {
  const normalized: GenderRulesDatabase = {
    ...normalizeDb(next),
    updatedAt: Date.now(),
  };
  memoryCache = normalized;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore quota errors
    }
    if (persistToServer) {
      void fetch('/api/gender-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalized),
      }).catch(() => {});
    }
  }
  emitChange();
  return normalized;
}

export function addGenderRuleEntry(
  side: 'male' | 'female',
  category: GenderRuleCategory,
  rawValue: string
): GenderRulesDatabase {
  const db = getGenderRulesDb();
  const values = rawValue
    .split(/[,\n;]+/)
    .map((v) => v.trim().toLowerCase().replace(/\s+/g, ' '))
    .filter((v) => v.length >= 2 && v.length <= 60);
  if (values.length === 0) return db;

  const existing = new Set(db[side][category]);
  let changed = false;
  for (const val of values) {
    if (!existing.has(val)) {
      existing.add(val);
      changed = true;
    }
  }
  if (!changed) return db;

  return saveGenderRulesDb({
    ...db,
    [side]: {
      ...db[side],
      [category]: Array.from(existing),
    },
  });
}

export function removeGenderRuleEntry(
  side: 'male' | 'female',
  category: GenderRuleCategory,
  value: string
): GenderRulesDatabase {
  const db = getGenderRulesDb();
  const lower = value.trim().toLowerCase();
  return saveGenderRulesDb({
    ...db,
    [side]: {
      ...db[side],
      [category]: db[side][category].filter((item) => item !== lower),
    },
  });
}

export function resetGenderRulesToDefaults(): GenderRulesDatabase {
  return saveGenderRulesDb(createDefaultDb());
}

let bundledLoaded = false;

export async function loadGenderRulesOnce(): Promise<GenderRulesDatabase> {
  if (bundledLoaded || typeof window === 'undefined') return getGenderRulesDb();
  bundledLoaded = true;
  try {
    let res = await fetch('/api/gender-rules', { cache: 'no-cache' });
    if (!res.ok) res = await fetch('/gender-rules.json', { cache: 'no-cache' });
    if (!res.ok) return getGenderRulesDb();
    const incoming = (await res.json()) as Partial<GenderRulesDatabase>;
    const current = getGenderRulesDb();
    if (
      incoming &&
      typeof incoming.updatedAt === 'number' &&
      incoming.updatedAt > current.updatedAt
    ) {
      return saveGenderRulesDb(normalizeDb(incoming), false);
    }
  } catch {
    // offline or no server file yet
  }
  return getGenderRulesDb();
}

export function exportGenderRulesJsonFile(): void {
  if (typeof window === 'undefined') return;
  const db = getGenderRulesDb();
  const payload = JSON.stringify(db, null, 2);
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'gender-rules.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function importGenderRulesJsonText(rawJson: string): GenderRulesDatabase {
  const parsed = JSON.parse(rawJson) as Partial<GenderRulesDatabase>;
  const incoming = normalizeDb(parsed);
  const current = getGenderRulesDb();
  const merge = (a: string[], b: string[]) => Array.from(new Set([...a, ...b]));
  return saveGenderRulesDb({
    format: 'mangareader-gender-rules',
    version: 1,
    updatedAt: Date.now(),
    male: {
      selfVerbs: merge(current.male.selfVerbs, incoming.male.selfVerbs),
      selfAdjectives: merge(current.male.selfAdjectives, incoming.male.selfAdjectives),
      selfIdentities: merge(current.male.selfIdentities, incoming.male.selfIdentities),
      names: merge(current.male.names, incoming.male.names),
      phrases: merge(current.male.phrases, incoming.male.phrases),
    },
    female: {
      selfVerbs: merge(current.female.selfVerbs, incoming.female.selfVerbs),
      selfAdjectives: merge(current.female.selfAdjectives, incoming.female.selfAdjectives),
      selfIdentities: merge(current.female.selfIdentities, incoming.female.selfIdentities),
      names: merge(current.female.names, incoming.female.names),
      phrases: merge(current.female.phrases, incoming.female.phrases),
    },
  });
}
