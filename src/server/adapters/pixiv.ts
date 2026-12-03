import * as cheerio from 'cheerio';
import { fetchFromSite } from '../httpClient.ts';
import { sanitizeHtmlContent } from '../security.ts';
import { getSiteOrigin, type UserSessionVault } from '../sessionStore.ts';
import { stripHtmlToText } from '../textClean.ts';
import { expandZhVariants, normalizeForTagMatch } from '../zhNormalize.ts';
import type {
  AccountLikeItem,
  AuthorProfileResponse,
  AuthorSeriesSummary,
  BookTag,
  BrowseSection,
  NovelContentBlock,
  PixivBookmarkTagItem,
  PixivFollowedUser,
  PixivIllustDetail,
  PixivIllustPage,
  PixivSeriesDetail,
  PixivWatchlistItem,
  RankingsResponse,
  SiteBrowseResponse,
  SiteCategory,
  SiteMetaResponse,
  SiteSearchResult,
  TagCatalogResponse,
  UnifiedBook,
  UnifiedBookDetail,
  UnifiedChapterContent,
  UnifiedChapterSummary,
  UnifiedComment,
} from '../types.ts';

const PIXIV_SOURCE_NAME = 'Pixiv 小说';
const PIXIV_ILLUST_SOURCE_NAME = 'Pixiv 插画·漫画';
const PIXIV_ORIGIN = 'https://www.pixiv.net';

export const PIXIV_BOARDS = [
  { id: 'discover', label: '发现书库' },
  { id: 'following', label: '关注更新' },
  { id: 'watchlist', label: '追更列表' },
  { id: 'rankings', label: '排行榜单' },
  { id: 'history', label: '浏览记录' },
];

export const PIXIV_SORT_OPTIONS = [
  { id: 'latest', label: '最新发布' },
  { id: 'popular', label: '热门排序' },
  { id: 'popular_male', label: '男性向热门' },
  { id: 'popular_female', label: '女性向热门' },
  { id: 'oldest', label: '最早发布' },
];

const PIXIV_CATEGORIES: SiteCategory[] = [
  { id: 'オリジナル', name: '原创作品' },
  { id: '二次創作', name: '同人二创' },
  { id: '恋愛', name: '恋爱言情' },
  { id: 'ファンタジー', name: '奇幻异界' },
  { id: 'ミステリー', name: '推理悬疑' },
  { id: 'SF', name: '科幻未来' },
  { id: '学園', name: '青春校园' },
  { id: '百合', name: '百合' },
  { id: 'BL', name: 'BL 耽美' },
  { id: '異世界', name: '异世界转生' },
  { id: 'ホラー', name: '恐怖惊悚' },
  { id: '短編', name: '短篇集锦' },
];

const PIXIV_CURATED_TAGS: BookTag[] = [
  { id: 'オリジナル', name: 'オリジナル (原创)', usageCount: 980000 },
  { id: '原创', name: '原创 (中文标签)', usageCount: 310000 },
  { id: '中文', name: '中文 (中文作品)', usageCount: 195000 },
  { id: '简体中文', name: '简体中文', usageCount: 48000 },
  { id: '繁體中文', name: '繁體中文', usageCount: 36000 },
  { id: '同人', name: '同人 (中文同人)', usageCount: 220000 },
  { id: '二次創作', name: '二次創作 (同人二创)', usageCount: 860000 },
  { id: '純愛', name: '純愛 (纯爱)', usageCount: 420000 },
  { id: '纯爱', name: '纯爱 (中文)', usageCount: 85000 },
  { id: '恋愛', name: '恋愛 (恋爱)', usageCount: 510000 },
  { id: '言情', name: '言情 (中文)', usageCount: 74000 },
  { id: 'ファンタジー', name: 'ファンタジー (奇幻)', usageCount: 480000 },
  { id: '奇幻', name: '奇幻 (中文)', usageCount: 52000 },
  { id: '百合', name: '百合', usageCount: 310000 },
  { id: 'BL', name: 'BL (耽美)', usageCount: 440000 },
  { id: '耽美', name: '耽美 (中文)', usageCount: 68000 },
  { id: '双男主', name: '双男主', usageCount: 42000 },
  { id: '无CP', name: '无CP', usageCount: 46000 },
  { id: '腐向け', name: '腐向け (女性向/腐向)', usageCount: 360000 },
  { id: '男女CP', name: '男女CP (BG)', usageCount: 240000 },
  { id: '乙女向', name: '乙女向', usageCount: 64000 },
  { id: '梦女', name: '梦女', usageCount: 58000 },
  { id: '夢小説', name: '夢小説 (梦女向/乙女)', usageCount: 340000 },
  { id: '現代', name: '現代 (现代都市)', usageCount: 150000 },
  { id: '现代', name: '现代 (中文)', usageCount: 61000 },
  { id: '古风', name: '古风 (中文)', usageCount: 54000 },
  { id: '甜文', name: '甜文', usageCount: 63000 },
  { id: '虐文', name: '虐文', usageCount: 49000 },
  { id: '群像', name: '群像', usageCount: 44000 },
  { id: '快穿', name: '快穿', usageCount: 39000 },
  { id: '系统', name: '系统', usageCount: 37000 },
  { id: '无限流', name: '无限流', usageCount: 32000 },
  { id: '穿越', name: '穿越', usageCount: 47000 },
  { id: '重生', name: '重生', usageCount: 35000 },
  { id: '校园', name: '校园', usageCount: 56000 },
  { id: '职场', name: '职场', usageCount: 28000 },
  { id: '娱乐圈', name: '娱乐圈', usageCount: 26000 },
  { id: '末世', name: '末世', usageCount: 31000 },
  { id: '科幻', name: '科幻', usageCount: 41000 },
  { id: '悬疑', name: '悬疑', usageCount: 43000 },
  { id: '推理', name: '推理', usageCount: 38000 },
  { id: '日常', name: '日常', usageCount: 230000 },
  { id: '治愈', name: '治愈', usageCount: 51000 },
  { id: '病娇', name: '病娇', usageCount: 53000 },
  { id: '年下', name: '年下', usageCount: 45000 },
  { id: '女强', name: '女强', usageCount: 33000 },
  { id: '后宫', name: '后宫', usageCount: 48000 },
  { id: '调教', name: '调教', usageCount: 42000 },
  { id: '催眠', name: '催眠', usageCount: 39000 },
  { id: '触手', name: '触手', usageCount: 47000 },
  { id: '时间停止', name: '时间停止', usageCount: 29000 },
  { id: '魔物娘', name: '魔物娘', usageCount: 36000 },
  { id: '兽耳', name: '兽耳', usageCount: 44000 },
  { id: '人外', name: '人外', usageCount: 52000 },
  { id: '女装', name: '女装', usageCount: 31000 },
  { id: '恶役千金', name: '恶役千金', usageCount: 34000 },
  { id: '异世界', name: '异世界 (中文)', usageCount: 59000 },
  { id: '異世界', name: '異世界 (异世界)', usageCount: 290000 },
  { id: '異世界転生', name: '異世界転生 (异世界转生)', usageCount: 180000 },
  { id: '学園', name: '学園 (校园)', usageCount: 210000 },
  { id: '青春', name: '青春', usageCount: 165000 },
  { id: 'ほのぼの', name: 'ほのぼの (温馨治愈)', usageCount: 255000 },
  { id: 'ハッピーエンド', name: 'ハッピーエンド (HE/圆满结局)', usageCount: 195000 },
  { id: 'バッドエンド', name: 'バッドエンド (BE/悲剧结局)', usageCount: 72000 },
  { id: 'シリアス', name: 'シリアス (正剧向)', usageCount: 175000 },
  { id: 'コメディ', name: 'コメディ (喜剧搞笑)', usageCount: 160000 },
  { id: 'ミステリー', name: 'ミステリー (推理悬疑)', usageCount: 94000 },
  { id: 'ホラー', name: 'ホラー (恐怖惊悚)', usageCount: 88000 },
  { id: 'SF', name: 'SF (科幻)', usageCount: 92000 },
  { id: '和風', name: '和風 (和风古韵)', usageCount: 112000 },
  { id: '中華', name: '中華 (中华风/古风)', usageCount: 96000 },
  { id: '短編', name: '短編 (短篇)', usageCount: 390000 },
  { id: '長編', name: '長編 (长篇连载)', usageCount: 280000 },
  { id: '連載', name: '連載 (连载作品)', usageCount: 215000 },
  { id: '完結', name: '完結 (已完结)', usageCount: 185000 },
  { id: 'オリ主', name: 'オリ主 (原创主角)', usageCount: 145000 },
  { id: 'TS', name: 'TS (性转)', usageCount: 84000 },
  { id: '悪役令嬢', name: '悪役令嬢 (恶役千金)', usageCount: 105000 },
  { id: 'ヤンデレ', name: 'ヤンデレ (病娇)', usageCount: 132000 },
  { id: 'ツンデレ', name: 'ツンデレ (傲娇)', usageCount: 98000 },
  { id: '幼馴染', name: '幼馴染 (青梅竹马)', usageCount: 118000 },
  { id: '年下攻め', name: '年下攻め (年下)', usageCount: 74000 },
  { id: '主従', name: '主従 (主仆)', usageCount: 68000 },
  { id: '現パロ', name: '現パロ (现代AU)', usageCount: 122000 },
  { id: '学パロ', name: '学パロ (学园AU)', usageCount: 110000 },
  { id: 'R-18', name: 'R-18 (成人限制)', usageCount: 620000 },
  { id: 'R-18G', name: 'R-18G (猎奇重口)', usageCount: 95000 },
  { id: '100users入り', name: '100users入り (百收藏精选)', usageCount: 320000 },
  { id: '500users入り', name: '500users入り (五百收藏精选)', usageCount: 140000 },
  { id: '1000users入り', name: '1000users入り (千收藏殿堂)', usageCount: 82000 },
  { id: '5000users入り', name: '5000users入り (五千收藏神作)', usageCount: 19000 },
  { id: '10000users入り', name: '10000users入り (万收藏传说)', usageCount: 6500 },
  { id: 'ブルーアーカイブ', name: 'ブルーアーカイブ (碧蓝档案)', usageCount: 270000 },
  { id: '碧蓝档案', name: '碧蓝档案 (中文)', usageCount: 145000 },
  { id: '原神', name: '原神', usageCount: 260000 },
  { id: '崩壊:スターレイル', name: '崩壊:スターレイル (崩坏：星穹铁道)', usageCount: 155000 },
  { id: '崩坏：星穹铁道', name: '崩坏：星穹铁道 (中文)', usageCount: 98000 },
  { id: 'ゼンレスゾーンゼロ', name: 'ゼンレスゾーンゼロ (绝区零)', usageCount: 62000 },
  { id: '绝区零', name: '绝区零 (中文)', usageCount: 49000 },
  { id: 'アークナイツ', name: 'アークナイツ (明日方舟)', usageCount: 138000 },
  { id: '明日方舟', name: '明日方舟 (中文)', usageCount: 125000 },
  { id: '恋与深空', name: '恋与深空', usageCount: 54000 },
  { id: '光与夜之恋', name: '光与夜之恋', usageCount: 41000 },
  { id: '第五人格', name: '第五人格', usageCount: 76000 },
  { id: '阴阳师', name: '阴阳师', usageCount: 52000 },
  { id: '王者荣耀', name: '王者荣耀', usageCount: 48000 },
  { id: '英雄联盟', name: '英雄联盟', usageCount: 44000 },
  { id: 'Fate/GrandOrder', name: 'Fate/GrandOrder (FGO)', usageCount: 210000 },
  { id: '東方Project', name: '東方Project (东方Project)', usageCount: 190000 },
  { id: '初音ミク', name: '初音ミク (初音未来)', usageCount: 185000 },
  { id: 'ウマ娘プリティーダービー', name: 'ウマ娘 (赛马娘)', usageCount: 148000 },
  { id: '呪術廻戦', name: '呪術廻戦 (咒术回战)', usageCount: 172000 },
  { id: '咒术回战', name: '咒术回战 (中文)', usageCount: 67000 },
  { id: '鬼滅の刃', name: '鬼滅の刃 (鬼灭之刃)', usageCount: 168000 },
  { id: '名探偵コナン', name: '名探偵コナン (名侦探柯南)', usageCount: 162000 },
  { id: '名侦探柯南', name: '名侦探柯南 (中文)', usageCount: 71000 },
  { id: 'ハイキュー!!', name: 'ハイキュー!! (排球少年)', usageCount: 154000 },
  { id: '排球少年', name: '排球少年 (中文)', usageCount: 59000 },
  { id: 'ブルーロック', name: 'ブルーロック (蓝色监狱)', usageCount: 128000 },
  { id: '僕のヒーローアカデミア', name: 'ヒロアカ (我的英雄学院)', usageCount: 140000 },
  { id: 'プロセカ', name: 'プロセカ (世界计划)', usageCount: 116000 },
  { id: 'VTuber', name: 'VTuber (虚拟主播)', usageCount: 130000 },
  { id: 'にじさんじ', name: 'にじさんじ (彩虹社)', usageCount: 115000 },
  { id: 'ホロライブ', name: 'ホロライブ (Hololive)', usageCount: 108000 },
  { id: '艦これ', name: '艦これ (舰队Collection)', usageCount: 142000 },
  { id: 'FGO', name: 'FGO', usageCount: 135000 },
  { id: '日本語', name: '日本語', usageCount: 450000 },
  { id: '漫画', name: '漫画 (Manga)', usageCount: 520000 },
  { id: 'イラスト', name: 'イラスト (插画)', usageCount: 890000 },
  { id: '4コマ', name: '4コマ (四格漫画)', usageCount: 92000 },
];

const PIXIV_GENRE_MAP: Record<string, string> = {
  '0': '综合文学',
  '1': '恋爱言情',
  '2': '奇幻冒险',
  '3': '推理悬疑',
  '4': '恐怖惊悚',
  '5': '科幻未来',
  '6': '青春校园',
  '7': '现代文学',
  '8': '历史战记',
  '9': '轻小说',
  '10': '随笔散文',
  '11': '其他题材',
  '12': '诗歌剧本',
  '13': '异世界',
  '14': 'BL',
  '15': '百合',
  '16': '女性向',
  '17': 'R-18',
};

const PIXIV_LOGIN_REQUIRED_MSG =
  'Pixiv 需登录 Pixiv 账号后访问：请在「书源与账号」粘贴您的 PHPSESSID 或使用跨端同步口令绑定登录。';

export function toPixivMediaUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/api/pixiv/media')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'i.pximg.net' || host === 's.pximg.net' || host.endsWith('.pximg.net')) {
      return `/api/pixiv/media?url=${encodeURIComponent(trimmed)}`;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function getPixivOrigin(vault: UserSessionVault): string {
  try {
    return getSiteOrigin(vault.pixiv.baseUrl);
  } catch {
    return PIXIV_ORIGIN;
  }
}

function decodeHtmlEntitiesAttr(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function extractGlobalDataFromHtml(html: string): {
  token?: string;
  userId?: string;
  userName?: string;
} {
  try {
    const $ = cheerio.load(html);
    const globalAttr = $('#meta-global-data').attr('content');
    if (globalAttr) {
      const parsed = JSON.parse(decodeHtmlEntitiesAttr(globalAttr));
      const token = typeof parsed?.token === 'string' ? parsed.token : undefined;
      const userId = parsed?.userData?.id ? String(parsed.userData.id) : undefined;
      const userName = parsed?.userData?.name ? String(parsed.userData.name) : undefined;
      if (token || userId || userName) {
        return { token, userId, userName };
      }
    }
  } catch {
    // fallback to regex below
  }

  const tokenMatch = html.match(/"token"\s*:\s*"([a-f0-9]{16,})"/i);
  const idMatch = html.match(/"userData"\s*:\s*\{[^}]*"id"\s*:\s*"(\d+)"/);
  const nameMatch = html.match(/"userData"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]+)"/);
  return {
    token: tokenMatch?.[1],
    userId: idMatch?.[1],
    userName: nameMatch?.[1],
  };
}

function hasAuthenticatedPhpSessId(vault: UserSessionVault): string | null {
  const sid = vault.pixiv.cookies.PHPSESSID?.trim() || '';
  if (/^\d+_[A-Za-z0-9_-]{8,}$/.test(sid)) {
    return sid;
  }
  return null;
}

