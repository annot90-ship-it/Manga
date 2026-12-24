import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  CircleHelp,
  Film,
  HardDrive,
  Keyboard,
  RefreshCw,
  ScanText,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  AppSettings,
  ContrastMode,
  ModelReadinessItem,
  OcrLanguage,
  PipelineMode,
  ReadingDirection,
  VoiceMode,
} from '../types/manga';
import { fetchOfflineSttStatus, type OfflineSttStatus } from '../utils/offlineStt';
import { clearSileroOpfsCache } from '../utils/sileroOffline';
import { fetchVisualModelStatus, type VisualModelStatus } from '../utils/visualModelInference';
import type { SpeakerGender } from '../utils/voiceAi';
import type { VoiceProfilesMap, VoiceRoleProfile } from '../utils/voiceProfiles';
import { VoiceTuningPanels } from './VoiceTuningPanels';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  voiceProfiles: VoiceProfilesMap;
  activeTestGender: SpeakerGender | null;
  onUpdateVoiceProfile: (gender: SpeakerGender, next: VoiceRoleProfile) => void;
  onResetVoiceProfile: (gender: SpeakerGender) => void;
  onResetAllVoiceProfiles: () => void;
  onTestRole: (gender: SpeakerGender, customText?: string) => void;
  onTestAllThree: () => void;
  onStopSpeech: () => void;
  isDark: boolean;
  onToggleDark: () => void;
  onOpenBubbleTraining?: () => void;
  onOpenMangaAi?: () => void;
}

