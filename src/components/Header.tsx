import { Settings2, UserCheck } from 'lucide-react';
import type { ActiveTab, SiteSessionStatus } from '../types/novel';

interface HeaderProps {
  activeTab: ActiveTab;
  siteStatuses: SiteSessionStatus[];
  onSelectTab: (tab: ActiveTab) => void;
  onOpenSiteConfig: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'home', label: '聚合首页' },
  { id: 'alicesw', label: '爱丽丝书屋' },
  { id: 'chromaso', label: 'M系镜像' },
  { id: 'pixiv', label: 'Pixiv 小说' },
  { id: 'bookshelf', label: '我的书架' },
];

export function Header({
  activeTab,
  siteStatuses,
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
    <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:gap-8 sm:px-6">
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="font-serif-reading cursor-pointer text-xl font-bold tracking-tight text-[var(--text-ink)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent-primary)]"
        >
          墨韵三阁
        </button>

        <nav
          aria-label="主导航"
          className="flex items-center gap-4 overflow-x-auto sm:gap-7"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative cursor-pointer py-1 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent-primary)] ${
                  isActive
                    ? 'text-[var(--accent-primary)] font-semibold'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-[var(--accent-primary)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={onOpenSiteConfig}
          title="管理三站登录账号、线路与跨端直连设置"
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 dark:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
        >
          {activeUser ? (
            <>
              <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="max-w-[110px] truncate">{activeUser}</span>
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
    </header>
  );
}
