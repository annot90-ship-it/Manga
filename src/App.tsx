import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  BrainCircuit,
  Folder,
  FolderHeart,
  FolderOpen,
  Globe,
  GraduationCap,
  Info,
  Link2,
  Settings as SettingsIcon,
  ScanText,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { BrowserWorkspace } from './components/BrowserWorkspace';
import { BubbleTrainingWorkspace } from './components/BubbleTrainingWorkspace';
import { LibraryExplorerView } from './components/LibraryExplorerView';
import { MangaAIWorkspace } from './components/MangaAIWorkspace';
import { ReaderWorkspace } from './components/ReaderWorkspace';
import { SavedMediaView } from './components/SavedMediaView';
import { SettingsView } from './components/SettingsView';
import { TopBar } from './components/TopBar';
import { DEMO_SERIES } from './data/demoSeries';
import { APP_VERSION_LABEL } from './version';
import type {
  AppSettings,
  AppTab,
  BubbleOverlay,
  ComicSeries,
  LibraryFileItem,
  LibraryFolder,
  LibraryFolderKind,
  MangaAIReaderSnapshot,
  SavedMediaItem,
  SavedMediaKind,
} from './types/manga';
import { loadAppSettings, saveAppSettings } from './utils/appSettings';
import { loadBundledCorrectionsOnce } from './utils/ocrCorrectionsStore';
import { loadGenderRulesOnce } from './utils/genderRulesStore';
import { loadCustomDictionaryOnce } from './utils/russianMangaDict';
import {
  addLibraryFiles,
  buildComicSeriesFromLibraryFolder,
  collectDescendantFolderIds,
  createLibraryFolder,
  deleteLibraryFile,
  deleteLibraryFolderTree,
  listLibraryData,
  seedLibrarySampleIfNeeded,
  updateLibraryFile,
  updateLibraryFolder,
} from './utils/libraryStore';
import {
  addSavedItem,
  clearAllSavedItems,
  deleteSavedItem,
  listSavedItems,
  renameSavedItem,
} from './utils/savedStore';
import { speakBlocks, stopAllSpeech } from './utils/ttsEngine';
import type { SpeakerGender } from './utils/voiceAi';
import {
  DEFAULT_VOICE_PROFILES,
  VOICE_ROLE_META,
  loadVoiceProfiles,
  saveVoiceProfiles,
  type VoiceProfilesMap,
  type VoiceRoleProfile,
} from './utils/voiceProfiles';

