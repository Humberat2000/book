import { useState } from 'react';
import { ChevronDown, ChevronUp, CornerDownRight, MessageSquare, Send, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type { SiteId, UnifiedComment } from '../types/novel';
import { SafeRichText } from './SafeRichText';

interface PixivCommentsSectionProps {
  bookId: string;
  workType: 'novel' | 'illust';
  comments: UnifiedComment[];
  commentsTotal?: number;
  commentsHasMore?: boolean;
  canComment?: boolean;
  externalUrl?: string;
  onOpenAuthorProfile?: (source: SiteId, authorId: string, authorName: string) => void;
  onCommentsUpdated?: () => void;
  onAppendComments?: (more: UnifiedComment[], hasMore: boolean, total?: number) => void;
  onRemoveCommentLocally?: (commentId: string) => void;
}

export function PixivCommentsSection({
  bookId,
  workType,
  comments,
  commentsTotal,
  commentsHasMore = false,
  canComment = true,
  externalUrl,
  onOpenAuthorProfile,
  onCommentsUpdated,
  onAppendComments,
  onRemoveCommentLocally,
}: PixivCommentsSectionProps) {
  const [rootText, setRootText] = useState('');
  const [submittingRoot, setSubmittingRoot] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);

  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>({});
  const [repliesMap, setRepliesMap] = useState<Record<string, UnifiedComment[]>>({});
  const [repliesHasMore, setRepliesHasMore] = useState<Record<string, boolean>>({});
  const [repliesPage, setRepliesPage] = useState<Record<string, number>>({});
  const [loadingReplies, setLoadingReplies] = useState<Record<string, boolean>>({});

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loadingMoreRoot, setLoadingMoreRoot] = useState(false);
  const [rootPage, setRootPage] = useState(1);

  const handleSubmitRoot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rootText.trim() || submittingRoot) return;
    setSubmittingRoot(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/interact/pixiv/comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId,
          workType,
          content: rootText.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setFeedback(data.message || '评论已发布至 Pixiv');
        setRootText('');
        onCommentsUpdated?.();
      } else {
        setFeedback(data.message || '发布评论失败，请确认 Pixiv 登录状态');
      }
    } catch {
      setFeedback('网络请求失败');
    } finally {
      setSubmittingRoot(false);
    }
  };

  const loadRepliesForComment = async (commentId: string, page = 1, append = false) => {
    setLoadingReplies((prev) => ({ ...prev, [commentId]: true }));
    try {
      const res = await apiFetch(
        `/api/pixiv/comments/replies?commentId=${encodeURIComponent(commentId)}&workType=${workType}&page=${page}`
      );
      const data = await res.json();
      if (res.ok && Array.isArray(data?.replies)) {
        setRepliesMap((prev) => {
          const existing = append ? prev[commentId] || [] : [];
          const seen = new Set(existing.map((r) => r.id));
          return {
            ...prev,
            [commentId]: [
              ...existing,
              ...(data.replies as UnifiedComment[]).filter((r) => !seen.has(r.id)),
            ],
          };
        });
        setRepliesHasMore((prev) => ({ ...prev, [commentId]: Boolean(data.hasMore) }));
        setRepliesPage((prev) => ({ ...prev, [commentId]: page }));
        setExpandedReplies((prev) => ({ ...prev, [commentId]: true }));
      }
    } catch {
      // ignore
    } finally {
      setLoadingReplies((prev) => ({ ...prev, [commentId]: false }));
    }
  };

  const toggleExpandReplies = (commentId: string) => {
    const isExpanded = Boolean(expandedReplies[commentId]);
    if (isExpanded) {
      setExpandedReplies((prev) => ({ ...prev, [commentId]: false }));
      return;
    }
    if (repliesMap[commentId] && repliesMap[commentId].length > 0) {
      setExpandedReplies((prev) => ({ ...prev, [commentId]: true }));
      return;
    }
    void loadRepliesForComment(commentId, 1, false);
  };

  const handleSubmitReply = async (e: React.FormEvent, parentId: string) => {
    e.preventDefault();
    if (!replyText.trim() || submittingReply) return;
    setSubmittingReply(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/interact/pixiv/comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId,
          workType,
          parentCommentId: parentId,
          content: replyText.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setFeedback(data.message || '回复已发送至原站评论区');
        setReplyText('');
        setReplyTargetId(null);
        await loadRepliesForComment(parentId, 1, false);
        onCommentsUpdated?.();
      } else {
        setFeedback(data.message || '发送回复失败，请检查 Pixiv 登录状态');
      }
    } catch {
      setFeedback('网络请求失败');
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleDeleteComment = async (commentId: string, parentId?: string) => {
    if (deletingId) return;
    setDeletingId(commentId);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/interact/pixiv/comment/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId,
          commentId,
          workType,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setFeedback(data.message || '已删除该条评论');
        if (parentId) {
          setRepliesMap((prev) => ({
            ...prev,
            [parentId]: (prev[parentId] || []).filter((r) => r.id !== commentId),
          }));
        } else {
          onRemoveCommentLocally?.(commentId);
          onCommentsUpdated?.();
        }
      } else {
        setFeedback(data.message || '删除评论失败');
      }
    } catch {
      setFeedback('删除请求失败');
    } finally {
      setDeletingId(null);
    }
  };

  const handleLoadMoreRoot = async () => {
    if (loadingMoreRoot || !commentsHasMore) return;
    const nextPage = rootPage + 1;
    setLoadingMoreRoot(true);
    try {
      const res = await apiFetch(
        `/api/comments/pixiv/${encodeURIComponent(bookId)}?workType=${workType}&page=${nextPage}`
      );
      const data = await res.json();
      if (res.ok && Array.isArray(data?.comments)) {
        setRootPage(nextPage);
        onAppendComments?.(data.comments, Boolean(data.hasMore), data.total);
      }
    } catch {
      // ignore
    } finally {
      setLoadingMoreRoot(false);
    }
  };

  return (
    <section className="space-y-4 border-t border-[var(--border-hairline)] pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-serif-reading inline-flex items-center gap-1.5 text-base font-semibold text-[var(--text-ink)]">
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          <span>Pixiv 评论与楼中楼互动（{commentsTotal ?? comments.length}）</span>
        </h3>
        {externalUrl && (
          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-[var(--accent-primary)] hover:underline whitespace-nowrap"
          >
            在 Pixiv 原站查看评论区 →
          </a>
        )}
      </div>

      {canComment && (
        <form onSubmit={handleSubmitRoot} className="space-y-2">
          <textarea
            rows={2}
            value={rootText}
            onChange={(e) => setRootText(e.target.value)}
            placeholder="向 Pixiv 作品发表评论（支持站内直发与楼中楼回复）..."
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--accent-primary)]">{feedback || ''}</span>
            <button
              type="submit"
              disabled={submittingRoot || !rootText.trim()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-slate-950"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submittingRoot ? '发送中...' : '发表评论'}</span>
            </button>
          </div>
        </form>
      )}

      {comments.length > 0 ? (
        <div className="space-y-3">
          {comments.map((c) => {
            const isExpanded = Boolean(expandedReplies[c.id]);
            const childReplies = repliesMap[c.id] || [];
            const isReplyingHere = replyTargetId === c.id;
            const showExpandBtn = Boolean(c.hasReplies || (c.replyCount && c.replyCount > 0));

            return (
              <div
                key={c.id}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                  <div className="flex items-center gap-2 min-w-0">
                    {c.avatarUrl && (
                      <img
                        src={c.avatarUrl}
                        alt={c.author}
                        referrerPolicy="no-referrer"
                        className="h-5 w-5 shrink-0 rounded-full object-cover"
                      />
                    )}
                    {c.authorId && onOpenAuthorProfile ? (
                      <button
                        type="button"
                        onClick={() => onOpenAuthorProfile('pixiv', c.authorId!, c.author)}
                        className="cursor-pointer truncate font-medium text-[var(--text-ink)] hover:text-[var(--accent-primary)] hover:underline"
                      >
                        {c.author}
                      </button>
                    ) : (
                      <span className="truncate font-medium text-[var(--text-ink)]">{c.author}</span>
                    )}
                    {c.isOp && (
                      <span className="text-[11px] font-medium text-[var(--accent-primary)] whitespace-nowrap">
                        · 作者
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono-num">{c.createdAt}</span>
                    {canComment && (
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTargetId(isReplyingHere ? null : c.id);
                          setReplyText('');
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] whitespace-nowrap"
                      >
                        <CornerDownRight className="h-3 w-3" aria-hidden="true" />
                        <span>{isReplyingHere ? '取消回复' : '回复'}</span>
                      </button>
                    )}
                    {c.editable && (
                      <button
                        type="button"
                        disabled={deletingId === c.id}
                        onClick={() => void handleDeleteComment(c.id)}
                        className="inline-flex cursor-pointer items-center gap-1 text-[var(--text-muted)] hover:text-rose-600 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>删除</span>
                      </button>
                    )}
                  </div>
                </div>

                <SafeRichText
                  html={c.contentHtml}
                  className="text-xs leading-relaxed text-[var(--text-secondary)]"
                />

                {showExpandBtn && (
                  <div>
                    <button
                      type="button"
                      onClick={() => toggleExpandReplies(c.id)}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {loadingReplies[c.id]
                          ? '正在展开楼中楼回复...'
                          : isExpanded
                            ? '收起楼中楼回复'
                            : `查看回复${c.replyCount ? ` (${c.replyCount})` : ''}`}
                      </span>
                    </button>
                  </div>
                )}

                {isReplyingHere && (
                  <form
                    onSubmit={(e) => void handleSubmitReply(e, c.id)}
                    className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5"
                  >
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder={`回复 @${c.author}...`}
                      className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReplyTargetId(null)}
                        className="cursor-pointer rounded-md px-2.5 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={submittingReply || !replyText.trim()}
                        className="cursor-pointer rounded-md bg-[var(--accent-primary)] px-3 py-1 text-xs font-medium text-white disabled:opacity-50 dark:text-slate-950"
                      >
                        {submittingReply ? '发送中...' : '发送回复'}
                      </button>
                    </div>
                  </form>
                )}

                {isExpanded && childReplies.length > 0 && (
                  <div className="mt-2 space-y-2 border-t border-[var(--border-hairline)] pl-3 pt-2.5">
                    {childReplies.map((rep) => (
                      <div
                        key={rep.id}
                        className="rounded-lg bg-[var(--bg-elevated)] px-3 py-2 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {rep.avatarUrl && (
                              <img
                                src={rep.avatarUrl}
                                alt={rep.author}
                                referrerPolicy="no-referrer"
                                className="h-4 w-4 shrink-0 rounded-full object-cover"
                              />
                            )}
                            {rep.authorId && onOpenAuthorProfile ? (
                              <button
                                type="button"
                                onClick={() => onOpenAuthorProfile('pixiv', rep.authorId!, rep.author)}
                                className="cursor-pointer truncate font-medium text-[var(--text-ink)] hover:text-[var(--accent-primary)] hover:underline"
                              >
                                {rep.author}
                              </button>
                            ) : (
                              <span className="truncate font-medium text-[var(--text-ink)]">{rep.author}</span>
                            )}
                            {rep.isOp && (
                              <span className="text-[var(--accent-primary)]">· 作者</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono-num">{rep.createdAt}</span>
                            {rep.editable && (
                              <button
                                type="button"
                                disabled={deletingId === rep.id}
                                onClick={() => void handleDeleteComment(rep.id, c.id)}
                                className="cursor-pointer text-[var(--text-muted)] hover:text-rose-600"
                              >
                                删除
                              </button>
                            )}
                          </div>
                        </div>
                        <SafeRichText
                          html={rep.contentHtml}
                          className="text-xs leading-relaxed text-[var(--text-secondary)]"
                        />
                      </div>
                    ))}
                    {repliesHasMore[c.id] && (
                      <button
                        type="button"
                        disabled={loadingReplies[c.id]}
                        onClick={() => void loadRepliesForComment(c.id, (repliesPage[c.id] || 1) + 1, true)}
                        className="cursor-pointer text-xs font-medium text-[var(--accent-primary)] hover:underline"
                      >
                        {loadingReplies[c.id] ? '加载中...' : '加载更多回复'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {commentsHasMore && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                disabled={loadingMoreRoot}
                onClick={() => void handleLoadMoreRoot()}
                className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-1.5 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] disabled:opacity-50"
              >
                {loadingMoreRoot ? '加载中...' : '加载更多评论'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-[var(--text-muted)]">暂无评论记录，欢迎发表第一条评论。</p>
      )}
    </section>
  );
}
