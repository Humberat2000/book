import { useEffect, useState } from 'react';
import { Globe, KeyRound, Layers, User, UserCheck, UserPlus, X } from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type { AuthorProfileResponse, SiteId, UnifiedBook } from '../types/novel';
import { BookCard } from './BookCard';
import type { TagOrAuthorAction } from './TagActionPopover';

interface AuthorProfileModalProps {
  source: SiteId;
  authorId: string;
  authorName: string;
  isInBookshelf: (source: SiteId, id: string) => boolean;
  onToggleBookshelf: (book: UnifiedBook) => void;
  onOpenBook: (book: UnifiedBook) => void;
  onTriggerTagOrAuthor: (action: TagOrAuthorAction) => void;
  onSearchAllSites: (keyword: string) => void;
  onOpenSeries?: (workType: 'novel' | 'manga', seriesId: string) => void;
  onOpenSiteConfig?: (site: SiteId) => void;
  onClose: () => void;
}

export function AuthorProfileModal({
  source,
  authorId,
  authorName,
  isInBookshelf,
  onToggleBookshelf,
  onOpenBook,
  onTriggerTagOrAuthor,
  onSearchAllSites,
  onOpenSeries,
  onOpenSiteConfig,
  onClose,
}: AuthorProfileModalProps) {
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<AuthorProfileResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pixivTab, setPixivTab] = useState<'novels' | 'illusts' | 'series'>('novels');
  const [isFollowed, setIsFollowed] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [followNotice, setFollowNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setFollowNotice(null);
    setPixivTab('novels');
    apiFetch(`/api/author/${source}/${encodeURIComponent(authorId)}`)
      .then((r) => r.json())
      .then((data: AuthorProfileResponse & { error?: string }) => {
        if (cancelled) return;
        if (data.error) throw new Error(data.error);
        setProfile(data);
        setIsFollowed(Boolean(data.isFollowed));
        if (source === 'pixiv' && data.works.length === 0 && (data.illusts?.length || 0) > 0) {
          setPixivTab('illusts');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '加载作者主页失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [source, authorId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleToggleFollow = async (restrict: 'show' | 'hide' = 'show') => {
    if (source !== 'pixiv' || followBusy) return;
    setFollowBusy(true);
    setFollowNotice(null);
    try {
      const action = isFollowed ? 'unfollow' : 'follow';
      const res = await apiFetch('/api/interact/pixiv/follow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: authorId,
          action,
          restrict,
        }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setIsFollowed(Boolean(d.isFollowed));
        setFollowNotice(d.message);
      } else {
        setFollowNotice(d.message || '关注操作失败');
      }
    } catch {
      setFollowNotice('关注请求失败');
    } finally {
      setFollowBusy(false);
    }
  };

  const sourceName =
    source === 'alicesw' ? '爱丽丝书屋' : source === 'chromaso' ? 'M系镜像' : 'Pixiv';

  const illustCount = profile?.illusts?.length || 0;
  const seriesCount = profile?.series?.length || 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${authorName} 作者主页`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4">
          <span className="text-xs font-medium text-[var(--text-muted)]">
            {sourceName} · 创作者个人主页
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭作者主页"
            className="cursor-pointer rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-7">
          {loading ? (
            <div className="space-y-4">
              <div className="h-16 w-1/2 animate-pulse rounded-xl bg-[var(--bg-subtle)]" />
              <div className="grid gap-4 md:grid-cols-2">
                <div className="h-32 animate-pulse rounded-xl bg-[var(--bg-subtle)]" />
                <div className="h-32 animate-pulse rounded-xl bg-[var(--bg-subtle)]" />
              </div>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-sm text-[var(--text-secondary)]">
              {error}
            </div>
          ) : profile ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
                <div className="flex items-start gap-4">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
                    {profile.avatarUrl ? (
                      <img
                        src={profile.avatarUrl}
                        alt={profile.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <User className="h-6 w-6 text-[var(--text-muted)]" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <h2 className="font-serif-reading text-2xl font-bold text-[var(--text-ink)]">
                      {profile.name || authorName}
                    </h2>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      {sourceName} · 小说 {profile.works.length} 部
                      {source === 'pixiv' ? ` · 插画漫画 ${illustCount} 部 · 系列 ${seriesCount} 个` : ''}
                      {profile.badges && profile.badges.length > 0 && !isFollowed
                        ? ` · ${profile.badges.join(' / ')}`
                        : ''}
                    </p>
                    {profile.bio && (
                      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
                        {profile.bio}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {source === 'pixiv' && !profile.requiresLogin && (
                    <>
                      <button
                        type="button"
                        disabled={followBusy}
                        onClick={() => void handleToggleFollow('show')}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
                          isFollowed
                            ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-ink)]'
                            : 'bg-[var(--accent-primary)] text-white dark:text-slate-950'
                        }`}
                      >
                        {isFollowed ? (
                          <>
                            <UserCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                            <span>已关注（点击取关）</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>公开关注</span>
                          </>
                        )}
                      </button>
                      {!isFollowed && (
                        <button
                          type="button"
                          disabled={followBusy}
                          onClick={() => void handleToggleFollow('hide')}
                          className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] whitespace-nowrap"
                        >
                          悄悄关注
                        </button>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onSearchAllSites(profile.name || authorName);
                      onClose();
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                  >
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>跨三站搜该作者</span>
                  </button>
                </div>
              </div>

              {followNotice && (
                <p className="text-xs text-[var(--accent-primary)]">{followNotice}</p>
              )}

              {profile.requiresLogin ? (
                <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                  <p className="text-sm text-[var(--text-secondary)]">
                    {profile.message || `查看该作者主页需先在顶部「书源与账号」登录 ${sourceName} 账号。`}
                  </p>
                  {onOpenSiteConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSiteConfig(source);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:text-slate-950"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>前往绑定 / 登录 {sourceName}</span>
                    </button>
                  )}
                </div>
              ) : source === 'pixiv' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1 w-fit text-xs">
                    <button
                      type="button"
                      onClick={() => setPixivTab('novels')}
                      className={`cursor-pointer rounded-md px-3 py-1 font-medium whitespace-nowrap ${
                        pixivTab === 'novels'
                          ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      小说（{profile.works.length}）
                    </button>
                    <button
                      type="button"
                      onClick={() => setPixivTab('illusts')}
                      className={`cursor-pointer rounded-md px-3 py-1 font-medium whitespace-nowrap ${
                        pixivTab === 'illusts'
                          ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      插画·漫画（{illustCount}）
                    </button>
                    <button
                      type="button"
                      onClick={() => setPixivTab('series')}
                      className={`cursor-pointer rounded-md px-3 py-1 font-medium whitespace-nowrap ${
                        pixivTab === 'series'
                          ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      系列合集（{seriesCount}）
                    </button>
                  </div>

                  {pixivTab === 'novels' && (
                    profile.works.length === 0 ? (
                      <p className="text-sm text-[var(--text-muted)]">该创作者暂无公开小说作品。</p>
                    ) : (
                      <div className="grid gap-4 md:grid-cols-2">
                        {profile.works.map((book) => (
                          <BookCard
                            key={`${book.source}:${book.id}`}
                            book={book}
                            inBookshelf={isInBookshelf(book.source, book.id)}
                            onOpenBook={(b) => {
                              onClose();
                              onOpenBook(b);
                            }}
                            onToggleBookshelf={onToggleBookshelf}
                            onTriggerTagOrAuthor={(act) => {
                              onClose();
                              onTriggerTagOrAuthor(act);
                            }}
                          />
                        ))}
                      </div>
                    )
                  )}

                  {pixivTab === 'illusts' && (
                    illustCount === 0 ? (
                      <p className="text-sm text-[var(--text-muted)]">该创作者暂无公开插画或漫画作品。</p>
                    ) : (
                      <div className="grid gap-4 md:grid-cols-2">
                        {(profile.illusts || []).map((book) => (
                          <BookCard
                            key={`${book.source}:illust:${book.id}`}
                            book={book}
                            inBookshelf={isInBookshelf(book.source, book.id)}
                            onOpenBook={(b) => {
                              onClose();
                              onOpenBook(b);
                            }}
                            onToggleBookshelf={onToggleBookshelf}
                            onTriggerTagOrAuthor={(act) => {
                              onClose();
                              onTriggerTagOrAuthor(act);
                            }}
                          />
                        ))}
                      </div>
                    )
                  )}

                  {pixivTab === 'series' && (
                    seriesCount === 0 ? (
                      <p className="text-sm text-[var(--text-muted)]">该创作者暂无公开连载系列。</p>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {(profile.series || []).map((s) => (
                          <button
                            key={`${s.workType}:${s.id}`}
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenSeries?.(s.workType, s.id);
                            }}
                            className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-left transition-colors hover:border-[var(--accent-primary)]"
                          >
                            {s.coverUrl ? (
                              <img
                                src={s.coverUrl}
                                alt={s.title}
                                referrerPolicy="no-referrer"
                                className="h-20 w-14 shrink-0 rounded border border-[var(--border-hairline)] object-cover"
                              />
                            ) : (
                              <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
                                <Layers className="h-5 w-5 text-[var(--text-muted)]" aria-hidden="true" />
                              </div>
                            )}
                            <div className="min-w-0 space-y-1">
                              <span className="text-[11px] font-medium text-[var(--accent-primary)]">
                                {s.workType === 'manga' ? '漫画系列' : '小说系列'}
                                {s.count ? ` · ${s.count} 篇` : ''}
                              </span>
                              <p className="font-serif-reading truncate text-sm font-semibold text-[var(--text-ink)]">
                                {s.title}
                              </p>
                              {s.caption && (
                                <p className="line-clamp-2 text-xs text-[var(--text-secondary)]">
                                  {s.caption}
                                </p>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                    )
                  )}
                </div>
              ) : profile.works.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">
                  该作者暂无公开作品记录。
                </p>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {profile.works.map((book) => (
                    <BookCard
                      key={`${book.source}:${book.id}`}
                      book={book}
                      inBookshelf={isInBookshelf(book.source, book.id)}
                      onOpenBook={(b) => {
                        onClose();
                        onOpenBook(b);
                      }}
                      onToggleBookshelf={onToggleBookshelf}
                      onTriggerTagOrAuthor={(act) => {
                        onClose();
                        onTriggerTagOrAuthor(act);
                      }}
                    />
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
