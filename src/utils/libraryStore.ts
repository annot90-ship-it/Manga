import type {
  AppSettings,
  ComicPage,
  ComicSeries,
  LibraryFileItem,
  LibraryFolder,
  LibraryFolderKind,
} from '../types/manga';

const DB_NAME = 'mangareader_library_v1';
const DB_VERSION = 1;
const FOLDERS_STORE = 'folders';
const FILES_STORE = 'files';
const SEEDED_FLAG_KEY = 'mangareader_library_seeded_v1';

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB недоступен в этом браузере.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FOLDERS_STORE)) {
        const fStore = db.createObjectStore(FOLDERS_STORE, { keyPath: 'id' });
        fStore.createIndex('parentId', 'parentId', { unique: false });
      }
      if (!db.objectStoreNames.contains(FILES_STORE)) {
        const pStore = db.createObjectStore(FILES_STORE, { keyPath: 'id' });
        pStore.createIndex('folderId', 'folderId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Не удалось открыть базу библиотеки.'));
  });
}

export function extractPageNumberFromName(fileName: string, fallback: number): number {
  const stem = fileName.replace(/\.[^.]+$/, '');
  const matches = stem.match(/(\d+)/g);
  if (!matches || matches.length === 0) return fallback;
  const lastNum = parseInt(matches[matches.length - 1], 10);
  return Number.isFinite(lastNum) && lastNum > 0 && lastNum < 10000 ? lastNum : fallback;
}

export function sortLibraryFolders(folders: LibraryFolder[]): LibraryFolder[] {
  return [...folders].sort((a, b) =>
    a.name.localeCompare(b.name, 'ru', { numeric: true, sensitivity: 'base' })
  );
}

export function sortLibraryFiles(files: LibraryFileItem[]): LibraryFileItem[] {
  return [...files].sort((a, b) => {
    const volCmp = (a.volumeLabel || '').localeCompare(b.volumeLabel || '', 'ru', {
      numeric: true,
      sensitivity: 'base',
    });
    if (volCmp !== 0) return volCmp;
    const chCmp = (a.chapterLabel || '').localeCompare(b.chapterLabel || '', 'ru', {
      numeric: true,
      sensitivity: 'base',
    });
    if (chCmp !== 0) return chCmp;
    if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
    if (a.order !== b.order) return a.order - b.order;
    return a.fileName.localeCompare(b.fileName, 'ru', {
      numeric: true,
      sensitivity: 'base',
    });
  });
}

async function createThumbnailDataUrl(blob: Blob): Promise<string | undefined> {
  if (typeof document === 'undefined') return undefined;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load error'));
      img.src = url;
    });

    const natW = Math.max(1, img.naturalWidth);
    const natH = Math.max(1, img.naturalHeight);
    // For tall webtoon strips (e.g. 720x22000), crop top 1.45x width so preview is clear
    const srcH = natH > natW * 1.8 ? Math.min(natH, Math.round(natW * 1.45)) : natH;

    const targetW = 200;
    const targetH = Math.max(80, Math.min(300, Math.round((srcH / natW) * targetW)));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, natW, srcH, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function listLibraryData(): Promise<{
  folders: LibraryFolder[];
  files: LibraryFileItem[];
}> {
  const db = await openLibraryDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([FOLDERS_STORE, FILES_STORE], 'readonly');
    const fReq = tx.objectStore(FOLDERS_STORE).getAll();
    const pReq = tx.objectStore(FILES_STORE).getAll();
    let folders: LibraryFolder[] = [];
    let files: LibraryFileItem[] = [];
    fReq.onsuccess = () => {
      folders = (fReq.result as LibraryFolder[]) || [];
    };
    pReq.onsuccess = () => {
      files = (pReq.result as LibraryFileItem[]) || [];
    };
    tx.oncomplete = () =>
      resolve({
        folders: sortLibraryFolders(folders),
        files: sortLibraryFiles(files),
      });
    tx.onerror = () =>
      reject(tx.error ?? new Error('Ошибка чтения библиотеки манги.'));
  });
}