const PROGRESS_STORAGE_KEY = 'mangareader_progress_v1';
const THEME_STORAGE_KEY = 'mangareader_theme_v1';

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('reader');
  const [seriesList, setSeriesList] = useState<ComicSeries[]>(DEMO_SERIES);
  const [selectedSeriesId, setSelectedSeriesId] = useState<string>(DEMO_SERIES[0].id);
  const [pageIndex, setPageIndex] = useState<number>(0);
  const [aiReaderSnapshot, setAiReaderSnapshot] = useState<MangaAIReaderSnapshot | null>(null);

  // Dark studio mode is the default aesthetic
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  const [progressMap, setProgressMap] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  });

  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfilesMap>(() =>
    loadVoiceProfiles()
  );
  const [activeTestGender, setActiveTestGender] = useState<SpeakerGender | null>(null);

  const [savedItems, setSavedItems] = useState<SavedMediaItem[]>([]);
  const [savedFilter, setSavedFilter] = useState<'all' | SavedMediaKind>('all');
  const [confirmClearSaved, setConfirmClearSaved] = useState(false);

  // Persistent IndexedDB Windows-Explorer Library state
  const [libraryFolders, setLibraryFolders] = useState<LibraryFolder[]>([]);
  const [libraryFiles, setLibraryFiles] = useState<LibraryFileItem[]>([]);
  const [currentLibraryFolderId, setCurrentLibraryFolderId] = useState<string | null>(
    null
  );

  const [showAddMangaModal, setShowAddMangaModal] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);

  useEffect(() => {
    void loadBundledCorrectionsOnce();
    void loadCustomDictionaryOnce();
    void loadGenderRulesOnce();
    document.title = `Manga-Озвучка ${APP_VERSION_LABEL} — Чтение, обучение и офлайн-озвучка манги`;
  }, []);
  const [addMangaUrl, setAddMangaUrl] = useState('');
  const [externalBrowserUrl, setExternalBrowserUrl] = useState<string | null>(null);

  const [leftSidebarSlot, setLeftSidebarSlot] = useState<HTMLDivElement | null>(null);
  const [rightSidebarSlot, setRightSidebarSlot] = useState<HTMLDivElement | null>(null);
  const [mobilePane, setMobilePane] = useState<'left' | 'main' | 'right'>('main');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage quota errors
    }
  }, [isDark]);

  const refreshLibrary = async () => {
    try {
      const data = await listLibraryData();
      setLibraryFolders(data.folders);
      setLibraryFiles(data.files);
      return data;
    } catch {
      return { folders: [] as LibraryFolder[], files: [] as LibraryFileItem[] };
    }
  };

  useEffect(() => {
    void listSavedItems()
      .then((items) => setSavedItems(items))
      .catch(() => {});

    const sampleUrl = DEMO_SERIES[0]?.pages[0]?.imageSrc;
    void (sampleUrl ? seedLibrarySampleIfNeeded(sampleUrl) : Promise.resolve())
      .then(() => refreshLibrary())
      .catch(() => {});
  }, []);

  const handleUpdateSettings = (next: AppSettings) => {
    setSettings(next);
    saveAppSettings(next);
  };

  const handleUpdateVoiceProfile = (gender: SpeakerGender, next: VoiceRoleProfile) => {
    setVoiceProfiles((prev) => {
      const updated = { ...prev, [gender]: next };
      saveVoiceProfiles(updated);
      return updated;
    });
  };

  const handleResetVoiceProfile = (gender: SpeakerGender) => {
    handleUpdateVoiceProfile(gender, { ...DEFAULT_VOICE_PROFILES[gender] });
  };

  const handleResetAllVoiceProfiles = () => {
    const fresh: VoiceProfilesMap = {
      female: { ...DEFAULT_VOICE_PROFILES.female },
      male: { ...DEFAULT_VOICE_PROFILES.male },
      neutral: { ...DEFAULT_VOICE_PROFILES.neutral },
    };
    setVoiceProfiles(fresh);
    saveVoiceProfiles(fresh);
  };

  const handleTestRole = (gender: SpeakerGender, customText?: string) => {
    const meta = VOICE_ROLE_META.find((m) => m.gender === gender)!;
    const text = customText || meta.sampleText;
    setActiveTestGender(gender);
    speakBlocks({
      blocks: [{ id: 1, text, gender, emotion: 'calm' }],
      lang: 'rus',
      voiceMode: 'auto',
      rate: settings.speechRate,
      voiceProfiles,
      expressiveMode: settings.expressiveMode,
      onFinish: () => setActiveTestGender(null),
      onError: () => setActiveTestGender(null),
    });
  };

  const handleTestAllThree = () => {
    setActiveTestGender('female');
    speakBlocks({
      blocks: VOICE_ROLE_META.map((m, idx) => ({
        id: idx + 1,
        text: m.sampleText,
        gender: m.gender,
        emotion: m.gender === 'neutral' ? 'narration' : 'calm',
      })),
      lang: 'rus',
      voiceMode: 'auto',
      rate: settings.speechRate,
      voiceProfiles,
      expressiveMode: settings.expressiveMode,
      onBlockStart: (id) => {
        const g = VOICE_ROLE_META[id - 1]?.gender ?? null;
        setActiveTestGender(g);
      },
      onFinish: () => setActiveTestGender(null),
      onError: () => setActiveTestGender(null),
    });
  };

  const updateProgress = (seriesId: string, nextPage: number) => {
    setPageIndex(nextPage);
    setProgressMap((prev) => {
      const updated = { ...prev, [seriesId]: nextPage };
      try {
        localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // Ignore storage quota errors
      }
      return updated;
    });
  };

  const handleUpdatePageBubbles = (
    seriesId: string,
    pageId: string,
    bubbles: BubbleOverlay[]
  ) => {
    setSeriesList((prev) =>
      prev.map((series) =>
        series.id !== seriesId
          ? series
          : {
              ...series,
              pages: series.pages.map((p) =>
                p.id === pageId ? { ...p, bubbles } : p
              ),
            }
      )
    );
  };

  const openSeriesInReader = (series: ComicSeries, startPage = 0) => {
    stopAllSpeech();
    setSeriesList((prev) => [
      series,
      ...prev.filter((s) => !DEMO_SERIES.some((demo) => demo.id === s.id)),
    ]);
    setSelectedSeriesId(series.id);
    updateProgress(series.id, startPage);
    setShowAddMangaModal(false);
    setActiveTab('reader');
    setMobilePane('main');
  };

  const handleOpenLibraryFolderInReader = (
    folderId: string | null,
    startFileId?: string,
    overrideFolders?: LibraryFolder[],
    overrideFiles?: LibraryFileItem[]
  ) => {
    const foldersSrc = overrideFolders ?? libraryFolders;
    const filesSrc = overrideFiles ?? libraryFiles;
    const built = buildComicSeriesFromLibraryFolder({
      folderId,
      startFileId,
      folders: foldersSrc,
      files: filesSrc,
      settings,
    });
    if (!built) return;
    openSeriesInReader(built.series, built.startIndex);
  };

  const handleAddFilesToLibrary = async (
    folderId: string | null,
    fileList: FileList | File[]
  ) => {
    const imageFiles = Array.from(fileList).filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(f.name)
    );
    if (imageFiles.length === 0) return;

    await addLibraryFiles({
      folderId,
      items: imageFiles.map((file) => ({
        blob: file,
        fileName: file.name,
      })),
    });
    await refreshLibrary();
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const picked = Array.from(files);
    e.target.value = '';
    stopAllSpeech();

    // Always persist uploaded files in IndexedDB Library!
    let targetFolderId = currentLibraryFolderId;
    if (activeTab !== 'library' || targetFolderId === null) {
      const folderTitle =
        picked.length === 1
          ? picked[0].name.replace(/\.[^.]+$/, '')
          : `Загруженная глава (${picked.length} стр.)`;
      const createdFolder = await createLibraryFolder({
        parentId: activeTab === 'library' ? currentLibraryFolderId : null,
        name: folderTitle,
        kind: 'chapter',
        volumeLabel: 'Том 1',
        chapterLabel: folderTitle,
      });
      targetFolderId = createdFolder.id;
      setCurrentLibraryFolderId(createdFolder.id);
    }

    await handleAddFilesToLibrary(targetFolderId, picked);
    const updated = await refreshLibrary();

    if (activeTab !== 'library') {
      handleOpenLibraryFolderInReader(
        targetFolderId,
        undefined,
        updated.folders,
        updated.files
      );
    }
  };

  const handleDeleteSeries = (seriesId: string) => {
    stopAllSpeech();
    const target = seriesList.find((s) => s.id === seriesId);
    if (target) {
      for (const p of target.pages) {
        if (p.imageSrc.startsWith('blob:')) {
          URL.revokeObjectURL(p.imageSrc);
        }
      }
    }

    const remaining = seriesList.filter((s) => s.id !== seriesId);
    setSeriesList(remaining);

    setProgressMap((prev) => {
      const next = { ...prev };
      delete next[seriesId];
      try {
        localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });

    if (selectedSeriesId === seriesId) {
      const nextSeries = remaining[0];
      if (nextSeries) {
        setSelectedSeriesId(nextSeries.id);
        setPageIndex(progressMap[nextSeries.id] ?? 0);
      } else {
        setSelectedSeriesId('');
        setPageIndex(0);
      }
    }
  };

  const handleSaveMediaItem = async (item: SavedMediaItem) => {
    await addSavedItem(item);
    setSavedItems((prev) => [item, ...prev.filter((p) => p.id !== item.id)]);
  };

  const handleDeleteSavedItem = async (id: string) => {
    await deleteSavedItem(id);
    setSavedItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleRenameSavedItem = async (id: string, nextTitle: string) => {
    await renameSavedItem(id, nextTitle);
    setSavedItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, title: nextTitle } : item))
    );
  };

  const handleAddCapturedPageToLibrary = (params: {
    title: string;
    blob: Blob;
    sourceUrl?: string;
  }) => {
    stopAllSpeech();
    const imageSrc = URL.createObjectURL(params.blob);
    const id = `captured-series-${Date.now()}`;
    const series: ComicSeries = {
      id,
      title: params.title,
      nativeTitle: params.sourceUrl || 'Захват из браузера',
      origin: 'custom',
      originLabel: 'Браузерный захват',
      direction: settings.defaultDirection,
      defaultLang: settings.defaultOcrLang,
      description: 'Кадр манги, захваченный через встроенный браузер.',
      pages: [
        {
          id: `page-${Date.now()}`,
          title: params.title,
          imageSrc,
          caption: params.sourceUrl || 'Захвачено из браузерного режима',
        },
      ],
    };
    setSeriesList((prev) => [series, ...prev]);
    setSelectedSeriesId(id);
    updateProgress(id, 0);
    setActiveTab('reader');
    setMobilePane('main');

    // Also persist captured frame in IndexedDB Library under "Захваты из браузера"
    void (async () => {
      try {
        const current = await listLibraryData();
        let capturesFolder = current.folders.find(
          (f) => f.parentId === null && f.name === 'Захваты из браузера'
        );
        if (!capturesFolder) {
          capturesFolder = await createLibraryFolder({
            parentId: null,
            name: 'Захваты из браузера',
            kind: 'folder',
          });
        }
        await addLibraryFiles({
          folderId: capturesFolder.id,
          items: [
            {
              blob: params.blob,
              fileName: `${params.title.slice(0, 40)}.png`,
              title: params.title,
            },
          ],
        });
        await refreshLibrary();
      } catch {
        // Non-fatal background persistence
      }
    })();
  };

  const handleOpenSavedImageInReader = (item: SavedMediaItem) => {
    handleAddCapturedPageToLibrary({
      title: item.title,
      blob: item.blob,
      sourceUrl: item.sourceUrl,
    });
  };

  const applyVoicePreset = (preset: 'cinema' | 'clear' | 'fast') => {
    if (preset === 'cinema') {
      handleResetAllVoiceProfiles();
    } else if (preset === 'clear') {
      const next: VoiceProfilesMap = {
        female: { ...DEFAULT_VOICE_PROFILES.female, speed: 0.96, roomMixPct: 2, airDb: 2.0 },
        male: { ...DEFAULT_VOICE_PROFILES.male, speed: 0.96, roomMixPct: 2, airDb: 1.5 },
        neutral: { ...DEFAULT_VOICE_PROFILES.neutral, speed: 0.92, roomMixPct: 3 },
      };
      setVoiceProfiles(next);
      saveVoiceProfiles(next);
    } else {
      const next: VoiceProfilesMap = {
        female: { ...DEFAULT_VOICE_PROFILES.female, speed: 1.15, pauseMs: 120 },
        male: { ...DEFAULT_VOICE_PROFILES.male, speed: 1.15, pauseMs: 120 },
        neutral: { ...DEFAULT_VOICE_PROFILES.neutral, speed: 1.08, pauseMs: 160 },
      };
      setVoiceProfiles(next);
      saveVoiceProfiles(next);
    }
  };

  const activeSeries =
    seriesList.find((s) => s.id === selectedSeriesId) || seriesList[0] || null;

  const contextLabel =
    activeTab === 'reader'
      ? activeSeries?.title || 'Читалка'
      : activeTab === 'training'
        ? `Обучение · ${activeSeries?.title || 'страница'}`
        : activeTab === 'bubbleTraining'
          ? `Облачка и рамки · ${activeSeries?.title || 'манга'}`
          : activeTab === 'library'
          ? `Проводник библиотеки (${libraryFiles.length} стр.)`
          : activeTab === 'browser'
            ? 'Браузерный режим'
            : activeTab === 'saved'
              ? `Сохранённые (${savedItems.length})`
              : activeTab === 'ai'
                ? 'Manga AI · локальный помощник'
                : 'Настройки';

  const totalSavedMb = (
    savedItems.reduce((acc, i) => acc + i.sizeBytes, 0) /
    (1024 * 1024)
  ).toFixed(1);

  const showRightSidebar = activeTab !== 'browser' && activeTab !== 'bubbleTraining' && activeTab !== 'ai';
  const effectiveMobilePane =
    !showRightSidebar && mobilePane === 'right' ? 'main' : mobilePane;

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#0B0F17] text-[#F8FAFC] md:h-screen">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp"
        multiple
        onChange={handleUploadFiles}
        className="hidden"
      />

      <TopBar
        activeTab={activeTab}
        contextLabel={contextLabel}
        onSelectTab={(tab) => {
          if (tab !== activeTab) stopAllSpeech();
          setActiveTab(tab);
          setMobilePane('main');
        }}
      />

      {/* Mobile Pane Switcher — keeps exact same studio panels accessible on phones */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[#1E293B] bg-[#0F1623] px-2 py-1.5 md:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('left')}
          className={`flex-1 rounded-md px-2 py-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
            effectiveMobilePane === 'left'
              ? 'bg-[#2563EB] text-white shadow-sm'
              : 'bg-[#161E2E] text-[#CBD5E1] hover:text-white'
          }`}
        >
          Меню и скан
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('main')}
          className={`flex-1 rounded-md px-2 py-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
            effectiveMobilePane === 'main'
              ? 'bg-[#2563EB] text-white shadow-sm'
              : 'bg-[#161E2E] text-[#CBD5E1] hover:text-white'
          }`}
        >
          {activeTab === 'reader' || activeTab === 'training'
            ? 'Страница'
            : activeTab === 'bubbleTraining'
              ? 'Обучение OCR'
              : activeTab === 'library'
              ? 'Библиотека'
              : activeTab === 'browser'
                ? 'Браузер'
                : activeTab === 'saved'
                  ? 'Архив'
                  : activeTab === 'ai'
                    ? 'Manga AI'
                    : 'Настройки'}
        </button>
        {showRightSidebar && (
          <button
            type="button"
            onClick={() => setMobilePane('right')}
            className={`flex-1 rounded-md px-2 py-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
              effectiveMobilePane === 'right'
                ? 'bg-[#2563EB] text-white shadow-sm'
                : 'bg-[#161E2E] text-[#CBD5E1] hover:text-white'
            }`}
          >
            {activeTab === 'training' ? 'Правки' : 'Озвучка'}
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {/* LEFT STUDIO SIDEBAR */}
        <aside
          className={`${
            effectiveMobilePane === 'left' ? 'flex flex-1 overflow-y-auto' : 'hidden'
          } w-full shrink-0 flex-col justify-between border-b border-[#1E293B] bg-[#111722] p-3 md:flex md:flex-none md:w-[264px] md:overflow-y-auto md:border-r md:border-b-0 lg:w-[282px] xl:w-[296px]`}
        >
          <div className="space-y-3">
            {/* Brand Identity */}
            <div className="flex items-center gap-2.5 px-0.5 pt-0.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2563EB]/15 text-[#2563EB]">
                <BookOpen className="h-6 w-6 stroke-[2.2]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5 truncate">
                  <span className="truncate text-lg font-bold tracking-tight text-white">
                    Manga-Озвучка
                  </span>
                  <span className="font-mono-tabular shrink-0 text-[11px] font-medium text-[#64748B]">
                    {APP_VERSION_LABEL}
                  </span>
                </div>
                <div className="truncate text-[11px] text-[#94A3B8]">
                  Читай. Слушай. Наслаждайся.
                </div>
              </div>
            </div>

            {/* Segmented Mode Tabs: Читалка | Библиотека | Браузер */}
            <div className="flex items-center gap-0.5 rounded-lg border border-[#1E293B] bg-[#0B0F17] p-0.5">
              <button
                type="button"
                onClick={() => {
                  if (activeTab !== 'reader') stopAllSpeech();
                  setActiveTab('reader');
                  setMobilePane('main');
                }}
                className={`flex flex-1 items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[10.5px] font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'reader'
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-[#94A3B8] hover:bg-[#161E2E] hover:text-white'
                }`}
              >
                <BookOpen className="h-3 w-3 shrink-0" />
                <span>Читалка</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeTab !== 'library') stopAllSpeech();
                  setActiveTab('library');
                  setMobilePane('main');
                }}
                className={`flex flex-[1.2] items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[10.5px] font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'library'
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-[#94A3B8] hover:bg-[#161E2E] hover:text-white'
                }`}
              >
                <Folder className="h-3 w-3 shrink-0" />
                <span>Библиотека</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeTab !== 'browser') stopAllSpeech();
                  setActiveTab('browser');
                  setMobilePane('main');
                }}
                className={`flex flex-1 items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[10.5px] font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'browser'
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-[#94A3B8] hover:bg-[#161E2E] hover:text-white'
                }`}
              >
                <Globe className="h-3 w-3 shrink-0" />
                <span>Браузер</span>
              </button>
            </div>

            {/* Training / Self-correction tab directly under Library */}
            <button
              type="button"
              onClick={() => {
                if (activeTab !== 'training') stopAllSpeech();
                setActiveTab('training');
                setMobilePane('main');
              }}
              className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeTab === 'training'
                  ? 'border-[#2563EB] bg-[#2563EB] text-white shadow-sm'
                  : 'border-[#1E293B] bg-[#0B0F17] text-[#CBD5E1] hover:border-[#3B82F6]/60 hover:bg-[#161E2E] hover:text-white'
              }`}
            >
              <GraduationCap className="h-3.5 w-3.5 shrink-0" />
              <span>Обучение</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (activeTab !== 'bubbleTraining') stopAllSpeech();
                setActiveTab('bubbleTraining');
                setMobilePane('main');
              }}
              className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeTab === 'bubbleTraining'
                  ? 'border-[#2563EB] bg-[#2563EB] text-white shadow-sm'
                  : 'border-[#1E293B] bg-[#0B0F17] text-[#CBD5E1] hover:border-[#3B82F6]/60 hover:bg-[#161E2E] hover:text-white'
              }`}
            >
              <ScanText className="h-3.5 w-3.5 shrink-0" />
              <span>Обучение распознаванию</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (activeTab !== 'ai') stopAllSpeech();
                setActiveTab('ai');
                setMobilePane('main');
              }}
              className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeTab === 'ai'
                  ? 'border-[#2563EB] bg-[#2563EB] text-white'
                  : 'border-[#243044] bg-[#161E2E] text-[#E2E8F0] hover:border-[#3B82F6]/60 hover:bg-[#1E293B]'
              }`}
            >
              <BrainCircuit className="h-4 w-4 shrink-0" />
              <span>Manga AI · Помощник</span>
            </button>

            {/* File Open + Add Manga Actions */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B82F6]"
              >
                <FolderOpen className="h-4 w-4 shrink-0" />
                <span>Открыть файл</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddMangaModal(true)}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-2 text-xs font-medium text-[#E2E8F0] whitespace-nowrap transition-colors hover:bg-[#1E293B]"
              >
                <Link2 className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                <span>Добавить мангу</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (activeTab !== 'saved') stopAllSpeech();
                  setActiveTab('saved');
                  setMobilePane('main');
                }}
                className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'saved'
                    ? 'border-[#2563EB] bg-[#2563EB] text-white'
                    : 'border-[#243044] bg-[#161E2E] text-[#E2E8F0] hover:bg-[#1E293B]'
                }`}
              >
                <FolderHeart
                  className={`h-4 w-4 shrink-0 ${
                    activeTab === 'saved' ? 'text-white' : 'text-[#3B82F6]'
                  }`}
                />
                <span>Сохранённые</span>
                <span className="font-mono-tabular text-[11px] opacity-80">
                  {savedItems.length}
                </span>
              </button>
            </div>

            {/* Contextual Left Controls Portal (Reader / Browser controls) */}
            <div ref={setLeftSidebarSlot} className="space-y-3" />
          </div>

          {/* Left Footer Links: Настройки & О программе */}
          <div className="mt-4 space-y-1 border-t border-[#1E293B] pt-3">
            <button
              type="button"
              onClick={() => {
                if (activeTab !== 'settings') stopAllSpeech();
                setActiveTab('settings');
                setMobilePane('main');
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'settings'
                  ? 'bg-[#2563EB]/15 text-[#60A5FA]'
                  : 'text-[#94A3B8] hover:bg-[#161E2E] hover:text-white'
              }`}
            >
              <SettingsIcon className="h-4 w-4 shrink-0" />
              <span>Настройки</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAboutModal(true)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[#94A3B8] whitespace-nowrap transition-colors hover:bg-[#161E2E] hover:text-white"
            >
              <Info className="h-4 w-4 shrink-0" />
              <span>О программе</span>
            </button>
          </div>
        </aside>

        {/* CENTER MAIN VIEWPORT */}
        <main
          className={`${
            effectiveMobilePane === 'main' ? 'flex' : 'hidden md:flex'
          } min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#080C12]`}
        >
          {activeTab === 'browser' && (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <BrowserWorkspace
                sidebarSlot={rightSidebarSlot}
                settings={settings}
                voiceProfiles={voiceProfiles}
                externalNavigateUrl={externalBrowserUrl}
                onExternalNavigated={() => setExternalBrowserUrl(null)}
                onSaveMediaItem={handleSaveMediaItem}
                onAddCapturedPageToLibrary={handleAddCapturedPageToLibrary}
              />
            </div>
          )}

          {activeTab === 'ai' && (
            <MangaAIWorkspace
              seriesList={seriesList}
              selectedSeriesId={selectedSeriesId}
              pageIndex={pageIndex}
              settings={settings}
              readerSnapshot={aiReaderSnapshot}
              onAiContextChange={setAiReaderSnapshot}
              onUpdatePageBubbles={handleUpdatePageBubbles}
              onNavigateToPage={(seriesId, nextPage) => { setSelectedSeriesId(seriesId); updateProgress(seriesId, nextPage); setActiveTab('reader'); setMobilePane('main'); }}
            />
          )}

          {activeTab === 'bubbleTraining' && (
            <BubbleTrainingWorkspace
              seriesList={seriesList}
              selectedSeriesId={selectedSeriesId}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onSelectSeries={(id) => { setSelectedSeriesId(id); setPageIndex(0); }}
              onOpenClassicTraining={() => setActiveTab('training')}
            />
          )}

          {(activeTab === 'reader' || activeTab === 'training') && (
            <ReaderWorkspace
              mode={activeTab === 'training' ? 'training' : 'reader'}
              leftSidebarSlot={leftSidebarSlot}
              sidebarSlot={rightSidebarSlot}
              seriesList={seriesList}
              selectedSeriesId={selectedSeriesId}
              onSelectSeries={(id) => {
                setSelectedSeriesId(id);
                setPageIndex(progressMap[id] ?? 0);
              }}
              onDeleteSeries={handleDeleteSeries}
              pageIndex={pageIndex}
              onChangePage={(idx) => updateProgress(selectedSeriesId, idx)}
              progressMap={progressMap}
              onUpdatePageBubbles={handleUpdatePageBubbles}
              onTriggerUpload={() => fileInputRef.current?.click()}
              onOpenLibraryModal={() => setActiveTab('library')}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              voiceProfiles={voiceProfiles}
              onSaveMediaItem={handleSaveMediaItem}
              onAiContextChange={setAiReaderSnapshot}
            />
          )}

          {activeTab === 'library' && (
            <LibraryExplorerView
              sidebarSlot={rightSidebarSlot}
              folders={libraryFolders}
              files={libraryFiles}
              currentFolderId={currentLibraryFolderId}
              onChangeFolder={setCurrentLibraryFolderId}
              onCreateFolder={async (input: {
                parentId: string | null;
                name: string;
                kind: LibraryFolderKind;
                volumeLabel?: string;
                chapterLabel?: string;
              }) => {
                const created = await createLibraryFolder(input);
                await refreshLibrary();
                return created;
              }}
              onUpdateFolder={async (id, patch) => {
                await updateLibraryFolder(id, patch);
                await refreshLibrary();
              }}
              onDeleteFolder={async (id) => {
                await deleteLibraryFolderTree(id);
                if (currentLibraryFolderId === id) {
                  setCurrentLibraryFolderId(null);
                }
                await refreshLibrary();
              }}
              onAddFiles={handleAddFilesToLibrary}
              onUpdateFile={async (id, patch) => {
                await updateLibraryFile(id, patch);
                await refreshLibrary();
              }}
              onDeleteFile={async (id) => {
                await deleteLibraryFile(id);
                await refreshLibrary();
              }}
              onOpenFolderInReader={(folderId, startFileId) =>
                handleOpenLibraryFolderInReader(folderId, startFileId)
              }
            />
          )}

          {activeTab === 'saved' && (
            <div className="min-h-0 flex-1 overflow-y-auto p-5 lg:p-6">
              <SavedMediaView
                items={savedItems}
                filter={savedFilter}
                onChangeFilter={setSavedFilter}
                onDeleteItem={(id) => void handleDeleteSavedItem(id)}
                onRenameItem={(id, title) => void handleRenameSavedItem(id, title)}
                onOpenImageInReader={handleOpenSavedImageInReader}
              />
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="min-h-0 flex-1 overflow-y-auto p-5 lg:p-6">
              <SettingsView
                settings={settings}
                onUpdateSettings={handleUpdateSettings}
                voiceProfiles={voiceProfiles}
                activeTestGender={activeTestGender}
                onUpdateVoiceProfile={handleUpdateVoiceProfile}
                onResetVoiceProfile={handleResetVoiceProfile}
                onResetAllVoiceProfiles={handleResetAllVoiceProfiles}
                onTestRole={handleTestRole}
                onTestAllThree={handleTestAllThree}
                onStopSpeech={() => {
                  stopAllSpeech();
                  setActiveTestGender(null);
                }}
                isDark={isDark}
                onToggleDark={() => setIsDark((d) => !d)}
              />
            </div>
          )}
        </main>

        {/* RIGHT STUDIO SIDEBAR (hidden in Browser mode for a clean full-width browser) */}
        {showRightSidebar && (
          <aside
            className={`${
              effectiveMobilePane === 'right' ? 'flex flex-1 overflow-y-auto' : 'hidden'
            } w-full shrink-0 flex-col gap-3 border-t border-[#1E293B] bg-[#111722] p-3 md:flex md:flex-none md:w-[254px] md:overflow-y-auto md:border-t-0 md:border-l lg:w-[296px] xl:w-[344px]`}
          >
            <div ref={setRightSidebarSlot} className="flex min-h-0 flex-1 flex-col gap-3.5" />

          {activeTab === 'saved' && (
            <div className="space-y-4 rounded-xl border border-[#243044] bg-[#161E2E] p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <FolderHeart className="h-4 w-4 text-[#3B82F6]" />
                <span>Сводка хранилища</span>
              </div>
              <div className="space-y-1.5 text-xs text-[#CBD5E1]">
                <div className="flex justify-between">
                  <span>Картинок манги</span>
                  <span className="font-mono-tabular font-semibold text-white">
                    {savedItems.filter((i) => i.kind === 'image').length}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Аудиозаписей WAV</span>
                  <span className="font-mono-tabular font-semibold text-white">
                    {savedItems.filter((i) => i.kind === 'audio').length}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Видеозаписей WEBM</span>
                  <span className="font-mono-tabular font-semibold text-white">
                    {savedItems.filter((i) => i.kind === 'video').length}
                  </span>
                </div>
                <div className="flex justify-between border-t border-[#243044] pt-2">
                  <span>Занято локально</span>
                  <span className="font-mono-tabular font-semibold text-white">{totalSavedMb} МБ</span>
                </div>
              </div>

              {savedItems.length > 0 && (
                <div className="border-t border-[#243044] pt-3">
                  {confirmClearSaved ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await clearAllSavedItems();
                          setSavedItems([]);
                          setConfirmClearSaved(false);
                        }}
                        className="flex-1 rounded-lg bg-[#EF4444] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DC2626]"
                      >
                        Подтвердить
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearSaved(false)}
                        className="rounded-lg border border-[#243044] bg-[#111722] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1]"
                      >
                        Отмена
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearSaved(true)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#243044] bg-[#111722] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#EF4444]/50 hover:text-[#F87171]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Очистить архив</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="space-y-3 rounded-xl border border-[#243044] bg-[#161E2E] p-3.5">
              <div className="text-xs font-semibold text-white">
                Быстрые профили голоса
              </div>
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => applyVoicePreset('cinema')}
                  className="w-full rounded-lg border border-[#243044] bg-[#111722] px-3 py-2 text-left text-xs font-medium text-[#E2E8F0] hover:bg-[#1B2436]"
                >
                  Кинематографичный баланс
                </button>
                <button
                  type="button"
                  onClick={() => applyVoicePreset('clear')}
                  className="w-full rounded-lg border border-[#243044] bg-[#111722] px-3 py-2 text-left text-xs font-medium text-[#E2E8F0] hover:bg-[#1B2436]"
                >
                  Чёткое студийное чтение
                </button>
                <button
                  type="button"
                  onClick={() => applyVoicePreset('fast')}
                  className="w-full rounded-lg border border-[#243044] bg-[#111722] px-3 py-2 text-left text-xs font-medium text-[#E2E8F0] hover:bg-[#1B2436]"
                >
                  Динамичный темп (1.15x)
                </button>
              </div>
              <button
                type="button"
                onClick={handleTestAllThree}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>Проверить все 3 голоса</span>
              </button>
            </div>
          )}
          </aside>
        )}
      </div>

      {/* Add Manga / Library Modal */}
      {showAddMangaModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setShowAddMangaModal(false)}
        >
          <div
            className="w-full max-w-xl rounded-xl border border-[#243044] bg-[#131A26] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Библиотека и добавление манги
                </h2>
                <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Выберите главу, загрузите файлы с компьютера или откройте ссылку в браузере
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddMangaModal(false)}
                aria-label="Закрыть окно"
                className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#1E293B] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {/* Open by URL in Browser */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = addMangaUrl.trim();
                  if (!trimmed) return;
                  setExternalBrowserUrl(trimmed);
                  setAddMangaUrl('');
                  setShowAddMangaModal(false);
                  setActiveTab('browser');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={addMangaUrl}
                  onChange={(e) => setAddMangaUrl(e.target.value)}
                  placeholder="Вставьте URL сайта манги (например, https://mangalib.me/...)"
                  className="flex-1 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#1D4ED8]"
                >
                  Открыть URL
                </button>
              </form>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-[#2563EB]/40 bg-[#2563EB]/15 px-3 py-2 text-xs font-semibold text-[#60A5FA] hover:bg-[#2563EB]/25"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Загрузить в библиотеку</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddMangaModal(false);
                    setActiveTab('library');
                  }}
                  className="flex items-center justify-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E293B]"
                >
                  <Folder className="h-3.5 w-3.5 text-[#3B82F6]" />
                  <span>Проводник ({libraryFiles.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddMangaModal(false);
                    setActiveTab('saved');
                  }}
                  className="flex items-center justify-center gap-2 rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E293B]"
                >
                  <FolderHeart className="h-3.5 w-3.5 text-[#3B82F6]" />
                  <span>Сохранённые ({savedItems.length})</span>
                </button>
              </div>

              {/* Persistent Library Folders + Loaded Series */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-[#94A3B8]">
                  Папки в памяти программы ({libraryFolders.length})
                </div>
                {libraryFolders.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#243044] p-4 text-center text-xs text-[#64748B]">
                    Откройте «Проводник», чтобы создать папки, тома и главы.
                  </div>
                ) : (
                  <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {libraryFolders.map((folder) => {
                      const desc = collectDescendantFolderIds(folder.id, libraryFolders);
                      const count = libraryFiles.filter(
                        (file) => file.folderId && desc.has(file.folderId)
                      ).length;
                      return (
                        <div
                          key={folder.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (count > 0) {
                                handleOpenLibraryFolderInReader(folder.id);
                              } else {
                                setCurrentLibraryFolderId(folder.id);
                                setShowAddMangaModal(false);
                                setActiveTab('library');
                              }
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-semibold text-white">
                              {folder.name}
                            </div>
                            <div className="truncate text-[11px] text-[#94A3B8]">
                              {[folder.volumeLabel, folder.chapterLabel]
                                .filter(Boolean)
                                .join(' · ') || 'Папка библиотеки'}{' '}
                              · {count} стр.
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setCurrentLibraryFolderId(folder.id);
                              setShowAddMangaModal(false);
                              setActiveTab('library');
                            }}
                            className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1 text-[10px] font-medium text-[#CBD5E1] hover:text-white"
                          >
                            В проводник
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* About Modal */}
      {showAboutModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setShowAboutModal(false)}
        >
          <div
            className="flex max-h-[86vh] w-full max-w-xl flex-col rounded-xl border border-[#243044] bg-[#131A26] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[#1E293B] px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2563EB]/20 text-[#3B82F6]">
                  <BookOpen className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Manga-Озвучка {APP_VERSION_LABEL}
                  </h2>
                  <p className="text-[11px] text-[#94A3B8]">
                    Автономная студия чтения, озвучки и записи манги
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAboutModal(false)}
                aria-label="Закрыть"
                className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#1E293B] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-xs leading-relaxed text-[#CBD5E1]">
              {/* Offline badge block */}
              <div className="rounded-lg border border-[#2563EB]/40 bg-[#2563EB]/10 p-3 text-[11px]">
                <div className="font-semibold text-white">Полностью без интернета (офлайн)</div>
                <p className="mt-1 text-[#CBD5E1]">
                  Программа работает локально на вашем компьютере: ничего не отправляется в облако и
                  не требует платных подписок. Распознавание русского текста выполняет встроенный
                  <span className="font-semibold text-white"> Tesseract OCR (rus)</span>, а живую
                  нейросетевую озвучку — локальная модель
                  <span className="font-semibold text-white"> Silero v5 RU</span>. Видео в формате
                  MP4 также собирается локально.
                </p>
              </div>

              {/* Capabilities */}
              <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3 text-[11px]">
                <div className="font-semibold text-white">Что умеет программа</div>
                <ul className="mt-1.5 space-y-1 text-[#94A3B8]">
                  <li>• Открывать мангу, манхву и маньхуа (картинки, PDF, ZIP/CBZ) и хранить их в библиотеке.</li>
                  <li>• Распознавать текст в облачках, серых комментариях и белых заголовках на чёрном фоне; собирать многострочные реплики и отсекать часть ложных фрагментов декоративных надписей и контуров.</li>
                  <li>• Озвучивать реплики тремя ролями: <span className="text-[#E2E8F0]">Женский</span> (Baya/Ksenia), <span className="text-[#E2E8F0]">Мужской</span> (Aidar) и <span className="text-[#E2E8F0]">Рассказчик</span> (Eugene).</li>
                  <li>• Плавно листать страницу с умной паузой на длинных текстах, пока фраза не дочитается.</li>
                  <li>• Записывать компактное видео MP4 с размытым фоном и фоновой музыкой по кругу (без субтитров и рамок в записи).</li>
                  <li>• Сохранять готовые видео и аудио в раздел «Сохранённые» без потери очереди при переключении вкладок.</li>
                </ul>
              </div>

              {/* Quick button reference */}
              <div className="space-y-2 rounded-lg border border-[#243044] bg-[#0B0F17] p-3 text-[11px]">
                <div className="font-semibold text-white">Краткая инструкция по кнопкам</div>

                <div>
                  <div className="font-medium text-[#60A5FA]">Левая панель</div>
                  <ul className="mt-1 space-y-0.5 text-[#94A3B8]">
                    <li>• <span className="text-[#E2E8F0]">Открыть файл / Добавить мангу</span> — загрузить главу или серию в библиотеку.</li>
                    <li>• <span className="text-[#E2E8F0]">Сохранённые</span> — открыть готовые записи видео (MP4) и аудио для просмотра и скачивания.</li>
                    <li>• <span className="text-[#E2E8F0]">Запись видео (MP4)</span> — включает режим ожидания («Ожидает озвучку...»); сама запись стартует вместе с кнопкой «Начать озвучку». Повторное нажатие отменяет ожидание или завершает и сохраняет видео.</li>
                    <li>• <span className="text-[#E2E8F0]">Музыка (0/5)</span> — добавить до 5 треков; они играют по кругу только во время озвучки и попадают в запись видео.</li>
                    <li>• <span className="text-[#E2E8F0]">Голос озвучки</span> — выбор режима (Авто или конкретный голос) и скорости речи.</li>
                    <li>• <span className="text-[#E2E8F0]">Сканировать страницу (ИИ)</span> — полностью прочитать текст страницы и заранее подготовить озвучку в память (без автозапуска).</li>
                    <li>• <span className="text-[#E2E8F0]">Пауза / Стоп</span> — «Пауза» приостанавливает, «Стоп» полностью останавливает озвучку, скан, автоскролл и музыку.</li>
                  </ul>
                </div>

                <div className="border-t border-[#1E293B] pt-2">
                  <div className="font-medium text-[#60A5FA]">Правая панель</div>
                  <ul className="mt-1 space-y-0.5 text-[#94A3B8]">
                    <li>• <span className="text-[#E2E8F0]">Начать озвучку / Пауза озвучки</span> — запускает и ставит на паузу речь, музыку, запись видео и выбранные опции ниже (не прерывает скан).</li>
                    <li>• <span className="text-[#E2E8F0]">Параметры диалогов</span> — авточтение, субтитры, подсветка и «Автоскролл с паузой» срабатывают только когда включена озвучка.</li>
                    <li>• <span className="text-[#E2E8F0]">Пауза / замедление</span> — регулирует, насколько сильно замедляется или останавливается прокрутка во время речи (рядом показана реальная скорость в px/с).</li>
                    <li>• <span className="text-[#E2E8F0]">Озвучивание</span> — очередь найденных реплик; можно слушать по одной, менять голос вручную, удалять лишнее или экспортировать WAV / WEBM.</li>
                  </ul>
                </div>

                <div className="border-t border-[#1E293B] pt-2">
                  <div className="font-medium text-[#60A5FA]">Нижняя панель под страницей</div>
                  <ul className="mt-1 space-y-0.5 text-[#94A3B8]">
                    <li>• Лупа, масштаб (− / + / 100%), выделение области, снимок экрана, автопрокрутка, быстрая кнопка записи, перелистывание страниц и полный экран.</li>
                  </ul>
                </div>
              </div>

              <div className="rounded-lg border border-[#243044] bg-[#0B0F17] p-3 text-[11px] text-[#94A3B8]">
                <div className="font-semibold text-white">Важно о запуске</div>
                <p className="mt-1">
                  При открытии программы ничего не запускается само. Типичный порядок: загрузите
                  страницу → нажмите <span className="text-[#E2E8F0]">«Сканировать страницу (ИИ)»</span> →
                  при желании включите <span className="text-[#E2E8F0]">«Запись видео (MP4)»</span> и
                  галочки справа → нажмите <span className="text-[#E2E8F0]">«Начать озвучку»</span>.
                </p>
              </div>
            </div>

            <div className="flex shrink-0 justify-end border-t border-[#1E293B] px-5 py-3">
              <button
                type="button"
                onClick={() => setShowAboutModal(false)}
                className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Понятно
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