export async function verifyPixivSession(vault: UserSessionVault): Promise<{
  ok: boolean;
  requiresLogin: boolean;
  loggedInUser: string | null;
  uid?: string;
  message: string;
}> {
  const sid = hasAuthenticatedPhpSessId(vault);
  if (!sid) {
    vault.pixiv.loggedInUser = null;
    vault.pixiv.pixivUserId = undefined;
    vault.pixiv.pixivCsrfToken = undefined;
    return {
      ok: false,
      requiresLogin: true,
      loggedInUser: null,
      message: '未检测到有效的已登录 PHPSESSID（已登录格式通常为 数字UID_随机串）。',
    };
  }

  const uidFromCookie = sid.split('_')[0];
  const origin = getPixivOrigin(vault);

  try {
    const [pageRes, followProbeRes] = await Promise.all([
      fetchFromSite(vault, 'pixiv', `${origin}/novel/?lang=zh`, { timeoutMs: 12000 }),
      fetchFromSite(vault, 'pixiv', `${origin}/ajax/follow_latest/novel?p=1&mode=all&lang=zh`, {
        timeoutMs: 12000,
        headers: { Accept: 'application/json' },
      }),
    ]);

    if (pageRes.isChallenge || followProbeRes.isChallenge) {
      return {
        ok: false,
        requiresLogin: true,
        loggedInUser: null,
        message: 'Pixiv 触发了反爬人机验证，请稍后重试或在本地浏览器重新提取 PHPSESSID。',
      };
    }

    let followOk = false;
    if (followProbeRes.status === 200) {
      try {
        const fj = JSON.parse(followProbeRes.text || '{}');
        followOk = fj && fj.error === false;
      } catch {
        followOk = false;
      }
    }

    const globalInfo = extractGlobalDataFromHtml(pageRes.text || '');
    const effectiveUid = globalInfo.userId || uidFromCookie;
    let effectiveName = globalInfo.userName || '';

    if (globalInfo.token) {
      vault.pixiv.pixivCsrfToken = globalInfo.token;
    }

    if (!followOk && !globalInfo.userId) {
      vault.pixiv.loggedInUser = null;
      vault.pixiv.pixivUserId = undefined;
      vault.pixiv.pixivCsrfToken = undefined;
      return {
        ok: false,
        requiresLogin: true,
        loggedInUser: null,
        message: '该 PHPSESSID 已失效、已登出或为访客会话，请在浏览器确认已登录 Pixiv 后重新复制。',
      };
    }

    if (!effectiveName && effectiveUid) {
      const userRes = await fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/${effectiveUid}?full=1&lang=zh`, {
        timeoutMs: 10000,
        headers: { Accept: 'application/json' },
      }).catch(() => null);
      if (userRes && userRes.status === 200) {
        try {
          const uj = JSON.parse(userRes.text || '{}');
          if (!uj?.error && uj?.body?.name) {
            effectiveName = String(uj.body.name);
          }
        } catch {
          // fallback below
        }
      }
    }

    const finalUser = effectiveName || `Pixiv用户(${effectiveUid})`;
    vault.pixiv.loggedInUser = finalUser;
    vault.pixiv.pixivUserId = effectiveUid;

    return {
      ok: true,
      requiresLogin: false,
      loggedInUser: finalUser,
      uid: effectiveUid,
      message: `Pixiv 已登录（${finalUser}，UID ${effectiveUid}），已解锁 R-18、关注新作、追更列表、插画漫画看图与云端收藏。`,
    };
  } catch (err) {
    return {
      ok: false,
      requiresLogin: !vault.pixiv.loggedInUser,
      loggedInUser: vault.pixiv.loggedInUser,
      message: err instanceof Error ? err.message : '验证 Pixiv 登录态失败',
    };
  }
}

export async function requirePixivLogin(vault: UserSessionVault): Promise<
  | { ok: true; uid: string }
  | { ok: false; message: string }
> {
  const sid = hasAuthenticatedPhpSessId(vault);
  if (!sid) {
    vault.pixiv.loggedInUser = null;
    vault.pixiv.pixivUserId = undefined;
    vault.pixiv.pixivCsrfToken = undefined;
    return { ok: false, message: PIXIV_LOGIN_REQUIRED_MSG };
  }

  if (vault.pixiv.loggedInUser && vault.pixiv.pixivUserId) {
    return { ok: true, uid: vault.pixiv.pixivUserId };
  }

  const verified = await verifyPixivSession(vault);
  if (verified.ok && verified.uid) {
    return { ok: true, uid: verified.uid };
  }
  return { ok: false, message: verified.message || PIXIV_LOGIN_REQUIRED_MSG };
}

async function ensurePixivCsrfToken(vault: UserSessionVault): Promise<string | null> {
  if (vault.pixiv.pixivCsrfToken) {
    return vault.pixiv.pixivCsrfToken;
  }
  const origin = getPixivOrigin(vault);
  const res = await fetchFromSite(vault, 'pixiv', `${origin}/novel/?lang=zh`, { timeoutMs: 12000 });
  const info = extractGlobalDataFromHtml(res.text || '');
  if (info.token) {
    vault.pixiv.pixivCsrfToken = info.token;
    return info.token;
  }
  return null;
}

function normalizePixivDate(raw?: string | number): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const d =
    typeof raw === 'number'
      ? new Date(raw > 1e12 ? raw : raw * 1000)
      : /^\d+$/.test(String(raw))
        ? new Date(Number(raw) > 1e12 ? Number(raw) : Number(raw) * 1000)
        : new Date(String(raw));
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLanguageTag(lang?: string): string | undefined {
  if (!lang) return undefined;
  const low = lang.toLowerCase();
  if (low === 'zh-cn' || low === 'zh') return '简体中文';
  if (low === 'zh-tw') return '繁體中文';
  if (low === 'ja') return '日本語';
  if (low === 'en') return 'English';
  if (low === 'ko') return '한국어';
  return lang;
}

function isChineseWork(lang?: string, title?: string, tags?: string[]): boolean {
  const low = (lang || '').toLowerCase();
  if (low === 'zh-cn' || low === 'zh-tw' || low === 'zh') return true;
  if (low && low !== 'unknown') return false;
  if (tags?.some((t) => /中文|简体|繁体|漢化|翻译/.test(t))) return true;
  return /[\u4e00-\u9fa5]/.test(title || '') && !/[\u3040-\u309f\u30a0-\u30ff]/.test(title || '');
}

type TagTranslationMap = Record<string, Record<string, string>>;

function cleanTagId(raw: string): string {
  return String(raw || '').replace(/\s*\([^)]*\)$/, '').trim();
}

function extractPixivTagName(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj.tag ?? obj.name ?? obj.label ?? obj.word;
    if (typeof candidate === 'string') return candidate.trim();
  }
  return '';
}

function extractIdArray(
  input: unknown,
  idFields: string[] = ['id', 'novelId', 'illustId', 'workId', 'novel_id', 'illust_id']
): string[] {
  const arr = Array.isArray(input)
    ? input
    : input && typeof input === 'object'
      ? Array.isArray((input as { ids?: unknown }).ids)
        ? (input as { ids: unknown[] }).ids
        : Array.isArray((input as { items?: unknown }).items)
          ? (input as { items: unknown[] }).items
          : Array.isArray((input as { data?: unknown }).data)
            ? (input as { data: unknown[] }).data
            : []
      : [];
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item === 'string' || typeof item === 'number') {
      const s = String(item).trim();
      if (s) out.push(s);
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      for (const f of idFields) {
        if (rec[f] !== undefined && rec[f] !== null && String(rec[f]).trim()) {
          out.push(String(rec[f]).trim());
          break;
        }
      }
    }
  }
  return out;
}

function mapPixivNovelItem(
  raw: Record<string, unknown>,
  tagTranslation?: TagTranslationMap
): UnifiedBook {
  const id = String(raw.id || raw.novel_id || '');
  const rawTags: string[] = (
    Array.isArray(raw.tags)
      ? raw.tags
      : Array.isArray(raw.tag_a)
        ? raw.tag_a
        : []
  )
    .map(extractPixivTagName)
    .filter(Boolean);

  const xRestrict = Number(raw.xRestrict ?? raw.x_restrict ?? 0);
  const aiType = Number(raw.aiType ?? raw.ai_type ?? 0);
  const isOriginal =
    Boolean(raw.isOriginal) || rawTags.some((t) => t === 'オリジナル' || t === '原创');
  const lang = typeof raw.language === 'string' ? raw.language : undefined;
  const genreId = raw.genre !== undefined ? String(raw.genre) : '';
  const genreLabel = PIXIV_GENRE_MAP[genreId] || 'Pixiv 小说';

  const mappedTags: BookTag[] = [];
  if (xRestrict === 1) mappedTags.push({ id: 'R-18', name: 'R-18' });
  if (xRestrict === 2) mappedTags.push({ id: 'R-18G', name: 'R-18G' });
  if (aiType === 2) mappedTags.push({ id: 'AI生成', name: 'AI生成' });

  for (const t of rawTags) {
    if (!t || mappedTags.length >= 9) continue;
    const translated = tagTranslation?.[t]?.zh || tagTranslation?.[t]?.zh_tw;
    const label = translated && translated !== t ? `${t} (${translated})` : t;
    if (!mappedTags.some((item) => item.id === t || item.name === label)) {
      mappedTags.push({ id: t, name: label });
    }
  }

  const rawDesc = String(raw.description ?? raw.comment ?? '');
  const summary = stripHtmlToText(rawDesc, '暂无简介');
  const wordCountNum = Number(raw.textCount ?? raw.character_count ?? raw.wordCount ?? raw.word_count ?? 0);
  const bookmarkCountNum = Number(raw.bookmarkCount ?? raw.bookmark_count ?? 0);
  const seriesId = raw.seriesId || raw.series_id ? String(raw.seriesId || raw.series_id) : undefined;
  const seriesTitle = typeof raw.seriesTitle === 'string'
    ? raw.seriesTitle
    : typeof raw.series_title === 'string'
      ? raw.series_title
      : '';

  const categoryParts: string[] = [];
  if (xRestrict >= 1) categoryParts.push(xRestrict === 2 ? 'R-18G' : 'R-18');
  if (seriesTitle) {
    categoryParts.push(`系列 · ${seriesTitle}`);
  } else {
    categoryParts.push(genreLabel);
  }

  const bookmarkData = raw.bookmarkData as { private?: boolean; tags?: string[] } | undefined;

  return {
    id,
    source: 'pixiv',
    sourceName: PIXIV_SOURCE_NAME,
    workType: 'novel',
    title: String(raw.title || `Pixiv 小说 #${id}`),
    author: String(raw.userName ?? raw.user_name ?? 'Pixiv 作者'),
    authorId: raw.userId ? String(raw.userId) : raw.user_id ? String(raw.user_id) : undefined,
    category: categoryParts.join(' · '),
    categoryId: genreId || undefined,
    tags: mappedTags,
    summary,
    coverUrl: toPixivMediaUrl(typeof raw.url === 'string' ? raw.url : undefined),
    wordCount: wordCountNum > 0 ? wordCountNum : undefined,
    favoriteCount: bookmarkCountNum >= 0 ? bookmarkCountNum : undefined,
    updatedAt: normalizePixivDate((raw.updateDate ?? raw.createDate ?? raw.create_date) as string | number | undefined),
    seriesId,
    seriesTitle: seriesTitle || undefined,
    aiType: aiType || undefined,
    isOriginal,
    bookmarkRestrict: bookmarkData ? (bookmarkData.private ? 'hide' : 'show') : undefined,
    bookmarkTags: Array.isArray(bookmarkData?.tags) ? bookmarkData.tags : undefined,
    sourcePath: `/novel/show.php?id=${id}`,
    externalUrl: `${PIXIV_ORIGIN}/novel/show.php?id=${id}`,
    extraMeta: {
      ...(lang ? { language: lang } : {}),
      xRestrict,
      ...(seriesId ? { seriesId } : {}),
    },
  };
}

function mapPixivIllustItem(
  raw: Record<string, unknown>,
  tagTranslation?: TagTranslationMap
): UnifiedBook {
  const id = String(raw.id || raw.illust_id || '');
  const illustTypeNum = Number(raw.illustType ?? raw.illust_type ?? 0);
  const workType: 'illust' | 'manga' = illustTypeNum === 1 ? 'manga' : 'illust';
  const rawTags: string[] = (Array.isArray(raw.tags) ? raw.tags : [])
    .map(extractPixivTagName)
    .filter(Boolean);
  const xRestrict = Number(raw.xRestrict ?? raw.x_restrict ?? 0);
  const aiType = Number(raw.aiType ?? raw.ai_type ?? 0);
  const pageCount = Number(raw.pageCount ?? raw.illust_page_count ?? 1);
  const bookmarkCountNum = Number(raw.bookmarkCount ?? raw.bookmark_count ?? raw.total_bookmarks ?? 0);
  const isOriginal =
    Boolean(raw.isOriginal) || rawTags.some((t) => t === 'オリジナル' || t === '原创');

  const mappedTags: BookTag[] = [];
  if (xRestrict === 1) mappedTags.push({ id: 'R-18', name: 'R-18' });
  if (xRestrict === 2) mappedTags.push({ id: 'R-18G', name: 'R-18G' });
  if (aiType === 2) mappedTags.push({ id: 'AI生成', name: 'AI生成' });

  for (const t of rawTags) {
    if (!t || mappedTags.length >= 9) continue;
    const translated = tagTranslation?.[t]?.zh || tagTranslation?.[t]?.zh_tw;
    const label = translated && translated !== t ? `${t} (${translated})` : t;
    if (!mappedTags.some((item) => item.id === t || item.name === label)) {
      mappedTags.push({ id: t, name: label });
    }
  }

  const seriesNav = raw.seriesNavData as { seriesId?: string | number; title?: string } | undefined;
  const seriesId =
    raw.seriesId || raw.series_id || seriesNav?.seriesId
      ? String(raw.seriesId || raw.series_id || seriesNav?.seriesId)
      : undefined;
  const seriesTitle =
    typeof raw.seriesTitle === 'string'
      ? raw.seriesTitle
      : typeof seriesNav?.title === 'string'
        ? seriesNav.title
        : undefined;

  const categoryParts: string[] = [];
  if (xRestrict >= 1) categoryParts.push(xRestrict === 2 ? 'R-18G' : 'R-18');
  categoryParts.push(workType === 'manga' ? '漫画' : '插画');
  if (seriesTitle) categoryParts.push(`系列 · ${seriesTitle}`);

  const rawDesc = String(raw.description ?? raw.alt ?? '');
  const summary = stripHtmlToText(
    rawDesc,
    pageCount > 1 ? `${workType === 'manga' ? '漫画' : '插画'}作品 · 共 ${pageCount} 页` : 'Pixiv 插画作品'
  );

  const rawThumb =
    typeof raw.url === 'string'
      ? raw.url
      : typeof raw.urls === 'object' && raw.urls
        ? ((raw.urls as Record<string, string>).regular || (raw.urls as Record<string, string>).small || (raw.urls as Record<string, string>).thumb)
        : undefined;

  const bookmarkData = raw.bookmarkData as { private?: boolean; tags?: string[] } | undefined;

  return {
    id,
    source: 'pixiv',
    sourceName: PIXIV_ILLUST_SOURCE_NAME,
    workType,
    title: String(raw.title || `Pixiv 作品 #${id}`),
    author: String(raw.userName ?? raw.user_name ?? 'Pixiv 画师'),
    authorId: raw.userId ? String(raw.userId) : raw.user_id ? String(raw.user_id) : undefined,
    category: categoryParts.join(' · '),
    tags: mappedTags,
    summary,
    coverUrl: toPixivMediaUrl(rawThumb),
    pageCount: pageCount > 0 ? pageCount : 1,
    chapterCount: pageCount > 0 ? pageCount : 1,
    favoriteCount: bookmarkCountNum >= 0 ? bookmarkCountNum : undefined,
    viewCount: typeof raw.view_count === 'number' ? raw.view_count : undefined,
    updatedAt: normalizePixivDate((raw.updateDate ?? raw.createDate ?? raw.date) as string | number | undefined),
    seriesId,
    seriesTitle,
    aiType: aiType || undefined,
    isOriginal,
    bookmarkRestrict: bookmarkData ? (bookmarkData.private ? 'hide' : 'show') : undefined,
    bookmarkTags: Array.isArray(bookmarkData?.tags) ? bookmarkData.tags : undefined,
    sourcePath: `/artworks/${id}`,
    externalUrl: `${PIXIV_ORIGIN}/artworks/${id}`,
    extraMeta: {
      xRestrict,
      pageCount,
      ...(seriesId ? { seriesId } : {}),
    },
  };
}

function mapPixivApiJson<T = unknown>(resText: string): { ok: boolean; body: T | null; message?: string } {
  try {
    const parsed = JSON.parse(resText || '{}');
    if (parsed && parsed.error === false && parsed.body !== undefined) {
      return { ok: true, body: parsed.body as T };
    }
    return {
      ok: false,
      body: null,
      message: typeof parsed?.message === 'string' ? parsed.message : 'Pixiv 接口返回错误',
    };
  } catch {
    return { ok: false, body: null, message: '无法解析 Pixiv 接口响应' };
  }
}

const LIVE_TAG_CACHE_TTL_MS = 10 * 60 * 1000;
const liveTagCache = new Map<string, { ts: number; tags: BookTag[] }>();

const JAPANESE_KANJI_TAG_RE =
  /^(日本語|中国語|韓国語|英語|二次創作|一次創作|創作|小説|漫画|恋愛|純愛|短編|長編|連載|完結|学園|異世界|異世界転生|現代|中華|和風|主従|幼馴染|年下攻め|現パロ|学パロ|夢小説|悪役令嬢|艦これ|絵|落書き|練習|版権|腐向け|女体化|男体化|死ネタ|微エロ)$/;

function isPureChineseTag(tag: BookTag): boolean {
  const raw = (tag.id || cleanTagId(tag.name)).trim();
  if (!raw) return false;
  if (/[\u3040-\u30ff\uac00-\ud7af]/.test(raw)) return false;
  if (JAPANESE_KANJI_TAG_RE.test(raw)) return false;
  if (tag.name.includes('(') && !/\([^)]*[\u4e00-\u9fff]/.test(tag.name)) return false;
  if (/中文|简体|繁體|繁体|漢化|国创/.test(raw) || /\(中文/.test(tag.name)) return true;
  if (/[\u4e00-\u9fff]/.test(raw)) {
    // Reject only strictly Japanese-exclusive Shinjitai/Kokuji characters (never reject valid Simplified/Traditional Chinese like 黄/静/浅/残/决/没/杀/麦)
    if (/[絵説読転従駅剣気実楽歳桜広権観応戦厳単巣択暁栄検歴渋滝霊]/.test(raw)) {
      return false;
    }
    return true;
  }
  return false;
}

function hasChineseTranslationOrText(tag: BookTag): boolean {
  if (isPureChineseTag(tag)) return true;
  const openIdx = tag.name.lastIndexOf('(');
  if (openIdx > 0) {
    const inside = tag.name.slice(openIdx);
    if (/[\u4e00-\u9fff]/.test(inside)) return true;
  }
  return false;
}

async function gatherLivePixivTags(vault: UserSessionVault): Promise<BookTag[]> {
  const origin = getPixivOrigin(vault);
  const uid = vault.pixiv.pixivUserId || '';
  const hasAuth = Boolean(hasAuthenticatedPhpSessId(vault));
  const cacheKey = `${origin}:${uid || 'anon'}:${hasAuth ? 'auth' : 'pub'}`;
  const cached = liveTagCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < LIVE_TAG_CACHE_TTL_MS) {
    return cached.tags;
  }

  const tagMap = new Map<string, BookTag>();
  const addTag = (rawTag: unknown, transMap?: TagTranslationMap, usageCount?: number) => {
    const clean = extractPixivTagName(rawTag);
    if (!clean || clean === '未分類') return;
    const zh = transMap?.[clean]?.zh || transMap?.[clean]?.zh_tw;
    const label = zh && zh !== clean ? `${clean} (${zh})` : clean;
    const existing = tagMap.get(clean);
    if (existing) {
      if (label.length > existing.name.length) existing.name = label;
      if (usageCount && (!existing.usageCount || usageCount > existing.usageCount)) {
        existing.usageCount = usageCount;
      } else {
        existing.usageCount = (existing.usageCount || 1) + 1;
      }
      return;
    }
    tagMap.set(clean, {
      id: clean,
      name: label,
      usageCount: usageCount || 100,
    });
  };

  const cpsSeeds = ['中文', '原创', '同人', '纯爱', '言情', '耽美', '快穿', '调教', '催眠', '触手', '原神', '明日方舟'];

  const [
    topNovelRes,
    topIllustRes,
    rankNovelRes,
    rankIllustRes,
    novelBmTagsRes,
    illustBmTagsRes,
    zhNovelSearchRes,
    origNovelSearchRes,
    zhArtSearchRes,
    ...cpsResults
  ] = await Promise.all([
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/top/novel?mode=all&lang=zh`, {
      timeoutMs: 9000,
      headers: { Accept: 'application/json' },
    }).catch(() => null),
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/top/illust?mode=all&lang=zh`, {
      timeoutMs: 9000,
      headers: { Accept: 'application/json' },
    }).catch(() => null),
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/ranking/novel?mode=daily&content=novel&p=1&lang=zh`, {
      timeoutMs: 8000,
      headers: { Accept: 'application/json' },
    }).catch(() => null),
    fetchFromSite(vault, 'pixiv', `${origin}/ranking.php?mode=daily&content=illust&p=1&format=json&lang=zh`, {
      timeoutMs: 8000,
      headers: { Accept: 'application/json' },
    }).catch(() => null),
    hasAuth && uid
      ? fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/${encodeURIComponent(uid)}/novels/bookmark/tags?lang=zh`, {
          timeoutMs: 8000,
          headers: { Accept: 'application/json' },
        }).catch(() => null)
      : Promise.resolve(null),
    hasAuth && uid
      ? fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/${encodeURIComponent(uid)}/illusts/bookmark/tags?lang=zh`, {
          timeoutMs: 8000,
          headers: { Accept: 'application/json' },
        }).catch(() => null)
      : Promise.resolve(null),
    fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/search/novels/${encodeURIComponent('中文')}?word=${encodeURIComponent('中文')}&order=date_d&mode=all&p=1&s_mode=s_tag&lang=zh`,
      { timeoutMs: 8000, headers: { Accept: 'application/json' } }
    ).catch(() => null),
    fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/search/novels/${encodeURIComponent('原创')}?word=${encodeURIComponent('原创')}&order=date_d&mode=all&p=1&s_mode=s_tag_full&lang=zh`,
      { timeoutMs: 8000, headers: { Accept: 'application/json' } }
    ).catch(() => null),
    fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/search/artworks/${encodeURIComponent('中文')}?word=${encodeURIComponent('中文')}&order=date_d&mode=all&p=1&s_mode=s_tag&lang=zh`,
      { timeoutMs: 8000, headers: { Accept: 'application/json' } }
    ).catch(() => null),
    ...cpsSeeds.map((seed) =>
      fetchFromSite(
        vault,
        'pixiv',
        `${origin}/rpc/cps.php?keyword=${encodeURIComponent(seed)}&lang=zh`,
        { timeoutMs: 7000, headers: { Accept: 'application/json' } }
      ).catch(() => null)
    ),
  ]);

  for (const res of [topNovelRes, topIllustRes]) {
    if (!res || res.status !== 200) continue;
    const parsed = mapPixivApiJson<{
      page?: {
        tags?: Array<{ tag?: unknown; ids?: unknown[] }>;
        tagList?: unknown[];
        recommendByTag?: Array<{ tag?: unknown; ids?: unknown[] }>;
      };
      thumbnails?: {
        novel?: Record<string, { tags?: unknown[] }>;
        illust?: Record<string, { tags?: unknown[] }>;
      };
      tagTranslation?: TagTranslationMap;
    }>(res.text);
    if (!parsed.ok || !parsed.body) continue;
    const trans = parsed.body.tagTranslation || {};
    const pageTags = Array.isArray(parsed.body.page?.tags) ? parsed.body.page!.tags : [];
    for (const t of pageTags) {
      if (t?.tag) {
        addTag(
          t.tag,
          trans,
          Array.isArray(t.ids) && t.ids.length ? t.ids.length * 1000 : 12000
        );
      }
    }
    const recByTag = Array.isArray(parsed.body.page?.recommendByTag)
      ? parsed.body.page!.recommendByTag
      : [];
    for (const r of recByTag) {
      if (r?.tag) addTag(r.tag, trans, 8000);
    }
    const tagList = Array.isArray(parsed.body.page?.tagList) ? parsed.body.page!.tagList : [];
    for (const tagEntry of tagList) {
      if (tagEntry) addTag(tagEntry, trans, 5000);
    }
    for (const tKey of Object.keys(trans)) {
      addTag(tKey, trans, 3000);
    }
    const thumbBuckets = [
      ...Object.values(parsed.body.thumbnails?.novel || {}),
      ...Object.values(parsed.body.thumbnails?.illust || {}),
    ];
    for (const item of thumbBuckets) {
      if (Array.isArray(item?.tags)) {
        for (const wt of item.tags) {
          addTag(wt, trans, 1500);
        }
      }
    }
  }

  if (rankNovelRes && rankNovelRes.status === 200) {
    const rp = mapPixivApiJson<{
      contents?: Array<{ tags?: unknown[] }>;
      display_a?: { rank_a?: Array<{ tags?: unknown[] }> };
      tagTranslation?: TagTranslationMap;
    }>(rankNovelRes.text);
    if (rp.ok && rp.body) {
      const trans = rp.body.tagTranslation || {};
      const items = rp.body.contents || rp.body.display_a?.rank_a || [];
      for (const it of items) {
        if (Array.isArray(it?.tags)) {
          for (const t of it.tags) addTag(t, trans, 6000);
        }
      }
    }
  }

  if (rankIllustRes && rankIllustRes.status === 200) {
    try {
      const ij = JSON.parse(rankIllustRes.text || '{}') as { contents?: Array<{ tags?: unknown[] }> };
      for (const it of ij.contents || []) {
        if (Array.isArray(it?.tags)) {
          for (const t of it.tags) addTag(t, undefined, 6000);
        }
      }
    } catch {
      // ignore
    }
  }

  for (const sRes of [zhNovelSearchRes, origNovelSearchRes, zhArtSearchRes]) {
    if (!sRes || sRes.status !== 200) continue;
    const sp = mapPixivApiJson<{
      novel?: { data?: Array<{ tags?: unknown[] }> };
      illustManga?: { data?: Array<{ tags?: unknown[] }> };
      relatedTags?: unknown[];
      tagTranslation?: TagTranslationMap;
    }>(sRes.text);
    if (sp.ok && sp.body) {
      const trans = sp.body.tagTranslation || {};
      for (const rt of sp.body.relatedTags || []) addTag(rt, trans, 4000);
      for (const tKey of Object.keys(trans)) addTag(tKey, trans, 2500);
      const list = [...(sp.body.novel?.data || []), ...(sp.body.illustManga?.data || [])];
      for (const w of list) {
        if (Array.isArray(w?.tags)) {
          for (const t of w.tags) addTag(t, trans, 2000);
        }
      }
    }
  }

  for (const cpsRes of cpsResults) {
    if (!cpsRes || cpsRes.status !== 200) continue;
    try {
      const cpsJson = JSON.parse(cpsRes.text || '{}') as {
        candidates?: Array<{
          tag_name?: string;
          tag_translation?: string;
          access_count?: string | number;
        }>;
      };
      for (const c of cpsJson.candidates || []) {
        if (!c?.tag_name) continue;
        const tMap: TagTranslationMap | undefined =
          c.tag_translation && c.tag_translation !== c.tag_name
            ? { [c.tag_name]: { zh: c.tag_translation } }
            : undefined;
        const cnt = c.access_count ? Number(c.access_count) : 2500;
        addTag(c.tag_name, tMap, Number.isFinite(cnt) && cnt > 0 ? Math.round(cnt / 100) : 2500);
      }
    } catch {
      // ignore
    }
  }

  for (const bmRes of [novelBmTagsRes, illustBmTagsRes]) {
    if (!bmRes || bmRes.status !== 200) continue;
    const bmParsed = mapPixivApiJson<{
      public?: Array<{ tag?: unknown; cnt?: number }>;
      private?: Array<{ tag?: unknown; cnt?: number }>;
    }>(bmRes.text);
    if (bmParsed.ok && bmParsed.body) {
      const pub = Array.isArray(bmParsed.body.public) ? bmParsed.body.public : [];
      const priv = Array.isArray(bmParsed.body.private) ? bmParsed.body.private : [];
      for (const item of [...pub, ...priv]) {
        if (item?.tag) {
          addTag(item.tag, undefined, typeof item.cnt === 'number' ? item.cnt * 100 : 1000);
        }
      }
    }
  }

  for (const curated of PIXIV_CURATED_TAGS) {
    const key = curated.id || curated.name;
    const existing = tagMap.get(key);
    if (!existing) {
      tagMap.set(key, { ...curated });
    } else {
      if (curated.name.length > existing.name.length) existing.name = curated.name;
      if (curated.usageCount && (!existing.usageCount || curated.usageCount > existing.usageCount)) {
        existing.usageCount = curated.usageCount;
      }
    }
  }

  const result = Array.from(tagMap.values());
  if (result.length > PIXIV_CURATED_TAGS.length) {
    liveTagCache.set(cacheKey, { ts: Date.now(), tags: result });
  }
  return result;
}