type SettingsTab = 'voice' | 'ocr' | 'video' | 'models';

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string; desc: string; icon: React.ReactNode }> = [
  { id: 'voice', label: 'Озвучка и голоса', desc: 'Тембр, скорость и роли', icon: <Volume2 className="h-4 w-4" /> },
  { id: 'ocr', label: 'OCR и чтение', desc: 'Контраст, рамки и автоскролл', icon: <ScanText className="h-4 w-4" /> },
  { id: 'video', label: 'Видео и запись', desc: 'Качество MP4 и субтитры', icon: <Film className="h-4 w-4" /> },
  { id: 'models', label: 'Модели и ИИ', desc: 'Офлайн-файлы и обучение', icon: <HardDrive className="h-4 w-4" /> },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  voiceProfiles,
  activeTestGender,
  onUpdateVoiceProfile,
  onResetVoiceProfile,
  onResetAllVoiceProfiles,
  onTestRole,
  onTestAllThree,
  onStopSpeech,
  onOpenBubbleTraining,
  onOpenMangaAi,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('voice');
  const [models, setModels] = useState<ModelReadinessItem[]>([]);
  const [sttStatus, setSttStatus] = useState<OfflineSttStatus | null>(null);
  const [visualStatus, setVisualStatus] = useState<VisualModelStatus | null>(null);
  const [loadingModels, setLoadingModels] = useState(true);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);

  const fetchModelStatus = async () => {
    setLoadingModels(true);
    try {
      const [res, stt, visual] = await Promise.all([
        fetch('/api/models/status').catch(() => null),
        fetchOfflineSttStatus().catch(() => null),
        fetchVisualModelStatus().catch(() => null),
      ]);
      if (res && res.ok) {
        const data = (await res.json()) as { items?: ModelReadinessItem[] };
        setModels(data.items ?? []);
      }
      setSttStatus(stt);
      setVisualStatus(visual);
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    void fetchModelStatus();
  }, []);

  const update = <K extends keyof AppSettings>(key: K, val: AppSettings[K]) => {
    onUpdateSettings({ ...settings, [key]: val });
  };

  const handleClearOpfs = async () => {
    await clearSileroOpfsCache();
    setCacheMessage(
      'Локальный кэш OPFS очищен — модели подгрузятся повторно из встроенного хранилища при следующем озвучивании.'
    );
  };

  const readyCount = models.filter((m) => m.ready).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1E293B] pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Настройки студии
          </h1>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Все параметры сохраняются автоматически и работают полностью офлайн
          </p>
        </div>
      </div>

      {/* Clear section tabs */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {SETTINGS_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                active
                  ? 'border-[#2563EB] bg-[#2563EB]/15 text-white'
                  : 'border-[#243044] bg-[#111722] text-[#CBD5E1] hover:border-[#334155] hover:bg-[#161E2E]'
              }`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  active ? 'bg-[#2563EB] text-white' : 'bg-[#161E2E] text-[#60A5FA]'
                }`}
              >
                {tab.icon}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold">{tab.label}</span>
                <span className="block truncate text-[10px] text-[#94A3B8]">{tab.desc}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Озвучка и голоса */}
      {activeTab === 'voice' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
            <h2 className="text-base font-semibold text-white">Общие параметры озвучки</h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Базовый выбор диктора и скорости чтения для всех страниц в читалке.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">
                  Режим диктора
                </label>
                <select
                  value={settings.voiceMode}
                  onChange={(e) => update('voiceMode', e.target.value as VoiceMode)}
                  className="mt-1.5 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="auto">Авто (Ж / М / Рассказчик)</option>
                  <option value="female">Только женский голос</option>
                  <option value="male">Только мужской голос</option>
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
                  <span>Общий темп речи</span>
                  <span className="font-mono-tabular font-semibold text-white">
                    {settings.speechRate.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min="0.75"
                  max="1.4"
                  step="0.05"
                  value={settings.speechRate}
                  onChange={(e) => update('speechRate', parseFloat(e.target.value))}
                  className="mt-3 w-full accent-[#2563EB]"
                />
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3.5 py-2.5 text-xs text-[#E2E8F0]">
                <span>
                  <span className="block font-medium">Живая интонация</span>
                  <span className="text-[10px] text-[#94A3B8]">Крик, вопрос, шёпот</span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.expressiveMode}
                  onChange={(e) => update('expressiveMode', e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>
            </div>
          </section>

          <VoiceTuningPanels
            profiles={voiceProfiles}
            activeTestGender={activeTestGender}
            onUpdateProfile={onUpdateVoiceProfile}
            onResetProfile={onResetVoiceProfile}
            onResetAll={onResetAllVoiceProfiles}
            onTestRole={onTestRole}
            onTestAllThree={onTestAllThree}
            onStopSpeech={onStopSpeech}
          />
        </div>
      )}

      {/* TAB 2: OCR и чтение */}
      {activeTab === 'ocr' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
            <h2 className="text-base font-semibold text-white">Распознавание текста (OCR)</h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Основные параметры сканирования страниц. Тонкая геометрия отдельных облачков и рамок настраивается в разделе «Обучение распознаванию».
            </p>

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">Язык OCR</label>
                <select
                  value={settings.defaultOcrLang}
                  onChange={(e) => update('defaultOcrLang', e.target.value as OcrLanguage)}
                  className="mt-1.5 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="rus">Русский (rus)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">Направление чтения</label>
                <select
                  value={settings.defaultDirection}
                  onChange={(e) => update('defaultDirection', e.target.value as ReadingDirection)}
                  className="mt-1.5 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="vertical">Манхва · Сверху вниз</option>
                  <option value="rtl">Манга · Справа налево</option>
                  <option value="ltr">Маньхуа · Слева направо</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">Какие окна искать</label>
                <select
                  value={settings.ocrSelectionMode}
                  onChange={(e) => update('ocrSelectionMode', e.target.value as AppSettings['ocrSelectionMode'])}
                  className="mt-1.5 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="combined">Облачка и панели</option>
                  <option value="bubbles">Только облачка</option>
                  <option value="rectangles">Только прямоугольные рамки</option>
                  <option value="all_rectangles">Все найденные области</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">Контраст перед OCR</label>
                <select
                  value={settings.contrastMode}
                  onChange={(e) => update('contrastMode', e.target.value as ContrastMode)}
                  className="mt-1.5 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="normal">Оригинал (без усиления)</option>
                  <option value="adaptive">Адаптивное усиление</option>
                  <option value="legacy178">Жёсткий порог 178</option>
                </select>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#243044] pt-4 md:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3.5 py-3 text-xs text-[#E2E8F0]">
                <span>
                  <span className="block font-medium">Объединять строки в цельную реплику</span>
                  <span className="text-[10px] text-[#94A3B8]">Выключайте только для сравнения, если строки склеиваются неверно</span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.pipelineMode === 'fixed'}
                  onChange={(e) => update('pipelineMode', (e.target.checked ? 'fixed' : 'legacy') as PipelineMode)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3.5 py-3 text-xs text-[#E2E8F0]">
                <span>
                  <span className="block font-medium">Офлайн ONNX-сегментация вместо классического OCR</span>
                  <span className="text-[10px] text-[#94A3B8]">
                    {visualStatus?.available
                      ? 'Обученная модель visual-model.onnx найдена'
                      : 'Сначала обучите или импортируйте .onnx во вкладке «Обучение распознаванию»'}
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.detectionEngine === 'onnx_segmentation'}
                  disabled={!visualStatus?.available}
                  onChange={(e) =>
                    update('detectionEngine', e.target.checked ? 'onnx_segmentation' : 'classic_ocr')
                  }
                  className="h-4 w-4 accent-[#2563EB] disabled:opacity-40"
                />
              </label>
            </div>
          </section>

          <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
            <h2 className="text-base font-semibold text-white">Чтение и отображение</h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Управляют отображением субтитров, подсветки и автопрокрутки во время чтения.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3.5 py-3 text-xs text-[#E2E8F0]">
                <span>
                  <span className="block font-medium">Автопрокрутка при озвучке</span>
                  <span className="text-[10px] text-[#94A3B8]">Плавно переносит экран к следующей озвучиваемой реплике</span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.autoScrollEnabled}
                  onChange={(e) => update('autoScrollEnabled', e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[#2563EB]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3.5 py-3 text-xs text-[#E2E8F0]">
                <span>
                  <span className="block font-medium">Показывать субтитры</span>
                  <span className="text-[10px] text-[#94A3B8]">Отображает текст текущей реплики внизу экрана</span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.showSubtitles}
                  onChange={(e) => update('showSubtitles', e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[#2563EB]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3.5 py-3 text-xs text-[#E2E8F0]">
                <span>
                  <span className="block font-medium">Подсвечивать активную реплику</span>
                  <span className="text-[10px] text-[#94A3B8]">Если выключено, автопереход не окрашивает окно в синий цвет</span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.highlightCurrentLine}
                  onChange={(e) => update('highlightCurrentLine', e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[#2563EB]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3.5 py-3 text-xs text-[#E2E8F0]">
                <span>
                  <span className="block font-medium">Автосохранение захваченных снимков</span>
                  <span className="text-[10px] text-[#94A3B8]">Автоматически добавляет снимки из читалки в раздел «Сохранённое»</span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.autoSaveCapturedImages}
                  onChange={(e) => update('autoSaveCapturedImages', e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[#2563EB]"
                />
              </label>
            </div>
          </section>

          <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
            <div className="flex items-center gap-2 text-base font-semibold text-white">
              <Keyboard className="h-4 w-4 text-[#60A5FA]" />
              <h2>Горячие клавиши и управление</h2>
            </div>
            <div className="mt-3 space-y-2 text-xs text-[#CBD5E1]">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                <span>Запуск / пауза выбранной реплики из очереди</span>
                <kbd className="shrink-0 rounded border border-[#334155] bg-[#161E2E] px-2 py-1 font-mono text-[10.5px]">
                  Enter / Space
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                <span>Изменение масштаба страницы</span>
                <kbd className="shrink-0 rounded border border-[#334155] bg-[#161E2E] px-2 py-1 font-mono text-[10.5px]">
                  Ctrl + колесо мыши
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                <span>Офлайн голосовой набор в чате Manga AI</span>
                <kbd className="shrink-0 rounded border border-[#334155] bg-[#161E2E] px-2 py-1 font-mono text-[10.5px]">
                  Значок микрофона
                </kbd>
              </div>
              <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3 text-[11px] leading-relaxed text-[#94A3B8]">
                <CircleHelp className="mr-1.5 inline h-3.5 w-3.5 text-[#60A5FA]" />
                Это встроенные сочетания интерфейса — здесь они приведены как справка.
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-[#243044] bg-[#111722] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <BookOpen className="h-4 w-4 text-[#60A5FA]" />
              <span>Шпаргалка по диагностике OCR</span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                <p className="text-xs font-medium text-[#E2E8F0]">Пропущены мелкие или бледные буквы</p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                  Переключите контраст с «Оригинал» на «Адаптивное усиление». Для резкой чёрно-белой манги попробуйте «Жёсткий порог 178».
                </p>
              </div>
              <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                <p className="text-xs font-medium text-[#E2E8F0]">Читаются рисунки или звуковые эффекты</p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                  Выберите режим «Только облачка» и проверьте отступы в разделе «Обучение распознаванию».
                </p>
              </div>
              <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                <p className="text-xs font-medium text-[#E2E8F0]">Пропал текст рассказчика в прямоугольнике</p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                  Включите «Облачка и панели» — режим «Только облачка» намеренно пропускает квадратные плашки.
                </p>
              </div>
              <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                <p className="text-xs font-medium text-[#E2E8F0]">Одна реплика распалась на несколько</p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                  Убедитесь, что включена опция «Объединять строки в цельную реплику», и проверьте правило нужного облачка.
                </p>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Видео и запись */}
      {activeTab === 'video' && (
        <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
          <h2 className="text-base font-semibold text-white">Настройка видео и записи</h2>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Запись экрана манги вместе с озвучкой из очереди: выберите формат, частоту кадров и битрейт.
          </p>

          <div className="mt-4 space-y-5">
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1]">Разрешение видеозаписи</label>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {(
                  [
                    { id: '720p', label: 'HD 1280×720', sub: 'Горизонтальное 16:9' },
                    { id: '1080p', label: 'Full HD 1920×1080', sub: 'Горизонтальное 16:9' },
                    { id: '720p_vertical', label: '720×1280', sub: 'Вертикальное 9:16' },
                    { id: '1080p_vertical', label: '1080×1920', sub: 'Shorts / Reels 9:16' },
                    { id: 'viewport', label: 'Размер экрана', sub: 'Как в окне читалки' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => update('videoQuality', preset.id)}
                    className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      settings.videoQuality === preset.id
                        ? 'border-[#2563EB] bg-[#2563EB]/20 text-white'
                        : 'border-[#243044] bg-[#0B0F17] text-[#CBD5E1] hover:bg-[#1E293B]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{preset.label}</div>
                    <div className="text-[10px] text-[#94A3B8]">{preset.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">Частота кадров (FPS)</label>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {([24, 30, 60] as const).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() => update('videoFps', fps)}
                      className={`rounded-lg border px-2 py-2 font-mono-tabular text-xs font-semibold transition-colors ${
                        settings.videoFps === fps
                          ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#60A5FA]'
                          : 'border-[#243044] bg-[#0B0F17] text-[#CBD5E1] hover:bg-[#1E293B]'
                      }`}
                    >
                      {fps}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
                  <span>Битрейт</span>
                  <span className="font-mono-tabular font-semibold text-white">
                    {settings.videoBitrateMbps.toFixed(1)} Мбит/с
                  </span>
                </div>
                <input
                  type="range"
                  min="2"
                  max="12"
                  step="0.5"
                  value={settings.videoBitrateMbps}
                  onChange={(e) => update('videoBitrateMbps', parseFloat(e.target.value))}
                  className="mt-3 w-full accent-[#2563EB]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 border-t border-[#243044] pt-4 md:grid-cols-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2.5 text-xs text-[#E2E8F0]">
                <span>Вшивать субтитры в видео</span>
                <input
                  type="checkbox"
                  checked={settings.burnSubtitlesInVideo}
                  onChange={(e) => update('burnSubtitlesInVideo', e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2.5 text-xs text-[#E2E8F0]">
                <span>Подсвечивать облачко в видео</span>
                <input
                  type="checkbox"
                  checked={settings.highlightBubbleInVideo}
                  onChange={(e) => update('highlightBubbleInVideo', e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2.5 text-xs text-[#E2E8F0]">
                <span>Автосохранять снимки страниц</span>
                <input
                  type="checkbox"
                  checked={settings.autoSaveCapturedImages}
                  onChange={(e) => update('autoSaveCapturedImages', e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>
            </div>
          </div>
        </section>
      )}

      {/* TAB 4: Модели и ИИ (+ справочник по локальному обучению визуальной модели) */}
      {activeTab === 'models' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-[#2563EB]/35 bg-[#0F1B2E] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2563EB]/20 text-[#60A5FA]">
                  <BrainCircuit className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Как устроено локальное обучение визуальной модели
                  </h2>
                  <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#CBD5E1]">
                    В программе есть <strong>две разные модели ИИ</strong>: языковая модель <strong>Qwen</strong> отвечает в чате Manga AI, а визуальная модель <strong>visual-model.onnx</strong> учится находить на картинках облачка, панели рассказчика, лица и отбрасывать фон.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {onOpenBubbleTraining && (
                  <button
                    type="button"
                    onClick={onOpenBubbleTraining}
                    className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                  >
                    <span>Открыть обучение облачков</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
                {onOpenMangaAi && (
                  <button
                    type="button"
                    onClick={onOpenMangaAi}
                    className="flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#1E293B]"
                  >
                    <span>Чат Manga AI</span>
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {[
                { step: 'Шаг 1', title: 'Выберите страницы', text: 'Откройте «Обучение распознаванию», выберите мангу и нужную страницу (или все страницы).' },
                { step: 'Шаг 2', title: 'Разметьте области', text: 'Обведите точками облачка, плашки, лица или фон. Сохраните как подтверждённую разметку.' },
                { step: 'Шаг 3', title: 'Соберите пакет', text: 'Нажмите «Экспорт набора (.json)». Для честного обучения нужно минимум 3 разные манги.' },
                { step: 'Шаг 4', title: 'Запустите обучение', text: 'Обучите локально (Python + PyTorch) либо бесплатно на GPU через готовый блокнот Google Colab.' },
                { step: 'Шаг 5', title: 'Подключите .onnx', text: 'Импортируйте visual-model.onnx и включите движок «Офлайн ONNX-сегментация».' },
              ].map((item) => (
                <div key={item.step} className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
                  <div className="font-mono-tabular text-[10px] font-semibold text-[#60A5FA]">{item.step}</div>
                  <div className="mt-1 text-xs font-semibold text-white">{item.title}</div>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-[#94A3B8]">{item.text}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#243044] pb-4">
              <div className="flex items-center gap-2.5">
                <HardDrive className="h-5 w-5 text-[#3B82F6]" />
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Встроенные офлайн-модели
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Озвучка Silero, русский OCR, голосовой ввод Vosk RU и языковая модель Manga AI.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchModelStatus()}
                  className="flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1E293B]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
                  <span>Проверить ({readyCount}/{models.length})</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearOpfs}
                  className="flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E293B]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Сбросить кэш OPFS</span>
                </button>
              </div>
            </div>

            {cacheMessage && (
              <div className="mt-3 rounded-lg border border-[#22C55E]/30 bg-[#22C55E]/10 px-3 py-2 text-xs text-[#4ADE80]">
                {cacheMessage}
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {/* Встроенный офлайн-голосовой ввод */}
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-white">Vosk Small RU (речь → текст)</div>
                  <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Встроена · <span className="font-mono-tabular">44 МБ</span>
                  </div>
                </div>
                <span className={`shrink-0 text-xs font-semibold ${sttStatus?.installed || sttStatus?.cachedInBrowser ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}`}>
                  {sttStatus?.installed || sttStatus?.cachedInBrowser ? 'Готова' : 'Ожидает'}
                </span>
              </div>

              {/* Визуальная ONNX модель */}
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-white">Визуальная модель (.onnx)</div>
                  <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Облачка и лица · {visualStatus?.available ? `${visualStatus.sizeMb} МБ` : 'не загружена'}
                  </div>
                </div>
                <span className={`shrink-0 text-xs font-semibold ${visualStatus?.available ? 'text-[#4ADE80]' : 'text-[#94A3B8]'}`}>
                  {visualStatus?.available ? 'Готова' : 'Опц.'}
                </span>
              </div>

              {models.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-white">
                      {item.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                      {item.group} · <span className="font-mono-tabular">{item.sizeMb} МБ</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 text-xs font-semibold">
                    {item.ready ? (
                      <span className="flex items-center gap-1 text-[#4ADE80]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Готова</span>
                      </span>
                    ) : (
                      <span className="text-[#FBBF24]">Ожидает</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
