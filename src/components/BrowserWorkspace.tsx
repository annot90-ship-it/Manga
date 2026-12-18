import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Download,
  ExternalLink,
  Globe,
  Images,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { AppSettings, BrowserBookmark, SavedMediaItem } from '../types/manga';
import { DEFAULT_START_URL, loadBookmarks, saveBookmarks } from '../utils/bookmarksStore';
import type { VoiceProfilesMap } from '../utils/voiceProfiles';

interface ExtractedImageItem {
  url: string;
  proxiedUrl: string;
  alt: string;
}

interface BrowserWorkspaceProps {
  sidebarSlot?: HTMLDivElement | null;
  settings?: AppSettings;
  voiceProfiles?: VoiceProfilesMap;
  externalNavigateUrl?: string | null;
  onExternalNavigated?: () => void;
  onSaveMediaItem?: (item: SavedMediaItem) => Promise<void>;
  onAddCapturedPageToLibrary?: (params: {
    title: string;
    blob: Blob;
    sourceUrl?: string;
  }) => void;
}

type BrowserSubMode = 'webpage' | 'images' | 'bookmarks';

interface BrowserWebviewElement extends HTMLElement {
  getURL(): string;
  loadURL(url: string): Promise<void>;
  reload(): void;
}

function buildDownloadFilename(url: string, alt: string, index: number): string {
  const safeAlt = alt
    .replace(/[<>:"/\\|?*]+/g, '')
    .trim()
    .slice(0, 48);
  let ext = 'jpg';
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    const match = pathname.match(/\.(jpe?g|png|webp|gif|bmp|avif)$/i);
    if (match) ext = match[1].replace('jpeg', 'jpg');
  } catch {
    // keep default extension
  }
  const base = safeAlt || `manga-page-${String(index + 1).padStart(3, '0')}`;
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

const BrowserWorkspaceContent: React.FC<BrowserWorkspaceProps> = ({
  externalNavigateUrl,
  onExternalNavigated,
}) => {
  const [subMode, setSubMode] = useState<BrowserSubMode>('webpage');
  const [urlInput, setUrlInput] = useState(DEFAULT_START_URL);
  const [activeUrl, setActiveUrl] = useState(DEFAULT_START_URL);
  const [history, setHistory] = useState<string[]>([DEFAULT_START_URL]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const historyRef = useRef(history);
  const historyIdxRef = useRef(historyIdx);
  historyRef.current = history;
  historyIdxRef.current = historyIdx;

  const [pageTitle, setPageTitle] = useState('MangaLib');
  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>(() => loadBookmarks());
  const [bookmarkSearch, setBookmarkSearch] = useState('');
  const [bookmarkFilter, setBookmarkFilter] = useState<'all' | 'manga' | 'site'>('all');
  const [bookmarkEditorOpen, setBookmarkEditorOpen] = useState(false);
  const [editingBmId, setEditingBmId] = useState<string | null>(null);
  const [editingBmTitle, setEditingBmTitle] = useState('');
  const [manualBmTitle, setManualBmTitle] = useState('');
  const [manualBmUrl, setManualBmUrl] = useState('');
  const [manualBmCategory, setManualBmCategory] = useState<'manga' | 'site'>('manga');

  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [webviewLoading, setWebviewLoading] = useState(true);
  const [webviewReady, setWebviewReady] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [extractedImages, setExtractedImages] = useState<ExtractedImageItem[]>([]);
  const [downloadingIdx, setDownloadingIdx] = useState<number | null>(null);
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);

  const isElectron = typeof window !== 'undefined' && Boolean(window.mangaReader);
  const webviewRef = useRef<BrowserWebviewElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const assetAbortRef = useRef<AbortController | null>(null);
  const assetRequestIdRef = useRef(0);

  const handleWebviewDomReady = useCallback(() => {
    setWebviewReady(true);
  }, []);

  const attachWebviewRef = useCallback(
    (element: HTMLElement | null) => {
      const previous = webviewRef.current;
      if (previous && previous !== element) {
        previous.removeEventListener('dom-ready', handleWebviewDomReady);
      }
      if (!element) {
        webviewRef.current = null;
        setWebviewReady(false);
        return;
      }
      const view = element as BrowserWebviewElement;
      webviewRef.current = view;
      setWebviewReady(false);
      view.addEventListener('dom-ready', handleWebviewDomReady);
    },
    [handleWebviewDomReady]
  );

  useEffect(() => {
    return () => {
      assetAbortRef.current?.abort();
    };
  }, []);

  const fetchExtractedImages = async (targetUrl: string) => {
    const requestId = ++assetRequestIdRef.current;
    assetAbortRef.current?.abort();
    const controller = new AbortController();
    assetAbortRef.current = controller;
    setIsLoadingPage(true);
    setPageError(null);
    try {
      const res = await fetch(
        `/api/browser/fetch?url=${encodeURIComponent(targetUrl)}`,
        { signal: controller.signal }
      );
      const data = (await res.json()) as {
        title?: string;
        images?: ExtractedImageItem[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить страницу.');
      if (requestId !== assetRequestIdRef.current) return;
      setPageTitle(data.title || targetUrl);
      setExtractedImages(data.images || []);
    } catch (err: unknown) {
      if (controller.signal.aborted || requestId !== assetRequestIdRef.current) return;
      setPageError(err instanceof Error ? err.message : 'Ошибка загрузки страницы.');
    } finally {
      if (requestId === assetRequestIdRef.current) {
        setIsLoadingPage(false);
        if (assetAbortRef.current === controller) assetAbortRef.current = null;
      }
    }
  };

  const navigateTo = useCallback(
    (rawUrl: string, pushHistory = true) => {
      const trimmed = rawUrl.trim();
      if (!trimmed) return;
      const normalized =
        trimmed === 'demo://manga' || /^https?:\/\//i.test(trimmed)
          ? trimmed
          : `https://${trimmed}`;

      setUrlInput(normalized);
      setActiveUrl(normalized);
      setWebviewLoading(true);
      setBookmarkEditorOpen(false);
      if (subMode !== 'webpage') setSubMode('webpage');

      if (pushHistory) {
        const sliced = historyRef.current.slice(0, historyIdxRef.current + 1);
        if (sliced[sliced.length - 1] !== normalized) {
          sliced.push(normalized);
          setHistory(sliced);
          setHistoryIdx(sliced.length - 1);
        }
      }
    },
    [subMode]
  );

  // Navigate when triggered externally (e.g., from Library)
  useEffect(() => {
    if (!externalNavigateUrl) return;
    navigateTo(externalNavigateUrl);
    onExternalNavigated?.();
  }, [externalNavigateUrl, navigateTo, onExternalNavigated]);

  // Load images list whenever activeUrl changes
  useEffect(() => {
    void fetchExtractedImages(activeUrl);
  }, [activeUrl]);

  // Electron webview lifecycle listeners
  useEffect(() => {
    if (!isElectron || subMode !== 'webpage' || !webviewReady) return;
    const wv = webviewRef.current;
    if (!wv) return;

    const onStart = () => {
      setWebviewLoading(true);
      setPageError(null);
    };
    const onStop = () => {
      setWebviewLoading(false);
      try {
        const current = wv.getURL();
        if (current && current.startsWith('http')) {
          setUrlInput(current);
          setActiveUrl(current);
        }
      } catch {
        // ignore
      }
    };
    const onFail = (e: Event) => {
      setWebviewLoading(false);
      const failure = e as Event & { errorCode?: number; errorDescription?: string };
      if (failure.errorCode !== -3) {
        setPageError(failure.errorDescription || 'Не удалось загрузить страницу.');
      }
    };
    const onTitle = (e: Event) => {
      const titleEvent = e as Event & { title?: string };
      if (titleEvent.title) setPageTitle(titleEvent.title);
    };

    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);
    wv.addEventListener('did-fail-load', onFail);
    wv.addEventListener('page-title-updated', onTitle);
    return () => {
      wv.removeEventListener('did-start-loading', onStart);
      wv.removeEventListener('did-stop-loading', onStop);
      wv.removeEventListener('did-fail-load', onFail);
      wv.removeEventListener('page-title-updated', onTitle);
    };
  }, [isElectron, subMode, webviewReady]);

  // Sync Electron webview URL when user navigates via address bar or bookmarks
  useEffect(() => {
    if (!isElectron || subMode !== 'webpage' || !webviewReady) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const targetUrl =
      activeUrl === 'demo://manga'
        ? `${window.location.origin}/api/browser/demo-manga`
        : activeUrl;
    try {
      const current = wv.getURL();
      if (current !== targetUrl) {
        void wv.loadURL(targetUrl).catch((err: unknown) => {
          setWebviewLoading(false);
          setPageError(err instanceof Error ? err.message : 'Не удалось открыть страницу.');
        });
      }
    } catch (err: unknown) {
      setPageError(err instanceof Error ? err.message : 'Встроенный браузер ещё не готов.');
    }
  }, [isElectron, activeUrl, subMode, webviewReady]);

  // Handle link navigation inside proxied iframe
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'MANGAREADER_NAVIGATE' && typeof e.data.url === 'string') {
        navigateTo(e.data.url);
      } else if (e.data?.type === 'MANGAREADER_SWITCH_IMAGES') {
        setSubMode('images');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [navigateTo]);

  // Bookmarks CRUD
  const persistBookmarks = (next: BrowserBookmark[]) => {
    setBookmarks(next);
    saveBookmarks(next);
  };

  const currentBookmark = bookmarks.find((b) => b.url === activeUrl) || null;

  const handleToggleCurrentBookmark = () => {
    if (currentBookmark) {
      setBookmarkEditorOpen((open) => !open);
      return;
    }
    const created: BrowserBookmark = {
      id: `bm-${Date.now()}`,
      title: pageTitle || activeUrl,
      url: activeUrl,
      category: /manga|manhwa|chapter|глав|lib|comic/i.test(`${pageTitle} ${activeUrl}`)
        ? 'manga'
        : 'site',
      createdAt: Date.now(),
    };
    persistBookmarks([created, ...bookmarks]);
    setBookmarkEditorOpen(true);
  };

  const handleUpdateBookmark = (
    id: string,
    patch: Partial<Pick<BrowserBookmark, 'title' | 'category' | 'url'>>
  ) => {
    persistBookmarks(bookmarks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const handleDeleteBookmark = (id: string) => {
    persistBookmarks(bookmarks.filter((b) => b.id !== id));
    if (currentBookmark?.id === id) setBookmarkEditorOpen(false);
    if (editingBmId === id) setEditingBmId(null);
  };

  const handleAddManualBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualBmUrl.trim();
    if (!raw) return;
    const normalized =
      raw === 'demo://manga' || /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const title = manualBmTitle.trim() || normalized;
    const existing = bookmarks.find((b) => b.url === normalized);
    if (existing) {
      handleUpdateBookmark(existing.id, { title, category: manualBmCategory });
    } else {
      const item: BrowserBookmark = {
        id: `bm-${Date.now()}`,
        title,
        url: normalized,
        category: manualBmCategory,
        createdAt: Date.now(),
      };
      persistBookmarks([item, ...bookmarks]);
    }
    setManualBmTitle('');
    setManualBmUrl('');
  };

  // Download image directly so user can add it to the Reader manually
  const triggerImageDownload = async (img: ExtractedImageItem, index: number) => {
    setDownloadingIdx(index);
    try {
      const res = await fetch(img.proxiedUrl);
      if (!res.ok) throw new Error('Не удалось скачать картинку');
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = buildDownloadFilename(img.url, img.alt, index);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    } catch {
      // Fallback: open image directly in a new tab for manual save
      const a = document.createElement('a');
      a.href = img.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    } finally {
      setDownloadingIdx(null);
    }
  };

  const handleDownloadAllImages = async () => {
    if (extractedImages.length === 0 || isDownloadingAll) return;
    setIsDownloadingAll(true);
    try {
      for (let i = 0; i < extractedImages.length; i++) {
        await triggerImageDownload(extractedImages[i], i);
        await new Promise((r) => window.setTimeout(r, 150));
      }
    } finally {
      setIsDownloadingAll(false);
    }
  };

  const openUrlInExternalTab = () => {
    if (activeUrl === 'demo://manga') return;
    const a = document.createElement('a');
    a.href = activeUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Standard browser toolbar */}
      <div className="shrink-0 rounded-xl border border-[#243044] bg-[#161E2E] p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigateTo(urlInput);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={historyIdx <= 0}
              onClick={() => {
                const next = historyIdx - 1;
                setHistoryIdx(next);
                navigateTo(history[next], false);
              }}
              aria-label="Назад"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#243044] bg-[#0B0F17] text-[#E2E8F0] hover:bg-[#1E293B] disabled:opacity-35"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={historyIdx >= history.length - 1}
              onClick={() => {
                const next = historyIdx + 1;
                setHistoryIdx(next);
                navigateTo(history[next], false);
              }}
              aria-label="Вперёд"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#243044] bg-[#0B0F17] text-[#E2E8F0] hover:bg-[#1E293B] disabled:opacity-35"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setWebviewLoading(true);
                if (isElectron && webviewRef.current) {
                  webviewRef.current.reload();
                } else if (iframeRef.current) {
                  iframeRef.current.src =
                    activeUrl === 'demo://manga'
                      ? '/api/browser/demo-manga'
                      : `/api/browser/proxy?url=${encodeURIComponent(activeUrl)}`;
                }
                void fetchExtractedImages(activeUrl);
              }}
              aria-label="Обновить страницу"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#243044] bg-[#0B0F17] text-[#E2E8F0] hover:bg-[#1E293B]"
            >
              <RefreshCw className={`h-4 w-4 ${isLoadingPage ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="relative min-w-[200px] flex-1">
            <Globe className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Введите адрес сайта (например, https://mangalib.me/)..."
              className="w-full rounded-lg border border-[#243044] bg-[#0B0F17] py-2 pl-8 pr-3 font-mono-tabular text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleToggleCurrentBookmark}
            title={
              currentBookmark
                ? 'Редактировать или удалить закладку'
                : 'Сохранить страницу в закладки'
            }
            className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              currentBookmark
                ? 'border-[#2563EB] bg-[#2563EB]/15 text-[#60A5FA]'
                : 'border-[#243044] bg-[#0B0F17] text-[#E2E8F0] hover:bg-[#1E293B]'
            }`}
          >
            {currentBookmark ? (
              <BookmarkCheck className="h-3.5 w-3.5" />
            ) : (
              <Bookmark className="h-3.5 w-3.5" />
            )}
            <span>{currentBookmark ? 'В закладках' : 'В закладки'}</span>
          </button>

          {activeUrl !== 'demo://manga' && (
            <button
              type="button"
              onClick={openUrlInExternalTab}
              title="Открыть в обычной вкладке браузера для удобного скачивания"
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-[#E2E8F0] whitespace-nowrap hover:bg-[#1E293B]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">В новой вкладке</span>
            </button>
          )}

          <button
            type="submit"
            className="shrink-0 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#1D4ED8]"
          >
            Открыть
          </button>
        </form>

        {bookmarkEditorOpen && currentBookmark && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-2 text-xs">
            <span className="font-medium text-[#94A3B8]">Закладка:</span>
            <input
              type="text"
              value={currentBookmark.title}
              onChange={(e) =>
                handleUpdateBookmark(currentBookmark.id, { title: e.target.value })
              }
              aria-label="Название закладки"
              className="min-w-[180px] flex-1 rounded-md border border-[#243044] bg-[#161E2E] px-2.5 py-1 text-xs text-white focus:border-[#2563EB] focus:outline-none"
            />
            <select
              value={currentBookmark.category}
              onChange={(e) =>
                handleUpdateBookmark(currentBookmark.id, {
                  category: e.target.value as 'manga' | 'site',
                })
              }
              aria-label="Тип закладки"
              className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1 text-xs text-white focus:border-[#2563EB] focus:outline-none"
            >
              <option value="manga">Манга / глава</option>
              <option value="site">Сайт</option>
            </select>
            <button
              type="button"
              onClick={() => handleDeleteBookmark(currentBookmark.id)}
              className="flex items-center gap-1 rounded-md border border-[#243044] bg-[#161E2E] px-2.5 py-1 text-xs text-[#F87171] hover:bg-[#EF4444]/15"
            >
              <Trash2 className="h-3 w-3" />
              <span>Удалить</span>
            </button>
            <button
              type="button"
              onClick={() => setBookmarkEditorOpen(false)}
              aria-label="Закрыть редактор закладки"
              className="rounded-md p-1 text-[#94A3B8] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Sub-mode switcher & quick links */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-[#243044] pt-2.5">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#0B0F17] p-1">
            {(
              [
                { id: 'webpage', label: 'Веб-страница', icon: Globe },
                {
                  id: 'images',
                  label: `Картинки (${extractedImages.length})`,
                  icon: Images,
                },
                {
                  id: 'bookmarks',
                  label: `Закладки (${bookmarks.length})`,
                  icon: Bookmark,
                },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = subMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSubMode(m.id)}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-[#94A3B8] hover:bg-[#161E2E] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[#94A3B8]">
            {bookmarks.slice(0, 4).map((bm) => (
              <button
                key={bm.id}
                type="button"
                onClick={() => navigateTo(bm.url)}
                className="max-w-[180px] truncate underline-offset-4 hover:text-white hover:underline"
              >
                {bm.title}
              </button>
            ))}
          </div>
        </div>
      </div>

      {pageError && (
        <div className="shrink-0 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-4 py-2.5 text-xs text-[#FCD34D]">
          {pageError}. Если сайт защищён от встроенного открытия, нажмите «В новой вкладке»,
          скачайте главу и добавьте её через «Открыть файл».
        </div>
      )}

      {/* Viewport */}
      {subMode === 'webpage' && (
        <div className="relative min-h-[420px] flex-1 overflow-hidden rounded-xl border border-[#243044] bg-[#080C12]">
          {webviewLoading && (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-2 bg-[#111722]/90 px-4 py-2 text-xs text-[#F8FAFC]">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#3B82F6]" />
              <span>Загрузка страницы...</span>
            </div>
          )}
          {isElectron ? (
            React.createElement('webview' as any, {
              ref: attachWebviewRef,
              src: activeUrl === 'demo://manga' ? '/api/browser/demo-manga' : activeUrl,
              useragent: (typeof navigator !== 'undefined'
                ? navigator.userAgent
                : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.8195.19 Safari/537.36'
              ).replace(/\sElectron\/[^\s]+/i, ''),
              partition: 'persist:mangareader',
              title: pageTitle,
              className: 'h-full min-h-[420px] w-full bg-[#080C12]',
              style: { width: '100%', height: '100%', minHeight: '420px', display: 'flex' },
            })
          ) : (
            <iframe
              ref={iframeRef}
              src={
                activeUrl === 'demo://manga'
                  ? '/api/browser/demo-manga'
                  : `/api/browser/proxy?url=${encodeURIComponent(activeUrl)}`
              }
              title={pageTitle}
              onLoad={() => {
                setWebviewLoading(false);
                setWebviewReady(true);
              }}
              className="h-full min-h-[420px] w-full border-0 bg-[#080C12]"
            />
          )}
        </div>
      )}

      {subMode === 'images' && (
        <div className="space-y-4">
          {extractedImages.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#243044] bg-[#161E2E] px-4 py-2.5 text-xs">
              <span className="text-[#CBD5E1]">
                Найдено изображений: <strong className="text-white">{extractedImages.length}</strong>
              </span>
              <button
                type="button"
                disabled={isDownloadingAll}
                onClick={() => void handleDownloadAllImages()}
                className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isDownloadingAll ? 'Скачивание...' : 'Скачать все'}</span>
              </button>
            </div>
          )}

          {extractedImages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#243044] bg-[#111722]/70 px-6 py-12 text-center text-xs text-[#94A3B8]">
              На этой странице не найдено изображений для скачивания. Перейдите на вкладку
              «Веб-страница» или откройте сайт в новой вкладке.
            </div>
          ) : (
            <div className="mx-auto flex max-w-[820px] flex-col gap-5">
              {extractedImages.map((img, idx) => (
                <div
                  key={`${img.url}-${idx}`}
                  className="overflow-hidden rounded-xl border border-[#243044] bg-[#161E2E]"
                >
                  <img
                    src={img.proxiedUrl}
                    alt={img.alt}
                    loading="lazy"
                    className="h-auto w-full bg-[#080C12] object-contain"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#243044] px-4 py-2.5">
                    <span className="truncate text-xs text-[#94A3B8]">
                      {img.alt || `Страница #${idx + 1}`}
                    </span>
                    <button
                      type="button"
                      disabled={downloadingIdx === idx}
                      onClick={() => void triggerImageDownload(img, idx)}
                      className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{downloadingIdx === idx ? 'Загрузка...' : 'Скачать'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subMode === 'bookmarks' && (
        <div className="space-y-4 rounded-xl border border-[#243044] bg-[#161E2E] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Bookmark className="h-4 w-4 text-[#3B82F6]" />
              <span>Закладки ({bookmarks.length})</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  value={bookmarkSearch}
                  onChange={(e) => setBookmarkSearch(e.target.value)}
                  placeholder="Поиск закладок..."
                  className="w-48 rounded-lg border border-[#243044] bg-[#0B0F17] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="flex rounded-lg bg-[#0B0F17] p-0.5 text-xs">
                {(
                  [
                    { id: 'all', label: 'Все' },
                    { id: 'manga', label: 'Манга' },
                    { id: 'site', label: 'Сайты' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setBookmarkFilter(tab.id)}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      bookmarkFilter === tab.id
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <form
            onSubmit={handleAddManualBookmark}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-[#243044] bg-[#0B0F17] p-2.5"
          >
            <BookmarkPlus className="ml-1 h-4 w-4 shrink-0 text-[#3B82F6]" />
            <input
              type="text"
              value={manualBmTitle}
              onChange={(e) => setManualBmTitle(e.target.value)}
              placeholder="Название (например, Любимая манга)"
              className="min-w-[160px] flex-1 rounded-md border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
            />
            <input
              type="text"
              value={manualBmUrl}
              onChange={(e) => setManualBmUrl(e.target.value)}
              placeholder="https://..."
              className="min-w-[200px] flex-[1.5] rounded-md border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 font-mono-tabular text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
            />
            <select
              value={manualBmCategory}
              onChange={(e) => setManualBmCategory(e.target.value as 'manga' | 'site')}
              aria-label="Категория закладки"
              className="rounded-md border border-[#243044] bg-[#161E2E] px-2 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
            >
              <option value="manga">Манга</option>
              <option value="site">Сайт</option>
            </select>
            <button
              type="submit"
              disabled={!manualBmUrl.trim()}
              className="flex items-center gap-1 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Добавить</span>
            </button>
          </form>

          {(() => {
            const q = bookmarkSearch.trim().toLowerCase();
            const visibleBookmarks = bookmarks.filter((b) => {
              if (bookmarkFilter !== 'all' && b.category !== bookmarkFilter) return false;
              if (!q) return true;
              return (
                b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)
              );
            });

            if (visibleBookmarks.length === 0) {
              return (
                <div className="rounded-xl border border-dashed border-[#243044] bg-[#0B0F17] px-6 py-10 text-center text-xs text-[#94A3B8]">
                  Закладок по этому фильтру не найдено.
                </div>
              );
            }

            return (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {visibleBookmarks.map((bm) => {
                  const isEditing = editingBmId === bm.id;
                  return (
                    <div
                      key={bm.id}
                      className="flex flex-col justify-between rounded-xl border border-[#243044] bg-[#0B0F17] p-3.5"
                    >
                      <div>
                        <div className="text-[11px] font-medium text-[#60A5FA]">
                          {bm.category === 'manga' ? 'Манга / глава' : 'Сайт'}
                        </div>
                        {isEditing ? (
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editingBmTitle}
                              onChange={(e) => setEditingBmTitle(e.target.value)}
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleUpdateBookmark(bm.id, {
                                    title: editingBmTitle.trim() || bm.title,
                                  });
                                  setEditingBmId(null);
                                } else if (e.key === 'Escape') {
                                  setEditingBmId(null);
                                }
                              }}
                              className="min-w-0 flex-1 rounded-md border border-[#2563EB] bg-[#161E2E] px-2 py-1 text-xs text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                handleUpdateBookmark(bm.id, {
                                  title: editingBmTitle.trim() || bm.title,
                                });
                                setEditingBmId(null);
                              }}
                              aria-label="Сохранить название"
                              className="rounded-md bg-[#2563EB] p-1 text-white"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <h3 className="mt-1 truncate text-sm font-semibold text-white">
                            {bm.title}
                          </h3>
                        )}
                        <div className="mt-1 truncate font-mono-tabular text-[11px] text-[#94A3B8]">
                          {bm.url}
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between border-t border-[#243044] pt-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSubMode('webpage');
                            navigateTo(bm.url);
                          }}
                          className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                        >
                          <Globe className="h-3.5 w-3.5" />
                          <span>Открыть</span>
                        </button>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBmId(bm.id);
                              setEditingBmTitle(bm.title);
                            }}
                            aria-label="Переименовать закладку"
                            className="rounded-lg border border-[#243044] bg-[#161E2E] p-1.5 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBookmark(bm.id)}
                            aria-label="Удалить закладку"
                            className="rounded-lg border border-[#243044] bg-[#161E2E] p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#F87171]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};

class BrowserWorkspaceErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  private handleReload = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-[#243044] bg-[#161E2E] p-6 text-white">
          <p className="text-sm font-semibold">Браузерный режим столкнулся с ошибкой.</p>
          <button
            type="button"
            onClick={this.handleReload}
            className="mt-3 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
          >
            Перезагрузить браузерный режим
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const BrowserWorkspace: React.FC<BrowserWorkspaceProps> = (props) => (
  <BrowserWorkspaceErrorBoundary>
    <BrowserWorkspaceContent {...props} />
  </BrowserWorkspaceErrorBoundary>
);
