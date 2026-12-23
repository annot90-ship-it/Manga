import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Download,
  LayoutTemplate,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  BUILTIN_WINDOW_CATALOG,
  FRAME_SHAPE_GROUPS,
  FRAME_SHAPE_LABELS,
  exportWindowCatalogJsonFile,
  importWindowCatalogJsonText,
  loadCorrectionsDb,
  persistCorrectionsToServer,
  recordFrameTemplate,
  removeFrameTemplate,
  updateFrameTemplate,
  type FrameCatalogGroup,
  type FrameShape,
  type FrameTemplate,
  type FrameTemplateRole,
  type OcrCorrectionsDatabase,
} from '../utils/ocrCorrectionsStore';
import { importMangaAiAnnotationPack } from '../utils/mangaAiAnnotationPack';
import {
  checkWordInDictionary,
  clearCustomDictionary,
  exportDictionaryJsonFile,
  exportDictionaryTxtFile,
  getDictionaryStats,
  parseDictionaryFileText,
  setCustomDictionaryWords,
  subscribeDictionary,
  verifyAndRepairTextWithDictionary,
  type DetectedFontStyle,
  type DictionaryStats,
} from '../utils/russianMangaDict';
import {
  GENDER_RULE_CATEGORY_LABELS,
  addGenderRuleEntry,
  exportGenderRulesJsonFile,
  getGenderRulesDb,
  getGenderRulesStats,
  importGenderRulesJsonText,
  removeGenderRuleEntry,
  resetGenderRulesToDefaults,
  subscribeGenderRules,
  type GenderRuleCategory,
  type GenderRulesDatabase,
} from '../utils/genderRulesStore';
import { analyzeDialogueLine } from '../utils/voiceAi';
import { WindowShapePreview } from './WindowShapePreview';

export type CatalogModalTab = 'dictionary' | 'windows' | 'gender';

interface DictionaryAndWindowsModalProps {
  open: boolean;
  initialTab: CatalogModalTab;
  correctionsDb: OcrCorrectionsDatabase;
  userWords: Set<string>;
  onUpdateCorrectionsDb: (db: OcrCorrectionsDatabase) => void;
  onStatus?: (msg: string) => void;
  onClose: () => void;
}

const SHAPE_OPTIONS = Object.keys(FRAME_SHAPE_LABELS) as FrameShape[];

const GENDER_CATEGORIES: GenderRuleCategory[] = [
  'selfVerbs',
  'selfAdjectives',
  'selfIdentities',
  'names',
  'phrases',
];

