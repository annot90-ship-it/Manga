import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Download,
  LayoutTemplate,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BUILTIN_WINDOW_CATALOG,
  FRAME_SHAPE_LABELS,
  exportWindowCatalogJsonFile,
  importWindowCatalogJsonText,
  recordFrameTemplate,
  removeFrameTemplate,
  updateFrameTemplate,
  type FrameShape,
  type FrameTemplate,
  type FrameTemplateRole,
  type OcrCorrectionsDatabase,
} from '../utils/ocrCorrectionsStore';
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
import { WindowShapePreview } from './WindowShapePreview';

export type CatalogModalTab = 'dictionary' | 'windows';

interface DictionaryAndWindowsModalProps {
  open: boolean;
  initialTab: CatalogModalTab;
  correctionsDb: OcrCorrectionsDatabase;
  userWords: Set<string>;
  onUpdateCorrectionsDb: (db: OcrCorrectionsDatabase) => void;
  onStatus?: (msg: string) => void;
  onClose: () => void;
}

const SHAPE_OPTIONS: FrameShape[] = [
  'oval',
  'spiky',
  'thought',
  'rect',
  'dark_box',
  'system',
  'caption',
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
  const dictFileRef = useRef<HTMLInputElement | null>(null);
  const windowFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    return subscribeDictionary(() => {
      setDictStats(getDictionaryStats());
    });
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
    const nextRole: FrameTemplateRole =
      tpl.role === 'neutral' ? 'auto_character' : 'neutral';
    const nextDb = updateFrameTemplate(tpl.id, { role: nextRole });
    onUpdateCorrectionsDb(nextDb);
    setWindowNotice(
      `«${tpl.label}» → ${nextRole === 'neutral' ? 'Рассказчик' : 'Авто (М/Ж)'}`
    );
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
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
          ) : (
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
                      setWindowNotice(`Скачан window-catalog.json (${count} окон).`);
                    }}
                    className="flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Экспорт окон</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => windowFileRef.current?.click()}
                    className="flex items-center gap-1 rounded-lg border border-[#334155] bg-[#0B0F17] px-2.5 py-1.5 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#1E293B]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Импорт окон</span>
                  </button>
                  <input
                    ref={windowFileRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      void file.text().then((raw) => {
                        try {
                          const res = importWindowCatalogJsonText(raw);
                          onUpdateCorrectionsDb(res.db);
                          setWindowNotice(`Импортировано окон: ${res.imported}.`);
                        } catch {
                          setWindowNotice('Ошибка чтения файла window-catalog.json.');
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
                                  : 'bg-[#3B82F6]/20 text-[#93C5FD] hover:bg-[#3B82F6]/30'
                              }`}
                            >
                              {tpl.role === 'neutral' ? 'Рассказчик' : 'Авто (М/Ж)'}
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
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Built-in visual reference catalog */}
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Стандартные типы окон (встроенный справочник)
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {BUILTIN_WINDOW_CATALOG.map((tpl) => {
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
                                  : 'bg-[#3B82F6]/20 text-[#93C5FD]'
                              }`}
                            >
                              {tpl.role === 'neutral' ? 'Рассказчик' : 'Авто (М/Ж)'}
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
          )}
        </div>
      </div>
    </div>
  );
};