export async function getPixivMeta(vault: UserSessionVault): Promise<SiteMetaResponse> {
  const allTags = await gatherLivePixivTags(vault);
  return {
    source: 'pixiv',
    categories: PIXIV_CATEGORIES,
    hotTags: allTags.slice(0, 32),
    totalTagCount: allTags.length,
    boards: PIXIV_BOARDS,
    sortOptions: PIXIV_SORT_OPTIONS,
  };
}

export async function suggestPixivTags(
  vault: UserSessionVault,
  rawQuery: string
): Promise<BookTag[]> {
  const q = rawQuery.trim();
  if (!q) return PIXIV_CURATED_TAGS.slice(0, 24);

  const origin = getPixivOrigin(vault);
  const variants = expandZhVariants(q).slice(0, 2);
  const normVariants = variants.map((v) => normalizeForTagMatch(v));
  const results: BookTag[] = [];
  const indexByKey = new Map<string, number>();

  const addOrMerge = (tag: BookTag) => {
    const key = (tag.id || cleanTagId(tag.name)).toLowerCase();
    if (!key) return;
    const existingIdx = indexByKey.get(key);
    if (existingIdx !== undefined) {
      const existing = results[existingIdx];
      if (tag.name.length > existing.name.length) existing.name = tag.name;
      if (typeof tag.usageCount === 'number' && (!existing.usageCount || tag.usageCount > existing.usageCount)) {
        existing.usageCount = tag.usageCount;
      }
      return;
    }
    indexByKey.set(key, results.length);
    results.push({ ...tag });
  };

  const matchesQuery = (candidate: string): boolean => {
    const norm = normalizeForTagMatch(candidate);
    return normVariants.some((nv) => norm.includes(nv));
  };

  // Query cps.php + /ajax/search/tags/{v} across Simp/Trad variants in parallel
  const variantResponses = await Promise.all(
    variants.map(async (v) => {
      const [cpsRes, ajaxTagsRes] = await Promise.all([
        fetchFromSite(
          vault,
          'pixiv',
          `${origin}/rpc/cps.php?keyword=${encodeURIComponent(v)}&lang=zh`,
          { timeoutMs: 8000, headers: { Accept: 'application/json' } }
        ).catch(() => null),
        fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ajax/search/tags/${encodeURIComponent(v)}?lang=zh`,
          { timeoutMs: 8000, headers: { Accept: 'application/json' } }
        ).catch(() => null),
      ]);
      return { variant: v, cpsRes, ajaxTagsRes };
    })
  );

  for (const { cpsRes, ajaxTagsRes } of variantResponses) {
    if (cpsRes && cpsRes.status === 200) {
      try {
        const cpsJson = JSON.parse(cpsRes.text || '{}') as {
          candidates?: Array<{
            tag_name?: string;
            tag_translation?: string;
            access_count?: string | number;
          }>;
        };
        if (Array.isArray(cpsJson.candidates)) {
          for (const item of cpsJson.candidates) {
            if (!item?.tag_name) continue;
            const trans =
              item.tag_translation && item.tag_translation !== item.tag_name
                ? `${item.tag_name} (${item.tag_translation})`
                : item.tag_name;
            const cnt = item.access_count ? Number(item.access_count) : undefined;
            addOrMerge({
              id: item.tag_name,
              name: trans,
              usageCount: cnt && Number.isFinite(cnt) ? cnt : undefined,
            });
          }
        }
      } catch {
        // ignore parse failure
      }
    }

    if (ajaxTagsRes && ajaxTagsRes.status === 200) {
      const parsed = mapPixivApiJson<
        | Array<{ tag_name?: string; tag_translation?: string; cnt?: number }>
        | {
            tag?: string;
            pixpedia?: { parentTag?: string };
            breadcrumbs?: { successor?: Array<{ tag?: string; translation?: { zh?: string; zh_tw?: string } }> };
            tagTranslation?: TagTranslationMap;
          }
      >(ajaxTagsRes.text);
      if (parsed.ok && parsed.body) {
        if (Array.isArray(parsed.body)) {
          for (const item of parsed.body) {
            if (!item?.tag_name) continue;
            const trans =
              item.tag_translation && item.tag_translation !== item.tag_name
                ? `${item.tag_name} (${item.tag_translation})`
                : item.tag_name;
            addOrMerge({
              id: item.tag_name,
              name: trans,
              usageCount: typeof item.cnt === 'number' ? item.cnt : undefined,
            });
          }
        } else {
          const transMap = parsed.body.tagTranslation || {};
          const pushFromObj = (rawName?: string, explicitTrans?: string) => {
            const name = rawName?.trim();
            if (!name) return;
            const zh = explicitTrans || transMap[name]?.zh || transMap[name]?.zh_tw;
            addOrMerge({
              id: name,
              name: zh && zh !== name ? `${name} (${zh})` : name,
            });
          };
          if (parsed.body.pixpedia?.parentTag) {
            pushFromObj(parsed.body.pixpedia.parentTag);
          }
          for (const succ of parsed.body.breadcrumbs?.successor || []) {
            if (succ?.tag) {
              pushFromObj(succ.tag, succ.translation?.zh || succ.translation?.zh_tw);
            }
          }
          for (const tKey of Object.keys(transMap)) {
            if (matchesQuery(tKey) || matchesQuery(transMap[tKey]?.zh || '')) {
              pushFromObj(tKey);
            }
          }
        }
      }
    }
  }

  // Pixiv cps.php omits censored/adult tags (like 早泄) or tags with <threshold candidates.
  // Probe /ajax/search/novels & /ajax/search/artworks directly with s_mode=s_tag to surface real live counts + related tags.
  if (results.length < 8) {
    const searchProbes = variants.flatMap((v, idx) => {
      const tasks: Array<{ variant: string; kind: 'novel' | 'illust'; url: string }> = [
        {
          variant: v,
          kind: 'novel',
          url: `${origin}/ajax/search/novels/${encodeURIComponent(v)}?word=${encodeURIComponent(v)}&order=date_d&mode=all&p=1&s_mode=s_tag&lang=zh`,
        },
      ];
      if (idx === 0) {
        tasks.push({
          variant: v,
          kind: 'illust',
          url: `${origin}/ajax/search/artworks/${encodeURIComponent(v)}?word=${encodeURIComponent(v)}&order=date_d&mode=all&p=1&s_mode=s_tag&lang=zh`,
        });
      }
      return tasks;
    });

    const probeResults = await Promise.all(
      searchProbes.map(async (p) => {
        const res = await fetchFromSite(vault, 'pixiv', p.url, {
          timeoutMs: 8000,
          headers: { Accept: 'application/json' },
        }).catch(() => null);
        return { ...p, res };
      })
    );

    const exactVariantTotals = new Map<string, { count: number; trans?: string }>();
    const coOccurringCounts = new Map<string, { count: number; trans?: string }>();

    for (const probe of probeResults) {
      if (!probe.res || probe.res.status !== 200) continue;
      const sp = mapPixivApiJson<{
        novel?: { data?: Array<{ tags?: unknown[] }>; total?: number };
        illustManga?: { data?: Array<{ tags?: unknown[] }>; total?: number };
        relatedTags?: unknown[];
        tagTranslation?: TagTranslationMap;
      }>(probe.res.text);
      if (!sp.ok || !sp.body) continue;

      const trans = sp.body.tagTranslation || {};
      const bucket = probe.kind === 'illust' ? sp.body.illustManga : sp.body.novel;
      const bucketTotal = typeof bucket?.total === 'number' ? bucket.total : 0;

      if (bucketTotal > 0) {
        const prev = exactVariantTotals.get(probe.variant) || { count: 0 };
        const zh = trans[probe.variant]?.zh || trans[probe.variant]?.zh_tw;
        exactVariantTotals.set(probe.variant, {
          count: prev.count + bucketTotal,
          trans: prev.trans || (zh && zh !== probe.variant ? zh : undefined),
        });
      }

      const candidates = [
        ...(sp.body.relatedTags || []),
        ...(bucket?.data || []).flatMap((w) => (Array.isArray(w?.tags) ? w.tags : [])),
      ];
      for (const raw of candidates) {
        const name = extractPixivTagName(raw);
        if (!name || name === 'R-18' || name === 'R-18G') continue;
        const zh = trans[name]?.zh || trans[name]?.zh_tw;
        const label = zh && zh !== name ? `${name} (${zh})` : name;
        if (matchesQuery(name) || matchesQuery(label)) {
          addOrMerge({ id: name, name: label });
        } else {
          const entry = coOccurringCounts.get(name) || { count: 0, trans: zh && zh !== name ? zh : undefined };
          entry.count += 1;
          coOccurringCounts.set(name, entry);
        }
      }
    }

    for (const [variant, info] of exactVariantTotals.entries()) {
      addOrMerge({
        id: variant,
        name: info.trans ? `${variant} (${info.trans})` : variant,
        usageCount: info.count,
      });
    }

    if (results.length < 6) {
      const topCoOccur = Array.from(coOccurringCounts.entries())
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 6);
      for (const [name, info] of topCoOccur) {
        addOrMerge({
          id: name,
          name: info.trans ? `${name} (${info.trans})` : name,
        });
      }
    }
  }

  const cachedAll = await gatherLivePixivTags(vault);
  for (const tag of cachedAll) {
    if (matchesQuery(tag.name) || (tag.id && matchesQuery(tag.id))) {
      addOrMerge(tag);
    }
  }

  results.sort((a, b) => {
    const aExact = normVariants.includes(normalizeForTagMatch(a.id || cleanTagId(a.name))) ? 1 : 0;
    const bExact = normVariants.includes(normalizeForTagMatch(b.id || cleanTagId(b.name))) ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return (b.usageCount || 0) - (a.usageCount || 0);
  });

  return results.slice(0, 40);
}

export async function getPixivTagsCatalog(
  vault: UserSessionVault,
  opts: { q?: string; sort?: string; lang?: 'all' | 'zh' | 'zh_trans'; page?: number; pageSize?: number }
): Promise<TagCatalogResponse> {
  const q = (opts.q || '').trim();
  const langFilter = opts.lang === 'zh' || opts.lang === 'zh_trans' ? opts.lang : 'all';
  const baseTags = await gatherLivePixivTags(vault);

  let pool = [...baseTags];
  if (q) {
    const suggested = await suggestPixivTags(vault, q);
    const seen = new Set<string>();
    const merged: BookTag[] = [];
    for (const s of suggested) {
      const k = (s.id || s.name).toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(s);
      }
    }
    const qNorm = normalizeForTagMatch(q);
    for (const b of baseTags) {
      if (
        normalizeForTagMatch(b.name).includes(qNorm) ||
        (b.id && normalizeForTagMatch(b.id).includes(qNorm))
      ) {
        const k = (b.id || b.name).toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          merged.push(b);
        }
      }
    }
    pool = merged;
  }

  if (langFilter === 'zh') {
    pool = pool.filter(isPureChineseTag);
  } else if (langFilter === 'zh_trans') {
    pool = pool.filter(hasChineseTranslationOrText);
  }

  const sort = opts.sort || 'count';
  if (sort === 'name') {
    pool.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  } else if (sort === 'count') {
    pool.sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
  }

  const page = Math.max(1, opts.page || 1);
  const pageSize = Math.min(250, Math.max(20, opts.pageSize || 120));
  const slice = pool.slice((page - 1) * pageSize, page * pageSize);

  return {
    source: 'pixiv',
    tags: slice,
    total: pool.length,
    page,
    hasMore: page * pageSize < pool.length,
    sort,
  };
}

function computeDateWindow(dateRange?: string, customScd?: string, customEcd?: string): { scd?: string; ecd?: string } {
  if (dateRange === 'custom') {
    return {
      scd: customScd || undefined,
      ecd: customEcd || undefined,
    };
  }
  if (!dateRange || dateRange === 'all') return {};
  const now = new Date();
  const days =
    dateRange === '1d'
      ? 1
      : dateRange === '7d'
        ? 7
        : dateRange === '30d'
          ? 30
          : dateRange === '1y'
            ? 365
            : 0;
  if (!days) return {};
  const start = new Date(now.getTime() - days * 24 * 3600 * 1000);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { scd: fmt(start), ecd: fmt(now) };
}

function computeWordBounds(
  lengthPreset?: string,
  tlt?: number,
  tgt?: number
): { tlt?: number; tgt?: number } {
  switch (lengthPreset) {
    case 'short':
      return { tgt: 5000 };
    case 'medium':
      return { tlt: 5001, tgt: 50000 };
    case 'long':
      return { tlt: 50001, tgt: 200000 };
    case 'epic':
      return { tlt: 200001 };
    case 'custom':
      return {
        tlt: typeof tlt === 'number' && tlt > 0 ? tlt : undefined,
        tgt: typeof tgt === 'number' && tgt > 0 ? tgt : undefined,
      };
    default:
      return {};
  }
}

export interface PixivBrowseOptions {
  board?: string;
  workType?: 'novel' | 'illust';
  discoverFeed?: 'catalog' | 'new' | 'recommend' | 'featured';
  categoryId?: string;
  tagId?: string;
  tagName?: string;
  sort?: string;
  q?: string;
  workLang?: 'all' | 'zh-cn';
  ageMode?: 'all' | 'safe' | 'r18';
  minWords?: number;
  page?: number;
  searchMode?: 'all' | 's_tag' | 's_tag_full' | 's_tc';
  lengthPreset?: string;
  tlt?: number;
  tgt?: number;
  bookmarkThreshold?: string;
  originalFilter?: 'all' | 'original' | 'fanfic';
  aiFilter?: 'all' | 'hide_ai';
  dateRange?: string;
  scd?: string;
  ecd?: string;
}

export async function browsePixiv(
  vault: UserSessionVault,
  opts: PixivBrowseOptions
): Promise<SiteBrowseResponse> {
  const board = opts.board || 'discover';
  const boardLabel = PIXIV_BOARDS.find((b) => b.id === board)?.label || '发现书库';
  const page = Math.max(1, opts.page || 1);
  const workLang = opts.workLang === 'zh-cn' ? 'zh-cn' : 'all';
  const ageMode = opts.ageMode === 'r18' || opts.ageMode === 'safe' ? opts.ageMode : 'all';
  const workType: 'novel' | 'illust' = opts.workType === 'illust' ? 'illust' : 'novel';

  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      source: 'pixiv',
      sourceName: PIXIV_SOURCE_NAME,
      boardLabel,
      items: [],
      page,
      hasMore: false,
      boards: PIXIV_BOARDS,
      requiresLogin: true,
      challengeRequired: true,
      challengeMessage: auth.message,
    };
  }

  const origin = getPixivOrigin(vault);

  try {
    // ==================== MODE 1: FOLLOWING CREATORS' WORKS (Isolated, all works of followed authors) ====================
    if (board === 'following') {
      const endpointType = workType === 'illust' ? 'illust' : 'novel';
      const offset = (page - 1) * 24;

      const [latestRes, followingShowRes, followingHideRes] = await Promise.all([
        fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ajax/follow_latest/${endpointType}?p=${page}&mode=all&lang=zh`,
          { timeoutMs: 12000, headers: { Accept: 'application/json' } }
        ).catch(() => null),
        fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ajax/user/${encodeURIComponent(auth.uid)}/following?offset=${offset}&limit=24&rest=show&tag=&acceptingRequests=0&lang=zh`,
          { timeoutMs: 12000, headers: { Accept: 'application/json' } }
        ).catch(() => null),
        page === 1
          ? fetchFromSite(
              vault,
              'pixiv',
              `${origin}/ajax/user/${encodeURIComponent(auth.uid)}/following?offset=0&limit=24&rest=hide&tag=&acceptingRequests=0&lang=zh`,
              { timeoutMs: 10000, headers: { Accept: 'application/json' } }
            ).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (
        (latestRes && (latestRes.status === 401 || latestRes.status === 403)) ||
        (followingShowRes && (followingShowRes.status === 401 || followingShowRes.status === 403))
      ) {
        vault.pixiv.loggedInUser = null;
        return {
          source: 'pixiv',
          sourceName: workType === 'illust' ? PIXIV_ILLUST_SOURCE_NAME : PIXIV_SOURCE_NAME,
          boardLabel: workType === 'illust' ? '关注 · 插画与漫画' : '关注 · 小说',
          items: [],
          page,
          hasMore: false,
          boards: PIXIV_BOARDS,
          requiresLogin: true,
          challengeRequired: true,
          challengeMessage: 'Pixiv 登录状态已过期，请重新更新 PHPSESSID。',
        };
      }

      const workMap = new Map<string, UnifiedBook>();
      const addMappedBook = (b: UnifiedBook) => {
        if (!b.id || workMap.has(b.id)) return;
        workMap.set(b.id, b);
      };

      let latestHasMore = false;
      if (latestRes && latestRes.status === 200) {
        const parsedLatest = mapPixivApiJson<{
          ids?: Array<string | number>;
          page?: { ids?: Array<string | number>; isLastPage?: boolean };
          thumbnails?: {
            novel?: Record<string, Record<string, unknown>>;
            illust?: Record<string, Record<string, unknown>>;
          };
          tagTranslation?: TagTranslationMap;
        }>(latestRes.text);
        if (parsedLatest.ok && parsedLatest.body) {
          const ids = extractIdArray(parsedLatest.body.page?.ids ?? parsedLatest.body.ids);
          const thumbMap =
            (workType === 'illust'
              ? parsedLatest.body.thumbnails?.illust
              : parsedLatest.body.thumbnails?.novel) || {};
          const trans = parsedLatest.body.tagTranslation || {};
          for (const id of ids) {
            const raw = thumbMap[id];
            if (!raw) continue;
            addMappedBook(
              workType === 'illust' ? mapPixivIllustItem(raw, trans) : mapPixivNovelItem(raw, trans)
            );
          }
          latestHasMore =
            parsedLatest.body.page?.isLastPage !== undefined
              ? !parsedLatest.body.page.isLastPage
              : ids.length >= 20;
        }
      }

      const followedUsers: Array<{ userId: string; userName: string }> = [];
      const seenUsers = new Set<string>();
      let followingHasMore = false;

      for (const fRes of [followingShowRes, followingHideRes]) {
        if (!fRes || fRes.status !== 200) continue;
        const fParsed = mapPixivApiJson<{
          users?: Array<Record<string, unknown>>;
          total?: number;
        }>(fRes.text);
        if (!fParsed.ok || !fParsed.body) continue;
        const usersList = Array.isArray(fParsed.body.users) ? fParsed.body.users : [];
        if (
          fRes === followingShowRes &&
          typeof fParsed.body.total === 'number' &&
          offset + usersList.length < fParsed.body.total
        ) {
          followingHasMore = true;
        }
        for (const u of usersList) {
          const uid = u.userId ? String(u.userId) : '';
          const uname = String(u.userName || '');
          if (uid && !seenUsers.has(uid)) {
            seenUsers.add(uid);
            followedUsers.push({ userId: uid, userName: uname });
          }
          const rawPreviewList =
            workType === 'illust'
              ? Array.isArray(u.illusts)
                ? u.illusts
                : Array.isArray(u.illustrations)
                  ? u.illustrations
                  : []
              : Array.isArray(u.novels)
                ? u.novels
                : [];
          for (const item of rawPreviewList as Array<Record<string, unknown>>) {
            if (!item || typeof item !== 'object') continue;
            const enriched = {
              ...item,
              userId: item.userId ?? item.user_id ?? (uid || undefined),
              userName: item.userName ?? item.user_name ?? (uname || undefined),
            };
            addMappedBook(
              workType === 'illust' ? mapPixivIllustItem(enriched) : mapPixivNovelItem(enriched)
            );
          }
        }
      }

      // If follow_latest and user preview stubs still have < 8 items, pull recent works directly from followed creators' profiles
      if (workMap.size < 8 && followedUsers.length > 0) {
        const probeUsers = followedUsers.slice(0, 8);
        const profileAllResults = await Promise.all(
          probeUsers.map((u) =>
            fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/${encodeURIComponent(u.userId)}/profile/all?lang=zh`, {
              timeoutMs: 8000,
              headers: { Accept: 'application/json' },
            })
              .then((r) => ({ user: u, res: r }))
              .catch(() => null)
          )
        );

        await Promise.all(
          profileAllResults.map(async (entry) => {
            if (!entry || entry.res.status !== 200) return;
            const ap = mapPixivApiJson<{
              novels?: Record<string, unknown>;
              illusts?: Record<string, unknown>;
              manga?: Record<string, unknown>;
            }>(entry.res.text);
            if (!ap.ok || !ap.body) return;
            const targetIds = Object.keys(
              workType === 'illust'
                ? { ...(ap.body.illusts || {}), ...(ap.body.manga || {}) }
                : ap.body.novels || {}
            )
              .sort((a, b) => Number(b) - Number(a))
              .slice(0, 5);
            if (targetIds.length === 0) return;

            const detailUrl =
              workType === 'illust'
                ? `${origin}/ajax/user/${encodeURIComponent(entry.user.userId)}/profile/illusts?${targetIds.map((id) => `ids[]=${encodeURIComponent(id)}`).join('&')}&work_category=illustManga&is_first_page=1&lang=zh`
                : `${origin}/ajax/user/${encodeURIComponent(entry.user.userId)}/profile/novels?${targetIds.map((id) => `ids[]=${encodeURIComponent(id)}`).join('&')}&lang=zh`;

            const dRes = await fetchFromSite(vault, 'pixiv', detailUrl, {
              timeoutMs: 8000,
              headers: { Accept: 'application/json' },
            }).catch(() => null);
            if (!dRes || dRes.status !== 200) return;

            const dp = mapPixivApiJson<{ works?: Record<string, Record<string, unknown>> } | Record<string, Record<string, unknown>>>(dRes.text);
            const worksObj = (dp.body && 'works' in dp.body && dp.body.works
              ? dp.body.works
              : dp.body) as Record<string, Record<string, unknown>> | null;
            if (!dp.ok || !worksObj) return;

            for (const id of targetIds) {
              const raw = worksObj[id];
              if (!raw || !raw.id) continue;
              const enriched = {
                ...raw,
                userId: raw.userId ?? entry.user.userId,
                userName: raw.userName ?? (entry.user.userName || undefined),
              };
              addMappedBook(
                workType === 'illust' ? mapPixivIllustItem(enriched) : mapPixivNovelItem(enriched)
              );
            }
          })
        );
      }

      const items = Array.from(workMap.values()).sort((a, b) => {
        const da = a.updatedAt ? Date.parse(a.updatedAt) : 0;
        const db = b.updatedAt ? Date.parse(b.updatedAt) : 0;
        if (db !== da) return db - da;
        return Number(b.id) - Number(a.id);
      });

      let emptyHint: string | undefined;
      if (items.length === 0) {
        emptyHint =
          followedUsers.length === 0
            ? '您当前尚未关注任何 Pixiv 创作者，可前往「发现书库」或「排行榜单」探索并关注喜欢的作者。'
            : workType === 'illust'
              ? '您当前关注的创作者暂未发布插画或漫画作品，可切换「小说」栏或「关注者」栏查看。'
              : '您当前关注的创作者暂未发布小说作品，可切换「插画·漫画」栏或「关注者」栏查看。';
      }

      return {
        source: 'pixiv',
        sourceName: workType === 'illust' ? PIXIV_ILLUST_SOURCE_NAME : PIXIV_SOURCE_NAME,
        boardLabel: workType === 'illust' ? '关注 · 插画与漫画' : '关注 · 小说',
        items,
        page,
        hasMore: latestHasMore || followingHasMore,
        emptyHint,
        boards: PIXIV_BOARDS,
      };
    }

    // ==================== MODE 2: SEARCH & ADVANCED FILTERING ON DISCOVER ====================
    const cleanTag = opts.tagId
      ? opts.tagName && opts.tagName !== opts.tagId && opts.tagName.startsWith(`${opts.tagId} (`)
        ? opts.tagId.trim()
        : cleanTagId(opts.tagId)
      : opts.tagName
        ? cleanTagId(opts.tagName)
        : '';
    const activeKeyword = opts.q?.trim() || cleanTag || opts.categoryId?.trim() || '';
    const discoverFeed = opts.discoverFeed || 'catalog';
    const isCuratedFeed =
      !activeKeyword &&
      discoverFeed !== 'catalog' &&
      workLang !== 'zh-cn' &&
      !(opts.sort && opts.sort !== 'latest') &&
      !(opts.bookmarkThreshold && opts.bookmarkThreshold.trim()) &&
      !(opts.originalFilter && opts.originalFilter !== 'all') &&
      opts.aiFilter !== 'hide_ai' &&
      !(opts.dateRange && opts.dateRange !== 'all') &&
      !(opts.lengthPreset && opts.lengthPreset !== 'all') &&
      !(typeof opts.tlt === 'number' && opts.tlt > 0) &&
      !(typeof opts.tgt === 'number' && opts.tgt > 0);

    if (!isCuratedFeed) {
      const baseTerm =
        activeKeyword ||
        (workType === 'illust'
          ? 'イラスト OR 漫画'
          : workLang === 'zh-cn'
            ? '原创 OR 同人 OR 小说'
            : '小説');

      const searchOrder =
        opts.sort === 'popular'
          ? 'popular_d'
          : opts.sort === 'popular_male'
            ? 'popular_male_d'
            : opts.sort === 'popular_female'
              ? 'popular_female_d'
              : opts.sort === 'oldest'
                ? 'date'
                : 'date_d';

      const defaultSMode: 'all' | 's_tag' | 's_tag_full' | 's_tc' =
        cleanTag && !opts.q?.trim()
          ? 's_tag'
          : opts.q?.trim()
            ? 'all'
            : activeKeyword
              ? 's_tag'
              : workType === 'illust' || workLang !== 'zh-cn'
                ? 's_tag'
                : 's_tc';
      const sMode = opts.searchMode || defaultSMode;

      const hasBooleanOps = /\b(?:OR|AND)\b|\s-\S/i.test(baseTerm);
      const variantsToQuery =
        activeKeyword && !hasBooleanOps ? expandZhVariants(baseTerm).slice(0, 2) : [baseTerm];
      const modesToQuery: Array<'s_tag' | 's_tag_full' | 's_tc'> =
        sMode === 'all' ? ['s_tag', 's_tc'] : [sMode];

      const buildFinalTerm = (termBase: string) => {
        const termParts = [termBase];
        if (opts.bookmarkThreshold && !termBase.includes(opts.bookmarkThreshold)) {
          termParts.push(opts.bookmarkThreshold);
        }
        if (opts.originalFilter === 'original' && !termBase.includes('オリジナル')) {
          termParts.push('オリジナル');
        } else if (opts.originalFilter === 'fanfic' && !termBase.includes('二次創作')) {
          termParts.push('-オリジナル');
        }
        return termParts.join(' ');
      };

      const buildSearchParams = (termValue: string, modeValue: string, orderValue: string) => {
        const params = new URLSearchParams({
          word: termValue,
          order: orderValue,
          mode: ageMode,
          p: String(page),
          s_mode: modeValue,
          lang: 'zh',
        });
        if (workLang === 'zh-cn' && workType === 'novel') {
          params.set('work_lang', 'zh-cn');
        }
        if (opts.aiFilter === 'hide_ai') {
          params.set('ai_type', '1');
        }

        const wordBounds = computeWordBounds(opts.lengthPreset, opts.tlt, opts.tgt);
        if (workType === 'novel') {
          if (wordBounds.tlt) params.set('tlt', String(wordBounds.tlt));
          if (wordBounds.tgt) params.set('tgt', String(wordBounds.tgt));
        }

        const dates = computeDateWindow(opts.dateRange, opts.scd, opts.ecd);
        if (dates.scd) params.set('scd', dates.scd);
        if (dates.ecd) params.set('ecd', dates.ecd);
        return params;
      };

      const executeBucket = async (
        variantBase: string,
        modeValue: 's_tag' | 's_tag_full' | 's_tc',
        orderValue: string
      ) => {
        const finalTerm = buildFinalTerm(variantBase);
        const params = buildSearchParams(finalTerm, modeValue, orderValue);
        const endpoint =
          workType === 'illust'
            ? `${origin}/ajax/search/artworks/${encodeURIComponent(finalTerm)}?${params.toString()}`
            : `${origin}/ajax/search/novels/${encodeURIComponent(finalTerm)}?${params.toString()}`;
        const res = await fetchFromSite(vault, 'pixiv', endpoint, {
          headers: { Accept: 'application/json' },
        }).catch(() => null);
        if (!res) {
          return { ok: false, message: '请求 Pixiv 超时或失败', body: null };
        }
        return mapPixivApiJson<{
          novel?: { data?: Array<Record<string, unknown>>; total?: number };
          illustManga?: { data?: Array<Record<string, unknown>>; total?: number };
          relatedTags?: unknown[];
          tagTranslation?: TagTranslationMap;
        }>(res.text);
      };

      // Order tuples so tag results come before text-caption results, and primary query comes first
      const queryTuples: Array<{ variant: string; mode: 's_tag' | 's_tag_full' | 's_tc' }> = [];
      for (const m of modesToQuery) {
        for (const v of variantsToQuery) {
          queryTuples.push({ variant: v, mode: m });
        }
      }

      const runAllBuckets = async (orderValue: string) =>
        Promise.all(queryTuples.map((t) => executeBucket(t.variant, t.mode, orderValue)));

      let bucketResults = await runAllBuckets(searchOrder);
      let usedPopularFallback = false;

      // Non-Premium Pixiv accounts get HTTP 400 / error on popular_* orders -> gracefully fall back to date_d + local favorite sort
      const primaryOk = bucketResults.some((r) => {
        const b = workType === 'illust' ? r.body?.illustManga : r.body?.novel;
        return r.ok && Boolean(b);
      });
      if (searchOrder.startsWith('popular') && !primaryOk) {
        bucketResults = await runAllBuckets('date_d');
        usedPopularFallback = true;
      }

      const validBuckets = bucketResults.filter((r) => {
        const b = workType === 'illust' ? r.body?.illustManga : r.body?.novel;
        return r.ok && Boolean(b);
      });

      if (validBuckets.length === 0) {
        const firstErr = bucketResults.find((r) => r.message)?.message;
        return {
          source: 'pixiv',
          sourceName: workType === 'illust' ? PIXIV_ILLUST_SOURCE_NAME : PIXIV_SOURCE_NAME,
          boardLabel,
          items: [],
          page,
          hasMore: false,
          boards: PIXIV_BOARDS,
          error: firstErr || '加载 Pixiv 检索列表失败',
        };
      }

      const targetTagNorm = cleanTag ? normalizeForTagMatch(cleanTag) : '';
      const mergedItemsMap = new Map<string, UnifiedBook>();
      const relatedTagMap = new Map<string, BookTag>();
      let filteredOut = 0;
      let nonEmptyBucketCount = 0;
      let maxBucketTotal = 0;
      let anyBucketHasMore = false;
      const pageSize = workType === 'illust' ? 60 : 30;

      for (const parsed of validBuckets) {
        const resultBucket = workType === 'illust' ? parsed.body?.illustManga : parsed.body?.novel;
        if (!resultBucket) continue;

        const rawList = Array.isArray(resultBucket.data) ? resultBucket.data : [];
        const trans = parsed.body?.tagTranslation || {};
        const bucketTotal = typeof resultBucket.total === 'number' ? resultBucket.total : rawList.length;

        if (bucketTotal > 0 || rawList.length > 0) {
          nonEmptyBucketCount += 1;
          if (bucketTotal > maxBucketTotal) {
            maxBucketTotal = bucketTotal;
          }
          if (
            typeof resultBucket.total === 'number'
              ? page * pageSize < resultBucket.total
              : rawList.length >= Math.floor(pageSize * 0.8)
          ) {
            anyBucketHasMore = true;
          }
        }

        let filteredRawList = rawList;
        if (cleanTag && !opts.q?.trim() && sMode === 's_tag_full') {
          const verified = rawList.filter((raw) => {
            const itemTags = (
              Array.isArray(raw.tags)
                ? raw.tags
                : Array.isArray(raw.tag_a)
                  ? raw.tag_a
                  : []
            )
              .map(extractPixivTagName)
              .filter(Boolean);
            return itemTags.some((t) => {
              if (normalizeForTagMatch(t) === targetTagNorm) return true;
              const zh = trans[t]?.zh || trans[t]?.zh_tw;
              return zh ? normalizeForTagMatch(zh) === targetTagNorm : false;
            });
          });
          if (verified.length > 0 || rawList.length > 0) {
            filteredOut += rawList.length - verified.length;
            filteredRawList = verified;
          }
        }

        for (const raw of filteredRawList) {
          const mapped =
            workType === 'illust' ? mapPixivIllustItem(raw, trans) : mapPixivNovelItem(raw, trans);
          if (mapped.id && !mergedItemsMap.has(mapped.id)) {
            mergedItemsMap.set(mapped.id, mapped);
          }
        }

        for (const rt of Array.isArray(parsed.body?.relatedTags) ? parsed.body!.relatedTags! : []) {
          const tName = extractPixivTagName(rt);
          if (!tName || relatedTagMap.has(tName)) continue;
          const zh = trans[tName]?.zh || trans[tName]?.zh_tw;
          relatedTagMap.set(tName, {
            id: tName,
            name: zh && zh !== tName ? `${tName} (${zh})` : tName,
          });
        }
      }

      let items = Array.from(mergedItemsMap.values());

      if (usedPopularFallback) {
        items.sort((a, b) => (b.favoriteCount ?? 0) - (a.favoriteCount ?? 0));
      } else if (nonEmptyBucketCount > 1 && opts.sort === 'oldest') {
        items.sort((a, b) => (a.updatedAt || '').localeCompare(b.updatedAt || '') || Number(a.id) - Number(b.id));
      } else if (nonEmptyBucketCount > 1 && (!opts.sort || opts.sort === 'latest')) {
        // Keep exact tag matches ahead when sMode === 'all', otherwise sort newest first cleanly
        if (sMode !== 'all') {
          items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || Number(b.id) - Number(a.id));
        }
      }

      if (ageMode === 'safe') {
        const beforeSafe = items.length;
        items = items.filter((b) => Number(b.extraMeta?.xRestrict ?? 0) === 0);
        filteredOut += beforeSafe - items.length;
      }
      if (opts.minWords && opts.minWords > 0 && workType === 'novel') {
        const before = items.length;
        items = items.filter((b) => (b.wordCount ?? 0) >= opts.minWords!);
        filteredOut += before - items.length;
      }

      const effectiveTotal = maxBucketTotal > 0 ? Math.max(items.length, maxBucketTotal) : items.length;
      const totalPages = effectiveTotal ? Math.max(1, Math.ceil(effectiveTotal / pageSize)) : undefined;
      const categoryLabel =
        opts.categoryId && opts.categoryId !== 'all'
          ? `题材 · ${PIXIV_CATEGORIES.find((c) => c.id === opts.categoryId)?.name || opts.categoryId}`
          : undefined;

      return {
        source: 'pixiv',
        sourceName: workType === 'illust' ? PIXIV_ILLUST_SOURCE_NAME : PIXIV_SOURCE_NAME,
        boardLabel: cleanTag
          ? `标签 · ${opts.tagName || cleanTag}`
          : opts.q
            ? `检索 · ${opts.q}`
            : categoryLabel || `${boardLabel}（全站书库）`,
        items,
        relatedTags: Array.from(relatedTagMap.values()).slice(0, 24),
        page,
        total: effectiveTotal,
        totalIsEstimate: nonEmptyBucketCount > 1,
        totalPages,
        hasMore: anyBucketHasMore,
        filteredOutCount: filteredOut || undefined,
        appliedMinWords: opts.minWords,
        boards: PIXIV_BOARDS,
      };
    }

    // ==================== MODE 3: CURATED DISCOVER FEEDS (大家的新作 / 今日推荐 / 编辑精选) ====================
    const topMode = ageMode === 'r18' ? 'r18' : 'all';
    const topEndpoint =
      workType === 'illust'
        ? `${origin}/ajax/top/illust?mode=${topMode}&lang=zh`
        : `${origin}/ajax/top/novel?mode=${topMode}&lang=zh`;

    const topRes = await fetchFromSite(vault, 'pixiv', topEndpoint, {
      headers: { Accept: 'application/json' },
    });

    const parsedTop = mapPixivApiJson<{
      page?: Record<string, unknown>;
      thumbnails?: {
        novel?: Record<string, Record<string, unknown>>;
        illust?: Record<string, Record<string, unknown>>;
      };
      tagTranslation?: TagTranslationMap;
    }>(topRes.text);

    if (!parsedTop.ok || !parsedTop.body) {
      return {
        source: 'pixiv',
        sourceName: workType === 'illust' ? PIXIV_ILLUST_SOURCE_NAME : PIXIV_SOURCE_NAME,
        boardLabel,
        items: [],
        page,
        hasMore: false,
        boards: PIXIV_BOARDS,
        error: parsedTop.message || '加载 Pixiv 发现书库失败',
      };
    }

    const thumbMap =
      (workType === 'illust' ? parsedTop.body.thumbnails?.illust : parsedTop.body.thumbnails?.novel) || {};
    const trans = parsedTop.body.tagTranslation || {};
    const mapFn = (raw: Record<string, unknown>) =>
      workType === 'illust' ? mapPixivIllustItem(raw, trans) : mapPixivNovelItem(raw, trans);

    const buildList = (idList: string[], limit = 16): UnifiedBook[] => {
      const seen = new Set<string>();
      const out: UnifiedBook[] = [];
      for (const s of idList) {
        if (!s || seen.has(s) || !thumbMap[s]) continue;
        const mapped = mapFn(thumbMap[s]);
        if (ageMode === 'safe' && Number(mapped.extraMeta?.xRestrict ?? 0) >= 1) {
          continue;
        }
        seen.add(s);
        out.push(mapped);
        if (out.length >= limit) break;
      }
      return out;
    };

    const pageObj = (parsedTop.body.page || {}) as Record<string, unknown>;
    const newIds = extractIdArray(
      workType === 'illust' ? (pageObj.newIllust ?? pageObj.newIllustManga) : pageObj.newNovels
    );
    const recommendIds = extractIdArray(pageObj.recommend);
    const tagRecRaw = Array.isArray(pageObj.recommendByTag) ? pageObj.recommendByTag : [];
    const tagRecIds = tagRecRaw.flatMap((g) => extractIdArray(g));
    const editorIds = extractIdArray(pageObj.editorRecommend);
    const rankingIds = extractIdArray(pageObj.ranking);
    const pixivisionRaw = Array.isArray(pageObj.pixivision) ? pageObj.pixivision : [];
    const pixivisionIds = pixivisionRaw.flatMap((p) => extractIdArray(p));

    const newSectionItems = buildList(newIds, 30);
    const recommendSectionItems = buildList([...recommendIds, ...tagRecIds], 30);
    const curatedSectionItems = buildList([...editorIds, ...rankingIds, ...pixivisionIds], 30);

    const sections: BrowseSection[] = [];
    if (newSectionItems.length > 0) {
      sections.push({
        id: 'new',
        title: '大家的新作',
        subtitle: workType === 'illust' ? '来自 Pixiv 社区最新投稿的插画与漫画' : '来自 Pixiv 创作者刚刚发布的最新小说',
        items: newSectionItems,
      });
    }
    if (recommendSectionItems.length > 0) {
      sections.push({
        id: 'recommend',
        title: '今日推荐',
        subtitle: '依据原站近期热度与标签匹配生成的精选推荐',
        items: recommendSectionItems,
      });
    }
    if (curatedSectionItems.length > 0) {
      sections.push({
        id: 'featured',
        title: '编辑精选',
        subtitle: '编辑推荐佳作及今日热门上榜作品速览',
        items: curatedSectionItems,
      });
    }

    const selectedFeedSection = sections.find((s) => s.id === discoverFeed) || sections[0];
    const items = selectedFeedSection ? selectedFeedSection.items : buildList(Object.keys(thumbMap), 30);
    const feedLabel = selectedFeedSection ? `${boardLabel} · ${selectedFeedSection.title}` : boardLabel;

    return {
      source: 'pixiv',
      sourceName: workType === 'illust' ? PIXIV_ILLUST_SOURCE_NAME : PIXIV_SOURCE_NAME,
      boardLabel: feedLabel,
      items,
      sections,
      page: 1,
      total: items.length,
      totalPages: 1,
      hasMore: false,
      boards: PIXIV_BOARDS,
    };
  } catch (err) {
    return {
      source: 'pixiv',
      sourceName: PIXIV_SOURCE_NAME,
      boardLabel,
      items: [],
      page,
      hasMore: false,
      boards: PIXIV_BOARDS,
      error: err instanceof Error ? err.message : '加载 Pixiv 书库失败',
    };
  }
}

