import React from 'react';
import { BookOpen } from 'lucide-react';
import type { AppTab } from '../types/manga';
import { APP_VERSION_LABEL } from '../version';

interface TopBarProps {
  activeTab: AppTab;
  contextLabel: string;
  onSelectTab: (tab: AppTab) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  contextLabel,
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
            Manga-Озвучка
          </span>
          <span className="font-mono-tabular text-[11px] font-medium text-[#64748B]">
            {APP_VERSION_LABEL}
          </span>
        </button>

        {contextLabel && (
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[#64748B] sm:gap-2">
            <span aria-hidden="true">·</span>
            <span className="max-w-[155px] truncate text-[#94A3B8] sm:max-w-[360px]">
              {contextLabel}
            </span>
          </div>
        )}
      </div>
    </header>
  );
};
