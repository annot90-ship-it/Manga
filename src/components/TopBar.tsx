import React from 'react';
import { BookOpen, FolderHeart } from 'lucide-react';
import type { AppTab } from '../types/manga';

interface TopBarProps {
  activeTab: AppTab;
  contextLabel: string;
  savedCount: number;
  onSelectTab: (tab: AppTab) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  contextLabel,
  savedCount,
  onSelectTab,
}) => {
  return (
    <header className="flex h-10 shrink-0 items-center justify-between border-b border-[#1E293B] bg-[#0B101A] px-4 select-none">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={() => onSelectTab('reader')}
          className="flex items-center gap-2 text-left whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#2563EB]"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#2563EB]/20 text-[#3B82F6]">
            <BookOpen className="h-3.5 w-3.5" />
          </span>
          <span className="text-xs font-semibold tracking-tight text-[#F8FAFC]">
            Manga-Re-St
          </span>
          <span className="font-mono-tabular text-[11px] font-medium text-[#64748B]">
            v1.0.0
          </span>
        </button>

        {contextLabel && (
          <div className="hidden min-w-0 items-center gap-2 text-[11px] text-[#64748B] sm:flex">
            <span aria-hidden="true">·</span>
            <span className="truncate max-w-[360px] text-[#94A3B8]">{contextLabel}</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onSelectTab('saved')}
          className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
            activeTab === 'saved'
              ? 'border-[#2563EB] bg-[#2563EB] text-white'
              : 'border-[#1E293B] bg-[#131A26] text-[#CBD5E1] hover:bg-[#1B2436] hover:text-white'
          }`}
        >
          <FolderHeart
            className={`h-3.5 w-3.5 ${
              activeTab === 'saved' ? 'text-white' : 'text-[#3B82F6]'
            }`}
          />
          <span>Сохранённые</span>
          <span className="font-mono-tabular text-[11px] opacity-80">{savedCount}</span>
        </button>
      </div>
    </header>
  );
};