export async function getPixivWatchlist(
  vault: UserSessionVault,
  opts: { type?: 'novel' | 'manga'; page?: number }
): Promise<{
  ok: boolean;
  requiresLogin?: boolean;
  items: PixivWatchlistItem[];
  page: number;
  totalPages?: number;
  hasMore: boolean;
  message?: string;
}> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { ok: false, requiresLogin: true, items: [], page: 1, hasMore: false, message: auth.message };
  }

  const workType: 'novel' | 'manga' = opts.type === 'manga' ? 'manga' : 'novel';
  const page = Math.max(1, opts.page || 1);
  const origin = getPixivOrigin(vault);

  type WatchlistPayload = {
    seriesIds?: Array<string | number>;
    series?: Array<Record<string, unknown>> | Record<string, Record<string, unknown>>;
    page?: {
      seriesIds?: Array<string | number>;
      series?: Array<Record<string, unknown>> | Record<string, Record<string, unknown>>;
      maxPage?: number;
      total?: number;
    };
    thumbnails?: {
      novelSeries?: Array<Record<string, unknown>> | Record<string, Record<string, unknown>>;
      mangaSeries?: Array<Record<string, unknown>> | Record<string, Record<string, unknown>>;
      illustSeries?: Array<Record<string, unknown>> | Record<string, Record<string, unknown>>;
      list?: Array<Record<string, unknown>>;
      novel?: Record<string, Record<string, unknown>>;
      illust?: Record<string, Record<string, unknown>>;
      [key: string]: unknown;
    };
  };

  const extractWatchlistFromBody = (
    body: WatchlistPayload
  ): { items: PixivWatchlistItem[]; maxPage?: number } => {
    const thumbsObj = (body.thumbnails || {}) as Record<string, unknown>;
    const seriesMap = new Map<string, Record<string, unknown>>();
    const ingestSeriesEntries = (raw: unknown) => {
      if (Array.isArray(raw)) {
        for (const s of raw) {
          if (s && typeof s === 'object' && ((s as Record<string, unknown>).id || (s as Record<string, unknown>).seriesId)) {
            const rec = s as Record<string, unknown>;
            seriesMap.set(String(rec.id || rec.seriesId), rec);
          }
        }
      } else if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (v && typeof v === 'object') {
            const rec = v as Record<string, unknown>;
            seriesMap.set(String(rec.id || rec.seriesId || k), rec);
          }
        }
      }
    };

    ingestSeriesEntries(
      workType === 'manga'
        ? thumbsObj.mangaSeries || thumbsObj.illustSeries
        : thumbsObj.novelSeries
    );
    ingestSeriesEntries(body.series);
    ingestSeriesEntries(body.page?.series);
    ingestSeriesEntries(thumbsObj.list);

    if (seriesMap.size === 0) {
      for (const [k, v] of Object.entries(thumbsObj)) {
        if (/^\d+$/.test(k) && v && typeof v === 'object') {
          const rec = v as Record<string, unknown>;
          seriesMap.set(String(rec.id || rec.seriesId || k), rec);
        }
      }
    }

    const pageSeriesIds = extractIdArray(
      body.page?.seriesIds ?? body.seriesIds ?? body.page?.series ?? body.series,
      ['seriesId', 'id']
    );
    const orderedIds = pageSeriesIds.length > 0 ? pageSeriesIds : Array.from(seriesMap.keys());

    const workThumbs =
      (workType === 'manga' ? thumbsObj.illust : thumbsObj.novel) as
        | Record<string, Record<string, unknown>>
        | undefined;

    const items: PixivWatchlistItem[] = [];
    for (const sid of orderedIds) {
      const s = seriesMap.get(sid);
      if (!s) continue;
      const latestEpisodeObj = s.latestEpisode as Record<string, unknown> | undefined;
      const latestRaw =
        s.latestContentId ?? s.latestEpisodeId ?? s.lastContentId ?? latestEpisodeObj?.id;
      const latestId = latestRaw ? String(latestRaw) : undefined;
      const latestThumb = latestId && workThumbs ? workThumbs[latestId] : undefined;
      const rawCover =
        typeof s.cover === 'object' && s.cover && (s.cover as { urls?: Record<string, string> }).urls
          ? (s.cover as { urls: Record<string, string> }).urls['240mw'] ||
            (s.cover as { urls: Record<string, string> }).urls['480mw'] ||
            (s.cover as { urls: Record<string, string> }).urls.original
          : typeof s.url === 'string'
            ? s.url
            : typeof latestThumb?.url === 'string'
              ? latestThumb.url
              : undefined;

      items.push({
        id: sid,
        workType,
        title: String(s.title || `系列 #${sid}`),
        author: String(s.userName || latestThumb?.userName || 'Pixiv 作者'),
        authorId: s.userId ? String(s.userId) : latestThumb?.userId ? String(latestThumb.userId) : undefined,
        coverUrl: toPixivMediaUrl(rawCover),
        latestWorkTitle: latestThumb?.title
          ? String(latestThumb.title)
          : s.latestEpisodeTitle
            ? String(s.latestEpisodeTitle)
            : latestEpisodeObj?.title
              ? String(latestEpisodeObj.title)
              : undefined,
        latestWorkId: latestId,
        publishedContentCount:
          typeof s.publishedContentCount === 'number'
            ? s.publishedContentCount
            : typeof s.total === 'number'
              ? s.total
              : undefined,
        updatedAt: normalizePixivDate(
          (s.updateDate ?? s.publishedUpdateDate ?? s.latestPublishedDate) as string | number | undefined
        ),
        isWatched: s.isWatched !== false,
        hasUpdate: Boolean(s.isNew || s.hasUnread),
        externalUrl:
          workType === 'manga'
            ? `${PIXIV_ORIGIN}/user/${s.userId || 0}/series/${sid}`
            : `${PIXIV_ORIGIN}/novel/series/${sid}`,
      });
    }

    return { items, maxPage: body.page?.maxPage };
  };

  try {
    // Pixiv web watch_list requires new=1 on most accounts; try new=1 first, then fall back to omitting new & user endpoint
    const candidateUrls = [
      `${origin}/ajax/watch_list/${workType}?p=${page}&new=1&lang=zh`,
      `${origin}/ajax/watch_list/${workType}?p=${page}&lang=zh`,
      `${origin}/ajax/watch_list/${workType}?p=${page}&new=0&lang=zh`,
      `${origin}/ajax/user/${encodeURIComponent(auth.uid)}/${workType === 'manga' ? 'illusts' : 'novels'}/watch_list?p=${page}&lang=zh`,
    ];

    let bestItems: PixivWatchlistItem[] = [];
    let bestMaxPage: number | undefined;
    let lastErrorMessage = '';
    let anySucceeded = false;

    for (const url of candidateUrls) {
      const res = await fetchFromSite(vault, 'pixiv', url, {
        timeoutMs: 10000,
        headers: { Accept: 'application/json' },
      }).catch(() => null);
      if (!res || res.status >= 400) continue;
      const parsed = mapPixivApiJson<WatchlistPayload>(res.text);
      if (!parsed.ok || !parsed.body) {
        if (parsed.message) lastErrorMessage = parsed.message;
        continue;
      }
      anySucceeded = true;
      const extracted = extractWatchlistFromBody(parsed.body);
      if (extracted.items.length > bestItems.length) {
        bestItems = extracted.items;
        bestMaxPage = extracted.maxPage;
      }
      if (bestItems.length > 0) break;
    }

    if (!anySucceeded && bestItems.length === 0) {
      return {
        ok: false,
        items: [],
        page,
        hasMore: false,
        message: lastErrorMessage || '加载追更列表失败',
      };
    }

    return {
      ok: true,
      items: bestItems,
      page,
      totalPages: typeof bestMaxPage === 'number' && bestMaxPage >= 1 ? bestMaxPage : undefined,
      hasMore: typeof bestMaxPage === 'number' ? page < bestMaxPage : bestItems.length >= 20,
    };
  } catch (err) {
    return {
      ok: false,
      items: [],
      page,
      hasMore: false,
      message: err instanceof Error ? err.message : '加载追更列表失败',
    };
  }
}