export const DictionaryAndWindowsModal: React.FC<DictionaryAndWindowsModalProps> = ({
  open,
  initialTab,
  correctionsDb,
  userWords,
  onUpdateCorrectionsDb,
  onStatus,
  onClose,
}) => {
  const [tab, setTab] = useState<CatalogModalTab>(initialTab);
  const [dictStats, setDictStats] = useState<DictionaryStats>(() => getDictionaryStats());
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [busyDict, setBusyDict] = useState(false);
  const [dictNotice, setDictNotice] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const [quickPaste, setQuickPaste] = useState('');
  const [testPhrase, setTestPhrase] = useState('ОДЕРЖНМОСТЬ — МНЕ П/ЛЕВАТЬ!');
  const [testStyle, setTestStyle] = useState<DetectedFontStyle>('print');

  const [windowNotice, setWindowNotice] = useState('');
  const [windowGroupFilter, setWindowGroupFilter] = useState<'all' | FrameCatalogGroup>('all');
  const [genderDb, setGenderDb] = useState<GenderRulesDatabase>(() => getGenderRulesDb());
  const [maleCategory, setMaleCategory] = useState<GenderRuleCategory>('selfVerbs');
  const [femaleCategory, setFemaleCategory] = useState<GenderRuleCategory>('selfVerbs');
  const [maleDraft, setMaleDraft] = useState('');
  const [femaleDraft, setFemaleDraft] = useState('');
  const [genderTestPhrase, setGenderTestPhrase] = useState('Моя сестра пришла, но я сам всё сделаю.');
  const [genderNotice, setGenderNotice] = useState('');

  const dictFileRef = useRef<HTMLInputElement | null>(null);
  const windowFileRef = useRef<HTMLInputElement | null>(null);
  const genderFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    const unsubDict = subscribeDictionary(() => {
      setDictStats(getDictionaryStats());
    });
    const unsubGender = subscribeGenderRules(() => {
      setGenderDb(getGenderRulesDb());
    });
    return () => {
      unsubDict();
      unsubGender();
    };
  }, []);

  if (!open) return null;

  const handleImportDictFile = async (file: File) => {
    setBusyDict(true);
    setDictNotice('Чтение и индексация справочника...');
    try {
      const raw = await file.text();
      const parsedWords = parseDictionaryFileText(raw);
      if (parsedWords.length === 0) {
        setDictNotice('В файле не найдено русских слов (поддерживаются .txt и .json).');
        return;
      }
      const res = await setCustomDictionaryWords(parsedWords, { mode: importMode });
      setDictStats(res.stats);
      const msg =
        importMode === 'replace'
          ? `Заменён словарь: ${res.stats.customCount.toLocaleString('ru-RU')} своих (всего ${res.stats.totalCount.toLocaleString('ru-RU')})`
          : `Добавлено ${res.added.toLocaleString('ru-RU')} новых слов (всего ${res.stats.totalCount.toLocaleString('ru-RU')})`;
      const serverNote = res.savedToServer
        ? ' · сохранено в файл программы'
        : ' · сохранено в память браузера';
      setDictNotice(msg + serverNote);
      onStatus?.(msg);
    } catch {
      setDictNotice('Не удалось прочитать файл справочника.');
    } finally {
      setBusyDict(false);
    }
  };

  const handleQuickAddPaste = async () => {
    const words = parseDictionaryFileText(quickPaste);
    if (words.length === 0) {
      setDictNotice('Введите хотя бы одно русское слово.');
      return;
    }
    setBusyDict(true);
    try {
      const res = await setCustomDictionaryWords(words, { mode: 'merge' });
      setDictStats(res.stats);
      setQuickPaste('');
      setDictNotice(
        `Добавлено ${res.added.toLocaleString('ru-RU')} слов (всего ${res.stats.totalCount.toLocaleString('ru-RU')}).`
      );
    } finally {
      setBusyDict(false);
    }
  };

  const testCheck = testPhrase.trim();
  const singleWordStatus =
    testCheck && !/\s/.test(testCheck)
      ? checkWordInDictionary(testCheck, userWords)
      : null;
  const repairedPreview = testCheck
    ? verifyAndRepairTextWithDictionary(testCheck, {
        fontStyle: testStyle,
        userWords,
      })
    : null;

  const customIds = new Set(correctionsDb.frameTemplates.map((t) => t.id));
  const toggleRole = (tpl: FrameTemplate) => {
    const order: FrameTemplateRole[] = ['auto_character', 'neutral', 'male', 'female'];
    const nextRole = order[(order.indexOf(tpl.role) + 1) % order.length];
    const nextDb = updateFrameTemplate(tpl.id, { role: nextRole });
    void persistCorrectionsToServer(nextDb);
    onUpdateCorrectionsDb(nextDb);
    const label =
      nextRole === 'neutral'
        ? 'Рассказчик'
        : nextRole === 'male'
          ? 'Мужской'
          : nextRole === 'female'
            ? 'Женский'
            : 'Авто (М/Ж)';
    setWindowNotice(`«${tpl.label}» → ${label}`);
  };

  const addBuiltinToCustom = (tpl: FrameTemplate) => {
    const nextDb = recordFrameTemplate({
      id: tpl.id,
      label: tpl.label,
      role: tpl.role,
      shape: tpl.shape,
      description: tpl.description,
      isBuiltin: true,
      fingerprint: tpl.fingerprint,
    });
    onUpdateCorrectionsDb(nextDb);
    setWindowNotice(`«${tpl.label}» добавлено в ваши активные правила.`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#243044] bg-[#0F172A] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#243044] bg-[#161E2E] px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('dictionary')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'dictionary'
                  ? 'bg-[#2563EB] text-white'
                  : 'bg-[#0B0F17] text-[#94A3B8] hover:text-white'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Справочник слов</span>
              <span className="rounded bg-black/25 px-1.5 py-0.5 font-mono-tabular text-[10px]">
                {dictStats.totalCount.toLocaleString('ru-RU')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab('windows')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'windows'
                  ? 'bg-[#10B981] text-white'
                  : 'bg-[#0B0F17] text-[#94A3B8] hover:text-white'
              }`}
            >
              <LayoutTemplate className="h-3.5 w-3.5" />
              <span>Справочник окон</span>
              <span className="rounded bg-black/25 px-1.5 py-0.5 font-mono-tabular text-[10px]">
                {correctionsDb.frameTemplates.length + BUILTIN_WINDOW_CATALOG.filter((b) => !customIds.has(b.id)).length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab('gender')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'gender'
                  ? 'bg-[#A855F7] text-white'
                  : 'bg-[#0B0F17] text-[#94A3B8] hover:text-white'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Голос М/Ж</span>
              <span className="rounded bg-black/25 px-1.5 py-0.5 font-mono-tabular text-[10px]">
                {(() => {
                  const st = getGenderRulesStats(genderDb);
                  return st.maleCount + st.femaleCount;
                })()}
              </span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть справочник"
            className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#243044] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {tab === 'dictionary' ? (
            <>
              {/* Stats */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-[#243044] bg-[#161E2E] p-3 text-center">
                  <div className="text-[10.5px] text-[#94A3B8]">Встроенный</div>
                  <div className="mt-0.5 font-mono-tabular text-lg font-bold text-white">
                    {dictStats.baseCount.toLocaleString('ru-RU')}
                  </div>
                </div>
                <div className="rounded-xl border border-[#243044] bg-[#161E2E] p-3 text-center">
                  <div className="text-[10.5px] text-[#94A3B8]">Загруженный (свои)</div>
                  <div className="mt-0.5 font-mono-tabular text-lg font-bold text-[#60A5FA]">
                    {dictStats.customCount.toLocaleString('ru-RU')}
                  </div>
                </div>
                <div className="rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 p-3 text-center">
                  <div className="text-[10.5px] text-[#6EE7B7]">Всего активно в OCR</div>
                  <div className="mt-0.5 font-mono-tabular text-lg font-bold text-white">
                    {dictStats.totalCount.toLocaleString('ru-RU')}
                  </div>
                </div>
              </div>

              {/* Export */}
              <div className="space-y-2 rounded-xl border border-[#243044] bg-[#161E2E] p-3">
                <div className="font-semibold text-white">1. Выгрузить справочник для расширения</div>
                <p className="text-[11px] leading-snug text-[#94A3B8]">
                  Скачайте текущий словарь, добавьте в него нужное количество слов (хоть 40 000+ строк — по одному слову на строку в TXT или массивом в JSON) и загрузите обратно ниже.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const count = exportDictionaryTxtFile('all');
                      setDictNotice(`Скачан russian-manga-dictionary.txt (${count.toLocaleString('ru-RU')} слов).`);
                    }}
                    className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 font-semibold text-white hover:bg-[#1D4ED8]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Скачать TXT (удобно править)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const count = exportDictionaryJsonFile('all');
                      setDictNotice(`Скачан russian-manga-dictionary.json (${count.toLocaleString('ru-RU')} слов).`);
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0B0F17] px-3 py-1.5 font-medium text-[#E2E8F0] hover:bg-[#1E293B]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Скачать JSON</span>
                  </button>
                </div>
              </div>

              {/* Import */}
              <div className="space-y-2.5 rounded-xl border border-[#243044] bg-[#161E2E] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">2. Загрузить расширенный справочник (.txt / .json)</span>
                  <div className="flex items-center gap-1 rounded-lg border border-[#243044] bg-[#0B0F17] p-0.5 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => setImportMode('merge')}
                      className={`rounded-md px-2 py-1 font-medium transition-colors ${
                        importMode === 'merge'
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      Добавить к текущему
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode('replace')}
                      className={`rounded-md px-2 py-1 font-medium transition-colors ${
                        importMode === 'replace'
                          ? 'bg-[#D97706] text-white'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      Заменить свои
                    </button>
                  </div>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void handleImportDictFile(file);
                  }}
                  onClick={() => dictFileRef.current?.click()}
                  className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition-colors ${
                    isDragging
                      ? 'border-[#3B82F6] bg-[#2563EB]/15'
                      : 'border-[#334155] bg-[#0B0F17] hover:border-[#3B82F6]/70'
                  }`}
                >
                  <Upload className="h-5 w-5 text-[#60A5FA]" />
                  <div className="font-semibold text-white">
                    {busyDict ? 'Загрузка и подключение к OCR...' : 'Нажмите или перетащите файл словаря (.txt, .csv, .json)'}
                  </div>
                  <div className="text-[10.5px] text-[#64748B]">
                    Слова автоматически дедуплицируются, сохраняются в память и файл программы (public/custom-dictionary.txt) и сразу подключаются к OCR.
                  </div>
                  <input
                    ref={dictFileRef}
                    type="file"
                    accept=".txt,.csv,.json,text/plain,application/json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleImportDictFile(file);
                      e.target.value = '';
                    }}
                  />
                </div>

                {dictNotice && (
                  <div className="flex items-center gap-1.5 rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1.5 text-[11px] text-[#6EE7B7]">
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    <span>{dictNotice}</span>
                  </div>
                )}

                <div className="space-y-1.5 pt-1">
                  <div className="text-[10.5px] text-[#94A3B8]">
                    Или вставьте слова вручную (через пробел, запятую или с новой строки):
                  </div>
                  <div className="flex gap-2">
                    <textarea
                      rows={2}
                      value={quickPaste}
                      onChange={(e) => setQuickPaste(e.target.value)}
                      placeholder="например: архимагистр, экзорцист, регрессия..."
                      className="flex-1 resize-none rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={busyDict || !quickPaste.trim()}
                      onClick={() => void handleQuickAddPaste()}
                      className="shrink-0 rounded-lg bg-[#10B981] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#059669] disabled:opacity-40"
                    >
                      Добавить
                    </button>
                  </div>
                </div>

                {dictStats.customCount > 0 && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        void clearCustomDictionary().then(() => {
                          setDictNotice('Загруженные слова удалены — активен встроенный словарь (1 640 слов).');
                        });
                      }}
                      className="flex items-center gap-1 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 px-2.5 py-1 text-[10.5px] font-medium text-[#FCA5A5] hover:bg-[#EF4444]/20"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Очистить загруженные слова</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Word Checker / Repair Tester */}
              <div className="space-y-2 rounded-xl border border-[#243044] bg-[#161E2E] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-white">
                    <Search className="h-3.5 w-3.5 text-[#A855F7]" />
                    <span>Проверка слова и автоисправления</span>
                  </span>
                  <div className="flex items-center gap-1 rounded-lg border border-[#243044] bg-[#0B0F17] p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setTestStyle('print')}
                      className={`rounded px-2 py-0.5 font-medium ${
                        testStyle === 'print' ? 'bg-[#A855F7] text-white' : 'text-[#94A3B8]'
                      }`}
                    >
                      Печатный
                    </button>
                    <button
                      type="button"
                      onClick={() => setTestStyle('cursive')}
                      className={`rounded px-2 py-0.5 font-medium ${
                        testStyle === 'cursive' ? 'bg-[#A855F7] text-white' : 'text-[#94A3B8]'
                      }`}
                    >
                      Прописной
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={testPhrase}
                  onChange={(e) => setTestPhrase(e.target.value)}
                  placeholder="Введите слово или фразу для проверки..."
                  className="w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white focus:border-[#A855F7] focus:outline-none"
                />
                {repairedPreview && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#0B0F17] px-2.5 py-1.5 text-[11px]">
                    <span className="text-[#94A3B8]">
                      Результат:{' '}
                      <strong className="text-white">{repairedPreview.text}</strong>
                    </span>
                    {singleWordStatus ? (
                      <span className="rounded bg-[#10B981]/20 px-1.5 py-0.5 text-[10px] font-medium text-[#6EE7B7]">
                        В базе:{' '}
                        {singleWordStatus === 'user'
                          ? 'Обучение'
                          : singleWordStatus === 'custom'
                            ? 'Загруженный'
                            : 'Встроенный'}
                      </span>
                    ) : repairedPreview.repairedCount > 0 ? (
                      <span className="rounded bg-[#A855F7]/20 px-1.5 py-0.5 text-[10px] font-medium text-[#D8B4FE]">
                        Исправлено ({repairedPreview.repairedCount})
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
            </>
          ) : tab === 'windows' ? (
            <>
              {/* Window catalog actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#243044] bg-[#161E2E] p-3">
                <div className="space-y-0.5">
                  <div className="font-semibold text-white">Визуальный справочник окон и облачков</div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Показывает, как выглядят окна для <strong className="text-[#93C5FD]">персонажей (Авто М/Ж)</strong> и для <strong className="text-[#FCD34D]">рассказчика / Системы</strong>. Новые окна добавляются на странице кнопкой «Запомнить рамку».
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const count = exportWindowCatalogJsonFile();
                      setWindowNotice(`Скачан Manga-AI-annotations.json; в общей базе ${count} окон.`);
                    }}
                    className="flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Экспорт общего пакета</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => windowFileRef.current?.click()}
                    className="flex items-center gap-1 rounded-lg border border-[#334155] bg-[#0B0F17] px-2.5 py-1.5 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#1E293B]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Импорт общего пакета</span>
                  </button>
                  <input
                    ref={windowFileRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      void file.text().then(async (raw) => {
                        try {
                          const parsed = JSON.parse(raw) as { format?: string };
                          if (parsed.format === 'manga-ai-annotation-pack') {
                            const result = await importMangaAiAnnotationPack(file, 'merge');
                            const db = loadCorrectionsDb();
                            onUpdateCorrectionsDb(db);
                            setWindowNotice(`Общий пакет Manga AI импортирован: ${result.sharedDataKeys} разделов, ${result.imageCount} страниц, ${result.annotationCount} аннотаций.`);
                            return;
                          }
                          const res = importWindowCatalogJsonText(raw);
                          onUpdateCorrectionsDb(res.db);
                          void persistCorrectionsToServer(res.db).then((saved) => {
                            setWindowNotice(
                              saved
                                ? `Импортировано и сохранено окон: ${res.imported}.`
                                : `Импортировано окон: ${res.imported} (локально).`
                            );
                          });
                        } catch {
                          setWindowNotice('Ошибка импорта общего пакета Manga AI или старого каталога окон.');
                        }
                      });
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {windowNotice && (
                <div className="flex items-center gap-1.5 rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1.5 text-[11px] text-[#6EE7B7]">
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  <span>{windowNotice}</span>
                </div>
              )}

              {/* User custom windows */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Ваши обученные окна ({correctionsDb.frameTemplates.length})
                </div>
                {correctionsDb.frameTemplates.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#334155] bg-[#161E2E]/60 p-3 text-center text-[11px] text-[#64748B]">
                    Пока нет ваших захваченных рамок. В «Обучении» нажмите «Запомнить рамку», обведите нужное окно на странице — оно появится здесь с миниатюрой.
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {correctionsDb.frameTemplates.map((tpl) => (
                      <div
                        key={tpl.id}
                        className="flex gap-2.5 rounded-xl border border-[#243044] bg-[#161E2E] p-2.5"
                      >
                        <WindowShapePreview
                          shape={tpl.shape}
                          fingerprint={tpl.fingerprint}
                          previewDataUrl={tpl.previewDataUrl}
                        />
                        <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
                          <div className="flex items-start justify-between gap-1">
                            <input
                              type="text"
                              value={tpl.label}
                              onChange={(e) => {
                                const nextDb = updateFrameTemplate(tpl.id, {
                                  label: e.target.value,
                                });
                                onUpdateCorrectionsDb(nextDb);
                              }}
                              className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-[11.5px] font-semibold text-white hover:border-[#334155] focus:border-[#3B82F6] focus:bg-[#0B0F17] focus:outline-none"
                            />
                            <button
                              type="button"
                              aria-label="Удалить окно"
                              onClick={() => {
                                const nextDb = removeFrameTemplate(tpl.id);
                                void persistCorrectionsToServer(nextDb);
                                onUpdateCorrectionsDb(nextDb);
                                setWindowNotice(`Удалено: «${tpl.label}»`);
                              }}
                              className="shrink-0 p-0.5 text-[#64748B] hover:text-[#FCA5A5]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleRole(tpl)}
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                                tpl.role === 'neutral'
                                  ? 'bg-[#F59E0B]/20 text-[#FCD34D] hover:bg-[#F59E0B]/30'
                                  : tpl.role === 'female'
                                    ? 'bg-[#EC4899]/20 text-[#F9A8D4] hover:bg-[#EC4899]/30'
                                    : tpl.role === 'male'
                                      ? 'bg-[#38BDF8]/20 text-[#7DD3FC] hover:bg-[#38BDF8]/30'
                                      : 'bg-[#3B82F6]/20 text-[#93C5FD] hover:bg-[#3B82F6]/30'
                              }`}
                            >
                              {tpl.role === 'neutral'
                                ? 'Рассказчик'
                                : tpl.role === 'female'
                                  ? 'Женский'
                                  : tpl.role === 'male'
                                    ? 'Мужской'
                                    : 'Авто (М/Ж)'}
                            </button>
                            <select
                              value={tpl.shape ?? 'oval'}
                              onChange={(e) => {
                                const nextDb = updateFrameTemplate(tpl.id, {
                                  shape: e.target.value as FrameShape,
                                });
                                onUpdateCorrectionsDb(nextDb);
                              }}
                              className="rounded border border-[#243044] bg-[#0B0F17] px-1.5 py-0.5 text-[10px] text-[#CBD5E1] focus:outline-none"
                            >
                              {SHAPE_OPTIONS.map((sh) => (
                                <option key={sh} value={sh}>
                                  {FRAME_SHAPE_LABELS[sh]}
                                </option>
                              ))}
                            </select>
                          </div>

                          {(tpl.forceSingleBlock ||
                            (tpl.verticalMergeBoost && tpl.verticalMergeBoost > 1) ||
                            (tpl.paddingExpandPx && tpl.paddingExpandPx > 0)) && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              <span
                                className="inline-flex items-center gap-1 rounded border border-[#10B981]/35 bg-[#10B981]/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#6EE7B7]"
                                title="Строгое правило поведения для похожих замкнутых окон во всех мангах"
                              >
                                {[
                                  tpl.forceSingleBlock ? 'Единый блок' : '',
                                  tpl.verticalMergeBoost && tpl.verticalMergeBoost > 1
                                    ? `Склейка ×${tpl.verticalMergeBoost.toFixed(1)}`
                                    : '',
                                  tpl.paddingExpandPx && tpl.paddingExpandPx > 0
                                    ? `Отступ +${tpl.paddingExpandPx}px`
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join(' / ')}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextDb = updateFrameTemplate(tpl.id, {
                                    forceSingleBlock: false,
                                    verticalMergeBoost: undefined,
                                    paddingExpandPx: undefined,
                                  });
                                  onUpdateCorrectionsDb(nextDb);
                                  setWindowNotice(`Правило склейки сброшено: «${tpl.label}»`);
                                }}
                                title="Отключить правило склейки и отступа (оставив только роль и форму окна)"
                                className="rounded px-1 py-0.5 text-[9.5px] text-[#94A3B8] hover:bg-[#0B0F17] hover:text-[#FCA5A5]"
                              >
                                Сбросить правило
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Built-in visual reference catalog */}
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Справочник рамок (манга / манхва / маньхуа / LitRPG — {BUILTIN_WINDOW_CATALOG.length})
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {([
                      ['all', `Все (${BUILTIN_WINDOW_CATALOG.length})`],
                      [
                        'character',
                        `Персонажи М/Ж (${BUILTIN_WINDOW_CATALOG.filter((t) => FRAME_SHAPE_GROUPS[t.shape ?? 'oval'] === 'character').length})`,
                      ],
                      [
                        'narrator',
                        `Рассказчик (${BUILTIN_WINDOW_CATALOG.filter((t) => FRAME_SHAPE_GROUPS[t.shape ?? 'oval'] === 'narrator').length})`,
                      ],
                      [
                        'system_chat',
                        `Система / чат (${BUILTIN_WINDOW_CATALOG.filter((t) => FRAME_SHAPE_GROUPS[t.shape ?? 'oval'] === 'system_chat').length})`,
                      ],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setWindowGroupFilter(key)}
                        className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                          windowGroupFilter === key
                            ? 'bg-[#10B981] text-white'
                            : 'bg-[#0B0F17] text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {BUILTIN_WINDOW_CATALOG.filter(
                    (tpl) =>
                      windowGroupFilter === 'all' ||
                      FRAME_SHAPE_GROUPS[tpl.shape ?? 'oval'] === windowGroupFilter
                  ).map((tpl) => {
                    const alreadyAdded = customIds.has(tpl.id);
                    return (
                      <div
                        key={tpl.id}
                        className="flex gap-2.5 rounded-xl border border-[#243044] bg-[#0B0F17] p-2.5"
                      >
                        <WindowShapePreview
                          shape={tpl.shape}
                          fingerprint={tpl.fingerprint}
                        />
                        <div className="flex min-w-0 flex-1 flex-col justify-between gap-1">
                          <div>
                            <div className="text-[11.5px] font-semibold text-white">
                              {tpl.label}
                            </div>
                            {tpl.description && (
                              <div className="mt-0.5 text-[10px] leading-snug text-[#94A3B8]">
                                {tpl.description}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-1.5 pt-0.5">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                tpl.role === 'neutral'
                                  ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                                  : tpl.role === 'female'
                                    ? 'bg-[#EC4899]/20 text-[#F9A8D4]'
                                    : tpl.role === 'male'
                                      ? 'bg-[#38BDF8]/20 text-[#7DD3FC]'
                                      : 'bg-[#3B82F6]/20 text-[#93C5FD]'
                              }`}
                            >
                              {tpl.role === 'neutral'
                                ? 'Рассказчик'
                                : tpl.role === 'female'
                                  ? 'Женский'
                                  : tpl.role === 'male'
                                    ? 'Мужской'
                                    : 'Авто (М/Ж)'}
                            </span>
                            {alreadyAdded ? (
                              <span className="text-[9.5px] text-[#6EE7B7]">В правилах</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => addBuiltinToCustom(tpl)}
                                className="flex items-center gap-0.5 rounded border border-[#334155] bg-[#161E2E] px-1.5 py-0.5 text-[9.5px] font-medium text-[#E2E8F0] hover:border-[#10B981] hover:text-white"
                              >
                                <Plus className="h-2.5 w-2.5" />
                                <span>В мои правила</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            (() => {
              const genderStats = getGenderRulesStats(genderDb);
              const testRes = genderTestPhrase.trim()
                ? analyzeDialogueLine({
                    text: genderTestPhrase.trim(),
                    mode: 'fixed',
                    frameKind: 'speech',
                  })
                : null;

              const renderSideEditor = (
                side: 'male' | 'female',
                title: string,
                accentBorder: string,
                accentBadge: string,
                accentBtn: string,
                activeCategory: GenderRuleCategory,
                setActiveCategory: (cat: GenderRuleCategory) => void,
                draft: string,
                setDraft: (val: string) => void
              ) => {
                const items = genderDb[side][activeCategory];
                const handleAdd = () => {
                  const trimmed = draft.trim();
                  if (!trimmed) return;
                  const next = addGenderRuleEntry(side, activeCategory, trimmed);
                  setGenderDb(next);
                  setDraft('');
                  setGenderNotice(
                    `Обновлён ${side === 'male' ? 'мужской' : 'женский'} справочник (${GENDER_RULE_CATEGORY_LABELS[activeCategory]}).`
                  );
                };

                return (
                  <div className={`flex flex-col gap-2.5 rounded-xl border ${accentBorder} bg-[#161E2E] p-3`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-white">{title}</div>
                      <span className={`rounded px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${accentBadge}`}>
                        {side === 'male' ? genderStats.maleCount : genderStats.femaleCount} правил
                      </span>
                    </div>

                    <select
                      value={activeCategory}
                      onChange={(e) => setActiveCategory(e.target.value as GenderRuleCategory)}
                      className="w-full rounded-lg border border-[#334155] bg-[#0B0F17] px-2.5 py-1.5 text-[11px] font-medium text-white focus:outline-none"
                    >
                      {GENDER_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {GENDER_RULE_CATEGORY_LABELS[cat]} ({genderDb[side][cat].length})
                        </option>
                      ))}
                    </select>

                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAdd();
                          }
                        }}
                        placeholder="Добавить (можно через запятую)..."
                        className="min-w-0 flex-1 rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-[11px] text-white placeholder:text-[#64748B] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAdd}
                        disabled={!draft.trim()}
                        className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-40 ${accentBtn}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="max-h-52 flex-1 overflow-y-auto rounded-lg border border-[#243044] bg-[#0B0F17] p-2">
                      {items.length === 0 ? (
                        <div className="py-4 text-center text-[10.5px] text-[#64748B]">
                          Пока пусто — добавьте свои слова или фразы выше.
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {items.map((entry) => (
                            <span
                              key={entry}
                              className="inline-flex items-center gap-1 rounded-md border border-[#334155] bg-[#161E2E] px-2 py-0.5 text-[10.5px] text-[#E2E8F0]"
                            >
                              <span>{entry}</span>
                              <button
                                type="button"
                                aria-label={`Удалить ${entry}`}
                                onClick={() => {
                                  const next = removeGenderRuleEntry(side, activeCategory, entry);
                                  setGenderDb(next);
                                }}
                                className="text-[#64748B] hover:text-[#FCA5A5]"
                              >
                                <X className="h-2.5 w-2.5" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              };

              return (
                <>
                  {/* Header info & Import/Export/Reset */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#243044] bg-[#161E2E] p-3">
                    <div className="max-w-md space-y-0.5">
                      <div className="font-semibold text-white">
                        Два справочника определения голоса (Мужской / Женский)
                      </div>
                      <p className="text-[11px] leading-snug text-[#94A3B8]">
                        Если реплика неоднозначна или в ней говорят о другом человеке («моя сестра пришла», «эта девушка была права»), всегда выбирается{' '}
                        <strong className="text-[#93C5FD]">мужской голос по умолчанию</strong>.
                        Женский включается только при чётком признаке 1-го лица из женского справочника.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          exportGenderRulesJsonFile();
                          setGenderNotice('Скачан gender-rules.json.');
                        }}
                        className="flex items-center gap-1 rounded-lg bg-[#A855F7] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#9333EA]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Экспорт JSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => genderFileRef.current?.click()}
                        className="flex items-center gap-1 rounded-lg border border-[#334155] bg-[#0B0F17] px-2.5 py-1.5 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#1E293B]"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Импорт JSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const fresh = resetGenderRulesToDefaults();
                          setGenderDb(fresh);
                          setGenderNotice('Оба справочника сброшены к стандартным правилам.');
                        }}
                        className="flex items-center gap-1 rounded-lg border border-[#334155] bg-[#0B0F17] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#EF4444]/50 hover:text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Сброс</span>
                      </button>
                      <input
                        ref={genderFileRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          void file.text().then((raw) => {
                            try {
                              const next = importGenderRulesJsonText(raw);
                              setGenderDb(next);
                              const st = getGenderRulesStats(next);
                              setGenderNotice(
                                `Импортировано правил — Муж: ${st.maleCount}, Жен: ${st.femaleCount} (сохранено в public/gender-rules.json).`
                              );
                            } catch {
                              setGenderNotice('Ошибка чтения файла gender-rules.json.');
                            }
                          });
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>

                  {genderNotice && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1.5 text-[11px] text-[#6EE7B7]">
                      <Check className="h-3.5 w-3.5 shrink-0" />
                      <span>{genderNotice}</span>
                    </div>
                  )}

                  {/* Live Phrase Tester */}
                  <div className="space-y-2 rounded-xl border border-[#243044] bg-[#161E2E] p-3">
                    <div className="flex items-center gap-1.5 font-semibold text-white">
                      <Search className="h-3.5 w-3.5 text-[#A855F7]" />
                      <span>Тест определения голоса по реплике</span>
                    </div>
                    <input
                      type="text"
                      value={genderTestPhrase}
                      onChange={(e) => setGenderTestPhrase(e.target.value)}
                      placeholder="Введите реплику (например: «Я готова, пошли!» или «Моя сестра пришла.»)"
                      className="w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white focus:border-[#A855F7] focus:outline-none"
                    />
                    {testRes && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#0B0F17] px-3 py-2 text-[11px]">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-md px-2 py-0.5 font-semibold ${
                              testRes.gender === 'female'
                                ? 'bg-[#EC4899]/20 text-[#F9A8D4]'
                                : testRes.gender === 'male'
                                  ? 'bg-[#3B82F6]/20 text-[#93C5FD]'
                                  : 'bg-[#F59E0B]/20 text-[#FCD34D]'
                            }`}
                          >
                            {testRes.gender === 'female'
                              ? 'Женский'
                              : testRes.gender === 'male'
                                ? 'Мужской'
                                : 'Рассказчик'}
                          </span>
                          <span className="font-mono-tabular text-[#94A3B8]">
                            {testRes.confidence}%
                          </span>
                        </div>
                        <span className="text-[#CBD5E1]">{testRes.reason}</span>
                      </div>
                    )}
                  </div>

                  {/* Dual Male / Female Catalog Editors */}
                  <div className="grid gap-3 md:grid-cols-2">
                    {renderSideEditor(
                      'male',
                      'Мужской справочник',
                      'border-[#3B82F6]/40',
                      'bg-[#3B82F6]/20 text-[#93C5FD]',
                      'bg-[#2563EB] hover:bg-[#1D4ED8]',
                      maleCategory,
                      setMaleCategory,
                      maleDraft,
                      setMaleDraft
                    )}
                    {renderSideEditor(
                      'female',
                      'Женский справочник',
                      'border-[#EC4899]/40',
                      'bg-[#EC4899]/20 text-[#F9A8D4]',
                      'bg-[#DB2777] hover:bg-[#BE185D]',
                      femaleCategory,
                      setFemaleCategory,
                      femaleDraft,
                      setFemaleDraft
                    )}
                  </div>
                </>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
};
