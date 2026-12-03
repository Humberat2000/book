import { Globe, Layers } from 'lucide-react';
import type { ActiveTab, ViewMode } from '../types/novel';
import { ScrollableStrip } from './ScrollableStrip';

interface WorkspaceToolbarProps {
  activeTab: ActiveTab;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  boards?: Array<{ id: string; label: string }>;
  activeBoard?: string;
  onSelectBoard?: (boardId: string) => void;
}

export function WorkspaceToolbar({
  activeTab,
  viewMode,
  onChangeViewMode,
  boards,
  activeBoard,
  onSelectBoard,
}: WorkspaceToolbarProps) {
  const isSiteTab = activeTab === 'pixiv' || activeTab === 'chromaso' || activeTab === 'alicesw';
  const supportsOriginalMode = activeTab === 'alicesw' || activeTab === 'chromaso';

  const showBoardSwitcher =
    isSiteTab &&
    activeTab !== 'chromaso' &&
    viewMode === 'native' &&
    Boolean(boards && boards.length > 0 && onSelectBoard);

  if (!isSiteTab || (!showBoardSwitcher && !supportsOriginalMode)) {
    return null;
  }

  return (
    <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3.5 sm:px-6">
        {showBoardSwitcher && onSelectBoard && boards ? (
          <ScrollableStrip className="flex-1 py-1">
            {boards.map((board) => {
              const active = activeBoard === board.id;
              return (
                <button
                  key={board.id}
                  type="button"
                  onClick={() => onSelectBoard(board.id)}
                  className={`relative cursor-pointer px-2.5 py-2 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 sm:px-3 sm:text-[13px] ${
                    active
                      ? 'font-semibold text-[var(--text-ink)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  {board.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-1 bottom-0 h-0.5 bg-[var(--text-ink)]"
                    />
                  )}
                </button>
              );
            })}
          </ScrollableStrip>
        ) : (
          <div className="flex-1" />
        )}

        {supportsOriginalMode && (
          <div className="flex shrink-0 items-center py-1.5">
            <button
              type="button"
              onClick={() => onChangeViewMode(viewMode === 'native' ? 'original' : 'native')}
              title={viewMode === 'native' ? '切换原站完整模式' : '返回原生聚合视图'}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'original'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white dark:text-slate-950'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)]'
              }`}
            >
              {viewMode === 'original' ? (
                <>
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>返回聚合</span>
                </>
              ) : (
                <>
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>原站模式</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