export async function togglePixivSeriesWatch(
  vault: UserSessionVault,
  seriesId: string,
  workType: 'novel' | 'manga',
  action: 'watch' | 'unwatch'
): Promise<{ ok: boolean; isWatched?: boolean; message: string; status?: number }> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) return { ok: false, status: 401, message: auth.message };

  const csrf = await ensurePixivCsrfToken(vault);
  if (!csrf) return { ok: false, status: 401, message: '无法获取安全校验令牌，请重新绑定 PHPSESSID' };

  const origin = getPixivOrigin(vault);
  const endpoint =
    workType === 'manga'
      ? `${origin}/ajax/illust/series/${encodeURIComponent(seriesId)}/${action}`
      : `${origin}/ajax/novel/series/${encodeURIComponent(seriesId)}/${action}`;

  const res = await fetchFromSite(vault, 'pixiv', endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'x-csrf-token': csrf,
      Accept: 'application/json',
      Origin: origin,
      Referer: workType === 'manga' ? `${origin}/artworks` : `${origin}/novel/series/${seriesId}`,
    },
    body: JSON.stringify({}),
  });
  const parsed = mapPixivApiJson(res.text);
  if (res.status >= 200 && res.status < 300 && parsed.ok) {
    const isWatched = action === 'watch';
    return {
      ok: true,
      isWatched,
      message: isWatched ? '已加入追更列表' : '已取消追更该系列',
    };
  }
  return {
    ok: false,
    status: res.status,
    message: parsed.message || '更新追更状态失败',
  };
}

export async function getPixivFollowingUsers(
  vault: UserSessionVault,
  opts: { rest?: 'show' | 'hide' | 'followers'; page?: number }
): Promise<{
  ok: boolean;
  requiresLogin?: boolean;
  users: PixivFollowedUser[];
  total: number;
  page: number;
  hasMore: boolean;
  message?: string;
}> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { ok: false, requiresLogin: true, users: [], total: 0, page: 1, hasMore: false, message: auth.message };
  }

  const page = Math.max(1, opts.page || 1);
  const limit = 24;
  const offset = (page - 1) * limit;
  const rest = opts.rest || 'show';
  const origin = getPixivOrigin(vault);

  const url =
    rest === 'followers'
      ? `${origin}/ajax/user/${encodeURIComponent(auth.uid)}/followers?offset=${offset}&limit=${limit}&lang=zh`
      : `${origin}/ajax/user/${encodeURIComponent(auth.uid)}/following?offset=${offset}&limit=${limit}&rest=${rest}&tag=&acceptingRequests=0&lang=zh`;

  try {
    const res = await fetchFromSite(vault, 'pixiv', url, {
      headers: { Accept: 'application/json' },
    });
    const parsed = mapPixivApiJson<{
      users?: Array<Record<string, unknown>>;
      total?: number;
    }>(res.text);

    if (!parsed.ok || !parsed.body) {
      return {
        ok: false,
        users: [],
        total: 0,
        page,
        hasMore: false,
        message: parsed.message || '获取关注列表失败',
      };
    }

    const users: PixivFollowedUser[] = (parsed.body.users || []).map((u) => {
      const novelPreviews = Array.isArray(u.novels)
        ? (u.novels as Array<Record<string, unknown>>).map((n) => mapPixivNovelItem(n))
        : [];
      const illustPreviews = Array.isArray(u.illusts)
        ? (u.illusts as Array<Record<string, unknown>>).map((il) => mapPixivIllustItem(il))
        : [];
      return {
        userId: String(u.userId || ''),
        userName: String(u.userName || 'Pixiv 用户'),
        avatarUrl: toPixivMediaUrl(typeof u.profileImageUrl === 'string' ? u.profileImageUrl : undefined),
        bio: stripHtmlToText(String(u.userComment || ''), '') || undefined,
        isFollowed: rest === 'followers' ? Boolean(u.following) : true,
        restrict: rest === 'hide' ? 'hide' : 'show',
        recentWorks: [...novelPreviews, ...illustPreviews].slice(0, 4),
      };
    });

    const total = typeof parsed.body.total === 'number' ? parsed.body.total : users.length;
    return {
      ok: true,
      users,
      total,
      page,
      hasMore: offset + users.length < total,
    };
  } catch (err) {
    return {
      ok: false,
      users: [],
      total: 0,
      page,
      hasMore: false,
      message: err instanceof Error ? err.message : '加载关注用户列表失败',
    };
  }
}

export async function togglePixivFollowUser(
  vault: UserSessionVault,
  userId: string,
  action: 'follow' | 'unfollow',
  restrict: 'show' | 'hide' = 'show'
): Promise<{ ok: boolean; isFollowed: boolean; restrict: 'show' | 'hide'; message: string; status?: number }> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { ok: false, isFollowed: false, restrict, status: 401, message: auth.message };
  }
  const csrf = await ensurePixivCsrfToken(vault);
  if (!csrf) {
    return { ok: false, isFollowed: false, restrict, status: 401, message: '无法获取安全校验令牌，请重新绑定 PHPSESSID' };
  }

  const origin = getPixivOrigin(vault);
  const cleanUid = encodeURIComponent(String(userId).trim());

  if (action === 'unfollow') {
    const res = await fetchFromSite(vault, 'pixiv', `${origin}/rpc_group_setting.php`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
        'x-csrf-token': csrf,
        Accept: 'application/json',
        Origin: origin,
        Referer: `${origin}/users/${cleanUid}`,
      },
      body: new URLSearchParams({
        mode: 'del',
        type: 'bookuser',
        id: String(userId).trim(),
      }).toString(),
    });
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, isFollowed: false, restrict: 'show', message: '已取消关注该作者' };
    }
    return { ok: false, isFollowed: true, restrict, status: res.status, message: '取消关注失败，请重试' };
  }

  const res = await fetchFromSite(vault, 'pixiv', `${origin}/bookmark_add.php`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      'x-csrf-token': csrf,
      Accept: 'application/json',
      Origin: origin,
      Referer: `${origin}/users/${cleanUid}`,
    },
    body: new URLSearchParams({
      mode: 'add',
      type: 'user',
      user_id: String(userId).trim(),
      tag: '',
      restrict: restrict === 'hide' ? '1' : '0',
      format: 'json',
    }).toString(),
  });

  if (res.status >= 200 && res.status < 300) {
    return {
      ok: true,
      isFollowed: true,
      restrict,
      message: restrict === 'hide' ? '已悄悄关注（非公开）该作者' : '已公开关注该作者',
    };
  }
  return { ok: false, isFollowed: false, restrict, status: res.status, message: '关注操作失败，请检查登录状态' };
}

export async function searchPixiv(
  vault: UserSessionVault,
  query: string,
  page = 1,
  opts?: { workLang?: 'all' | 'zh-cn'; ageMode?: 'all' | 'safe' | 'r18' }
): Promise<SiteSearchResult> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      source: 'pixiv',
      sourceName: PIXIV_SOURCE_NAME,
      items: [],
      requiresLogin: true,
      challengeRequired: true,
      error: auth.message,
    };
  }

  const origin = getPixivOrigin(vault);
  const workLang = opts?.workLang === 'zh-cn' ? 'zh-cn' : 'all';
  const ageMode = opts?.ageMode === 'r18' || opts?.ageMode === 'safe' ? opts.ageMode : 'all';

  try {
    const trimmed = query.trim();
    const hasOps = /\b(?:OR|AND)\b|\s-\S/i.test(trimmed);
    const variants = hasOps ? [trimmed] : expandZhVariants(trimmed).slice(0, 2);
    const tuples: Array<{ term: string; sMode: 's_tag' | 's_tc' }> = [];
    for (const sMode of ['s_tag', 's_tc'] as const) {
      for (const term of variants) {
        tuples.push({ term, sMode });
      }
    }

    const responses = await Promise.all(
      tuples.map(async ({ term, sMode }) => {
        const params = new URLSearchParams({
          word: term,
          order: 'date_d',
          mode: ageMode,
          p: String(Math.max(1, page)),
          s_mode: sMode,
          lang: 'zh',
        });
        if (workLang === 'zh-cn') {
          params.set('work_lang', 'zh-cn');
        }
        const res = await fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ajax/search/novels/${encodeURIComponent(term)}?${params.toString()}`,
          { headers: { Accept: 'application/json' } }
        ).catch(() => null);
        if (!res) return { ok: false, message: '请求 Pixiv 超时或失败', body: null };
        return mapPixivApiJson<{
          novel?: { data?: Array<Record<string, unknown>>; total?: number };
          tagTranslation?: TagTranslationMap;
        }>(res.text);
      })
    );

    const valid = responses.filter((r) => r.ok && r.body?.novel);
    if (valid.length === 0) {
      const firstMsg = responses.find((r) => r.message)?.message;
      return {
        source: 'pixiv',
        sourceName: PIXIV_SOURCE_NAME,
        items: [],
        error: firstMsg || 'Pixiv 搜索请求失败',
      };
    }

    const merged = new Map<string, UnifiedBook>();
    let nonEmptyBuckets = 0;
    let maxBucketTotal = 0;
    let anyHasMore = false;
    const novelPageSize = 30;

    for (const parsed of valid) {
      const bucket = parsed.body!.novel!;
      const trans = parsed.body!.tagTranslation || {};
      const list = Array.isArray(bucket.data) ? bucket.data : [];
      const bucketTotal = typeof bucket.total === 'number' ? bucket.total : list.length;

      if (bucketTotal > 0 || list.length > 0) {
        nonEmptyBuckets += 1;
        if (bucketTotal > maxBucketTotal) {
          maxBucketTotal = bucketTotal;
        }
        if (typeof bucket.total === 'number' ? page * novelPageSize < bucket.total : list.length >= 24) {
          anyHasMore = true;
        }
      }

      for (const raw of list) {
        const mapped = mapPixivNovelItem(raw, trans);
        if (mapped.id && !merged.has(mapped.id)) {
          merged.set(mapped.id, mapped);
        }
      }
    }

    const items = Array.from(merged.values());
    const total = maxBucketTotal > 0 ? Math.max(items.length, maxBucketTotal) : items.length;

    return {
      source: 'pixiv',
      sourceName: PIXIV_SOURCE_NAME,
      items,
      total,
      totalIsEstimate: nonEmptyBuckets > 1,
      hasMore: anyHasMore,
    };
  } catch (err) {
    return {
      source: 'pixiv',
      sourceName: PIXIV_SOURCE_NAME,
      items: [],
      error: err instanceof Error ? err.message : 'Pixiv 搜索失败',
    };
  }
}

export async function getPixivRankings(
  vault: UserSessionVault,
  tab = 'daily',
  period = 'day',
  page = 1,
  opts?: { ageMode?: 'all' | 'safe' | 'r18'; workLang?: 'all' | 'zh-cn'; workType?: 'novel' | 'illust' }
): Promise<RankingsResponse> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      source: 'pixiv',
      tab,
      period,
      workType: opts?.workType || 'novel',
      page,
      hasMore: false,
      books: [],
      authors: [],
      requiresLogin: true,
      message: auth.message,
    };
  }

  const origin = getPixivOrigin(vault);
  const isR18 = opts?.ageMode === 'r18' || tab.endsWith('_r18');
  const workType: 'novel' | 'illust' = opts?.workType === 'illust' ? 'illust' : 'novel';

  let mode = 'daily';
  if (tab === 'male' || tab === 'male_r18') {
    mode = isR18 ? 'male_r18' : 'male';
  } else if (tab === 'female' || tab === 'female_r18') {
    mode = isR18 ? 'female_r18' : 'female';
  } else if (tab === 'rookie') {
    mode = isR18 ? 'daily_r18' : 'rookie';
  } else if (tab === 'weekly' || period === 'week') {
    mode = isR18 ? 'weekly_r18' : 'weekly';
  } else if (tab === 'monthly' || period === 'month') {
    mode = isR18 ? 'weekly_r18' : 'monthly';
  } else {
    mode = isR18 ? 'daily_r18' : 'daily';
  }

  try {
    if (workType === 'illust') {
      let res = await fetchFromSite(
        vault,
        'pixiv',
        `${origin}/ranking.php?mode=${encodeURIComponent(mode)}&content=illust&p=${page}&format=json&lang=zh`,
        { headers: { Accept: 'application/json' } }
      );
      let json: { contents?: Array<Record<string, unknown>>; next?: number | false; rank_total?: number; error?: string } = {};
      try {
        json = JSON.parse(res.text || '{}');
      } catch {
        json = {};
      }
      if (!Array.isArray(json.contents)) {
        res = await fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ranking.php?mode=${encodeURIComponent(mode)}&p=${page}&format=json&lang=zh`,
          { headers: { Accept: 'application/json' } }
        );
        try {
          json = JSON.parse(res.text || '{}');
        } catch {
          json = {};
        }
      }
      if (!Array.isArray(json.contents)) {
        return {
          source: 'pixiv',
          tab,
          period,
          workType: 'illust',
          appliedPeriod: mode,
          supportedPeriods: ['day', 'week', 'month'],
          page,
          hasMore: false,
          books: [],
          authors: [],
          message: json.error || '加载 Pixiv 插画漫画排行榜失败',
        };
      }
      let books = json.contents.map((raw) =>
        mapPixivIllustItem({
          ...raw,
          id: raw.illust_id ?? raw.id,
          userId: raw.user_id ?? raw.userId,
          userName: raw.user_name ?? raw.userName,
          illustType: raw.illust_type ?? raw.illustType,
          pageCount: raw.illust_page_count ?? raw.pageCount,
          xRestrict:
            raw.illust_content_type && (raw.illust_content_type as Record<string, unknown>).sexual
              ? 1
              : isR18
                ? 1
                : 0,
        })
      );
      if (opts?.ageMode === 'safe') {
        books = books.filter((b) => Number(b.extraMeta?.xRestrict ?? 0) === 0);
      }
      const illustRankTotal = typeof json.rank_total === 'number' ? json.rank_total : undefined;
      const illustTotalPages = illustRankTotal
        ? Math.max(1, Math.ceil(illustRankTotal / 50))
        : !json.next
          ? page
          : undefined;
      return {
        source: 'pixiv',
        tab,
        period,
        workType: 'illust',
        appliedPeriod: mode,
        supportedPeriods: ['day', 'week', 'month'],
        page,
        total: illustRankTotal,
        totalPages: illustTotalPages,
        hasMore: Boolean(json.next),
        books,
        authors: [],
      };
    }

    // Novel ranking: try modern ajax/ranking/novel (uses p= and content=novel), then fallback to novel/ranking.php?format=json
    let rawRankList: Array<Record<string, unknown>> = [];
    let hasNext = false;
    let errMessage = '';

    const ajaxRes = await fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/ranking/novel?mode=${encodeURIComponent(mode)}&content=novel&p=${page}&lang=zh`,
      { headers: { Accept: 'application/json' } }
    );
    const parsedAjax = mapPixivApiJson<
      | Array<Record<string, unknown>>
      | {
          contents?: Array<Record<string, unknown>>;
          display_a?: { rank_a?: Array<Record<string, unknown>> };
          rank_a?: Array<Record<string, unknown>>;
          next_page?: number | false;
        }
    >(ajaxRes.text);

    if (parsedAjax.ok && parsedAjax.body) {
      if (Array.isArray(parsedAjax.body)) {
        rawRankList = parsedAjax.body;
        hasNext = rawRankList.length >= 50;
      } else {
        rawRankList =
          parsedAjax.body.contents ||
          parsedAjax.body.display_a?.rank_a ||
          parsedAjax.body.rank_a ||
          [];
        hasNext =
          parsedAjax.body.next_page !== undefined
            ? Boolean(parsedAjax.body.next_page)
            : rawRankList.length >= 50;
      }
    } else {
      errMessage = parsedAjax.message || '';
    }

    if (rawRankList.length === 0) {
      const phpRes = await fetchFromSite(
        vault,
        'pixiv',
        `${origin}/novel/ranking.php?mode=${encodeURIComponent(mode)}&p=${page}&format=json&lang=zh`,
        { headers: { Accept: 'application/json' } }
      );
      try {
        const phpJson = JSON.parse(phpRes.text || '{}') as {
          contents?: Array<Record<string, unknown>>;
          next?: number | false;
          body?: Array<Record<string, unknown>> | { contents?: Array<Record<string, unknown>> };
          error?: string;
        };
        if (Array.isArray(phpJson.contents)) {
          rawRankList = phpJson.contents;
          hasNext = Boolean(phpJson.next);
        } else if (Array.isArray(phpJson.body)) {
          rawRankList = phpJson.body;
          hasNext = rawRankList.length >= 50;
        } else if (phpJson.body && Array.isArray(phpJson.body.contents)) {
          rawRankList = phpJson.body.contents;
          hasNext = Boolean(phpJson.next);
        } else if (phpJson.error) {
          errMessage = errMessage || phpJson.error;
        }
      } catch {
        // ignore
      }
    }

    if (rawRankList.length === 0) {
      return {
        source: 'pixiv',
        tab,
        period,
        workType: 'novel',
        appliedPeriod: mode,
        supportedPeriods: ['day', 'week', 'month'],
        page,
        hasMore: false,
        books: [],
        authors: [],
        message: errMessage || '加载 Pixiv 排行榜失败',
      };
    }

    let books = rawRankList.map((raw) => mapPixivNovelItem(raw));
    if (opts?.ageMode === 'safe') {
      books = books.filter((b) => Number(b.extraMeta?.xRestrict ?? 0) === 0);
    }
    if (opts?.workLang === 'zh-cn') {
      books = books.filter((b) =>
        isChineseWork(
          typeof b.extraMeta?.language === 'string' ? b.extraMeta.language : undefined,
          b.title,
          b.tags.map((t) => t.name)
        )
      );
    }

    return {
      source: 'pixiv',
      tab,
      period,
      workType: 'novel',
      appliedPeriod: mode,
      supportedPeriods: ['day', 'week', 'month'],
      page,
      totalPages: !hasNext ? page : undefined,
      hasMore: hasNext,
      books,
      authors: [],
    };
  } catch (err) {
    return {
      source: 'pixiv',
      tab,
      period,
      workType,
      page,
      hasMore: false,
      books: [],
      authors: [],
      message: err instanceof Error ? err.message : '加载 Pixiv 排行榜失败',
    };
  }
}

function splitPixivPages(rawContent: string): string[] {
  return String(rawContent || '')
    .split(/\[newpage\]/i)
    .map((segment) => segment.trim())
    .filter((segment, idx, arr) => segment.length > 0 || arr.length === 1);
}

function buildPixivContentBlocks(
  segment: string,
  novelBody: Record<string, unknown>
): { paragraphs: string[]; blocks: NovelContentBlock[] } {
  const illustsMap = (novelBody.illusts || {}) as Record<
    string,
    {
      illust?: { id?: string | number; title?: string; userName?: string };
      images?: { medium?: string; original?: string; small?: string };
    }
  >;
  const uploadedMap = (novelBody.images || {}) as Record<
    string,
    {
      novelImageId?: string;
      urls?: { original?: string; '1200x1200'?: string; '480mw'?: string };
    }
  >;

  const normalized = segment
    .replace(/\[\[rb:([^>\]]+?)\s*>\s*([^\]]+?)\]\]/g, '$1')
    .replace(/\[jump:([^\]]+)\]/gi, '')
    .replace(/\[\[jumpuri:([^>\]]+?)\s*>\s*([^\]]+?)\]\]/g, '$1 ($2)')
    .replace(/(\[chapter:[^\]]+\])/gi, '\n$1\n')
    .replace(/(\[pixivimage:[^\]]+\])/gi, '\n$1\n')
    .replace(/(\[uploadedimage:[^\]]+\])/gi, '\n$1\n');

  const lines = normalized
    .split(/\r?\n+/)
    .map((line) => line.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);

  const paragraphs: string[] = [];
  const blocks: NovelContentBlock[] = [];

  for (const line of lines) {
    const chapMatch = line.match(/^\[chapter:([^\]]+)\]$/i);
    if (chapMatch) {
      const headingText = chapMatch[1].trim();
      paragraphs.push(headingText);
      blocks.push({ type: 'heading', text: headingText });
      continue;
    }

    const pixivImgMatch = line.match(/^\[pixivimage:(\d+(?:-\d+)?)\]$/i);
    if (pixivImgMatch) {
      const token = pixivImgMatch[1];
      const baseIllustId = token.split('-')[0];
      const entry = illustsMap[token] || illustsMap[baseIllustId];
      const rawUrl = entry?.images?.original || entry?.images?.medium || entry?.images?.small;
      const proxied = toPixivMediaUrl(rawUrl);
      if (proxied) {
        const caption = entry?.illust?.title
          ? `${entry.illust.title}${entry.illust.userName ? `（画师：${entry.illust.userName}）` : ''}`
          : `站内引用插画 #${token}`;
        paragraphs.push(`[插图：${caption}]`);
        blocks.push({ type: 'image', url: proxied, caption, illustId: baseIllustId });
      } else {
        paragraphs.push(`[站内引用插画 #${token}]`);
        blocks.push({ type: 'text', text: `[站内引用插画 #${token}（暂不可预览）]` });
      }
      continue;
    }

    const uploadedMatch = line.match(/^\[uploadedimage:(\d+)\]$/i);
    if (uploadedMatch) {
      const imgId = uploadedMatch[1];
      const entry = uploadedMap[imgId];
      const rawUrl = entry?.urls?.['1200x1200'] || entry?.urls?.original || entry?.urls?.['480mw'];
      const proxied = toPixivMediaUrl(rawUrl);
      if (proxied) {
        paragraphs.push(`[作者配图 #${imgId}]`);
        blocks.push({ type: 'image', url: proxied, caption: `作者上传配图 #${imgId}` });
      } else {
        paragraphs.push(`[作者配图 #${imgId}]`);
        blocks.push({ type: 'text', text: `[作者配图 #${imgId}]` });
      }
      continue;
    }

    paragraphs.push(line);
    blocks.push({ type: 'text', text: line });
  }

  return { paragraphs, blocks };
}

