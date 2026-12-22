import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  HardDrive,
  RefreshCw,
  Trash2,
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
import { clearSileroOpfsCache } from '../utils/sileroOffline';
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
}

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
}) => {
  const [models, setModels] = useState<ModelReadinessItem[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);

  const fetchModelStatus = async () => {
    setLoadingModels(true);
    try {
      const res = await fetch('/api/models/status');
      if (res.ok) {
        const data = (await res.json()) as { items?: ModelReadinessItem[] };
        setModels(data.items ?? []);
      }
    } catch {
      // ignore fetch error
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
      'Локальный браузерный кэш OPFS очищен — модели подгрузятся повторно из встроенного хранилища при следующем озвучивании.'
    );
  };

  const readyCount = models.filter((m) => m.ready).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1E293B] pb-5">
        <div>
          <p className="text-xs font-medium text-[#94A3B8]">
            Конфигурация озвучки, OCR-распознавания, видеозаписи и встроенных офлайн-моделей
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            Настройки студии
          </h1>
        </div>
      </div>

      {/* Section 1: Independent Voice Tuning */}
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

      {/* AI settings and built-in reference guide */}
      <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
        <div className="border-b border-[#243044] pb-4">
          <h2 className="text-lg font-semibold text-white">Настройки ИИ и справочник</h2>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Здесь находятся основные переключатели OCR-процесса. Настройки сохраняются автоматически.
            Подробные геометрические параметры отдельных шаблонов облачков остаются в разделе обучения.
          </p>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
            <label className="block text-xs font-semibold text-[#E2E8F0]">Обработка изображения перед OCR</label>
            <select value={settings.contrastMode} onChange={(e) => update('contrastMode', e.target.value as ContrastMode)}
              className="mt-2 w-full rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-2 text-xs text-white">
              <option value="normal">Оригинал — без усиления</option>
              <option value="adaptive">Адаптивное усиление</option>
              <option value="legacy178">Жёсткий порог 178</option>
            </select>
            <p className="mt-2 text-[11px] leading-relaxed text-[#94A3B8]">
              Меняет подготовку картинки перед распознаванием. Начинайте с «Оригинал»; адаптивный режим полезен для бледных/мелких букв, а жёсткий порог — для контрастных чёрно-белых страниц.
            </p>
          </div>
          <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
            <label className="block text-xs font-semibold text-[#E2E8F0]">Выбор областей для чтения</label>
            <select value={settings.ocrSelectionMode} onChange={(e) => update('ocrSelectionMode', e.target.value as AppSettings['ocrSelectionMode'])}
              className="mt-2 w-full rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-2 text-xs text-white">
              <option value="combined">Облачка + прямоугольные панели</option>
              <option value="bubbles">Только речевые облачка</option>
              <option value="rectangles">Только прямоугольные панели</option>
            </select>
            <p className="mt-2 text-[11px] leading-relaxed text-[#94A3B8]">
              Определяет типы окон, которые попадут в очередь чтения. «Облачка + панели» — универсальный режим для диалогов, рассказчика и системных сообщений.
            </p>
          </div>
          <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3">
            <label className="block text-xs font-semibold text-[#E2E8F0]">Группировка распознанных строк</label>
            <label className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-2 text-xs text-white">
              <span>Объединять строки в реплики</span>
              <input type="checkbox" checked={settings.pipelineMode === 'fixed'}
                onChange={(e) => update('pipelineMode', (e.target.checked ? 'fixed' : 'legacy') as PipelineMode)}
                className="h-4 w-4 accent-[#2563EB]" />
            </label>
            <p className="mt-2 text-[11px] leading-relaxed text-[#94A3B8]">
              Включённый режим старается собрать несколько строк одного окна в цельную реплику. Выключайте только для сравнения, если строки склеиваются неверно.
            </p>
          </div>
        </div>
        <div className="mt-4 rounded-lg border border-[#243044] bg-[#0B0F17] p-4">
          <h3 className="text-sm font-semibold text-white">Краткий справочник: что проверять при настройке</h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><p className="text-xs font-medium text-[#CBD5E1]">Пропущены бледные или мелкие буквы</p><p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">Сравните «Оригинал» и «Адаптивное усиление». Увеличение контраста может проявить текст, но иногда усиливает шум и фоновые штрихи.</p></div>
            <div><p className="text-xs font-medium text-[#CBD5E1]">Читаются символы или элементы рисунка</p><p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">Сначала ограничьте тип окон режимом «Только облачка» и проверьте границы в обучении. Не снижайте фильтры шума вслепую: это может добавить ложные реплики.</p></div>
            <div><p className="text-xs font-medium text-[#CBD5E1]">Потеряны строки в прямоугольнике рассказчика</p><p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">Выберите «Облачка + панели» и проверьте геометрию конкретного шаблона. Для панели используйте прямоугольное окно, не речевое облачко.</p></div>
            <div><p className="text-xs font-medium text-[#CBD5E1]">Одна реплика распалась на отдельные строки</p><p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">Проверьте группировку строк и шаблон окна. Она рассчитана на объединение текста внутри одного окна, но не должна соединять соседние реплики.</p></div>
          </div>
          <p className="mt-3 border-t border-[#243044] pt-3 text-[10px] leading-relaxed text-[#64748B]">
            Критерии — ориентиры для диагностики, а не гарантированные пороги точности. Для отдельных облачков доступны более точные отступы, ограничение расширения и зазор до соседних окон в рабочем окне обучения.
          </p>
        </div>
      </section>

      {/* Section 2 & 3: OCR, Reading & Recording Settings */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
          <h2 className="text-lg font-semibold text-white">
            Распознавание (OCR) и чтение
          </h2>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Параметры по умолчанию для читалки и захваченных страниц из браузера.
          </p>

          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">
                  Язык OCR по умолчанию
                </label>
                <select
                  value={settings.defaultOcrLang}
                  onChange={(e) =>
                    update('defaultOcrLang', e.target.value as OcrLanguage)
                  }
                  className="mt-1 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="rus">Русский (rus)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">
                  Направление чтения
                </label>
                <select
                  value={settings.defaultDirection}
                  onChange={(e) =>
                    update('defaultDirection', e.target.value as ReadingDirection)
                  }
                  className="mt-1 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="vertical">Манхва · Сверху вниз</option>
                  <option value="rtl">Манга · Справа налево</option>
                  <option value="ltr">Маньхуа · Слева направо</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">
                  Режим диктора
                </label>
                <select
                  value={settings.voiceMode}
                  onChange={(e) => update('voiceMode', e.target.value as VoiceMode)}
                  className="mt-1 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="auto">Авто (Ж / М / Рассказчик)</option>
                  <option value="female">Только женский голос</option>
                  <option value="male">Только мужской голос</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">
                  Предобработка контраста
                </label>
                <select
                  value={settings.contrastMode}
                  onChange={(e) => update('contrastMode', e.target.value as ContrastMode)}
                  className="mt-1 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="normal">Оригинал страницы</option>
                  <option value="adaptive">Адаптивное усиление текста</option>
                  <option value="legacy178">Жёсткий порог 178</option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
                <span>Общий темп речи</span>
                <span className="font-mono-tabular font-semibold text-white">
                  {settings.speechRate.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min="0.75"
                max="1.4"
                step="0.05"
                value={settings.speechRate}
                onChange={(e) => update('speechRate', parseFloat(e.target.value))}
                className="mt-1.5 w-full accent-[#2563EB]"
              />
            </div>

            <div className="space-y-2.5 border-t border-[#243044] pt-3">
              <label className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]">
                <span>Эмоциональная окраска интонации (крик, вопрос, шёпот)</span>
                <input
                  type="checkbox"
                  checked={settings.expressiveMode}
                  onChange={(e) => update('expressiveMode', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#2563EB]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]">
                <span>ИИ-группировка облачков (озвучка кружочков / рассказчик)</span>
                <input
                  type="checkbox"
                  checked={settings.pipelineMode === 'fixed'}
                  onChange={(e) =>
                    update('pipelineMode', (e.target.checked ? 'fixed' : 'legacy') as PipelineMode)
                  }
                  className="h-4 w-4 rounded accent-[#2563EB]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]">
                <span>Автоматически озвучивать после захвата картинки в браузере</span>
                <input
                  type="checkbox"
                  checked={settings.autoSpeakOnCapture}
                  onChange={(e) => update('autoSpeakOnCapture', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#2563EB]"
                />
              </label>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
          <h2 className="text-lg font-semibold text-white">
            Настройка видео и записи
          </h2>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Запись экрана манги вместе с активной озвучкой из очереди: выберите разрешение, частоту кадров и качество.
          </p>

          <div className="mt-4 space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1]">
                Разрешение видеозаписи
              </label>
              <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                    className={`rounded-lg border px-3 py-2 text-left transition-colors ${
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">
                  Частота кадров (FPS)
                </label>
                <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                  {([24, 30, 60] as const).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() => update('videoFps', fps)}
                      className={`rounded-lg border px-2 py-1.5 font-mono-tabular text-xs font-semibold transition-colors ${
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
                  onChange={(e) =>
                    update('videoBitrateMbps', parseFloat(e.target.value))
                  }
                  className="mt-2.5 w-full accent-[#2563EB]"
                />
              </div>
            </div>

            <div className="space-y-2.5 border-t border-[#243044] pt-3">
              <label className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]">
                <span>Налагать субтитры с ролью диктора в видеофайле</span>
                <input
                  type="checkbox"
                  checked={settings.burnSubtitlesInVideo}
                  onChange={(e) => update('burnSubtitlesInVideo', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#2563EB]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]">
                <span>Подсвечивать активное облачко речи на странице в видео</span>
                <input
                  type="checkbox"
                  checked={settings.highlightBubbleInVideo}
                  onChange={(e) => update('highlightBubbleInVideo', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#2563EB]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]">
                <span>Автосохранять захваченные картинки манги в «Сохранённые»</span>
                <input
                  type="checkbox"
                  checked={settings.autoSaveCapturedImages}
                  onChange={(e) => update('autoSaveCapturedImages', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#2563EB]"
                />
              </label>
            </div>
          </div>
        </section>
      </div>

      {/* Section 4: Pre-bundled Offline Models */}
      <section className="rounded-xl border border-[#243044] bg-[#161E2E] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#243044] pb-4">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-5 w-5 text-[#3B82F6]" />
            <div>
              <h2 className="text-lg font-semibold text-white">
                Встроенные офлайн-модели (готовы внутри программы)
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Голосовая модель Silero и русский словарь OCR упакованы в сборку и работают офлайн.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchModelStatus}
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
              <div className="flex items-center gap-1 shrink-0 text-xs font-semibold">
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
  );
};
