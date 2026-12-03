import { Moon, Sun } from 'lucide-react';
import type { ActiveTab, SiteSessionStatus, ViewMode } from '../types/novel';

interface WorkspaceToolbarProps {
  activeTab: ActiveTab;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  siteStatuses: SiteSessionStatus[];
  boards?: Array<{ id: string; label: string }>;
  activeBoard?: string;
  onSelectBoard?: (boardId: string) => void;
}

export function WorkspaceToolbar({
  activeTab,
  viewMode,
  onChangeViewMode,
  theme,
  onToggleTheme,
  siteStatuses,
  boards,
  activeBoard,
  onSelectBoard,
}: WorkspaceToolbarProps) {
  const isSiteTab = activeTab === 'pixiv' || activeTab === 'chromaso' || activeTab === 'alicesw';
  const supportsOriginalMode = activeTab === 'alicesw' || activeTab === 'chromaso';
  const currentStatus = isSiteTab
    ? siteStatuses.find((s) => s.source === activeTab)
    : undefined;

  const showBoardSwitcher =
    isSiteTab &&
    activeTab !== 'chromaso' &&
    viewMode === 'native' &&
    boards &&
    boards.length > 0 &&
    Boolean(onSelectBoard);

  return (
    <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          {showBoardSwitcher && onSelectBoard && boards ? (
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1">
              {boards.map((board) => {
                const active = activeBoard === board.id;
                return (
                  <button
                    key={board.id}
                    type="button"
                    onClick={() => onSelectBoard(board.id)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    {board.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="text-xs text-[var(--text-muted)] truncate">
              {isSiteTab
                ? `${currentStatus?.name || ''} · ${
                    currentStatus?.loggedInUser
                      ? `已登录：${currentStatus.loggedInUser}`
                      : activeTab === 'pixiv'
                        ? '需登录 Pixiv 账号后加载内容'
                        : currentStatus?.hasCookies
                          ? '已导入会话凭证'
                          : '访客浏览模式'
                  }`
                : activeTab === 'bookshelf'
                  ? '统一书架 · 云端收藏、喜欢与阅读足迹'
                  : '三站并发检索 · 原生沉浸阅读'}
            </span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2.5 shrink-0">
          {supportsOriginalMode && (
            <div
              role="group"
              aria-label="视图模式"
              className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
            >
              <button
                type="button"
                onClick={() => onChangeViewMode('native')}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                  viewMode === 'native'
                    ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                }`}
              >
                原生聚合视图
              </button>
              <button
                type="button"
                onClick={() => onChangeViewMode('original')}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                  viewMode === 'original'
                    ? 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                }`}
              >
                原站完整模式
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'light' ? '切换夜间深墨模式' : '切换日间纸墨模式'}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--text-muted)] hover:text-[var(--text-ink)] whitespace-nowrap shrink-0"
          >
            {theme === 'light' ? (
              <>
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>夜间深墨</span>
              </>
            ) : (
              <>
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                <span>日间纸墨</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