function mapPixivComments(
  rawComments: Array<Record<string, unknown>>,
  currentUid?: string
): UnifiedComment[] {
  return rawComments.map((c, idx) => {
    const rawText = String(c.comment || '');
    const stampLink =
      typeof c.stampId === 'number' || typeof c.stampId === 'string'
        ? `[表情贴纸 #${c.stampId}]`
        : '';
    const bodyText = rawText || stampLink;
    const safeHtml = sanitizeHtmlContent(bodyText.replace(/\n/g, '<br />'));
    const commentUid = c.userId ? String(c.userId) : undefined;
    const replyCount =
      typeof c.replyCount === 'number'
        ? c.replyCount
        : c.hasReplies
          ? 1
          : 0;
    return {
      id: String(c.id || idx + 1),
      author: String(c.userName || 'Pixiv 读者'),
      authorId: commentUid,
      avatarUrl: toPixivMediaUrl(typeof c.img === 'string' ? c.img : undefined),
      createdAt: normalizePixivDate(String(c.commentDate || '')) || '',
      floor: idx + 1,
      contentHtml: safeHtml || '<p>（表情或空白回复）</p>',
      replyCount,
      hasReplies: Boolean(c.hasReplies || replyCount > 0),
      editable: Boolean(c.editable || (currentUid && commentUid === currentUid)),
    };
  });
}

export async function getPixivBookDetail(
  vault: UserSessionVault,
  rawBookId: string
): Promise<UnifiedBookDetail> {
  const novelId = decodeURIComponent(String(rawBookId)).split(':')[0].trim();
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      book: {
        id: novelId,
        source: 'pixiv',
        sourceName: PIXIV_SOURCE_NAME,
        workType: 'novel',
        title: '请先登录 Pixiv 账号',
        author: '',
        category: PIXIV_SOURCE_NAME,
        tags: [],
        summary: auth.message,
        sourcePath: `/novel/show.php?id=${novelId}`,
        externalUrl: `${PIXIV_ORIGIN}/novel/show.php?id=${novelId}`,
      },
      chapters: [],
      comments: [],
      requiresLogin: true,
      challengeRequired: true,
      challengeMessage: auth.message,
    };
  }

  const origin = getPixivOrigin(vault);
  const [novelRes, commentsRes] = await Promise.all([
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/novel/${encodeURIComponent(novelId)}?lang=zh`, {
      headers: { Accept: 'application/json' },
    }),
    fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/novels/comments/roots?novel_id=${encodeURIComponent(novelId)}&offset=0&limit=20&lang=zh`,
      { headers: { Accept: 'application/json' } }
    ).catch(() => null),
  ]);

  const parsed = mapPixivApiJson<Record<string, unknown>>(novelRes.text);
  if (!parsed.ok || !parsed.body) {
    throw new Error(parsed.message || '无法读取该 Pixiv 小说详情（可能已被删除或仅限作者本人可见）');
  }

  const b = parsed.body;
  const tagObj = (b.tags as { tags?: Array<{ tag?: string; translation?: Record<string, string> }> } | undefined)?.tags || [];
  const tagNames: string[] = [];
  const transMap: TagTranslationMap = {};
  for (const t of tagObj) {
    if (t?.tag) {
      tagNames.push(t.tag);
      if (t.translation) transMap[t.tag] = t.translation;
    }
  }

  const seriesNav = b.seriesNavData as {
    seriesId?: string | number;
    title?: string;
    isWatched?: boolean;
  } | null;

  const bmData = b.bookmarkData as { id?: string; private?: boolean; tags?: string[] } | null;

  const rawItem: Record<string, unknown> = {
    id: b.id || novelId,
    title: b.title,
    genre: b.genre,
    xRestrict: b.xRestrict,
    aiType: b.aiType,
    isOriginal: b.isOriginal,
    url: b.coverUrl,
    tags: tagNames,
    userId: b.userId,
    userName: b.userName,
    description: b.description,
    textCount: b.characterCount,
    wordCount: b.wordCount,
    bookmarkCount: b.bookmarkCount,
    createDate: b.createDate,
    updateDate: b.uploadDate || b.createDate,
    language: b.language,
    seriesId: seriesNav?.seriesId,
    seriesTitle: seriesNav?.title,
    bookmarkData: bmData || undefined,
  };

  const book = mapPixivNovelItem(rawItem, transMap);
  const chapters: UnifiedChapterSummary[] = [];

  const seriesId = seriesNav?.seriesId ? String(seriesNav.seriesId) : undefined;
  let isWatchedSeries = Boolean(seriesNav?.isWatched);
  if (seriesId) {
    try {
      const [seriesContentRes, seriesInfoRes] = await Promise.all([
        fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ajax/novel/series_content/${encodeURIComponent(seriesId)}?limit=100&last_order=0&order_by=asc&lang=zh`,
          { headers: { Accept: 'application/json' } }
        ),
        fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ajax/novel/series/${encodeURIComponent(seriesId)}?lang=zh`,
          { headers: { Accept: 'application/json' } }
        ).catch(() => null),
      ]);
      const parsedSeries = mapPixivApiJson<{
        seriesContents?: Array<Record<string, unknown>>;
        page?: { seriesContents?: Array<Record<string, unknown>> };
      }>(seriesContentRes.text);
      const contents =
        parsedSeries.body?.seriesContents || parsedSeries.body?.page?.seriesContents || [];
      contents.forEach((ep, idx) => {
        const epId = String(ep.id || '');
        if (!epId) return;
        const epOrder = typeof ep.order === 'number' ? ep.order : idx + 1;
        chapters.push({
          id: epId,
          index: epOrder,
          title: String(ep.title || `第 ${epOrder} 话`),
          wordCount: typeof ep.textLength === 'number' ? ep.textLength : undefined,
          publishedAt: normalizePixivDate(
            (ep.updateTimestamp ?? ep.reuploadTimestamp ?? ep.firstPublishDate ?? ep.createDate) as
              | string
              | number
              | undefined
          ),
          sourcePath: `/novel/show.php?id=${epId}`,
        });
      });

      if (seriesInfoRes && seriesInfoRes.status === 200) {
        const si = mapPixivApiJson<{ isWatched?: boolean; watchListExist?: boolean }>(seriesInfoRes.text);
        if (si.ok && si.body) {
          isWatchedSeries = Boolean(si.body.isWatched ?? si.body.watchListExist ?? isWatchedSeries);
        }
      }
    } catch {
      // fallback to single/paginated chapters below
    }
  }

  if (chapters.length === 0) {
    const pages = splitPixivPages(String(b.content || ''));
    if (pages.length > 1) {
      pages.forEach((seg, idx) => {
        const firstLine = seg.match(/\[chapter:([^\]]+)\]/i)?.[1]?.trim();
        chapters.push({
          id: `${novelId}:p${idx + 1}`,
          index: idx + 1,
          title: firstLine ? `${firstLine}（第 ${idx + 1} 页）` : `第 ${idx + 1} 页`,
          wordCount: seg.replace(/\s+/g, '').length,
          publishedAt: book.updatedAt,
          sourcePath: `/novel/show.php?id=${novelId}#page=${idx + 1}`,
        });
      });
    } else {
      chapters.push({
        id: novelId,
        index: 1,
        title: String(b.title || '正文全篇'),
        wordCount: book.wordCount,
        publishedAt: book.updatedAt,
        sourcePath: `/novel/show.php?id=${novelId}`,
      });
    }
  }

  book.chapterCount = chapters.length;

  let comments: UnifiedComment[] = [];
  let commentsHasMore = false;
  if (commentsRes && commentsRes.status === 200) {
    const parsedComments = mapPixivApiJson<{
      comments?: Array<Record<string, unknown>>;
      hasNext?: boolean;
    }>(commentsRes.text);
    if (parsedComments.ok && parsedComments.body?.comments) {
      comments = mapPixivComments(parsedComments.body.comments, auth.uid);
      commentsHasMore = Boolean(parsedComments.body.hasNext);
    }
  }

  let userFollowFlag = Boolean((b as { isFollowed?: boolean }).isFollowed);
  if (book.authorId && !userFollowFlag) {
    const uRes = await fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/user/${encodeURIComponent(book.authorId)}?lang=zh`,
      { timeoutMs: 5000, headers: { Accept: 'application/json' } }
    ).catch(() => null);
    if (uRes && uRes.status === 200) {
      const up = mapPixivApiJson<{ isFollowed?: boolean }>(uRes.text);
      if (up.ok && up.body) {
        userFollowFlag = Boolean(up.body.isFollowed);
      }
    }
  }

  return {
    book,
    chapters,
    comments,
    commentsTotal: typeof b.commentCount === 'number' ? b.commentCount : comments.length,
    commentsHasMore,
    canComment: true,
    inCloudBookshelf: Boolean(bmData),
    bookmarkRestrict: bmData ? (bmData.private ? 'hide' : 'show') : undefined,
    bookmarkTags: Array.isArray(bmData?.tags) ? bmData.tags : undefined,
    isLiked: Boolean(b.likeData),
    isFollowedAuthor: userFollowFlag,
    seriesId,
    seriesTitle: seriesNav?.title || undefined,
    isWatchedSeries,
    xRestrict: Number(b.xRestrict ?? 0),
    aiType: Number(b.aiType ?? 0),
    isOriginal: book.isOriginal,
  };
}

export async function getPixivIllustDetail(
  vault: UserSessionVault,
  rawIllustId: string
): Promise<PixivIllustDetail> {
  const illustId = decodeURIComponent(String(rawIllustId)).trim();
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      id: illustId,
      title: '请先登录 Pixiv 账号',
      illustType: 0,
      author: '',
      authorId: '',
      descriptionHtml: '',
      tags: [],
      pageCount: 0,
      pages: [],
      bookmarkCount: 0,
      likeCount: 0,
      viewCount: 0,
      commentCount: 0,
      xRestrict: 0,
      inCloudBookshelf: false,
      isLiked: false,
      externalUrl: `${PIXIV_ORIGIN}/artworks/${illustId}`,
      comments: [],
      commentsHasMore: false,
      requiresLogin: true,
      challengeMessage: auth.message,
    };
  }

  const origin = getPixivOrigin(vault);
  const [detailRes, pagesRes, commentsRes] = await Promise.all([
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/illust/${encodeURIComponent(illustId)}?lang=zh`, {
      headers: { Accept: 'application/json' },
    }),
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/illust/${encodeURIComponent(illustId)}/pages?lang=zh`, {
      headers: { Accept: 'application/json' },
    }),
    fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/illusts/comments/roots?illust_id=${encodeURIComponent(illustId)}&offset=0&limit=20&lang=zh`,
      { headers: { Accept: 'application/json' } }
    ).catch(() => null),
  ]);

  const parsed = mapPixivApiJson<Record<string, unknown>>(detailRes.text);
  if (!parsed.ok || !parsed.body) {
    throw new Error(parsed.message || '无法读取该 Pixiv 插画/漫画详情');
  }

  const b = parsed.body;
  const pagesParsed = mapPixivApiJson<Array<Record<string, unknown>>>(pagesRes.text);
  const rawPages = Array.isArray(pagesParsed.body) ? pagesParsed.body : [];

  const pages: PixivIllustPage[] = rawPages
    .map((p, idx) => {
      const urls = (p.urls || {}) as Record<string, string>;
      const regularUrl = toPixivMediaUrl(urls.regular || urls.small || urls.original) || '';
      const originalUrl = toPixivMediaUrl(urls.original || urls.regular) || regularUrl;
      const thumbUrl = toPixivMediaUrl(urls.thumb_mini || urls.small || urls.regular);
      return {
        page: idx + 1,
        thumbUrl,
        regularUrl,
        originalUrl,
        width: typeof p.width === 'number' ? p.width : undefined,
        height: typeof p.height === 'number' ? p.height : undefined,
      };
    })
    .filter((p) => Boolean(p.regularUrl));

  if (pages.length === 0) {
    const urls = (b.urls || {}) as Record<string, string>;
    const reg = toPixivMediaUrl(urls.regular || urls.small || urls.original);
    if (reg) {
      pages.push({
        page: 1,
        thumbUrl: toPixivMediaUrl(urls.thumb || urls.mini),
        regularUrl: reg,
        originalUrl: toPixivMediaUrl(urls.original) || reg,
        width: typeof b.width === 'number' ? b.width : undefined,
        height: typeof b.height === 'number' ? b.height : undefined,
      });
    }
  }

  const tagList = (b.tags as { tags?: Array<{ tag?: string; translation?: Record<string, string> }> } | undefined)?.tags || [];
  const tags: BookTag[] = tagList
    .filter((t) => Boolean(t?.tag))
    .map((t) => {
      const name = t.tag!;
      const zh = t.translation?.zh || t.translation?.zh_tw;
      return {
        id: name,
        name: zh && zh !== name ? `${name} (${zh})` : name,
      };
    });

  const bmData = b.bookmarkData as { id?: string; private?: boolean; tags?: string[] } | null;
  const seriesNav = b.seriesNavData as { seriesId?: string | number; title?: string } | null;

  // Check author follow status via user endpoint lightweight cache or userIllusts
  const authorId = b.userId ? String(b.userId) : '';
  let isFollowedAuthor = false;
  if (authorId) {
    const uRes = await fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/${encodeURIComponent(authorId)}?lang=zh`, {
      timeoutMs: 6000,
      headers: { Accept: 'application/json' },
    }).catch(() => null);
    if (uRes && uRes.status === 200) {
      const up = mapPixivApiJson<{ isFollowed?: boolean }>(uRes.text);
      if (up.ok && up.body) {
        isFollowedAuthor = Boolean(up.body.isFollowed);
      }
    }
  }

  let comments: UnifiedComment[] = [];
  let commentsHasMore = false;
  if (commentsRes && commentsRes.status === 200) {
    const pc = mapPixivApiJson<{ comments?: Array<Record<string, unknown>>; hasNext?: boolean }>(commentsRes.text);
    if (pc.ok && pc.body?.comments) {
      comments = mapPixivComments(pc.body.comments, auth.uid);
      commentsHasMore = Boolean(pc.body.hasNext);
    }
  }

  const illustTypeRaw = Number(b.illustType ?? 0);
  const illustType: 0 | 1 | 2 = illustTypeRaw === 1 ? 1 : illustTypeRaw === 2 ? 2 : 0;

  return {
    id: String(b.id || illustId),
    title: String(b.illustTitle || b.title || `Pixiv #${illustId}`),
    illustType,
    author: String(b.userName || 'Pixiv 画师'),
    authorId,
    isFollowedAuthor,
    descriptionHtml: sanitizeHtmlContent(String(b.description || b.illustComment || '')),
    tags,
    pageCount: Number(b.pageCount || pages.length || 1),
    pages,
    bookmarkCount: Number(b.bookmarkCount || 0),
    likeCount: Number(b.likeCount || 0),
    viewCount: Number(b.viewCount || 0),
    commentCount: Number(b.commentCount || comments.length),
    xRestrict: Number(b.xRestrict || 0),
    aiType: Number(b.aiType || 0),
    isOriginal: Boolean(b.isOriginal) || tags.some((t) => t.id === 'オリジナル'),
    createdAt: normalizePixivDate(String(b.createDate || '')),
    inCloudBookshelf: Boolean(bmData),
    bookmarkId: bmData?.id ? String(bmData.id) : undefined,
    bookmarkRestrict: bmData ? (bmData.private ? 'hide' : 'show') : undefined,
    bookmarkTags: Array.isArray(bmData?.tags) ? bmData.tags : undefined,
    isLiked: Boolean(b.likeData),
    seriesId: seriesNav?.seriesId ? String(seriesNav.seriesId) : undefined,
    seriesTitle: seriesNav?.title ? String(seriesNav.title) : undefined,
    externalUrl: `${PIXIV_ORIGIN}/artworks/${illustId}`,
    comments,
    commentsTotal: Number(b.commentCount ?? comments.length),
    commentsHasMore,
  };
}

