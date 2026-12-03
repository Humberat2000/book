import { Moon, Settings2, Sun, UserCheck } from 'lucide-react';
import type { ActiveTab, SiteSessionStatus } from '../types/novel';
import { ScrollableStrip } from './ScrollableStrip';

interface HeaderProps {
  activeTab: ActiveTab;
  siteStatuses: SiteSessionStatus[];
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenSiteConfig: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'home', label: '聚合首页' },
  { id: 'alicesw', label: '爱丽丝书屋' },
  { id: 'chromaso', label: 'M系镜像' },
  { id: 'pixiv', label: 'Pixiv' },
  { id: 'bookshelf', label: '我的书架' },
];

export function Header({
  activeTab,
  siteStatuses,
  theme,
  onToggleTheme,
  onSelectTab,
  onOpenSiteConfig,
}: HeaderProps) {
  const isSiteTab = activeTab === 'alicesw' || activeTab === 'chromaso' || activeTab === 'pixiv';
  const currentStatus = isSiteTab
    ? siteStatuses.find((s) => s.source === activeTab)
    : undefined;
  const loggedInCount = siteStatuses.filter((s) => Boolean(s.loggedInUser)).length;
  const activeUser = isSiteTab ? currentStatus?.loggedInUser : null;

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3.5 py-2 sm:flex-nowrap sm:gap-6 sm:px-6 sm:py-3">
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="font-serif-reading order-1 cursor-pointer text-lg font-bold tracking-tight text-[var(--text-ink)] whitespace-nowrap shrink-0 sm:text-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent-primary)]"
        >
          墨韵三阁
        </button>

        <nav
          aria-label="主导航"
          className="order-3 w-full min-w-0 border-t border-[var(--border-hairline)]/60 pt-1 sm:order-2 sm:w-auto sm:flex-1 sm:border-t-0 sm:pt-0"
        >
          <ScrollableStrip className="w-full">
            <div className="flex w-full items-center justify-between gap-3 sm:justify-center sm:gap-7">
              {NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    className={`relative cursor-pointer px-1 py-1.5 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 sm:px-0 sm:py-1 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent-primary)] ${
                      isActive
                        ? 'font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    {item.label}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--accent-primary)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </ScrollableStrip>
        </nav>

        <div className="order-2 flex items-center gap-2 shrink-0 sm:order-3">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'light' ? '切换夜间模式' : '切换日间模式'}
            title={theme === 'light' ? '夜间深墨' : '日间纸墨'}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] transition-colors hover:border-[var(--text-muted)] hover:text-[var(--text-ink)] sm:h-9 sm:w-9"
          >
            {theme === 'light' ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSiteConfig}
            title="管理三站账号与线路"
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 text-xs font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 sm:h-9 sm:px-4 dark:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
          >
            {activeUser ? (
              <>
                <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="max-w-[110px] truncate sm:max-w-[180px]">{activeUser}</span>
              </>
            ) : (
              <>
                <Settings2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {loggedInCount > 0 ? `书源与账号 (${loggedInCount})` : '书源与账号'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
