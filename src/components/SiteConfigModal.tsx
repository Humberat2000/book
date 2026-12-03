import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  LogIn,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/apiFetch';
import type { CloudSyncStatus, SiteId, SiteSessionStatus } from '../types/novel';

interface SiteConfigModalProps {
  initialSite?: SiteId;
  sites: SiteSessionStatus[];
  cloudStatus?: CloudSyncStatus;
  onClose: () => void;
  onStatusesUpdated: (sites: SiteSessionStatus[], cloud?: CloudSyncStatus) => void;
  onRestoreLibrary?: () => Promise<void> | void;
  onOpenOriginalMode?: (site: SiteId) => void;
}

type GuideTab = 'pc' | 'android' | 'ios';

export function SiteConfigModal({
  initialSite = 'alicesw',
  sites,
  cloudStatus,
  onClose,
  onStatusesUpdated,
  onRestoreLibrary,
  onOpenOriginalMode,
}: SiteConfigModalProps) {
  const [activeSite, setActiveSite] = useState<SiteId>(initialSite);
  const current = sites.find((s) => s.source === activeSite) || sites[0];

  const [baseUrl, setBaseUrl] = useState(current?.baseUrl || '');
  const [rawCookie, setRawCookie] = useState('');
  const [userAgent, setUserAgent] = useState(current?.hasCustomUserAgent ? current.userAgent : '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captchaId, setCaptchaId] = useState('');
  const [captchaImage, setCaptchaImage] = useState('');
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [testing, setTesting] = useState(false);
  const [restoringCloud, setRestoringCloud] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>('pc');

  // Cross-device 6-char single-use pairing code state
  const [pairingGenerating, setPairingGenerating] = useState(false);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingSitesSynced, setPairingSitesSynced] = useState<string[]>([]);
  const [pairingCopied, setPairingCopied] = useState(false);
  const [redeemInput, setRedeemInput] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
    challengeRequired?: boolean;
    site?: SiteId;
  } | null>(null);

  const loadAliceswCaptcha = async () => {
    setCaptchaLoading(true);
    setCaptchaError(null);
    try {
      const res = await apiFetch('/api/sites/captcha/alicesw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (data?.ok && data.captchaId && data.image) {
        setCaptchaId(String(data.captchaId));
        setCaptchaImage(String(data.image));
        setCaptchaAnswer('');
      } else {
        setCaptchaError(data?.message || '获取图片验证码失败，请点击重试');
      }
    } catch {
      setCaptchaError('获取图片验证码失败，请检查网络连接');
    } finally {
      setCaptchaLoading(false);
    }
  };

  useEffect(() => {
    const found = sites.find((s) => s.source === activeSite);
    if (found) {
      setBaseUrl(found.baseUrl || '');
      if (found.hasCustomUserAgent) {
        setUserAgent(found.userAgent);
      }
    }
  }, [sites, activeSite]);

  useEffect(() => {
    if (activeSite === 'alicesw') {
      void loadAliceswCaptcha();
    }
  }, [activeSite]);

  const switchSite = (site: SiteId) => {
    setActiveSite(site);
    const found = sites.find((s) => s.source === site);
    setBaseUrl(found?.baseUrl || '');
    setRawCookie('');
    setUserAgent(found?.hasCustomUserAgent ? found.userAgent : '');
    setUsername('');
    setPassword('');
    setCaptchaAnswer('');
    setCaptchaError(null);
    setFeedback(null);
  };

  const runConnectivityTest = async (
    site: SiteId
  ): Promise<{ ok: boolean; message: string; challengeRequired?: boolean }> => {
    const res = await apiFetch(`/api/sites/test/${site}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const data = await res.json();
    if (data.sites) onStatusesUpdated(data.sites);
    return {
      ok: Boolean(data.ok),
      challengeRequired: Boolean(data.challengeRequired),
      message: data.message || (data.ok ? '连通测试通过' : '连通测试未通过'),
    };
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const trimmedInput = rawCookie.trim();
      const looksLikeCurl = /^\s*curl\b/i.test(trimmedInput);
      const res = await apiFetch('/api/sites/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          site: activeSite,
          baseUrl: activeSite === 'pixiv' ? undefined : baseUrl.trim(),
          rawCookie: !looksLikeCurl && trimmedInput ? trimmedInput : undefined,
          curlCommand: looksLikeCurl ? trimmedInput : undefined,
          userAgent: userAgent.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || '保存失败' });
      } else {
        onStatusesUpdated(data.sites, data.cloud);
        setRawCookie('');
        const prefix = data.extractedFromCurl
          ? '已自动识别 cURL 命令并保存 Cookie 与 UA，'
          : '配置已保存，';

        if (activeSite === 'pixiv') {
          if (data.verification) {
            setFeedback({
              ok: Boolean(data.verification.ok),
              site: 'pixiv',
              text: `${prefix}${data.verification.message}`,
            });
          } else {
            const testOutcome = await runConnectivityTest('pixiv');
            setFeedback({
              ok: testOutcome.ok,
              challengeRequired: testOutcome.challengeRequired,
              site: 'pixiv',
              text: `${prefix}${testOutcome.message}`,
            });
          }
        } else {
          const testOutcome = await runConnectivityTest(activeSite);
          setFeedback({
            ok: testOutcome.ok,
            challengeRequired: testOutcome.challengeRequired,
            site: activeSite,
            text: `${prefix}${testOutcome.message}`,
          });
        }
      }
    } catch {
      setFeedback({ ok: false, text: '网络请求失败' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnectivity = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const outcome = await runConnectivityTest(activeSite);
      setFeedback({
        ok: outcome.ok,
        challengeRequired: outcome.challengeRequired,
        site: activeSite,
        text: outcome.message,
      });
    } catch {
      setFeedback({ ok: false, text: '连通性测试请求失败' });
    } finally {
      setTesting(false);
    }
  };

  const handleDirectLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    if (activeSite === 'alicesw' && (!captchaId || !captchaAnswer.trim())) {
      setFeedback({ ok: false, text: '请先输入右侧图片验证码' });
      return;
    }
    setLoggingIn(true);
    setFeedback(null);
    try {
      const res = await apiFetch(`/api/sites/login/${activeSite}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
          ...(activeSite === 'alicesw'
            ? { captchaId, captchaAnswer: captchaAnswer.trim().toUpperCase() }
            : {}),
        }),
      });
      const data = await res.json();
      if (data.sites) onStatusesUpdated(data.sites, data.cloud);
      setFeedback({
        ok: Boolean(data.ok),
        text: data.message || (data.ok ? '登录成功' : '登录失败'),
      });
      if (data.ok) {
        setPassword('');
        setCaptchaAnswer('');
      } else if (activeSite === 'alicesw') {
        void loadAliceswCaptcha();
      }
    } catch {
      setFeedback({ ok: false, text: '登录请求失败，请检查网络连接' });
      if (activeSite === 'alicesw') {
        void loadAliceswCaptcha();
      }
    } finally {
      setLoggingIn(false);
    }
  };

  const handleClearCookies = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/sites/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ site: activeSite, clearCookies: true }),
      });
      const data = await res.json();
      if (data.sites) onStatusesUpdated(data.sites, data.cloud);
      setFeedback({ ok: true, text: '已清除该书源凭证，并同步更新云端持久记录。' });
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreFromCloud = async () => {
    setRestoringCloud(true);
    setFeedback(null);
    try {
      const [res] = await Promise.all([
        apiFetch('/api/cloud/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
        Promise.resolve(onRestoreLibrary?.()),
      ]);
      const data = await res.json().catch(() => ({}));
      if (data?.sites) {
        onStatusesUpdated(data.sites, data.cloud);
      }
      if (!res.ok || !data?.ok) {
        setFeedback({
          ok: false,
          text: data?.error || data?.cloud?.error || `云端恢复失败（HTTP ${res.status}）`,
        });
        return;
      }
      const activeSites = Array.isArray(data?.sites)
        ? data.sites.filter((s: SiteSessionStatus) => Boolean(s.loggedInUser || s.hasCookies))
        : [];
      if (!data?.cloud?.tableReady) {
        setFeedback({
          ok: false,
          text:
            data?.cloud?.error ||
            '当前访问地址尚未连接 Supabase 云端数据库（若您在手机打开的是分享链接，请确认已重新发布并同步 Secrets，或使用同一个开发预览链接）。',
        });
        return;
      }
      setFeedback({
        ok: true,
        text: `已从云端恢复三站会话与统一书架（已就绪 ${activeSites.length} 个书源${
          activeSites.length > 0
            ? `：${activeSites.map((s: SiteSessionStatus) => s.name).join('、')}`
            : ''
        }）。`,
      });
    } catch {
      setFeedback({ ok: false, text: '云端恢复请求失败，请稍后重试' });
    } finally {
      setRestoringCloud(false);
    }
  };

  const handleCreatePairingCode = async () => {
    setPairingGenerating(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/session/pairing/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({ ok: false, text: data.error || '生成跨端同步口令失败' });
      } else {
        setPairingCode(data.code);
        setPairingSitesSynced(Array.isArray(data.sitesSynced) ? data.sitesSynced : []);
        setPairingCopied(false);
      }
    } catch {
      setFeedback({ ok: false, text: '生成口令请求失败' });
    } finally {
      setPairingGenerating(false);
    }
  };

  const handleCopyPairingCode = async () => {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      setPairingCopied(true);
      setTimeout(() => setPairingCopied(false), 2000);
    } catch {
      setFeedback({ ok: true, text: `跨端同步口令：${pairingCode}` });
    }
  };

  const handleRedeemPairingCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = redeemInput.trim().toUpperCase();
    if (cleaned.length < 4) return;
    setRedeeming(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/session/pairing/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleaned }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({ ok: false, text: data.error || '口令无效或已过期' });
      } else {
        if (data.sites) onStatusesUpdated(data.sites);
        setRedeemInput('');
        setFeedback({
          ok: true,
          text: `${data.message || '已同步登录会话'}（同步站点：${(data.sitesSynced || []).join('、') || '全部'}）`,
        });
      }
    } catch {
      setFeedback({ ok: false, text: '同步口令兑换失败' });
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="书源镜像与独立账号管理"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4">
          <h2 className="font-serif-reading text-lg font-semibold text-[var(--text-ink)]">
            书源访问与独立账号管理
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="cursor-pointer rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5">
          {sites.map((s) => (
            <button
              key={s.source}
              type="button"
              onClick={() => switchSite(s.source)}
              className={`relative cursor-pointer px-4 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeSite === s.source
                  ? 'font-semibold text-[var(--accent-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
              }`}
            >
              <span>{s.name}</span>
              {s.loggedInUser && (
                <span className="ml-1.5 text-[11px] opacity-80">· {s.loggedInUser}</span>
              )}
              {activeSite === s.source && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--accent-primary)]"
                />
              )}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium text-[var(--text-ink)]">
                  {cloudStatus?.tableReady
                    ? '内置个人云端持久登录已启用'
                    : cloudStatus?.error
                      ? '云端持久连接异常'
                      : '当前访问实例未接入云端数据库'}
                </p>
                <p
                  className={`text-[11px] leading-relaxed ${
                    cloudStatus?.error || !cloudStatus?.tableReady
                      ? 'text-red-700 dark:text-red-300'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {cloudStatus?.tableReady
                    ? '爱丽丝书屋、M系镜像与 Pixiv 的登录会话已托管保存，重启或更换设备打开均自动恢复。'
                    : cloudStatus?.error
                      ? cloudStatus.error
                      : '当前访问的服务未读取到 Supabase 环境变量（若在手机打开分享链接，请在 AI Studio 重新部署并同步 Secrets，或改用同一开发预览地址）。'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleRestoreFromCloud()}
              disabled={restoringCloud}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3 w-3 ${restoringCloud ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{restoringCloud ? '恢复中...' : '从云端刷新恢复'}</span>
            </button>
          </div>

          {feedback && (
            <div
              className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs ${
                feedback.ok
                  ? 'border-emerald-600/30 bg-emerald-500/10 text-[var(--text-ink)]'
                  : 'border-red-600/35 bg-red-500/10 text-red-700 dark:text-red-300'
              }`}
            >
              {feedback.ok ? (
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <span className="block leading-relaxed">{feedback.text}</span>
                {!feedback.ok && feedback.challengeRequired && activeSite !== 'pixiv' && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-red-600/20 pt-2">
                    <a
                      href={current?.baseUrl || '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                    >
                      <span>新标签页打开 {current?.name || '原站'}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeSite === 'pixiv' ? (
            <div className="space-y-5">
              {/* Pixiv Session Status */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium text-[var(--text-ink)]">
                    当前状态：
                    {current?.loggedInUser
                      ? `已登录验证（${current.loggedInUser}${current.pixivUserId ? ` · UID ${current.pixivUserId}` : ''}）`
                      : current?.hasCookies
                        ? `已保存 ${current.cookieCount} 项凭证，请点击右侧验证登录态`
                        : '未绑定 Pixiv 登录账号（需登录后加载内容）'}
                  </p>
                  <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {current?.loggedInUser
                      ? '已解锁 R-18 分级、关注作者更新、云端个人收藏同步及站内收藏/喜欢/评论。'
                      : 'Pixiv 官方登录启用 Cloudflare 与 Google 人机验证，绑定已登录浏览器的 PHPSESSID 后即可完整使用。'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleTestConnectivity}
                    disabled={testing}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span>{testing ? '验证中...' : '验证登录态'}</span>
                  </button>
                  {current?.hasCookies && (
                    <button
                      type="button"
                      onClick={handleClearCookies}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs text-[var(--text-muted)] hover:text-red-600 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>退出 / 清除凭证</span>
                    </button>
                  )}
                </div>
              </div>

              {/* PHPSESSID Binding Form */}
              <form
                onSubmit={handleSaveConfig}
                className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-ink)]">
                    <KeyRound className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span>绑定 Pixiv 登录会话（PHPSESSID / Cookie / cURL）</span>
                  </div>
                  <a
                    href="https://www.pixiv.net/novel"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>去 Pixiv 官网登录</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    粘贴 PHPSESSID 值、Cookie 字符串或「Copy as cURL」命令
                  </label>
                  <textarea
                    rows={3}
                    value={rawCookie}
                    onChange={(e) => setRawCookie(e.target.value)}
                    placeholder="支持直接粘贴 12345678_xxxxx...，或 PHPSESSID=12345678_xxxxx...，或完整 curl 命令"
                    className="font-mono-num w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                      配套 User-Agent（可选）
                    </label>
                    <button
                      type="button"
                      onClick={() => setUserAgent(navigator.userAgent)}
                      className="cursor-pointer text-[11px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      一键填入当前浏览器 UA
                    </button>
                  </div>
                  <input
                    type="text"
                    value={userAgent}
                    onChange={(e) => setUserAgent(e.target.value)}
                    placeholder="留空则使用默认桌面浏览器 UA（如粘贴 cURL 会自动提取）"
                    className="font-mono-num w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={saving || !rawCookie.trim()}
                  className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-slate-950"
                >
                  {saving ? '保存并验证中...' : '保存并立即验证 Pixiv 登录'}
                </button>
              </form>

              {/* Practical PC & Mobile Acquisition Guides */}
              <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                  <span className="text-xs font-semibold text-[var(--text-ink)]">
                    实操获取 PHPSESSID 指南（全平台可用）
                  </span>
                  <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'pc', label: '电脑浏览器' },
                        { id: 'android', label: '安卓手机' },
                        { id: 'ios', label: '苹果 iOS' },
                      ] as const
                    ).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setGuideTab(g.id)}
                        className={`cursor-pointer rounded-md px-2.5 py-1 font-medium whitespace-nowrap shrink-0 ${
                          guideTab === g.id
                            ? 'bg-[var(--bg-elevated)] text-[var(--text-ink)] shadow-xs'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>

                {guideTab === 'pc' && (
                  <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                    <li>
                      在电脑 Chrome / Edge / Firefox 新标签页打开 <span className="font-mono-num text-[var(--text-ink)]">pixiv.net</span> 并完成登录。
                    </li>
                    <li>
                      按 <span className="font-mono-num text-[var(--text-ink)]">F12</span> 打开开发者工具，进入 <strong className="text-[var(--text-ink)]">Application（应用）</strong>（Firefox 为「存储」）→ <strong className="text-[var(--text-ink)]">Cookies</strong> → <span className="font-mono-num">https://www.pixiv.net</span>。
                    </li>
                    <li>
                      找到 <span className="font-mono-num font-medium text-[var(--text-ink)]">PHPSESSID</span>（值形如 <span className="font-mono-num">12345678_xxxxxxx</span>，带下划线），复制其值粘贴到上方框即可。也可在 Network 面板对任意请求右键 <strong className="text-[var(--text-ink)]">Copy as cURL</strong> 整段粘贴。
                    </li>
                  </ol>
                )}

                {guideTab === 'android' && (
                  <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                    <li>
                      系统默认浏览器无法查看 <span className="font-mono-num">HttpOnly</span> Cookie，推荐使用手机轻量浏览器 <strong className="text-[var(--text-ink)]">Via</strong>、<strong className="text-[var(--text-ink)]">X浏览器</strong> 或支持插件的 <strong className="text-[var(--text-ink)]">狐猴浏览器</strong>。
                    </li>
                    <li>
                      在 Via / X浏览器中打开并登录 <span className="font-mono-num text-[var(--text-ink)]">pixiv.net</span>，点击底部菜单 <strong className="text-[var(--text-ink)]">「工具箱 → 开发者工具 / 查看 Cookie」</strong>，直接复制 <span className="font-mono-num text-[var(--text-ink)]">PHPSESSID</span> 的值粘贴到上方即可。
                    </li>
                    <li>
                      若不愿额外装浏览器：先在电脑绑定一次，使用下方「跨端一次性同步口令」即可 10 秒同步到手机任意浏览器。
                    </li>
                  </ol>
                )}

                {guideTab === 'ios' && (
                  <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                    <li>
                      <strong className="text-[var(--text-ink)]">最推荐（零配置跨端同步）：</strong>
                      先在电脑完成 Pixiv 绑定并点击下方「生成 6 位跨端同步口令」，随后在 iPhone Safari 输入该口令即可直接继承完整登录会话。
                    </li>
                    <li>
                      <strong className="text-[var(--text-ink)]">纯手机端操作：</strong>
                      在 App Store 安装 <strong className="text-[var(--text-ink)]">Alook 浏览器</strong> 并登录 <span className="font-mono-num text-[var(--text-ink)]">pixiv.net</span>，打开 <strong className="text-[var(--text-ink)]">「工具箱 → 开发者 → Cookie」</strong> 即可看到并复制 <span className="font-mono-num text-[var(--text-ink)]">PHPSESSID</span>。
                    </li>
                  </ol>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Status Summary for alicesw & chromaso */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium text-[var(--text-ink)]">
                    当前状态：
                    {current?.loggedInUser
                      ? `已登录（${current.loggedInUser}）`
                      : current?.hasCookies
                        ? `已导入 ${current.cookieCount} 项凭证`
                        : '未登录（访客浏览）'}
                    {current?.hasCustomUserAgent ? ' · 已同步浏览器标识' : ''}
                  </p>
                  <p className="font-mono-num truncate text-[var(--text-muted)]">
                    活跃地址：{current?.baseUrl}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleTestConnectivity}
                    disabled={testing}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span>{testing ? '测试中...' : '测试连通性'}</span>
                  </button>
                  {current?.hasCookies && (
                    <button
                      type="button"
                      onClick={handleClearCookies}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs text-[var(--text-muted)] hover:text-red-600 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>清除凭证</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Direct Login (for chromaso & alicesw) */}
              <form
                onSubmit={handleDirectLogin}
                className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-ink)]">
                    <LogIn className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span>登录 {current?.name}</span>
                  </div>
                  {onOpenOriginalMode && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenOriginalMode(activeSite);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap shrink-0"
                    >
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>切换原站完整模式登录</span>
                    </button>
                  )}
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  {activeSite === 'alicesw'
                    ? '爱丽丝书屋需填写注册邮箱与密码；登录成功后「统一书架」将自动刷新并同步云端收藏与喜欢记录。'
                    : '请填写您在 M系镜像 注册的用户名与密码（登录成功后会自动验证主页状态并同步账号书架）。'}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={activeSite === 'alicesw' ? '注册邮箱' : 'M系镜像用户名'}
                    autoComplete="username"
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="登录密码"
                    autoComplete="current-password"
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>
                {activeSite === 'alicesw' && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <input
                        type="text"
                        value={captchaAnswer}
                        onChange={(e) => setCaptchaAnswer(e.target.value.toUpperCase())}
                        placeholder="输入图片验证码"
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        maxLength={8}
                        className="font-mono-num min-w-[140px] flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs uppercase tracking-widest text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void loadAliceswCaptcha()}
                        disabled={captchaLoading}
                        title="点击刷新图片验证码"
                        className="flex h-[36px] min-w-[110px] cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-white px-1.5 hover:border-[var(--accent-primary)] disabled:opacity-60 shrink-0"
                      >
                        {captchaImage ? (
                          <img
                            src={captchaImage}
                            alt="爱丽丝书屋图片验证码"
                            className="h-8 w-auto object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-slate-500">
                            {captchaLoading ? '加载中...' : '点击获取'}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadAliceswCaptcha()}
                        disabled={captchaLoading}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`h-3 w-3 ${captchaLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                        <span>换一张</span>
                      </button>
                    </div>
                    {captchaError && (
                      <p className="text-[11px] text-red-600 dark:text-red-400">{captchaError}</p>
                    )}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={
                    loggingIn ||
                    !username.trim() ||
                    !password ||
                    (activeSite === 'alicesw' && (!captchaId || !captchaAnswer.trim()))
                  }
                  className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-slate-950"
                >
                  {loggingIn ? '正在验证并登录...' : '登录并保存会话'}
                </button>
              </form>

              {/* Mirror URL & Manual Cookie Import (alicesw & chromaso only) */}
              <form
                onSubmit={handleSaveConfig}
                className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
              >
                <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-ink)]">
                  <KeyRound className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                  <span>高级设置 · 镜像网址与手动 Cookie 导入</span>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    镜像 / 入口网址
                  </label>
                  <input
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={current?.defaultBaseUrl}
                    className="font-mono-num w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    追加导入 Cookie 或 cURL 命令
                  </label>
                  <textarea
                    rows={2}
                    value={rawCookie}
                    onChange={(e) => setRawCookie(e.target.value)}
                    placeholder="粘贴 Cookie 字符串或 Copy as cURL 命令（留空则保持原有 Cookie）"
                    className="font-mono-num w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                      配套 User-Agent
                    </label>
                    <button
                      type="button"
                      onClick={() => setUserAgent(navigator.userAgent)}
                      className="cursor-pointer text-[11px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      一键填入当前浏览器 UA
                    </button>
                  </div>
                  <input
                    type="text"
                    value={userAgent}
                    onChange={(e) => setUserAgent(e.target.value)}
                    placeholder="留空则使用默认桌面浏览器 UA"
                    className="font-mono-num w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {saving ? '保存并测试中...' : '保存配置并测试连通'}
                </button>
              </form>
            </>
          )}

          {/* Cross-Device Pairing Section (Shared across all sites) */}
          <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-ink)]">
                <Smartphone className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                <span>跨端一次性同步口令（电脑 → 手机免折腾传输全部登录态）</span>
              </div>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                在已登录设备生成 6 位口令（5 分钟内单次有效），另一台设备（如 iPhone Safari）输入口令即可同步全部三站 Cookie 与登录会话。
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5">
                <p className="text-xs font-medium text-[var(--text-ink)]">
                  本设备已登录？生成同步口令
                </p>
                <button
                  type="button"
                  onClick={() => void handleCreatePairingCode()}
                  disabled={pairingGenerating}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${pairingGenerating ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{pairingGenerating ? '生成中...' : '生成 6 位跨端同步口令'}</span>
                </button>

                {pairingCode && (
                  <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-num text-xl font-bold tracking-[0.22em] text-[var(--accent-primary)]">
                        {pairingCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyPairingCode()}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-ink)] whitespace-nowrap shrink-0"
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>{pairingCopied ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      包含：{pairingSitesSynced.join('、')} · 5 分钟内有效，使用一次后自动失效
                    </p>
                  </div>
                )}
              </div>

              <form
                onSubmit={handleRedeemPairingCode}
                className="space-y-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5"
              >
                <p className="text-xs font-medium text-[var(--text-ink)]">
                  在其他设备输入同步口令
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={6}
                    value={redeemInput}
                    onChange={(e) => setRedeemInput(e.target.value.toUpperCase())}
                    placeholder="输入 6 位口令"
                    className="font-mono-num min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs uppercase tracking-widest text-[var(--text-ink)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={redeeming || redeemInput.trim().length < 4}
                    className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-slate-950"
                  >
                    {redeeming ? '同步中...' : '同步本设备'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