export async function createLibraryFolder(input: {
  parentId: string | null;
  name: string;
  kind?: LibraryFolderKind;
  volumeLabel?: string;
  chapterLabel?: string;
}): Promise<LibraryFolder> {
  const now = Date.now();
  const folder: LibraryFolder = {
    id: `fld-${now}-${Math.random().toString(36).slice(2, 7)}`,
    parentId: input.parentId,
    name: input.name.trim() || 'Новая папка',
    kind: input.kind ?? 'folder',
    volumeLabel: input.volumeLabel?.trim() || '',
    chapterLabel: input.chapterLabel?.trim() || '',
    createdAt: now,
    updatedAt: now,
  };
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FOLDERS_STORE, 'readwrite');
    tx.objectStore(FOLDERS_STORE).put(folder);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Не удалось создать папку.'));
  });
  return folder;
}

export async function updateLibraryFolder(
  id: string,
  patch: Partial<
    Pick<LibraryFolder, 'name' | 'kind' | 'volumeLabel' | 'chapterLabel' | 'parentId'>
  >
): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FOLDERS_STORE, 'readwrite');
    const store = tx.objectStore(FOLDERS_STORE);
    const req = store.get(id);
    req.onsuccess = () => {
      const existing = req.result as LibraryFolder | undefined;
      if (!existing) return;
      store.put({
        ...existing,
        ...patch,
        name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
        updatedAt: Date.now(),
      });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Ошибка обновления папки.'));
  });
}

export async function deleteLibraryFolderTree(folderId: string): Promise<void> {
  const { folders, files } = await listLibraryData();
  const folderIdsToDelete = new Set<string>([folderId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of folders) {
      if (f.parentId && folderIdsToDelete.has(f.parentId) && !folderIdsToDelete.has(f.id)) {
        folderIdsToDelete.add(f.id);
        expanded = true;
      }
    }
  }
  const fileIdsToDelete = files
    .filter((file) => file.folderId && folderIdsToDelete.has(file.folderId))
    .map((file) => file.id);

  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([FOLDERS_STORE, FILES_STORE], 'readwrite');
    const fStore = tx.objectStore(FOLDERS_STORE);
    const pStore = tx.objectStore(FILES_STORE);
    for (const fid of folderIdsToDelete) fStore.delete(fid);
    for (const pid of fileIdsToDelete) pStore.delete(pid);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Ошибка удаления папки.'));
  });
}

