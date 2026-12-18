import type { BrowserBookmark } from '../types/manga';

const BOOKMARKS_STORAGE_KEY = 'mangareader_browser_bookmarks_v1';
const MANGALIB_BOOKMARK_MIGRATION_KEY = 'mangareader_bookmarks_mangalib_v1';

export const DEFAULT_START_URL = 'https://mangalib.me/';

export const DEFAULT_BOOKMARKS: BrowserBookmark[] = [
  {
    id: 'bm-mangalib',
    title: 'MangaLib',
    url: DEFAULT_START_URL,
    category: 'manga',
    createdAt: 1734000003000,
  },
  {
    id: 'bm-demo-manga',
    title: 'Демо-манга (встроенная, офлайн)',
    url: 'demo://manga',
    category: 'manga',
    createdAt: 1734000000000,
  },
  {
    id: 'bm-wiki-manga',
    title: 'Wikipedia: Manga',
    url: 'https://en.wikipedia.org/wiki/Manga',
    category: 'site',
    createdAt: 1734000001000,
  },
  {
    id: 'bm-wikimedia-manga',
    title: 'Wikimedia Commons: Manga',
    url: 'https://commons.wikimedia.org/wiki/Category:Manga',
    category: 'site',
    createdAt: 1734000002000,
  },
];

export function loadBookmarks(): BrowserBookmark[] {
  if (typeof window === 'undefined') return [...DEFAULT_BOOKMARKS];
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_BOOKMARKS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_BOOKMARKS];
    const list = parsed.filter(
      (b): b is BrowserBookmark =>
        Boolean(b && typeof b.id === 'string' && typeof b.url === 'string' && typeof b.title === 'string')
    );

    if (!window.localStorage.getItem(MANGALIB_BOOKMARK_MIGRATION_KEY)) {
      window.localStorage.setItem(MANGALIB_BOOKMARK_MIGRATION_KEY, '1');
      const hasMangalib = list.some((b) =>
        b.url.replace(/\/+$/, '').toLowerCase() === 'https://mangalib.me'
      );
      if (!hasMangalib) {
        const updated = [DEFAULT_BOOKMARKS[0], ...list];
        saveBookmarks(updated);
        return updated;
      }
    }

    return list;
  } catch {
    return [...DEFAULT_BOOKMARKS];
  }
}

export function saveBookmarks(bookmarks: BrowserBookmark[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks));
  } catch {
    // Ignore storage quota errors
  }
}