export async function getPixivSeriesDetail(
  vault: UserSessionVault,
  workType: 'novel' | 'manga',
  rawSeriesId: string,
  page = 1
): Promise<PixivSeriesDetail> {
  const seriesId = decodeURIComponent(String(rawSeriesId)).trim();
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      id: seriesId,
      workType,
      title: '请先登录 Pixiv 账号',
      caption: '',
      author: '',
      authorId: '',
      totalCount: 0,
      tags: [],
      isWatched: false,
      works: [],
      chapters: [],
      externalUrl: `${PIXIV_ORIGIN}/novel/series/${seriesId}`,
      requiresLogin: true,
      message: auth.message,
    };
  }

  const origin = getPixivOrigin(vault);

  if (workType === 'manga') {
    type MangaSeriesPayload = {
      illustSeries?: Array<Record<string, unknown>>;
      series?: Record<string, unknown>;
      seriesContents?: Array<Record<string, unknown>>;
      page?: {
        series?: Array<{ workId?: string | number; id?: string | number; order?: number }>;
        seriesContents?: Array<Record<string, unknown>>;
        total?: number;
        isLastPage?: boolean;
      };
      thumbnails?: { illust?: Record<string, Record<string, unknown>> };
      tagTranslation?: TagTranslationMap;
      users?: Array<Record<string, unknown>>;
    };

    let res = await fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/series/${encodeURIComponent(seriesId)}?p=${page}&lang=zh`,
      { headers: { Accept: 'application/json' } }
    );
    let parsed = mapPixivApiJson<MangaSeriesPayload>(res.text);

    if (res.status >= 400 || !parsed.ok || !parsed.body) {
      res = await fetchFromSite(
        vault,
        'pixiv',
        `${origin}/ajax/illust/series/${encodeURIComponent(seriesId)}?p=${page}&lang=zh`,
        { headers: { Accept: 'application/json' } }
      );
      parsed = mapPixivApiJson<MangaSeriesPayload>(res.text);
    }

    if (!parsed.ok || !parsed.body) {
      throw new Error(parsed.message || '无法加载该漫画系列详情');
    }

    const meta =
      (parsed.body.illustSeries || []).find((s) => String(s.id) === seriesId) ||
      parsed.body.illustSeries?.[0] ||
      parsed.body.series ||
      (parsed.body as unknown as Record<string, unknown>) ||
      {};
    const thumbMap = parsed.body.thumbnails?.illust || {};
    const trans = parsed.body.tagTranslation || {};
    const orderList = parsed.body.page?.series || [];
    let works = orderList
      .map((entry) => thumbMap[String(entry.workId ?? entry.id ?? '')])
      .filter((x): x is Record<string, unknown> => Boolean(x))
      .map((raw) => mapPixivIllustItem(raw, trans));

    if (works.length === 0) {
      const altContents = parsed.body.seriesContents || parsed.body.page?.seriesContents || [];
      if (altContents.length > 0) {
        works = altContents.map((raw) => mapPixivIllustItem(raw, trans));
      } else if (Object.keys(thumbMap).length > 0) {
        works = Object.values(thumbMap).map((raw) => mapPixivIllustItem(raw, trans));
      }
    }

    const uid = meta.userId ? String(meta.userId) : works[0]?.authorId || '';
    const userObj = (parsed.body.users || []).find((u) => String(u.userId) === uid);

    return {
      id: seriesId,
      workType: 'manga',
      title: String(meta.title || `漫画系列 #${seriesId}`),
      caption: stripHtmlToText(String(meta.description || meta.caption || ''), '暂无系列简介'),
      coverUrl: toPixivMediaUrl(typeof meta.url === 'string' ? meta.url : undefined) || works[0]?.coverUrl,
      author: String(userObj?.name || meta.userName || works[0]?.author || 'Pixiv 画师'),
      authorId: uid,
      authorAvatar: toPixivMediaUrl(
        typeof userObj?.imageBig === 'string'
          ? userObj.imageBig
          : typeof userObj?.image === 'string'
            ? userObj.image
            : undefined
      ),
      totalCount: Number(meta.total || parsed.body.page?.total || works.length),
      tags: Array.isArray(meta.tags)
        ? (meta.tags as unknown[]).map(extractPixivTagName).filter(Boolean).map((t) => ({ id: t, name: t }))
        : [],
      isWatched: Boolean(meta.isWatched ?? meta.watchListExist),
      updatedAt: normalizePixivDate((meta.updateDate ?? meta.publishedUpdateDate) as string | number | undefined),
      works,
      chapters: [],
      externalUrl: `${PIXIV_ORIGIN}/user/${uid || 0}/series/${seriesId}`,
      hasMore: parsed.body.page?.isLastPage !== undefined ? !parsed.body.page.isLastPage : works.length >= 12,
    };
  }

  // Novel Series
  const lastOrder = Math.max(0, (page - 1) * 50);
  const [infoRes, contentRes] = await Promise.all([
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/novel/series/${encodeURIComponent(seriesId)}?lang=zh`, {
      headers: { Accept: 'application/json' },
    }),
    fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/novel/series_content/${encodeURIComponent(seriesId)}?limit=50&last_order=${lastOrder}&order_by=asc&lang=zh`,
      { headers: { Accept: 'application/json' } }
    ),
  ]);

  const infoParsed = mapPixivApiJson<Record<string, unknown>>(infoRes.text);
  const contentParsed = mapPixivApiJson<{
    seriesContents?: Array<Record<string, unknown>>;
    isLast?: boolean;
    total?: number;
    page?: { seriesContents?: Array<Record<string, unknown>>; isLast?: boolean };
    thumbnails?: { novel?: Record<string, Record<string, unknown>> };
    tagTranslation?: TagTranslationMap;
  }>(contentRes.text);

  if (!infoParsed.ok || !infoParsed.body) {
    throw new Error(infoParsed.message || '无法加载该小说系列详情');
  }

  const s = infoParsed.body;
  const thumbNovelValues = Object.values(contentParsed.body?.thumbnails?.novel || {});
  const contents =
    contentParsed.body?.seriesContents ||
    contentParsed.body?.page?.seriesContents ||
    thumbNovelValues;
  const trans = contentParsed.body?.tagTranslation || {};
  const coverObj = s.cover as { urls?: Record<string, string> } | undefined;
  const coverRaw = coverObj?.urls?.original || coverObj?.urls?.['480mw'] || coverObj?.urls?.['240mw'];

  const works: UnifiedBook[] = [];
  const chapters: UnifiedChapterSummary[] = [];

  contents.forEach((ep, idx) => {
    const epId = String(ep.id || '');
    if (!epId) return;
    const epOrder = typeof ep.order === 'number' ? ep.order : lastOrder + idx + 1;
    const epCoverUrls = (ep.cover as { urls?: Record<string, string> } | undefined)?.urls;
    const epCover =
      (typeof ep.url === 'string' && ep.url) ||
      epCoverUrls?.['240mw'] ||
      epCoverUrls?.['480mw'] ||
      epCoverUrls?.original ||
      coverRaw;
    const epDate = normalizePixivDate(
      (ep.updateTimestamp ?? ep.reuploadTimestamp ?? ep.firstPublishDate ?? ep.createDate) as
        | string
        | number
        | undefined
    );

    const mapped = mapPixivNovelItem(
      {
        id: epId,
        title: ep.title,
        userId: ep.userId || s.userId,
        userName: ep.userName || s.userName,
        description: ep.comment || ep.description || '',
        tags: ep.tags || [],
        textCount: ep.textLength,
        bookmarkCount: ep.bookmarkCount,
        xRestrict: ep.xRestrict,
        url: epCover,
        language: ep.language,
        updateDate: ep.updateTimestamp ?? ep.firstPublishDate,
        seriesId,
        seriesTitle: s.title,
      },
      trans
    );
    works.push(mapped);
    chapters.push({
      id: epId,
      index: epOrder,
      title: String(ep.title || `第 ${epOrder} 话`),
      wordCount: typeof ep.textLength === 'number' ? ep.textLength : undefined,
      publishedAt: epDate,
      sourcePath: `/novel/show.php?id=${epId}`,
    });
  });

  const isLastFlag = contentParsed.body?.isLast ?? contentParsed.body?.page?.isLast;

  return {
    id: seriesId,
    workType: 'novel',
    title: String(s.title || `小说系列 #${seriesId}`),
    caption: stripHtmlToText(String(s.caption || ''), '暂无系列简介'),
    coverUrl: toPixivMediaUrl(coverRaw),
    author: String(s.userName || 'Pixiv 作者'),
    authorId: s.userId ? String(s.userId) : '',
    authorAvatar: toPixivMediaUrl(typeof s.profileImageUrl === 'string' ? s.profileImageUrl : undefined),
    totalCount: Number(s.publishedContentCount || s.total || contentParsed.body?.total || chapters.length),
    totalWords: typeof s.publishedTotalCharacterCount === 'number' ? s.publishedTotalCharacterCount : undefined,
    readingTimeMinutes:
      typeof s.publishedReadingTime === 'number'
        ? Math.max(1, Math.round(s.publishedReadingTime / 60))
        : undefined,
    tags: Array.isArray(s.tags)
      ? (s.tags as unknown[]).map(extractPixivTagName).filter(Boolean).map((t) => ({ id: t, name: t }))
      : [],
    xRestrict: Number(s.xRestrict || 0),
    isWatched: Boolean(s.isWatched ?? s.watchListExist),
    isFinished: Boolean(s.isConcluded),
    updatedAt: normalizePixivDate((s.updateDate ?? s.publishedUpdateDate) as string | number | undefined),
    works,
    chapters,
    externalUrl: `${PIXIV_ORIGIN}/novel/series/${seriesId}`,
    hasMore: typeof isLastFlag === 'boolean' ? !isLastFlag : contents.length >= 50,
  };
}

export async function getPixivComments(
  vault: UserSessionVault,
  rawBookId: string,
  page = 1,
  workType: 'novel' | 'illust' = 'novel'
): Promise<{ comments: UnifiedComment[]; total: number; page: number; hasMore: boolean }> {
  const workId = decodeURIComponent(String(rawBookId)).split(':')[0].trim();
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { comments: [], total: 0, page, hasMore: false };
  }
  const limit = 20;
  const offset = Math.max(0, (page - 1) * limit);
  const origin = getPixivOrigin(vault);
  const url =
    workType === 'illust'
      ? `${origin}/ajax/illusts/comments/roots?illust_id=${encodeURIComponent(workId)}&offset=${offset}&limit=${limit}&lang=zh`
      : `${origin}/ajax/novels/comments/roots?novel_id=${encodeURIComponent(workId)}&offset=${offset}&limit=${limit}&lang=zh`;

  const res = await fetchFromSite(vault, 'pixiv', url, {
    headers: { Accept: 'application/json' },
  });
  const parsed = mapPixivApiJson<{
    comments?: Array<Record<string, unknown>>;
    hasNext?: boolean;
  }>(res.text);
  const comments = parsed.ok && parsed.body?.comments ? mapPixivComments(parsed.body.comments, auth.uid) : [];
  return {
    comments,
    total: offset + comments.length,
    page,
    hasMore: Boolean(parsed.body?.hasNext),
  };
}

export async function getPixivCommentReplies(
  vault: UserSessionVault,
  commentId: string,
  page = 1,
  workType: 'novel' | 'illust' = 'novel'
): Promise<{ replies: UnifiedComment[]; page: number; hasMore: boolean }> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) return { replies: [], page, hasMore: false };

  const origin = getPixivOrigin(vault);
  const url =
    workType === 'illust'
      ? `${origin}/ajax/illusts/comments/replies?comment_id=${encodeURIComponent(commentId)}&page=${page}&lang=zh`
      : `${origin}/ajax/novels/comments/replies?comment_id=${encodeURIComponent(commentId)}&page=${page}&lang=zh`;

  const res = await fetchFromSite(vault, 'pixiv', url, {
    headers: { Accept: 'application/json' },
  });
  const parsed = mapPixivApiJson<{
    comments?: Array<Record<string, unknown>>;
    hasNext?: boolean;
  }>(res.text);
  const replies = parsed.ok && parsed.body?.comments
    ? mapPixivComments(parsed.body.comments, auth.uid).map((r) => ({ ...r, parentId: commentId }))
    : [];
  return {
    replies,
    page,
    hasMore: Boolean(parsed.body?.hasNext),
  };
}

export async function getPixivChapter(
  vault: UserSessionVault,
  rawBookId: string,
  rawChapterId: string
): Promise<UnifiedChapterContent> {
  const decodedChapter = decodeURIComponent(String(rawChapterId || rawBookId)).trim();
  const pageMatch = decodedChapter.match(/^(\d+):p(\d+)$/);
  const novelId = pageMatch ? pageMatch[1] : decodedChapter.split(':')[0];
  const pageIndex = pageMatch ? Math.max(1, parseInt(pageMatch[2], 10)) : 1;

  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      source: 'pixiv',
      bookId: rawBookId,
      bookTitle: PIXIV_SOURCE_NAME,
      chapterId: decodedChapter,
      title: '请先登录 Pixiv 账号',
      author: '',
      paragraphs: [],
      comments: [],
      sourcePath: `/novel/show.php?id=${novelId}`,
      canRead: false,
      requiresLogin: true,
      challengeRequired: true,
      lockReason: auth.message,
    };
  }

  const origin = getPixivOrigin(vault);
  const [novelRes, commentsRes] = await Promise.all([
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/novel/${encodeURIComponent(novelId)}?lang=zh`, {
      headers: { Accept: 'application/json' },
    }),
    fetchFromSite(
      vault,
      'pixiv',
      `${origin}/ajax/novels/comments/roots?novel_id=${encodeURIComponent(novelId)}&offset=0&limit=20&lang=zh`,
      { headers: { Accept: 'application/json' } }
    ).catch(() => null),
  ]);

  const parsed = mapPixivApiJson<Record<string, unknown>>(novelRes.text);
  if (!parsed.ok || !parsed.body) {
    throw new Error(parsed.message || '无法加载该章节内容');
  }

  const b = parsed.body;
  const pages = splitPixivPages(String(b.content || ''));
  const clampedPage = Math.min(Math.max(1, pageIndex), Math.max(1, pages.length));
  const currentSegment = pages[clampedPage - 1] || '';
  const { paragraphs, blocks } = buildPixivContentBlocks(currentSegment, b);

  const seriesNav = b.seriesNavData as {
    seriesId?: string | number;
    title?: string;
    isWatched?: boolean;
    prev?: { id?: string | number; title?: string } | null;
    next?: { id?: string | number; title?: string } | null;
  } | null;

  let prevChapterId: string | null = null;
  if (clampedPage > 1) {
    prevChapterId = `${novelId}:p${clampedPage - 1}`;
  } else if (seriesNav?.prev?.id) {
    prevChapterId = String(seriesNav.prev.id);
  }

  let nextChapterId: string | null = null;
  if (clampedPage < pages.length) {
    nextChapterId = `${novelId}:p${clampedPage + 1}`;
  } else if (seriesNav?.next?.id) {
    nextChapterId = String(seriesNav.next.id);
  }

  let comments: UnifiedComment[] = [];
  let commentsHasMore = false;
  if (commentsRes && commentsRes.status === 200) {
    const parsedC = mapPixivApiJson<{
      comments?: Array<Record<string, unknown>>;
      hasNext?: boolean;
    }>(commentsRes.text);
    if (parsedC.ok && parsedC.body?.comments) {
      comments = mapPixivComments(parsedC.body.comments, auth.uid);
      commentsHasMore = Boolean(parsedC.body.hasNext);
    }
  }

  const chapterHeading =
    pages.length > 1 ? `${String(b.title || '正文')}（${clampedPage}/${pages.length}）` : String(b.title || '正文');

  const bmData = b.bookmarkData as { private?: boolean; tags?: string[] } | null;

  return {
    source: 'pixiv',
    bookId: String(rawBookId || novelId),
    bookTitle: seriesNav?.title || String(b.title || PIXIV_SOURCE_NAME),
    chapterId: pages.length > 1 ? `${novelId}:p${clampedPage}` : novelId,
    title: chapterHeading,
    author: String(b.userName || 'Pixiv 作者'),
    authorId: b.userId ? String(b.userId) : undefined,
    publishedAt: normalizePixivDate(String(b.uploadDate || b.createDate || '')),
    wordCount: currentSegment.replace(/\s+/g, '').length,
    paragraphs: paragraphs.length > 0 ? paragraphs : ['（本章节暂无可显示正文）'],
    contentBlocks: blocks.length > 0 ? blocks : [{ type: 'text', text: '（本章节暂无可显示正文）' }],
    authorNotes: clampedPage === 1 ? stripHtmlToText(String(b.description || ''), '') || undefined : undefined,
    prevChapterId,
    nextChapterId,
    comments,
    commentsTotal: typeof b.commentCount === 'number' ? b.commentCount : comments.length,
    commentsHasMore,
    sourcePath: `/novel/show.php?id=${novelId}`,
    canRead: true,
    isLiked: Boolean(b.likeData),
    inCloudBookshelf: Boolean(bmData),
    bookmarkRestrict: bmData ? (bmData.private ? 'hide' : 'show') : undefined,
    bookmarkTags: Array.isArray(bmData?.tags) ? bmData.tags : undefined,
    seriesId: seriesNav?.seriesId ? String(seriesNav.seriesId) : undefined,
    seriesTitle: seriesNav?.title || undefined,
    isWatchedSeries: Boolean(seriesNav?.isWatched),
  };
}

export async function getPixivAuthorProfile(
  vault: UserSessionVault,
  authorId: string
): Promise<AuthorProfileResponse> {
  const cleanId = decodeURIComponent(String(authorId)).trim();
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      source: 'pixiv',
      id: cleanId,
      name: 'Pixiv 作者',
      works: [],
      requiresLogin: true,
      message: auth.message,
    };
  }

  const origin = getPixivOrigin(vault);
  const [userRes, profileAllRes] = await Promise.all([
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/${encodeURIComponent(cleanId)}?full=1&lang=zh`, {
      headers: { Accept: 'application/json' },
    }),
    fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/${encodeURIComponent(cleanId)}/profile/all?lang=zh`, {
      headers: { Accept: 'application/json' },
    }),
  ]);

  const userParsed = mapPixivApiJson<Record<string, unknown>>(userRes.text);
  const allParsed = mapPixivApiJson<{
    novels?: Record<string, unknown>;
    illusts?: Record<string, unknown>;
    manga?: Record<string, unknown>;
    novelSeries?: Array<Record<string, unknown>>;
    mangaSeries?: Array<Record<string, unknown>>;
  }>(profileAllRes.text);

  if (!userParsed.ok || !userParsed.body) {
    throw new Error(userParsed.message || '无法加载该 Pixiv 作者主页');
  }

  const u = userParsed.body;
  const novelIds = Object.keys(allParsed.body?.novels || {})
    .sort((a, b) => Number(b) - Number(a))
    .slice(0, 24);
  const illustIds = Object.keys({
    ...(allParsed.body?.illusts || {}),
    ...(allParsed.body?.manga || {}),
  })
    .sort((a, b) => Number(b) - Number(a))
    .slice(0, 24);

  const [novelsRes, illustsRes] = await Promise.all([
    novelIds.length > 0
      ? fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ajax/user/${encodeURIComponent(cleanId)}/profile/novels?${novelIds.map((id) => `ids[]=${encodeURIComponent(id)}`).join('&')}&lang=zh`,
          { headers: { Accept: 'application/json' } }
        ).catch(() => null)
      : Promise.resolve(null),
    illustIds.length > 0
      ? fetchFromSite(
          vault,
          'pixiv',
          `${origin}/ajax/user/${encodeURIComponent(cleanId)}/profile/illusts?${illustIds.map((id) => `ids[]=${encodeURIComponent(id)}`).join('&')}&work_category=illustManga&is_first_page=1&lang=zh`,
          { headers: { Accept: 'application/json' } }
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  let works: UnifiedBook[] = [];
  if (novelsRes && novelsRes.status === 200) {
    const np = mapPixivApiJson<{ works?: Record<string, Record<string, unknown>> } | Record<string, Record<string, unknown>>>(novelsRes.text);
    const mapObj = (np.body && 'works' in np.body && np.body.works
      ? np.body.works
      : np.body) as Record<string, Record<string, unknown>> | null;
    if (np.ok && mapObj) {
      works = novelIds
        .map((id) => mapObj[id])
        .filter((item): item is Record<string, unknown> => Boolean(item && item.id))
        .map((item) => mapPixivNovelItem(item));
    }
  }

  let illusts: UnifiedBook[] = [];
  if (illustsRes && illustsRes.status === 200) {
    const ip = mapPixivApiJson<{ works?: Record<string, Record<string, unknown>> } | Record<string, Record<string, unknown>>>(illustsRes.text);
    const mapObj = (ip.body && 'works' in ip.body && ip.body.works
      ? ip.body.works
      : ip.body) as Record<string, Record<string, unknown>> | null;
    if (ip.ok && mapObj) {
      illusts = illustIds
        .map((id) => mapObj[id])
        .filter((item): item is Record<string, unknown> => Boolean(item && item.id))
        .map((item) => mapPixivIllustItem(item));
    }
  }

  const series: AuthorSeriesSummary[] = [];
  for (const s of allParsed.body?.novelSeries || []) {
    if (!s?.id) continue;
    const coverObj = s.cover as { urls?: Record<string, string> } | undefined;
    series.push({
      id: String(s.id),
      workType: 'novel',
      title: String(s.title || ''),
      caption: stripHtmlToText(String(s.caption || ''), '') || undefined,
      count: typeof s.publishedContentCount === 'number' ? s.publishedContentCount : undefined,
      coverUrl: toPixivMediaUrl(coverObj?.urls?.['240mw'] || coverObj?.urls?.original),
    });
  }
  for (const s of allParsed.body?.mangaSeries || []) {
    if (!s?.id) continue;
    series.push({
      id: String(s.id),
      workType: 'manga',
      title: String(s.title || ''),
      caption: stripHtmlToText(String(s.description || ''), '') || undefined,
      count: typeof s.total === 'number' ? s.total : undefined,
      coverUrl: toPixivMediaUrl(typeof s.url === 'string' ? s.url : undefined),
    });
  }

  const bioHtml = sanitizeHtmlContent(String(u.commentHtml || u.comment || ''));
  return {
    source: 'pixiv',
    id: cleanId,
    name: String(u.name || `作者 #${cleanId}`),
    avatarUrl: toPixivMediaUrl(typeof u.imageBig === 'string' ? u.imageBig : typeof u.image === 'string' ? u.image : undefined),
    bio: stripHtmlToText(bioHtml, '') || undefined,
    badges: u.isFollowed ? ['已关注作者'] : undefined,
    isFollowed: Boolean(u.isFollowed),
    followRestrict: u.isFollowingPrivate ? 'hide' : 'show',
    works,
    illusts,
    series,
  };
}

