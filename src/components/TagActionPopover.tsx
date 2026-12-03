import { useEffect } from 'react';
import { Filter, Globe, User, X } from 'lucide-react';
import type { SiteId } from '../types/novel';

export interface TagOrAuthorAction {
  kind: 'tag' | 'category' | 'author';
  source: SiteId;
  sourceName: string;
  label: string;
  id?: string;
}

interface TagActionPopoverProps {
  action: TagOrAuthorAction;
  onClose: () => void;
  onFilterCurrentSite: (action: TagOrAuthorAction) => void;
  onSearchAllSites: (keyword: string) => void;
  onOpenAuthorProfile?: (source: SiteId, authorId: string, authorName: string) => void;
}

export function TagActionPopover({
  action,
  onClose,
  onFilterCurrentSite,
  onSearchAllSites,
  onOpenAuthorProfile,
}: TagActionPopoverProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const kindLabel =
    action.kind === 'author' ? '作者' : action.kind === 'category' ? '分类' : '标签';
  const cleanSearchTerm = action.label.replace(/\s*\([^)]*\)$/, '').trim() || action.label;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${kindLabel}操作选择`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
          <div>
            <p className="text-xs text-[var(--text-muted)]">
              {action.sourceName} · {kindLabel}联动
            </p>
            <h3 className="font-serif-reading mt-0.5 text-lg font-semibold text-[var(--text-ink)]">
              {action.kind === 'tag' ? `#${action.label}` : action.label}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭选择"
            className="cursor-pointer rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 space-y-2.5">
          {action.kind === 'author' && action.id && onOpenAuthorProfile && (
            <button
              type="button"
              onClick={() => {
                onOpenAuthorProfile(action.source, action.id!, action.label);
                onClose();
              }}
              className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-left transition-colors hover:border-[var(--accent-primary)]"
            >
              <User className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-[var(--text-ink)]">
                  查看作者个人主页
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  查看简介、徽章及该作者在 {action.sourceName} 的全部作品
                </p>
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onFilterCurrentSite(action);
              onClose();
            }}
            className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-left transition-colors hover:border-[var(--accent-primary)]"
          >
            <Filter className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium text-[var(--text-ink)]">
                仅在 {action.sourceName} 按此{kindLabel}筛选
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                留在当前书源原生视图中查看同类作品
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onSearchAllSites(cleanSearchTerm);
              onClose();
            }}
            className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-left transition-colors hover:border-[var(--accent-primary)]"
          >
            <Globe className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium text-[var(--text-ink)]">
                跨三站搜索“{cleanSearchTerm}”
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                同时在爱丽丝书屋、M系镜像与 Pixiv 小说检索相关作品
              </p>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
