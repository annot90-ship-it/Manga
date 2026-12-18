import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  LibraryFileItem,
  LibraryFolder,
  LibraryFolderKind,
} from '../types/manga';
import {
  collectDescendantFolderIds,
  sortLibraryFiles,
  sortLibraryFolders,
} from '../utils/libraryStore';

interface LibraryExplorerViewProps {
  sidebarSlot: HTMLDivElement | null;
  folders: LibraryFolder[];
  files: LibraryFileItem[];
  currentFolderId: string | null;
  onChangeFolder: (folderId: string | null) => void;
  onCreateFolder: (input: {
    parentId: string | null;
    name: string;
    kind: LibraryFolderKind;
    volumeLabel?: string;
    chapterLabel?: string;
  }) => Promise<LibraryFolder>;
  onUpdateFolder: (
    id: string,
    patch: Partial<
      Pick<LibraryFolder, 'name' | 'kind' | 'volumeLabel' | 'chapterLabel' | 'parentId'>
    >
  ) => Promise<void>;
  onDeleteFolder: (id: string) => Promise<void>;
  onAddFiles: (folderId: string | null, fileList: FileList | File[]) => Promise<void>;
  onUpdateFile: (
    id: string,
    patch: Partial<
      Pick<
        LibraryFileItem,
        'title' | 'volumeLabel' | 'chapterLabel' | 'pageNumber' | 'folderId'
      >
    >
  ) => Promise<void>;
  onDeleteFile: (id: string) => Promise<void>;
  onOpenFolderInReader: (folderId: string | null, startFileId?: string) => void;
}