export async function getPixivBookmarks(
  vault: UserSessionVault,
  opts: { type?: 'novel' | 'illust'; rest?: 'show' | 'hide'; tag?: string; page?: number }
): Promise<{
  ok: boolean;
  requiresLogin?: boolean;
  works: UnifiedBook[];
  total: number;
  page: number;
  hasMore: boolean;
  bookmarkTags: PixivBookmarkTagItem[];
  message?: string;
}> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return {
      ok: false,
      requiresLogin: true,
      works: [],
      total: 0,
      page: 1,
      hasMore: false,
      bookmarkTags: [],
      message: auth.message,
    };
  }

  const type = opts.type === 'illust' ? 'illust' : 'novel';
  const rest: 'show' | 'hide' = opts.rest === 'hide' ? 'hide' : 'show';
  const page = Math.max(1, opts.page || 1);
  const limit = 36;
  const offset = (page - 1) * limit;
  const tagParam = opts.tag || '';
  const origin = getPixivOrigin(vault);
  const endpointKind = type === 'illust' ? 'illusts' : 'novels';

  try {
    const [worksRes, tagsRes] = await Promise.all([
      fetchFromSite(
        vault,
        'pixiv',
        `${origin}/ajax/user/${encodeURIComponent(auth.uid)}/${endpointKind}/bookmarks?tag=${encodeURIComponent(tagParam)}&offset=${offset}&limit=${limit}&rest=${rest}&lang=zh`,
        { headers: { Accept: 'application/json' } }
      ),
      fetchFromSite(
        vault,
        'pixiv',
        `${origin}/ajax/user/${encodeURIComponent(auth.uid)}/${endpointKind}/bookmark/tags?lang=zh`,
        { headers: { Accept: 'application/json' } }
      ).catch(() => null),
    ]);

    const parsed = mapPixivApiJson<{ works?: Array<Record<string, unknown>>; total?: number }>(worksRes.text);
    const rawWorks = parsed.ok && parsed.body?.works ? parsed.body.works : [];
    const works = rawWorks
      .filter((w) => w && w.isBookmarkable !== false)
      .map((w) => {
        const mapped = type === 'illust' ? mapPixivIllustItem(w) : mapPixivNovelItem(w);
        return { ...mapped, bookmarkRestrict: rest };
      });

    const bookmarkTags: PixivBookmarkTagItem[] = [];
    if (tagsRes && tagsRes.status === 200) {
      const tp = mapPixivApiJson<{
        public?: Array<{ tag?: string; cnt?: number }>;
        private?: Array<{ tag?: string; cnt?: number }>;
      }>(tagsRes.text);
      if (tp.ok && tp.body) {
        const list = rest === 'hide' ? tp.body.private || [] : tp.body.public || [];
        for (const item of list) {
          if (item?.tag) {
            bookmarkTags.push({ tag: item.tag, count: Number(item.cnt || 0) });
          }
        }
      }
    }

    const total = typeof parsed.body?.total === 'number' ? parsed.body.total : works.length;
    return {
      ok: true,
      works,
      total,
      page,
      hasMore: offset + works.length < total,
      bookmarkTags,
    };
  } catch (err) {
    return {
      ok: false,
      works: [],
      total: 0,
      page,
      hasMore: false,
      bookmarkTags: [],
      message: err instanceof Error ? err.message : '加载 Pixiv 云端收藏失败',
    };
  }
}

export async function getPixivAccountData(vault: UserSessionVault): Promise<{
  loggedIn: boolean;
  collections: UnifiedBook[];
  likes: AccountLikeItem[];
  note: string;
}> {
  const sid = hasAuthenticatedPhpSessId(vault);
  if (!sid) {
    return {
      loggedIn: false,
      collections: [],
      likes: [],
      note: '绑定 Pixiv PHPSESSID 后可同步个人公开/私密收藏、追更列表与关注新作',
    };
  }

  const verified = await requirePixivLogin(vault);
  if (!verified.ok) {
    return {
      loggedIn: false,
      collections: [],
      likes: [],
      note: verified.message,
    };
  }

  const origin = getPixivOrigin(vault);
  const uid = verified.uid;

  try {
    const [pubNovelRes, privNovelRes, pubIllustRes, privIllustRes] = await Promise.all([
      fetchFromSite(
        vault,
        'pixiv',
        `${origin}/ajax/user/${encodeURIComponent(uid)}/novels/bookmarks?tag=&offset=0&limit=48&rest=show&lang=zh`,
        { headers: { Accept: 'application/json' } }
      ),
      fetchFromSite(
        vault,
        'pixiv',
        `${origin}/ajax/user/${encodeURIComponent(uid)}/novels/bookmarks?tag=&offset=0&limit=24&rest=hide&lang=zh`,
        { headers: { Accept: 'application/json' } }
      ).catch(() => null),
      fetchFromSite(
        vault,
        'pixiv',
        `${origin}/ajax/user/${encodeURIComponent(uid)}/illusts/bookmarks?tag=&offset=0&limit=24&rest=show&lang=zh`,
        { headers: { Accept: 'application/json' } }
      ).catch(() => null),
      fetchFromSite(
        vault,
        'pixiv',
        `${origin}/ajax/user/${encodeURIComponent(uid)}/illusts/bookmarks?tag=&offset=0&limit=12&rest=hide&lang=zh`,
        { headers: { Accept: 'application/json' } }
      ).catch(() => null),
    ]);

    const collections: UnifiedBook[] = [];
    const seen = new Set<string>();

    const ingest = (rawText: string, type: 'novel' | 'illust', restrict: 'show' | 'hide') => {
      const parsed = mapPixivApiJson<{ works?: Array<Record<string, unknown>> }>(rawText);
      if (parsed.ok && parsed.body?.works) {
        for (const w of parsed.body.works) {
          if (!w || w.isBookmarkable === false) continue;
          const mapped = type === 'illust' ? mapPixivIllustItem(w) : mapPixivNovelItem(w);
          const dedupKey = `${mapped.workType || 'novel'}:${mapped.id}`;
          if (!seen.has(dedupKey)) {
            seen.add(dedupKey);
            collections.push({ ...mapped, bookmarkRestrict: restrict });
          }
        }
      }
    };

    if (pubNovelRes.status === 200) ingest(pubNovelRes.text, 'novel', 'show');
    if (privNovelRes && privNovelRes.status === 200) ingest(privNovelRes.text, 'novel', 'hide');
    if (pubIllustRes && pubIllustRes.status === 200) ingest(pubIllustRes.text, 'illust', 'show');
    if (privIllustRes && privIllustRes.status === 200) ingest(privIllustRes.text, 'illust', 'hide');

    return {
      loggedIn: true,
      collections,
      likes: [],
      note: `已登录（${vault.pixiv.loggedInUser}），已同步 ${collections.length} 部 Pixiv 公开与私密收藏（含小说及插画·漫画）`,
    };
  } catch (err) {
    return {
      loggedIn: Boolean(vault.pixiv.loggedInUser),
      collections: [],
      likes: [],
      note: err instanceof Error ? err.message : '同步 Pixiv 收藏失败',
    };
  }
}

export async function togglePixivBookmark(
  vault: UserSessionVault,
  rawBookId: string,
  action: 'add' | 'remove' | 'update',
  opts?: { workType?: 'novel' | 'illust'; restrict?: 'show' | 'hide'; tags?: string[] }
): Promise<{
  ok: boolean;
  inCloudBookshelf?: boolean;
  bookmarkRestrict?: 'show' | 'hide';
  bookmarkTags?: string[];
  message: string;
  status?: number;
}> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { ok: false, status: 401, message: auth.message };
  }

  const workId = decodeURIComponent(String(rawBookId)).split(':')[0].trim();
  const workType: 'novel' | 'illust' = opts?.workType === 'illust' ? 'illust' : 'novel';
  const restrict: 'show' | 'hide' = opts?.restrict === 'hide' ? 'hide' : 'show';
  const tags = Array.isArray(opts?.tags)
    ? opts.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10)
    : [];

  const origin = getPixivOrigin(vault);
  const csrf = await ensurePixivCsrfToken(vault);
  if (!csrf) {
    return { ok: false, status: 401, message: '无法获取 Pixiv 安全校验令牌，请重新绑定 PHPSESSID。' };
  }

  const referer =
    workType === 'illust' ? `${origin}/artworks/${workId}` : `${origin}/novel/show.php?id=${workId}`;

  if (action === 'remove') {
    const detailUrl =
      workType === 'illust'
        ? `${origin}/ajax/illust/${encodeURIComponent(workId)}?lang=zh`
        : `${origin}/ajax/novel/${encodeURIComponent(workId)}?lang=zh`;
    const detailRes = await fetchFromSite(vault, 'pixiv', detailUrl, {
      headers: { Accept: 'application/json' },
    });
    const detailParsed = mapPixivApiJson<{ bookmarkData?: { id?: string } | null }>(detailRes.text);
    const bookmarkId = detailParsed.body?.bookmarkData?.id;
    if (!bookmarkId) {
      return { ok: true, inCloudBookshelf: false, message: '该作品已不在 Pixiv 个人收藏中' };
    }

    const delUrl =
      workType === 'illust'
        ? `${origin}/ajax/illusts/bookmarks/delete`
        : `${origin}/ajax/novels/bookmarks/delete`;

    const sendDelete = async (paramsObj: Record<string, string>) => {
      const delRes = await fetchFromSite(vault, 'pixiv', delUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
          'x-csrf-token': csrf,
          Accept: 'application/json',
          Origin: origin,
          Referer: referer,
        },
        body: new URLSearchParams(paramsObj).toString(),
      });
      return { delRes, parsedDel: mapPixivApiJson(delRes.text) };
    };

    let attempt = await sendDelete(
      workType === 'illust'
        ? { bookmark_id: String(bookmarkId) }
        : { book_id: String(bookmarkId), del: '1' }
    );
    if (
      workType === 'novel' &&
      (attempt.delRes.status >= 400 || !attempt.parsedDel.ok)
    ) {
      attempt = await sendDelete({ book_id: workId, del: '1' });
    }

    if (attempt.delRes.status >= 200 && attempt.delRes.status < 300 && attempt.parsedDel.ok) {
      return { ok: true, inCloudBookshelf: false, message: '已从 Pixiv 云端收藏移出' };
    }
    return {
      ok: false,
      status: attempt.delRes.status,
      message: attempt.parsedDel.message || '取消 Pixiv 收藏失败，请确认登录会话未过期',
    };
  }

  const addUrl =
    workType === 'illust'
      ? `${origin}/ajax/illusts/bookmarks/add`
      : `${origin}/ajax/novels/bookmarks/add`;

  const payload =
    workType === 'illust'
      ? {
          illust_id: workId,
          restrict: restrict === 'hide' ? 1 : 0,
          comment: '',
          tags,
        }
      : {
          novel_id: workId,
          restrict: restrict === 'hide' ? 1 : 0,
          comment: '',
          tags,
        };

  const addRes = await fetchFromSite(vault, 'pixiv', addUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'x-csrf-token': csrf,
      Accept: 'application/json',
      Origin: origin,
      Referer: referer,
    },
    body: JSON.stringify(payload),
  });
  const parsedAdd = mapPixivApiJson(addRes.text);
  if (addRes.status >= 200 && addRes.status < 300 && parsedAdd.ok) {
    return {
      ok: true,
      inCloudBookshelf: true,
      bookmarkRestrict: restrict,
      bookmarkTags: tags,
      message:
        action === 'update'
          ? `已更新 Pixiv 收藏设置（${restrict === 'hide' ? '非公开私密' : '公开'}）`
          : `已加入 Pixiv ${restrict === 'hide' ? '非公开私密' : '公开'}收藏`,
    };
  }
  return {
    ok: false,
    status: addRes.status,
    message: parsedAdd.message || '加入 Pixiv 收藏失败，请确认登录会话未过期',
  };
}

export async function likePixivWork(
  vault: UserSessionVault,
  rawBookId: string,
  workType: 'novel' | 'illust' = 'novel'
): Promise<{ ok: boolean; isLiked?: boolean; message: string; status?: number }> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { ok: false, status: 401, message: auth.message };
  }

  const workId = decodeURIComponent(String(rawBookId)).split(':')[0].trim();
  const origin = getPixivOrigin(vault);
  const csrf = await ensurePixivCsrfToken(vault);
  if (!csrf) {
    return { ok: false, status: 401, message: '无法获取 Pixiv 安全校验令牌，请重新绑定 PHPSESSID。' };
  }

  const endpoint = workType === 'illust' ? `${origin}/ajax/illusts/like` : `${origin}/ajax/novels/like`;
  const referer =
    workType === 'illust' ? `${origin}/artworks/${workId}` : `${origin}/novel/show.php?id=${workId}`;
  const bodyObj = workType === 'illust' ? { illust_id: workId } : { novel_id: workId };

  const res = await fetchFromSite(vault, 'pixiv', endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'x-csrf-token': csrf,
      Accept: 'application/json',
      Origin: origin,
      Referer: referer,
    },
    body: JSON.stringify(bodyObj),
  });
  const parsed = mapPixivApiJson<{ is_liked?: boolean }>(res.text);
  if (res.status >= 200 && res.status < 300 && parsed.ok) {
    return { ok: true, isLiked: true, message: '已向作者发送「喜欢」' };
  }
  return {
    ok: false,
    status: res.status,
    message: parsed.message || '点赞失败，请确认 Pixiv 登录状态有效',
  };
}

export async function postPixivComment(
  vault: UserSessionVault,
  rawBookId: string,
  content: string,
  opts?: { workType?: 'novel' | 'illust'; parentCommentId?: string }
): Promise<{ ok: boolean; message: string; status?: number }> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { ok: false, status: 401, message: auth.message };
  }

  const workId = decodeURIComponent(String(rawBookId)).split(':')[0].trim();
  const workType: 'novel' | 'illust' = opts?.workType === 'illust' ? 'illust' : 'novel';
  const origin = getPixivOrigin(vault);
  const csrf = await ensurePixivCsrfToken(vault);
  if (!csrf) {
    return { ok: false, status: 401, message: '无法获取 Pixiv 安全校验令牌，请重新绑定 PHPSESSID。' };
  }

  const endpoint =
    workType === 'illust' ? `${origin}/rpc/post_comment.php` : `${origin}/novel/rpc/post_comment.php`;
  const referer =
    workType === 'illust' ? `${origin}/artworks/${workId}` : `${origin}/novel/show.php?id=${workId}`;

  const params = new URLSearchParams({
    type: 'comment',
    author_user_id: auth.uid,
    comment: content.trim(),
    tt: csrf,
  });
  if (workType === 'illust') {
    params.set('illust_id', workId);
  } else {
    params.set('novel_id', workId);
  }
  if (opts?.parentCommentId) {
    params.set('parent_comment_id', String(opts.parentCommentId).trim());
  }

  const res = await fetchFromSite(vault, 'pixiv', endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      'x-csrf-token': csrf,
      Accept: 'application/json',
      Origin: origin,
      Referer: referer,
    },
    body: params.toString(),
  });
  const parsed = mapPixivApiJson(res.text);
  if (res.status >= 200 && res.status < 300 && parsed.ok) {
    return {
      ok: true,
      message: opts?.parentCommentId ? '回复已发送至原站评论区' : '评论已发布至 Pixiv',
    };
  }
  return {
    ok: false,
    status: res.status,
    message: parsed.message || '发布 Pixiv 评论失败',
  };
}

export async function deletePixivComment(
  vault: UserSessionVault,
  rawBookId: string,
  commentId: string,
  workType: 'novel' | 'illust' = 'novel'
): Promise<{ ok: boolean; message: string; status?: number }> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { ok: false, status: 401, message: auth.message };
  }
  const workId = decodeURIComponent(String(rawBookId)).split(':')[0].trim();
  const origin = getPixivOrigin(vault);
  const csrf = await ensurePixivCsrfToken(vault);
  if (!csrf) {
    return { ok: false, status: 401, message: '无法获取 Pixiv 安全校验令牌，请重新绑定 PHPSESSID。' };
  }

  const endpoint =
    workType === 'illust'
      ? `${origin}/ajax/illusts/comments/delete`
      : `${origin}/ajax/novels/comments/delete`;
  const referer =
    workType === 'illust' ? `${origin}/artworks/${workId}` : `${origin}/novel/show.php?id=${workId}`;
  const payload =
    workType === 'illust'
      ? { illust_id: workId, comment_id: commentId }
      : { novel_id: workId, comment_id: commentId };

  const res = await fetchFromSite(vault, 'pixiv', endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'x-csrf-token': csrf,
      Accept: 'application/json',
      Origin: origin,
      Referer: referer,
    },
    body: JSON.stringify(payload),
  });
  const parsed = mapPixivApiJson(res.text);
  if (res.status >= 200 && res.status < 300 && parsed.ok) {
    return { ok: true, message: '已删除该条评论' };
  }
  return {
    ok: false,
    status: res.status,
    message: parsed.message || '删除评论失败',
  };
}

export async function getPixivHistory(
  vault: UserSessionVault
): Promise<{
  ok: boolean;
  requiresLogin?: boolean;
  requiresPremium?: boolean;
  items: UnifiedBook[];
  message?: string;
}> {
  const auth = await requirePixivLogin(vault);
  if (!auth.ok) {
    return { ok: false, requiresLogin: true, items: [], message: auth.message };
  }

  const origin = getPixivOrigin(vault);
  try {
    const [illustHistRes, novelHistRes] = await Promise.all([
      fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/history/illusts?lang=zh`, {
        timeoutMs: 8000,
        headers: { Accept: 'application/json' },
      }).catch(() => null),
      fetchFromSite(vault, 'pixiv', `${origin}/ajax/user/history/novels?lang=zh`, {
        timeoutMs: 8000,
        headers: { Accept: 'application/json' },
      }).catch(() => null),
    ]);

    const items: UnifiedBook[] = [];
    let premiumBlocked = false;

    for (const [res, kind] of [
      [novelHistRes, 'novel'],
      [illustHistRes, 'illust'],
    ] as const) {
      if (!res) continue;
      if (res.status === 403 || res.status === 402) {
        premiumBlocked = true;
        continue;
      }
      if (res.status !== 200) continue;
      const parsed = mapPixivApiJson<{
        illusts?: Array<Record<string, unknown>>;
        novels?: Array<Record<string, unknown>>;
        thumbnails?: {
          novel?: Record<string, Record<string, unknown>>;
          illust?: Record<string, Record<string, unknown>>;
        };
        isPremium?: boolean;
      }>(res.text);
      if (!parsed.ok) {
        if (parsed.message && /premium|会员|有料/i.test(parsed.message)) {
          premiumBlocked = true;
        }
        continue;
      }
      if (kind === 'novel') {
        const list = parsed.body?.novels || Object.values(parsed.body?.thumbnails?.novel || {});
        for (const n of list) {
          if (n && n.id) items.push(mapPixivNovelItem(n));
        }
      } else {
        const list = parsed.body?.illusts || Object.values(parsed.body?.thumbnails?.illust || {});
        for (const il of list) {
          if (il && il.id) items.push(mapPixivIllustItem(il));
        }
      }
    }

    if (items.length === 0 && (premiumBlocked || (illustHistRes?.status !== 200 && novelHistRes?.status !== 200))) {
      return {
        ok: true,
        requiresPremium: true,
        items: [],
        message: 'Pixiv 原站云端完整浏览记录仅向 Pixiv Premium 会员开放；已为您自动汇总站内阅读与看图足迹。',
      };
    }

    return {
      ok: true,
      requiresPremium: premiumBlocked,
      items,
    };
  } catch {
    return {
      ok: true,
      requiresPremium: true,
      items: [],
      message: '已为您自动汇总站内阅读与看图足迹。',
    };
  }
}
