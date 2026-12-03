import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, Plus, Tag, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type { PixivBookmarkTagItem } from '../types/novel';

interface PixivBookmarkPopoverProps {
  bookId: string;
  workType: 'novel' | 'illust';
  inCloudBookshelf: boolean;
  initialRestrict?: 'show' | 'hide';
  initialTags?: string[];
  onClose: () => void;
  onSaved: (res: {
    inCloudBookshelf: boolean;
    bookmarkRestrict: 'show' | 'hide';
    bookmarkTags: string[];
    message: string;
  }) => void;
}

export function PixivBookmarkPopover({
  bookId,
  workType,
  inCloudBookshelf,
  initialRestrict = 'show',
  initialTags = [],
  onClose,
  onSaved,
}: PixivBookmarkPopoverProps) {
  const [restrict, setRestrict] = useState<'show' | 'hide'>(initialRestrict);
  const [selectedTags, setSelectedTags] = useState<string[]>(initialTags);
  const [tagDraft, setTagDraft] = useState('');
  const [existingTags, setExistingTags] = useState<PixivBookmarkTagItem[]>([]);
  const [loadingTags, setLoadingTags] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingTags(true);
    apiFetch(`/api/pixiv/bookmarks?type=${workType}&rest=${restrict}&page=1`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (Array.isArray(d?.bookmarkTags)) {
          setExistingTags(
            (d.bookmarkTags as PixivBookmarkTagItem[]).filter((t) => t.tag && t.tag !== '未分類')
          );
        }
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        if (!cancelled) setLoadingTags(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workType, restrict]);

  const toggleTag = (tagName: string) => {
    const clean = tagName.trim();
    if (!clean) return;
    setSelectedTags((prev) => {
      if (prev.includes(clean)) return prev.filter((t) => t !== clean);
      if (prev.length >= 10) return prev;
      return [...prev, clean];
    });
  };

  const handleAddDraftTag = () => {
    const parts = tagDraft
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setSelectedTags((prev) => {
      const next = [...prev];
      for (const p of parts) {
        if (!next.includes(p) && next.length < 10) {
          next.push(p);
        }
      }
      return next;
    });
    setTagDraft('');
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch('/api/interact/pixiv/favorite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId,
          workType,
          action: inCloudBookshelf ? 'update' : 'add',
          restrict,
          tags: selectedTags,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        onSaved({
          inCloudBookshelf: Boolean(data.inCloudBookshelf ?? true),
          bookmarkRestrict: data.bookmarkRestrict === 'hide' ? 'hide' : 'show',
          bookmarkTags: Array.isArray(data.bookmarkTags) ? data.bookmarkTags : selectedTags,
          message: data.message || '已保存 Pixiv 收藏设置',
        });
        onClose();
      } else {
        setError(data.message || '保存收藏设置失败');
      }
    } catch {
      setError('网络请求失败');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch('/api/interact/pixiv/favorite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId,
          workType,
          action: 'remove',
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        onSaved({
          inCloudBookshelf: false,
          bookmarkRestrict: 'show',
          bookmarkTags: [],
          message: data.message || '已移出 Pixiv 云端收藏',
        });
        onClose();
      } else {
        setError(data.message || '移除收藏失败');
      }
    } catch {
      setError('网络请求失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pixiv 收藏隐私与标签设置"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
            <h3 className="font-serif-reading text-base font-semibold text-[var(--text-ink)]">
              Pixiv 收藏属性与标签设置
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭收藏设置"
            className="cursor-pointer rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          {/* Visibility Toggle */}
          <div className="space-y-2">
            <label className="block font-medium text-[var(--text-secondary)]">收藏可见范围</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRestrict('show')}
                className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 font-medium transition-colors ${
                  restrict === 'show'
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                }`}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>公开收藏</span>
              </button>
              <button
                type="button"
                onClick={() => setRestrict('hide')}
                className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 font-medium transition-colors ${
                  restrict === 'hide'
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-ink)]'
                }`}
              >
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>非公开（私密收藏）</span>
              </button>
            </div>
          </div>

          {/* Selected Bookmark Tags */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-medium text-[var(--text-secondary)]">
                已选收藏标签（{selectedTags.length}/10）
              </label>
              {selectedTags.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedTags([])}
                  className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                >
                  清空标签
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddDraftTag();
                  }
                }}
                placeholder="输入自定义收藏标签，回车或逗号分隔..."
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddDraftTag}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>添加</span>
              </button>
            </div>
            {selectedTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {selectedTags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleTag(t)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--accent-primary)]"
                  >
                    <span>#{t}</span>
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Existing User Bookmark Tags */}
          <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-3">
            <span className="block font-medium text-[var(--text-muted)]">
              我的 Pixiv 常用收藏夹标签（点击快速选用）：
            </span>
            {loadingTags ? (
              <p className="text-[var(--text-muted)]">正在加载您的收藏夹标签...</p>
            ) : existingTags.length === 0 ? (
              <p className="text-[var(--text-muted)]">暂无已有收藏夹标签</p>
            ) : (
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {existingTags.map((item) => {
                  const active = selectedTags.includes(item.tag);
                  return (
                    <button
                      key={item.tag}
                      type="button"
                      onClick={() => toggleTag(item.tag)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 transition-colors ${
                        active
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] font-medium text-white dark:text-slate-950'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)]'
                      }`}
                    >
                      {active && <Check className="h-3 w-3" aria-hidden="true" />}
                      <span>#{item.tag}</span>
                      <span className="font-mono-num opacity-65">({item.count})</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && <p className="text-rose-600 dark:text-rose-400">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5 text-xs">
          {inCloudBookshelf ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleRemove()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-300 px-3 py-1.5 font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/30 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>取消收藏</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-lg border border-[var(--border-hairline)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)] hover:text-[var(--text-ink)] whitespace-nowrap"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 whitespace-nowrap dark:text-slate-950"
            >
              {saving ? '保存中...' : inCloudBookshelf ? '保存收藏设置' : '确认收藏至 Pixiv'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