export async function addLibraryFiles(input: {
  folderId: string | null;
  items: {
    blob: Blob;
    fileName: string;
    title?: string;
    volumeLabel?: string;
    chapterLabel?: string;
    pageNumber?: number;
  }[];
}): Promise<LibraryFileItem[]> {
  const { files: existingFiles, folders } = await listLibraryData();
  const targetFolder = input.folderId
    ? folders.find((f) => f.id === input.folderId)
    : undefined;
  const inFolderCount = existingFiles.filter(
    (f) => f.folderId === input.folderId
  ).length;

  const prepared: LibraryFileItem[] = [];
  const baseTs = Date.now();
  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i];
    const thumb = await createThumbnailDataUrl(item.blob);
    const pageNum =
      item.pageNumber ?? extractPageNumberFromName(item.fileName, inFolderCount + i + 1);
    const cleanStem = item.fileName.replace(/\.[^.]+$/, '');
    prepared.push({
      id: `libfile-${baseTs}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      folderId: input.folderId,
      title: item.title?.trim() || cleanStem || `Страница ${pageNum}`,
      fileName: item.fileName,
      volumeLabel: item.volumeLabel ?? targetFolder?.volumeLabel ?? '',
      chapterLabel:
        item.chapterLabel ??
        targetFolder?.chapterLabel ??
        (targetFolder?.kind === 'chapter' ? targetFolder.name : ''),
      pageNumber: pageNum,
      order: inFolderCount + i + 1,
      mimeType: item.blob.type || 'image/jpeg',
      sizeBytes: item.blob.size,
      blob: item.blob,
      thumbnailDataUrl: thumb,
      createdAt: baseTs + i,
      updatedAt: baseTs + i,
    });
  }

  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readwrite');
    const store = tx.objectStore(FILES_STORE);
    for (const file of prepared) store.put(file);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Ошибка сохранения файлов.'));
  });

  return prepared;
}

export async function updateLibraryFile(
  id: string,
  patch: Partial<
    Pick<
      LibraryFileItem,
      'title' | 'volumeLabel' | 'chapterLabel' | 'pageNumber' | 'folderId' | 'order'
    >
  >
): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readwrite');
    const store = tx.objectStore(FILES_STORE);
    const req = store.get(id);
    req.onsuccess = () => {
      const existing = req.result as LibraryFileItem | undefined;
      if (!existing) return;
      store.put({
        ...existing,
        ...patch,
        updatedAt: Date.now(),
      });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Ошибка обновления страницы.'));
  });
}

export async function deleteLibraryFile(id: string): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readwrite');
    tx.objectStore(FILES_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Ошибка удаления файла.'));
  });
}

export async function seedLibrarySampleIfNeeded(sampleUrl: string): Promise<void> {
  try {
    if (localStorage.getItem(SEEDED_FLAG_KEY) === '1') return;
    const { folders, files } = await listLibraryData();
    if (folders.length > 0 || files.length > 0) {
      localStorage.setItem(SEEDED_FLAG_KEY, '1');
      return;
    }

    const res = await fetch(sampleUrl);
    if (!res.ok) return;
    const blob = await res.blob();

    const seriesFolder = await createLibraryFolder({
      parentId: null,
      name: 'Пробная манхва (1.jpg)',
      kind: 'series',
    });
    const chapterFolder = await createLibraryFolder({
      parentId: seriesFolder.id,
      name: 'Глава 1',
      kind: 'chapter',
      volumeLabel: 'Том 1',
      chapterLabel: 'Глава 1',
    });
    await addLibraryFiles({
      folderId: chapterFolder.id,
      items: [
        {
          blob,
          fileName: '1.jpg',
          title: 'Глава 1 — Длинная лента',
          volumeLabel: 'Том 1',
          chapterLabel: 'Глава 1',
          pageNumber: 1,
        },
      ],
    });
    localStorage.setItem(SEEDED_FLAG_KEY, '1');
  } catch {
    // Non-fatal if initial seed cannot fetch
  }
}

export function collectDescendantFolderIds(
  rootFolderId: string | null,
  folders: LibraryFolder[]
): Set<string> {
  const result = new Set<string>();
  if (rootFolderId === null) {
    for (const f of folders) result.add(f.id);
    return result;
  }
  result.add(rootFolderId);
  let added = true;
  while (added) {
    added = false;
    for (const f of folders) {
      if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
        result.add(f.id);
        added = true;
      }
    }
  }
  return result;
}

export function buildComicSeriesFromLibraryFolder(params: {
  folderId: string | null;
  startFileId?: string;
  folders: LibraryFolder[];
  files: LibraryFileItem[];
  settings: AppSettings;
}): { series: ComicSeries; startIndex: number } | null {
  const { folderId, startFileId, folders, files, settings } = params;
  const directFiles = sortLibraryFiles(
    files.filter((f) => f.folderId === folderId)
  );
  let targetFiles = directFiles;

  if (targetFiles.length === 0 && folderId !== null) {
    const allowedFolders = collectDescendantFolderIds(folderId, folders);
    targetFiles = sortLibraryFiles(
      files.filter((f) => f.folderId && allowedFolders.has(f.folderId))
    );
  }

  if (targetFiles.length === 0) return null;

  const folderObj = folderId ? folders.find((f) => f.id === folderId) : null;
  const pages: ComicPage[] = targetFiles.map((file) => {
    const badgeParts = [
      file.volumeLabel?.trim(),
      file.chapterLabel?.trim(),
      `Стр. ${file.pageNumber}`,
    ].filter(Boolean);
    return {
      id: `lib-${file.id}-${file.updatedAt}`,
      title: file.title || file.fileName,
      imageSrc: URL.createObjectURL(file.blob),
      caption: badgeParts.join(' · '),
    };
  });

  const startIndex = startFileId
    ? Math.max(
        0,
        targetFiles.findIndex((f) => f.id === startFileId)
      )
    : 0;

  return {
    series: {
      id: `library-series-${folderId || 'root'}-${Date.now()}`,
      title: folderObj?.name || 'Корневая папка библиотеки',
      nativeTitle:
        [folderObj?.volumeLabel, folderObj?.chapterLabel].filter(Boolean).join(' · ') ||
        'Локальная библиотека',
      origin: 'custom',
      originLabel: 'Библиотека программы',
      direction: settings.defaultDirection,
      defaultLang: settings.defaultOcrLang,
      description: 'Страницы из постоянной памяти библиотеки Manga-Озвучка.',
      pages,
    },
    startIndex,
  };
}