const KIND_LABELS: Record<LibraryFolderKind, string> = {
  series: 'Тайтл',
  volume: 'Том',
  chapter: 'Глава',
  folder: 'Папка',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export const LibraryExplorerView: React.FC<LibraryExplorerViewProps> = ({
  sidebarSlot,
  folders,
  files,
  currentFolderId,
  onChangeFolder,
  onCreateFolder,
  onUpdateFolder,
  onDeleteFolder,
  onAddFiles,
  onUpdateFile,
  onDeleteFile,
  onOpenFolderInReader,
}) => {
  const [navHistory, setNavHistory] = useState<(string | null)[]>([null]);
  const [navIndex, setNavIndex] = useState(0);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null | undefined>(
    undefined
  );

  // Create folder bar state
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderKind, setNewFolderKind] = useState<LibraryFolderKind>('chapter');
  const [newFolderVol, setNewFolderVol] = useState('');
  const [newFolderChap, setNewFolderChap] = useState('');

  // Rename folder state
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingFolderName, setRenamingFolderName] = useState('');

  // File metadata edit state
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editVol, setEditVol] = useState('');
  const [editChap, setEditChap] = useState('');
  const [editPageNum, setEditPageNum] = useState<number>(1);
  const [editFolderId, setEditFolderId] = useState<string | null>(null);

  const explorerFileInputRef = useRef<HTMLInputElement | null>(null);

  const navigateTo = (folderId: string | null) => {
    if (folderId === currentFolderId) return;
    const nextHist = navHistory.slice(0, navIndex + 1);
    nextHist.push(folderId);
    setNavHistory(nextHist);
    setNavIndex(nextHist.length - 1);
    onChangeFolder(folderId);
    if (folderId) {
      setExpandedIds((prev) => {
        const next = new Set(prev);
        let cur: LibraryFolder | undefined = folders.find((f) => f.id === folderId);
        while (cur?.parentId) {
          next.add(cur.parentId);
          cur = folders.find((f) => f.id === cur!.parentId);
        }
        return next;
      });
    }
  };

  const handleGoBack = () => {
    if (navIndex <= 0) return;
    const nextIdx = navIndex - 1;
    setNavIndex(nextIdx);
    onChangeFolder(navHistory[nextIdx]);
  };

  const handleGoUp = () => {
    if (currentFolderId === null) return;
    const curr = folders.find((f) => f.id === currentFolderId);
    navigateTo(curr?.parentId ?? null);
  };

  const breadcrumbs = useMemo(() => {
    const chain: LibraryFolder[] = [];
    let curId = currentFolderId;
    let guard = 0;
    while (curId && guard < 20) {
      const found = folders.find((f) => f.id === curId);
      if (!found) break;
      chain.unshift(found);
      curId = found.parentId;
      guard++;
    }
    return chain;
  }, [currentFolderId, folders]);

  const currentFolder = useMemo(
    () => (currentFolderId ? folders.find((f) => f.id === currentFolderId) ?? null : null),
    [currentFolderId, folders]
  );

  const childFoldersMap = useMemo(() => {
    const map = new Map<string, LibraryFolder[]>();
    for (const f of sortLibraryFolders(folders)) {
      const key = f.parentId ?? '__root__';
      const arr = map.get(key) || [];
      arr.push(f);
      map.set(key, arr);
    }
    return map;
  }, [folders]);

  const folderTotalFileCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of folders) {
      const desc = collectDescendantFolderIds(f.id, folders);
      counts.set(
        f.id,
        files.filter((file) => file.folderId && desc.has(file.folderId)).length
      );
    }
    return counts;
  }, [folders, files]);

  const visibleFolders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return sortLibraryFolders(folders).filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          f.volumeLabel.toLowerCase().includes(q) ||
          f.chapterLabel.toLowerCase().includes(q)
      );
    }
    return childFoldersMap.get(currentFolderId ?? '__root__') || [];
  }, [folders, childFoldersMap, currentFolderId, searchQuery]);

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return sortLibraryFiles(files).filter(
        (file) =>
          file.title.toLowerCase().includes(q) ||
          file.fileName.toLowerCase().includes(q) ||
          file.volumeLabel.toLowerCase().includes(q) ||
          file.chapterLabel.toLowerCase().includes(q)
      );
    }
    return sortLibraryFiles(files.filter((f) => f.folderId === currentFolderId));
  }, [files, currentFolderId, searchQuery]);

  const currentFolderPlayableCount = useMemo(() => {
    if (currentFolderId === null) {
      return files.filter((f) => f.folderId === null).length;
    }
    return folderTotalFileCount.get(currentFolderId) ?? 0;
  }, [currentFolderId, files, folderTotalFileCount]);

  const totalSizeMb = useMemo(() => {
    const bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    return (bytes / (1024 * 1024)).toFixed(1);
  }, [files]);

  const startEditFile = (file: LibraryFileItem) => {
    setEditingFileId(file.id);
    setEditTitle(file.title);
    setEditVol(file.volumeLabel);
    setEditChap(file.chapterLabel);
    setEditPageNum(file.pageNumber);
    setEditFolderId(file.folderId);
  };

  const commitEditFile = async () => {
    if (!editingFileId) return;
    await onUpdateFile(editingFileId, {
      title: editTitle.trim() || 'Страница',
      volumeLabel: editVol.trim(),
      chapterLabel: editChap.trim(),
      pageNumber: Math.max(1, Number.isFinite(editPageNum) ? editPageNum : 1),
      folderId: editFolderId,
    });
    setEditingFileId(null);
  };

  const handleSubmitNewFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    const created = await onCreateFolder({
      parentId: currentFolderId,
      name,
      kind: newFolderKind,
      volumeLabel: newFolderVol.trim(),
      chapterLabel: newFolderChap.trim(),
    });
    if (currentFolderId) {
      setExpandedIds((prev) => new Set(prev).add(currentFolderId));
    }
    setNewFolderName('');
    setNewFolderVol('');
    setNewFolderChap('');
    setShowNewFolderForm(false);
    navigateTo(created.id);
  };

  const renderTreeNodes = (parentId: string | null, depth = 0): React.ReactNode => {
    const children = childFoldersMap.get(parentId ?? '__root__') || [];
    if (children.length === 0) return null;

    return children.map((folder) => {
      const hasChildren = (childFoldersMap.get(folder.id) || []).length > 0;
      const isExpanded = expandedIds.has(folder.id);
      const isActive = currentFolderId === folder.id;
      const totalPages = folderTotalFileCount.get(folder.id) ?? 0;

      return (
        <div key={folder.id}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDropTargetFolderId(folder.id);
            }}
            onDragLeave={() => setDropTargetFolderId(undefined)}
            onDrop={async (e) => {
              e.preventDefault();
              e.stopPropagation();
              setDropTargetFolderId(undefined);
              if (e.dataTransfer.files.length > 0) {
                await onAddFiles(folder.id, e.dataTransfer.files);
              }
            }}
            className={`group flex items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors ${
              dropTargetFolderId === folder.id
                ? 'border border-[#2563EB] bg-[#2563EB]/25 text-white'
                : isActive
                  ? 'bg-[#2563EB] text-white font-semibold'
                  : 'text-[#CBD5E1] hover:bg-[#161E2E] hover:text-white'
            }`}
            style={{ paddingLeft: `${6 + depth * 12}px` }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpandedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(folder.id)) next.delete(folder.id);
                  else next.add(folder.id);
                  return next;
                });
              }}
              aria-label="Развернуть папку"
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-white/10 ${
                hasChildren ? 'opacity-100' : 'opacity-25'
              }`}
            >
              {isExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>

            <button
              type="button"
              onClick={() => navigateTo(folder.id)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              {isActive || isExpanded ? (
                <FolderOpen
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isActive ? 'text-white' : 'text-[#60A5FA]'
                  }`}
                />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
              )}
              <span className="truncate">{folder.name}</span>
            </button>

            <span
              className={`font-mono-tabular shrink-0 text-[10px] ${
                isActive ? 'text-white/80' : 'text-[#64748B]'
              }`}
            >
              {totalPages}
            </span>
          </div>
          {isExpanded && renderTreeNodes(folder.id, depth + 1)}
        </div>
      );
    });
  };

  // Right sidebar inspector card
  const rightInspector = (
    <div className="space-y-3.5">
      <div className="space-y-3 rounded-xl border border-[#243044] bg-[#161E2E] p-3.5">
        <div className="flex items-center gap-2 border-b border-[#243044] pb-2.5 text-xs font-semibold text-white">
          <HardDrive className="h-4 w-4 text-[#3B82F6]" />
          <span>Память библиотеки</span>
        </div>

        <div className="space-y-1.5 text-xs text-[#CBD5E1]">
          <div className="flex justify-between">
            <span>Папок и глав</span>
            <span className="font-mono-tabular font-semibold text-white">
              {folders.length}
            </span>
          </div>
          <div className="flex justify-between">
            <span>Всего страниц</span>
            <span className="font-mono-tabular font-semibold text-white">
              {files.length}
            </span>
          </div>
          <div className="flex justify-between border-t border-[#243044] pt-2">
            <span>В памяти IndexedDB</span>
            <span className="font-mono-tabular font-semibold text-white">
              {totalSizeMb} МБ
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-2.5 rounded-xl border border-[#243044] bg-[#161E2E] p-3.5">
        <div className="text-xs font-semibold text-white">
          {currentFolder ? currentFolder.name : 'Корень библиотеки'}
        </div>
        <div className="text-[11px] text-[#94A3B8]">
          {currentFolder
            ? `${KIND_LABELS[currentFolder.kind]} · ${currentFolderPlayableCount} стр.`
            : 'Создавайте папки, тома и главы, перетаскивайте изображения и подписывайте страницы.'}
        </div>

        <button
          type="button"
          disabled={currentFolderPlayableCount === 0}
          onClick={() => onOpenFolderInReader(currentFolderId)}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-45"
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span>Открыть папку в читалке</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowNewFolderForm(true);
            setNewFolderKind(currentFolderId ? 'chapter' : 'series');
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#243044] bg-[#111722] px-3 py-2 text-xs font-medium text-[#CBD5E1] transition-colors hover:bg-[#1E293B] hover:text-white"
        >
          <FolderPlus className="h-3.5 w-3.5 text-[#3B82F6]" />
          <span>{currentFolderId ? 'Создать подпапку' : 'Создать папку манги'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#080C12]">
      {sidebarSlot && createPortal(rightInspector, sidebarSlot)}

      <input
        ref={explorerFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp"
        multiple
        onChange={async (e) => {
          if (e.target.files && e.target.files.length > 0) {
            await onAddFiles(currentFolderId, e.target.files);
          }
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Top Windows Explorer Toolbar & Breadcrumb Path */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] bg-[#111722] px-4 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            disabled={navIndex <= 0}
            onClick={handleGoBack}
            title="Назад"
            className="rounded-md border border-[#243044] bg-[#161E2E] p-1.5 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white disabled:opacity-35"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={currentFolderId === null}
            onClick={handleGoUp}
            title="На уровень вверх"
            className="rounded-md border border-[#243044] bg-[#161E2E] p-1.5 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white disabled:opacity-35"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>

          {/* Address Breadcrumbs */}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs">
            <button
              type="button"
              onClick={() => navigateTo(null)}
              className={`shrink-0 rounded px-1.5 py-0.5 transition-colors ${
                currentFolderId === null
                  ? 'font-semibold text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              Библиотека
            </button>
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.id}>
                  <ChevronRight className="h-3 w-3 shrink-0 text-[#475569]" />
                  <button
                    type="button"
                    onClick={() => navigateTo(crumb.id)}
                    className={`max-w-[160px] truncate rounded px-1.5 py-0.5 transition-colors ${
                      isLast
                        ? 'font-semibold text-[#60A5FA]'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Search + Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-44 sm:w-52">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск папок и томов..."
              className="w-full rounded-lg border border-[#243044] bg-[#0B0F17] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setShowNewFolderForm((v) => !v);
              setNewFolderKind(currentFolderId ? 'chapter' : 'series');
            }}
            className="flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#161E2E] px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] whitespace-nowrap hover:bg-[#1E293B]"
          >
            <FolderPlus className="h-3.5 w-3.5 text-[#3B82F6]" />
            <span>{currentFolderId ? 'Подпапка' : 'Новая папка'}</span>
          </button>

          <button
            type="button"
            onClick={() => explorerFileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#1D4ED8]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Добавить страницы</span>
          </button>

          <div className="flex items-center rounded-lg border border-[#243044] bg-[#0B0F17] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              title="Список (проводник)"
              className={`rounded p-1 transition-colors ${
                viewMode === 'list' ? 'bg-[#2563EB] text-white' : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              title="Крупные значки"
              className={`rounded p-1 transition-colors ${
                viewMode === 'grid' ? 'bg-[#2563EB] text-white' : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Create Folder / Subfolder Bar */}
      {showNewFolderForm && (
        <form
          onSubmit={handleSubmitNewFolder}
          className="flex flex-wrap items-center gap-2 border-b border-[#1E293B] bg-[#131A26] px-4 py-2.5"
        >
          <select
            value={newFolderKind}
            onChange={(e) => setNewFolderKind(e.target.value as LibraryFolderKind)}
            className="rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
          >
            <option value="series">Тайтл / Манга</option>
            <option value="volume">Том</option>
            <option value="chapter">Глава</option>
            <option value="folder">Папка</option>
          </select>

          <input
            type="text"
            autoFocus
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder={
              newFolderKind === 'chapter'
                ? 'Название (например: Глава 1)'
                : newFolderKind === 'volume'
                  ? 'Название (например: Том 1)'
                  : 'Название папки или манги'
            }
            className="min-w-[200px] flex-1 rounded-lg border border-[#243044] bg-[#0B0F17] px-3 py-1.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
          />

          <input
            type="text"
            value={newFolderVol}
            onChange={(e) => setNewFolderVol(e.target.value)}
            placeholder="Том (напр. Том 1)"
            className="w-32 rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
          />

          <input
            type="text"
            value={newFolderChap}
            onChange={(e) => setNewFolderChap(e.target.value)}
            placeholder="Глава (напр. Глава 1)"
            className="w-36 rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
          />

          <button
            type="submit"
            className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
          >
            Создать
          </button>
          <button
            type="button"
            onClick={() => setShowNewFolderForm(false)}
            className="rounded-lg border border-[#243044] bg-[#161E2E] p-1.5 text-[#94A3B8] hover:text-white"
            aria-label="Отмена"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </form>
      )}

      {/* Explorer Split Body: Left Tree + Right File Pane */}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Windows Explorer Tree */}
        <div className="w-full shrink-0 border-b border-[#1E293B] bg-[#0E131D] p-2.5 md:w-56 md:overflow-y-auto md:border-r md:border-b-0">
          <div className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
            Проводник папок
          </div>

          <button
            type="button"
            onClick={() => navigateTo(null)}
            onDragOver={(e) => {
              e.preventDefault();
              setDropTargetFolderId(null);
            }}
            onDragLeave={() => setDropTargetFolderId(undefined)}
            onDrop={async (e) => {
              e.preventDefault();
              setDropTargetFolderId(undefined);
              if (e.dataTransfer.files.length > 0) {
                await onAddFiles(null, e.dataTransfer.files);
              }
            }}
            className={`mb-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors ${
              dropTargetFolderId === null
                ? 'border border-[#2563EB] bg-[#2563EB]/25 text-white'
                : currentFolderId === null
                  ? 'bg-[#2563EB] font-semibold text-white'
                  : 'text-[#CBD5E1] hover:bg-[#161E2E] hover:text-white'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Библиотека</span>
            <span className="font-mono-tabular ml-auto text-[10px] opacity-80">
              {files.length}
            </span>
          </button>

          <div className="space-y-0.5">{renderTreeNodes(null, 0)}</div>
        </div>

        {/* Main Explorer Files & Subfolders Area (Drag & Drop target) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (e.dataTransfer.files.length > 0) {
              await onAddFiles(currentFolderId, e.dataTransfer.files);
            }
          }}
          className={`relative min-h-0 flex-1 overflow-y-auto p-4 transition-colors ${
            isDragOver ? 'bg-[#2563EB]/10 ring-2 ring-inset ring-[#2563EB]' : ''
          }`}
        >
          {/* Current Folder Header */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                {searchQuery.trim()
                  ? `Результаты поиска: «${searchQuery.trim()}»`
                  : currentFolder?.name || 'Корневой каталог библиотеки'}
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                Папок: {visibleFolders.length} · Страниц: {visibleFiles.length} ·
                Перетаскивайте файлы мышкой прямо сюда
              </p>
            </div>

            {currentFolderPlayableCount > 0 && !searchQuery.trim() && (
              <button
                type="button"
                onClick={() => onOpenFolderInReader(currentFolderId)}
                className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>Читать ({currentFolderPlayableCount} стр.)</span>
              </button>
            )}
          </div>

          {visibleFolders.length === 0 && visibleFiles.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#243044] bg-[#111722]/60 px-6 py-16 text-center">
              <FolderOpen className="h-10 w-10 text-[#3B82F6]" />
              <p className="mt-3 text-sm font-semibold text-white">Папка пока пуста</p>
              <p className="mt-1 max-w-md text-xs text-[#94A3B8]">
                Создайте подпапку для тома или главы, либо перетащите сюда изображения
                манги с компьютера. Всё сохраняется в памяти программы.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowNewFolderForm(true);
                    setNewFolderKind(currentFolderId ? 'chapter' : 'series');
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1E293B]"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-[#3B82F6]" />
                  <span>Создать папку</span>
                </button>
                <button
                  type="button"
                  onClick={() => explorerFileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Загрузить фото</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Subfolders Section */}
              {visibleFolders.length > 0 && (
                <div>
                  <div className="mb-2 text-[11px] font-semibold text-[#94A3B8]">
                    Папки и разделы
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {visibleFolders.map((folder) => {
                      const count = folderTotalFileCount.get(folder.id) ?? 0;
                      const isRenaming = renamingFolderId === folder.id;
                      return (
                        <div
                          key={folder.id}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDropTargetFolderId(folder.id);
                          }}
                          onDragLeave={() => setDropTargetFolderId(undefined)}
                          onDrop={async (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setDropTargetFolderId(undefined);
                            if (e.dataTransfer.files.length > 0) {
                              await onAddFiles(folder.id, e.dataTransfer.files);
                            }
                          }}
                          className={`group flex items-center justify-between gap-2 rounded-xl border p-2.5 transition-colors ${
                            dropTargetFolderId === folder.id
                              ? 'border-[#2563EB] bg-[#2563EB]/20'
                              : 'border-[#243044] bg-[#161E2E] hover:border-[#3B82F6]/50 hover:bg-[#1A2436]'
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => navigateTo(folder.id)}
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2563EB]/15 text-[#60A5FA]"
                            >
                              <Folder className="h-5 w-5" />
                            </button>

                            <div className="min-w-0 flex-1">
                              {isRenaming ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={renamingFolderName}
                                    onChange={(e) => setRenamingFolderName(e.target.value)}
                                    onKeyDown={async (e) => {
                                      if (e.key === 'Enter' && renamingFolderName.trim()) {
                                        await onUpdateFolder(folder.id, {
                                          name: renamingFolderName.trim(),
                                        });
                                        setRenamingFolderId(null);
                                      } else if (e.key === 'Escape') {
                                        setRenamingFolderId(null);
                                      }
                                    }}
                                    className="w-full rounded border border-[#2563EB] bg-[#0B0F17] px-2 py-0.5 text-xs text-white focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      if (renamingFolderName.trim()) {
                                        await onUpdateFolder(folder.id, {
                                          name: renamingFolderName.trim(),
                                        });
                                      }
                                      setRenamingFolderId(null);
                                    }}
                                    className="rounded bg-[#2563EB] p-1 text-white"
                                  >
                                    <Check className="h-3 w-3" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => navigateTo(folder.id)}
                                  className="block w-full truncate text-left text-xs font-semibold text-white hover:text-[#60A5FA]"
                                >
                                  {folder.name}
                                </button>
                              )}
                              <div className="truncate text-[10px] text-[#94A3B8]">
                                {KIND_LABELS[folder.kind]}
                                {folder.volumeLabel ? ` · ${folder.volumeLabel}` : ''}
                                {folder.chapterLabel ? ` · ${folder.chapterLabel}` : ''} ·{' '}
                                {count} стр.
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {count > 0 && (
                              <button
                                type="button"
                                onClick={() => onOpenFolderInReader(folder.id)}
                                title="Открыть в читалке"
                                className="rounded p-1.5 text-[#60A5FA] hover:bg-[#2563EB]/20"
                              >
                                <BookOpen className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingFolderId(folder.id);
                                setRenamingFolderName(folder.name);
                              }}
                              title="Переименовать папку"
                              className="rounded p-1.5 text-[#94A3B8] hover:bg-[#1E293B] hover:text-white"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteFolder(folder.id)}
                              title="Удалить папку и содержимое"
                              className="rounded p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#F87171]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Files Section */}
              {visibleFiles.length > 0 && (
                <div>
                  <div className="mb-2 text-[11px] font-semibold text-[#94A3B8]">
                    Страницы и изображения ({visibleFiles.length})
                  </div>

                  {viewMode === 'list' ? (
                    <div className="space-y-1.5">
                      {visibleFiles.map((file) => {
                        const isEditing = editingFileId === file.id;
                        return (
                          <div
                            key={file.id}
                            className="rounded-xl border border-[#243044] bg-[#161E2E] p-2.5 transition-colors hover:border-[#334155]"
                          >
                            {isEditing ? (
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                                <input
                                  type="text"
                                  value={editTitle}
                                  onChange={(e) => setEditTitle(e.target.value)}
                                  placeholder="Подпись / название"
                                  className="rounded-lg border border-[#2563EB] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white sm:col-span-4"
                                />
                                <input
                                  type="text"
                                  value={editVol}
                                  onChange={(e) => setEditVol(e.target.value)}
                                  placeholder="Том (напр. Том 1)"
                                  className="rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white sm:col-span-2"
                                />
                                <input
                                  type="text"
                                  value={editChap}
                                  onChange={(e) => setEditChap(e.target.value)}
                                  placeholder="Глава (напр. Глава 3)"
                                  className="rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white sm:col-span-2"
                                />
                                <div className="flex items-center gap-1 sm:col-span-1">
                                  <span className="text-[10px] text-[#94A3B8]">Стр.</span>
                                  <input
                                    type="number"
                                    min={1}
                                    value={editPageNum}
                                    onChange={(e) =>
                                      setEditPageNum(parseInt(e.target.value, 10) || 1)
                                    }
                                    className="w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-2 py-1.5 text-xs text-white"
                                  />
                                </div>
                                <select
                                  value={editFolderId ?? ''}
                                  onChange={(e) =>
                                    setEditFolderId(e.target.value || null)
                                  }
                                  className="rounded-lg border border-[#243044] bg-[#0B0F17] px-2 py-1.5 text-xs text-white sm:col-span-2"
                                >
                                  <option value="">Корень библиотеки</option>
                                  {folders.map((f) => (
                                    <option key={f.id} value={f.id}>
                                      {f.name}
                                    </option>
                                  ))}
                                </select>
                                <div className="flex justify-end gap-1 sm:col-span-1">
                                  <button
                                    type="button"
                                    onClick={() => void commitEditFile()}
                                    className="rounded-lg bg-[#2563EB] p-1.5 text-white hover:bg-[#1D4ED8]"
                                    aria-label="Сохранить"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingFileId(null)}
                                    className="rounded-lg border border-[#243044] bg-[#111722] p-1.5 text-[#94A3B8] hover:text-white"
                                    aria-label="Отмена"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex min-w-0 flex-1 items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenFolderInReader(file.folderId, file.id)
                                    }
                                    className="flex h-14 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#243044] bg-[#0B0F17]"
                                  >
                                    {file.thumbnailDataUrl ? (
                                      <img
                                        src={file.thumbnailDataUrl}
                                        alt={file.title}
                                        className="h-full w-full object-cover"
                                      />
                                    ) : (
                                      <ImageIcon className="h-4 w-4 text-[#64748B]" />
                                    )}
                                  </button>

                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenFolderInReader(file.folderId, file.id)
                                        }
                                        className="truncate text-xs font-semibold text-white hover:text-[#60A5FA]"
                                      >
                                        {file.title}
                                      </button>
                                      <span className="font-mono-tabular rounded bg-[#2563EB]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#60A5FA]">
                                        Стр. {file.pageNumber}
                                      </span>
                                      {file.volumeLabel && (
                                        <span className="rounded bg-[#0B0F17] px-1.5 py-0.5 text-[10px] text-[#CBD5E1]">
                                          {file.volumeLabel}
                                        </span>
                                      )}
                                      {file.chapterLabel && (
                                        <span className="rounded bg-[#0B0F17] px-1.5 py-0.5 text-[10px] text-[#CBD5E1]">
                                          {file.chapterLabel}
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-0.5 truncate text-[11px] text-[#94A3B8]">
                                      {file.fileName} · {formatBytes(file.sizeBytes)}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenFolderInReader(file.folderId, file.id)
                                    }
                                    className="flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
                                  >
                                    <BookOpen className="h-3 w-3" />
                                    <span>Читать</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => startEditFile(file)}
                                    title="Подписать том, главу, страницу или перенести в папку"
                                    className="flex items-center gap-1 rounded-lg border border-[#243044] bg-[#111722] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    <span>Подписать</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void onDeleteFile(file.id)}
                                    aria-label={`Удалить ${file.title}`}
                                    className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#F87171]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                      {visibleFiles.map((file) => (
                        <div
                          key={file.id}
                          className="flex flex-col overflow-hidden rounded-xl border border-[#243044] bg-[#161E2E]"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenFolderInReader(file.folderId, file.id)}
                            className="relative aspect-[3/4] w-full overflow-hidden bg-[#0B0F17]"
                          >
                            {file.thumbnailDataUrl ? (
                              <img
                                src={file.thumbnailDataUrl}
                                alt={file.title}
                                className="h-full w-full object-cover transition-transform duration-200 hover:scale-105"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center">
                                <ImageIcon className="h-8 w-8 text-[#475569]" />
                              </div>
                            )}
                            <span className="font-mono-tabular absolute left-2 top-2 rounded bg-[#0B0F17]/85 px-1.5 py-0.5 text-[10px] font-semibold text-[#60A5FA]">
                              Стр. {file.pageNumber}
                            </span>
                          </button>

                          <div className="flex flex-1 flex-col justify-between p-2.5">
                            <div>
                              <div className="truncate text-xs font-semibold text-white">
                                {file.title}
                              </div>
                              <div className="mt-0.5 truncate text-[10px] text-[#94A3B8]">
                                {[file.volumeLabel, file.chapterLabel]
                                  .filter(Boolean)
                                  .join(' · ') || file.fileName}
                              </div>
                            </div>

                            <div className="mt-2.5 flex items-center justify-between gap-1 border-t border-[#243044] pt-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setViewMode('list');
                                  startEditFile(file);
                                }}
                                className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium text-[#CBD5E1] hover:bg-[#1E293B]"
                              >
                                <Pencil className="h-3 w-3" />
                                <span>Подписать</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteFile(file.id)}
                                aria-label={`Удалить ${file.title}`}
                                className="rounded p-1 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#F87171]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
