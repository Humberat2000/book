import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express from 'express';
import {
  browseAlicesw,
  getAliceswAccountData,
  getAliceswAuthorProfile,
  getAliceswBookDetail,
  getAliceswChapter,
  getAliceswComments,
  getAliceswCommunityPosts,
  getAliceswMeta,
  getAliceswMyAuthorBooks,
  getAliceswRankings,
  getAliceswTagsCatalog,
  invalidateAliceswVerifyCache,
  resolveAliceInternalId,
  searchAlicesw,
  verifyAliceswSession,
} from './src/server/adapters/alicesw.ts';
import {
  browseChromaso,
  getChromasoAccountData,
  getChromasoAuthorProfile,
  getChromasoChapter,
  getChromasoComments,
  getChromasoMeta,
  getChromasoTagsCatalog,
  getChromasoThreadDetail,
  searchChromaso,
} from './src/server/adapters/chromaso.ts';
import {
  browsePixiv,
  deletePixivComment,
  getPixivAccountData,
  getPixivAuthorProfile,
  getPixivBookDetail,
  getPixivBookmarks,
  getPixivChapter,
  getPixivCommentReplies,
  getPixivComments,
  getPixivFollowingUsers,
  getPixivHistory,
  getPixivIllustDetail,
  getPixivMeta,
  getPixivRankings,
  getPixivSeriesDetail,
  getPixivTagsCatalog,
  getPixivWatchlist,
  likePixivWork,
  postPixivComment,
  searchPixiv,
  suggestPixivTags,
  togglePixivBookmark,
  togglePixivFollowUser,
  togglePixivSeriesWatch,
  verifyPixivSession,
} from './src/server/adapters/pixiv.ts';
import { fetchFromSite } from './src/server/httpClient.ts';
import { fetchAliceswCaptcha, handleReverseProxy, loginToUpstreamSite } from './src/server/proxy.ts';
import { isSameOriginRequest, validatePximgUrl } from './src/server/security.ts';
import {
  createPairingCode,
  ensureOwnerVaultHydrated,
  getOrCreateSession,
  getSiteOrigin,
  getSiteStatuses,
  persistSiteSessionNow,
  redeemPairingCode,
  updateSiteConfig,
} from './src/server/sessionStore.ts';
import {
  getCloudSyncStatus,
  loadLibraryFromCloud,
  mergeAndSaveBookshelfEntries,
  saveSettingsToCloud,
} from './src/server/supabase.ts';
import type {
  AccountLikeItem,
  AccountSyncResponse,
  SiteId,
  SiteSearchResult,
  UnifiedBook,
} from './src/server/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

function isValidSite(site: string): site is SiteId {
  return site === 'pixiv' || site === 'chromaso' || site === 'alicesw';
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(cookieParser());

  // Ensure owner session vault is hydrated from Supabase before any /api route runs
  app.use('/api', async (_req, _res, next) => {
    try {
      await ensureOwnerVaultHydrated();
    } catch {
      // non-fatal fallback to in-memory vault
    }
    next();
  });

  // Full-fidelity reverse proxy (raw body passthrough)
  app.all(
    '/api/proxy/:site',
    express.raw({ type: '*/*', limit: '10mb' }),
    (req, res) => void handleReverseProxy(req, res)
  );
  app.all(
    '/api/proxy/:site/*',
    express.raw({ type: '*/*', limit: '10mb' }),
    (req, res) => void handleReverseProxy(req, res)
  );

  // Safe image proxy for Pixiv covers and author avatars (i.pximg.net / s.pximg.net)
  app.get('/api/pixiv/media', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const check = validatePximgUrl(rawUrl);
    if (check.ok === false) {
      res.status(400).send(check.reason);
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      let imgRes: globalThis.Response;
      try {
        imgRes = await fetch(check.url.toString(), {
          method: 'GET',
          headers: {
            Referer: 'https://www.pixiv.net/',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!imgRes.ok) {
        res.status(imgRes.status).end();
        return;
      }

      const ct = imgRes.headers.get('content-type') || '';
      if (!ct.toLowerCase().startsWith('image/')) {
        res.status(415).send('不支持的媒体类型');
        return;
      }

      const buf = Buffer.from(await imgRes.arrayBuffer());
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
    } catch {
      res.status(502).end();
    }
  });

  app.use('/api', express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.get('/api/sites/status', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    if (
      vault.alicesw.loggedInUser ||
      vault.alicesw.bearerToken ||
      vault.alicesw.cookies['token'] ||
      vault.alicesw.cookies['refresh_token']
    ) {
      await verifyAliceswSession(vault).catch(() => null);
    }
    const cloud = await getCloudSyncStatus();
    res.json({ sites: getSiteStatuses(vault), cloud });
  });

  app.post('/api/cloud/restore', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    await ensureOwnerVaultHydrated(true);
    const { vault } = getOrCreateSession(req, res);
    if (
      vault.alicesw.loggedInUser ||
      vault.alicesw.bearerToken ||
      vault.alicesw.cookies['token'] ||
      vault.alicesw.cookies['refresh_token']
    ) {
      await verifyAliceswSession(vault, { force: true }).catch(() => null);
    }
    const cloud = await getCloudSyncStatus();
    res.json({
      ok: true,
      sites: getSiteStatuses(vault),
      cloud,
    });
  });

  app.get('/api/library/sync', async (_req, res) => {
    const result = await loadLibraryFromCloud();
    res.json({ ok: true, ...result });
  });

  app.post('/api/library/merge', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { entries, settings, settingsUpdatedAt } = req.body || {};
    if (Array.isArray(entries) && entries.length > 0) {
      await mergeAndSaveBookshelfEntries(entries);
    }
    if (settings && typeof settings === 'object') {
      await saveSettingsToCloud(settings, settingsUpdatedAt);
    }
    const snapshot = await loadLibraryFromCloud();
    res.json({ ok: true, ...snapshot });
  });

  app.post('/api/library/entry', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { entry } = req.body || {};
    if (!entry || typeof entry !== 'object') {
      res.status(400).json({ ok: false, error: '无效的书架条目数据' });
      return;
    }
    const outcome = await mergeAndSaveBookshelfEntries([entry]);
    res.json(outcome);
  });

  app.put('/api/library/settings', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { settings, updatedAt } = req.body || {};
    if (!settings || typeof settings !== 'object') {
      res.status(400).json({ ok: false, error: '无效的排版设置数据' });
      return;
    }
    const outcome = await saveSettingsToCloud(settings, updatedAt);
    res.json(outcome);
  });

  app.post('/api/sites/config', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { site, baseUrl, rawCookie, curlCommand, userAgent, clearCookies } = req.body || {};
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }

    const result = updateSiteConfig(vault, site, {
      baseUrl,
      rawCookie,
      curlCommand,
      userAgent,
      clearCookies: Boolean(clearCookies),
    });
    if (result.ok === false) {
      res.status(400).json({ error: result.error });
      return;
    }

    let verification: { ok: boolean; message: string } | undefined;
    if (site === 'pixiv' && !clearCookies && vault.pixiv.cookies.PHPSESSID) {
      const check = await verifyPixivSession(vault);
      verification = { ok: check.ok, message: check.message };
    } else if (site === 'alicesw') {
      invalidateAliceswVerifyCache(vault);
      if (
        !clearCookies &&
        (vault.alicesw.bearerToken ||
          vault.alicesw.cookies['token'] ||
          vault.alicesw.cookies['refresh_token'] ||
          vault.alicesw.loggedInUser)
      ) {
        const check = await verifyAliceswSession(vault, { force: true });
        verification = { ok: check.ok, message: check.message };
      }
    }

    await persistSiteSessionNow(site);
    const cloud = await getCloudSyncStatus();

    res.json({
      ok: true,
      extractedFromCurl: Boolean(result.extractedFromCurl),
      verification,
      sites: getSiteStatuses(vault),
      cloud,
    });
  });

  app.post('/api/session/pairing/create', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const created = createPairingCode(vault);
    if (created.ok === false) {
      res.status(400).json({ ok: false, error: created.error });
      return;
    }
    res.json(created);
  });

  app.post('/api/session/pairing/redeem', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { code } = req.body || {};
    const redeemed = redeemPairingCode(String(code || ''), vault);
    if (redeemed.ok === false) {
      res.status(400).json({ ok: false, error: redeemed.error });
      return;
    }
    await Promise.all(redeemed.sitesSynced.map((s) => persistSiteSessionNow(s)));
    res.json({
      ok: true,
      sitesSynced: redeemed.sitesSynced,
      sites: redeemed.statuses,
      message: '已成功从原设备同步登录会话！',
    });
  });

  app.post('/api/sites/test/:site', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);

    if (site === 'pixiv') {
      const check = await verifyPixivSession(vault);
      await persistSiteSessionNow('pixiv');
      res.json({
        ok: check.ok,
        status: check.ok ? 200 : 401,
        challengeRequired: check.requiresLogin,
        message: check.message,
        sites: getSiteStatuses(vault),
      });
      return;
    }

    try {
      const siteName = site === 'chromaso' ? 'M系镜像' : '爱丽丝书屋';
      const testPath = site === 'chromaso' ? '/forum/18' : '/api/v1/categories';
      const upRes = await fetchFromSite(vault, site, testPath);
      if (upRes.isChallenge) {
        res.json({
          ok: false,
          status: upRes.status,
          challengeRequired: true,
          message: `HTTP ${upRes.status}：${siteName} 当前启用了 Cloudflare 人机验证，建议核对凭证或切换可用的镜像网址。`,
          sites: getSiteStatuses(vault),
        });
        return;
      }
      if (upRes.status >= 200 && upRes.status < 400) {
        if (site === 'alicesw') {
          const hasAliceAuth = Boolean(
            vault.alicesw.loggedInUser ||
              vault.alicesw.bearerToken ||
              vault.alicesw.cookies['token'] ||
              vault.alicesw.cookies['refresh_token']
          );
          if (hasAliceAuth) {
            const authCheck = await verifyAliceswSession(vault, { force: true });
            res.json({
              ok: authCheck.ok,
              status: authCheck.ok ? 200 : 401,
              challengeRequired: Boolean(authCheck.challengeRequired),
              message: authCheck.ok
                ? `连通并验证登录成功（${authCheck.loggedInUser}），当前可正常读写云端书架。`
                : `站点可连通，但${authCheck.message}`,
              sites: getSiteStatuses(vault),
            });
            return;
          }
        }
        res.json({
          ok: true,
          status: upRes.status,
          challengeRequired: false,
          message: `连通成功（HTTP ${upRes.status}），当前线路与凭证可正常读取数据。`,
          sites: getSiteStatuses(vault),
        });
        return;
      }
      res.json({
        ok: false,
        status: upRes.status,
        challengeRequired: false,
        message: `目标站返回 HTTP ${upRes.status}，请检查入口地址或凭证状态。`,
        sites: getSiteStatuses(vault),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        challengeRequired: false,
        message: err instanceof Error ? err.message : '连接目标站点超时或失败',
      });
    }
  });

  app.post('/api/sites/captcha/:site', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const site = req.params.site;
    if (site !== 'alicesw') {
      res.status(400).json({ ok: false, error: '该书源无需图片验证码' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const result = await fetchAliceswCaptcha(vault);
    res.json(result);
  });

  app.post('/api/sites/login/:site', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { username, password, captchaId, captchaAnswer } = req.body || {};
    if (!username || !password) {
      res.status(400).json({ error: '请输入账号和密码' });
      return;
    }
    try {
      const outcome = await loginToUpstreamSite(vault, site, String(username), String(password), {
        captchaId: typeof captchaId === 'string' ? captchaId : undefined,
        captchaAnswer: typeof captchaAnswer === 'string' ? captchaAnswer : undefined,
      });
      const cloud = await getCloudSyncStatus();
      res.json({ ...outcome, sites: getSiteStatuses(vault), cloud });
    } catch (err) {
      res.status(502).json({
        ok: false,
        message: err instanceof Error ? err.message : '登录请求失败',
      });
    }
  });

  app.get('/api/meta/:site', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    if (site === 'alicesw') {
      res.json(await getAliceswMeta(vault));
      return;
    }
    if (site === 'chromaso') {
      res.json(await getChromasoMeta(vault));
      return;
    }
    res.json(await getPixivMeta(vault));
  });

  app.get('/api/tags/:site', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const q = req.query.q ? String(req.query.q) : undefined;
    const sort = req.query.sort ? String(req.query.sort) : 'count';
    const lang =
      req.query.lang === 'zh' || req.query.lang === 'zh_trans' ? req.query.lang : 'all';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(250, Math.max(20, parseInt(String(req.query.pageSize || '120'), 10) || 120));

    if (site === 'alicesw') {
      res.json(await getAliceswTagsCatalog(vault, { q, sort, page, pageSize }));
      return;
    }
    if (site === 'chromaso') {
      res.json(await getChromasoTagsCatalog(vault, { q, sort, page, pageSize }));
      return;
    }
    res.json(await getPixivTagsCatalog(vault, { q, sort, lang, page, pageSize }));
  });

  app.get('/api/search', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    const query = String(req.query.q || '').trim();
    const siteFilter = String(req.query.site || 'all');
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const workLang = req.query.workLang === 'zh-cn' ? 'zh-cn' : 'all';
    const ageMode = req.query.ageMode === 'r18' || req.query.ageMode === 'safe' ? req.query.ageMode : 'all';

    if (!query) {
      res.status(400).json({ error: '请输入搜索关键词' });
      return;
    }

    const targets: SiteId[] = isValidSite(siteFilter)
      ? [siteFilter]
      : ['alicesw', 'chromaso', 'pixiv'];

    const tasks = targets.map(async (site): Promise<SiteSearchResult> => {
      if (site === 'alicesw') return searchAlicesw(vault, query, page);
      if (site === 'chromaso') return searchChromaso(vault, query, page);
      return searchPixiv(vault, query, page, { workLang, ageMode });
    });

    const settled = await Promise.all(tasks);
    res.json({ query, page, groups: settled });
  });

  app.get('/api/browse/:site', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const board = String(req.query.board || '');
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const categoryId = req.query.categoryId ? String(req.query.categoryId) : undefined;
    const tagId = req.query.tagId ? String(req.query.tagId) : undefined;
    const tagName = req.query.tagName ? String(req.query.tagName) : undefined;
    const status = req.query.status ? String(req.query.status) : undefined;
    const originalOnly = req.query.original === 'true';
    const workLang = req.query.workLang === 'zh-cn' ? 'zh-cn' : 'all';
    const ageMode = req.query.ageMode === 'r18' || req.query.ageMode === 'safe' ? req.query.ageMode : 'all';
    const sort = req.query.sort ? String(req.query.sort) : undefined;
    const q = req.query.q ? String(req.query.q) : undefined;
    const rawMinWords = req.query.minWords !== undefined ? parseInt(String(req.query.minWords), 10) : NaN;
    const minWords = !Number.isNaN(rawMinWords) && rawMinWords >= 0 ? rawMinWords : undefined;

    const tagMatchMode = req.query.tagMatchMode === 'exact' ? 'exact' : 'broad';
    const searchScope = req.query.searchScope === 'board' ? 'board' : 'all';

    if (site === 'alicesw') {
      res.json(
        await browseAlicesw(vault, {
          board: board || 'library',
          page,
          categoryId,
          tagId,
          tagName,
          tagMatchMode,
          status,
          originalOnly,
          sort,
          q,
        })
      );
      return;
    }
    if (site === 'chromaso') {
      res.json(
        await browseChromaso(vault, {
          board: board || '18',
          page,
          tagId,
          tagName,
          status,
          originalOnly,
          sort,
          q,
          searchScope,
          minWords,
        })
      );
      return;
    }
    const workType = req.query.workType === 'illust' ? 'illust' : 'novel';
    const discoverFeed =
      req.query.discoverFeed === 'new' ||
      req.query.discoverFeed === 'recommend' ||
      req.query.discoverFeed === 'featured'
        ? req.query.discoverFeed
        : 'catalog';
    const searchMode =
      req.query.searchMode === 'all' ||
      req.query.searchMode === 's_tag_full' ||
      req.query.searchMode === 's_tc' ||
      req.query.searchMode === 's_tag'
        ? req.query.searchMode
        : undefined;
    const lengthPreset = req.query.lengthPreset ? String(req.query.lengthPreset) : undefined;
    const rawTlt = req.query.tlt !== undefined ? parseInt(String(req.query.tlt), 10) : NaN;
    const rawTgt = req.query.tgt !== undefined ? parseInt(String(req.query.tgt), 10) : NaN;
    const tlt = !Number.isNaN(rawTlt) && rawTlt > 0 ? rawTlt : undefined;
    const tgt = !Number.isNaN(rawTgt) && rawTgt > 0 ? rawTgt : undefined;
    const bookmarkThreshold = req.query.bookmarkThreshold ? String(req.query.bookmarkThreshold) : undefined;
    const originalFilter =
      req.query.originalFilter === 'original' || req.query.originalFilter === 'fanfic'
        ? req.query.originalFilter
        : 'all';
    const aiFilter = req.query.aiFilter === 'hide_ai' ? 'hide_ai' : 'all';
    const dateRange = req.query.dateRange ? String(req.query.dateRange) : undefined;
    const scd = req.query.scd ? String(req.query.scd) : undefined;
    const ecd = req.query.ecd ? String(req.query.ecd) : undefined;

    res.json(
      await browsePixiv(vault, {
        board: board || 'discover',
        workType,
        discoverFeed,
        page,
        categoryId,
        tagId,
        tagName,
        sort,
        q,
        workLang,
        ageMode,
        minWords,
        searchMode,
        lengthPreset,
        tlt,
        tgt,
        bookmarkThreshold,
        originalFilter,
        aiFilter,
        dateRange,
        scd,
        ecd,
      })
    );
  });

  app.get('/api/rankings/:site', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const tab = String(req.query.tab || (site === 'pixiv' ? 'daily' : 'hot'));
    const period = String(req.query.period || 'week');
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const workLang = req.query.workLang === 'zh-cn' ? 'zh-cn' : 'all';
    const ageMode = req.query.ageMode === 'r18' || req.query.ageMode === 'safe' ? req.query.ageMode : 'all';
    const workType = req.query.workType === 'illust' ? 'illust' : 'novel';

    if (site === 'alicesw') {
      res.json(await getAliceswRankings(vault, tab, period, page));
      return;
    }
    if (site === 'pixiv') {
      res.json(await getPixivRankings(vault, tab, period, page, { workLang, ageMode, workType }));
      return;
    }
    res.json({ source: site, tab, period, page, hasMore: false, books: [], authors: [] });
  });

  app.get('/api/community/:site', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    if (site === 'alicesw') {
      res.json(await getAliceswCommunityPosts(vault, page));
      return;
    }
    res.json({ source: site, posts: [], page, hasMore: false });
  });

  app.get('/api/account/sync', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    const [aliceAcc, chromasoAcc, pixivAcc] = await Promise.all([
      getAliceswAccountData(vault),
      getChromasoAccountData(vault),
      getPixivAccountData(vault),
    ]);

    const collections: UnifiedBook[] = [
      ...aliceAcc.collections,
      ...chromasoAcc.collections,
      ...pixivAcc.collections,
    ];
    const likes: AccountLikeItem[] = [
      ...aliceAcc.likes,
      ...chromasoAcc.likes,
      ...pixivAcc.likes,
    ];

    const response: AccountSyncResponse = {
      collections,
      likes,
      siteStates: [
        {
          source: 'alicesw',
          sourceName: '爱丽丝书屋',
          loggedIn: aliceAcc.loggedIn,
          loggedInUser: vault.alicesw.loggedInUser || null,
          collectionCount: aliceAcc.collections.length,
          likeCount: aliceAcc.likes.length,
          note: aliceAcc.note,
        },
        {
          source: 'chromaso',
          sourceName: 'M系镜像',
          loggedIn: chromasoAcc.loggedIn,
          loggedInUser: vault.chromaso.loggedInUser || null,
          collectionCount: chromasoAcc.collections.length,
          likeCount: chromasoAcc.likes.length,
          note: chromasoAcc.note,
        },
        {
          source: 'pixiv',
          sourceName: 'Pixiv 小说',
          loggedIn: pixivAcc.loggedIn,
          loggedInUser: vault.pixiv.loggedInUser || null,
          collectionCount: pixivAcc.collections.length,
          likeCount: pixivAcc.likes.length,
          note: pixivAcc.note,
        },
      ],
    };

    void Promise.all([
      persistSiteSessionNow('alicesw'),
      persistSiteSessionNow('chromaso'),
      persistSiteSessionNow('pixiv'),
    ]);

    res.json(response);
  });

  app.get('/api/author/alicesw/my-books', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    res.json(await getAliceswMyAuthorBooks(vault));
  });

  app.get('/api/author/:site/:authorId', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { authorId } = req.params;
    try {
      if (site === 'alicesw') {
        res.json(await getAliceswAuthorProfile(vault, authorId));
        return;
      }
      if (site === 'chromaso') {
        res.json(await getChromasoAuthorProfile(vault, authorId));
        return;
      }
      res.json(await getPixivAuthorProfile(vault, authorId));
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : '加载作者主页失败',
      });
    }
  });

  app.get('/api/book/:site/:id', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const id = req.params.id;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);

    try {
      if (site === 'alicesw') {
        res.json(await getAliceswBookDetail(vault, id));
        return;
      }
      if (site === 'chromaso') {
        res.json(await getChromasoThreadDetail(vault, id, page));
        return;
      }
      res.json(await getPixivBookDetail(vault, id));
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : '获取作品详情失败',
      });
    }
  });

  app.get('/api/comments/:site/:bookId', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId } = req.params;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);

    try {
      if (site === 'alicesw') {
        res.json(await getAliceswComments(vault, bookId, page));
        return;
      }
      if (site === 'chromaso') {
        res.json(await getChromasoComments(vault, bookId, page));
        return;
      }
      const workType = req.query.workType === 'illust' ? 'illust' : 'novel';
      res.json(await getPixivComments(vault, bookId, page, workType));
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : '加载评论失败',
      });
    }
  });

  // Pixiv dedicated reader endpoints
  app.get('/api/pixiv/tags/suggest', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    const q = String(req.query.q || '');
    res.json({ tags: await suggestPixivTags(vault, q) });
  });

  app.get('/api/pixiv/watchlist', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    const type = req.query.type === 'manga' ? 'manga' : 'novel';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    res.json(await getPixivWatchlist(vault, { type, page }));
  });

  app.get('/api/pixiv/following/users', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    const rest =
      req.query.rest === 'hide' || req.query.rest === 'followers' ? req.query.rest : 'show';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    res.json(await getPixivFollowingUsers(vault, { rest, page }));
  });

  app.get('/api/pixiv/illust/:id', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    try {
      res.json(await getPixivIllustDetail(vault, req.params.id));
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : '获取插画/漫画详情失败' });
    }
  });

  app.get('/api/pixiv/series/:workType/:seriesId', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    const workType = req.params.workType === 'manga' ? 'manga' : 'novel';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    try {
      res.json(await getPixivSeriesDetail(vault, workType, req.params.seriesId, page));
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : '获取系列详情失败' });
    }
  });

  app.get('/api/pixiv/bookmarks', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    const type = req.query.type === 'illust' ? 'illust' : 'novel';
    const rest = req.query.rest === 'hide' ? 'hide' : 'show';
    const tag = req.query.tag ? String(req.query.tag) : '';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    res.json(await getPixivBookmarks(vault, { type, rest, tag, page }));
  });

  app.get('/api/pixiv/history', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    res.json(await getPixivHistory(vault));
  });

  app.get('/api/pixiv/comments/replies', async (req, res) => {
    const { vault } = getOrCreateSession(req, res);
    const commentId = String(req.query.commentId || '').trim();
    if (!commentId) {
      res.status(400).json({ error: '缺少评论 ID' });
      return;
    }
    const workType = req.query.workType === 'illust' ? 'illust' : 'novel';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    res.json(await getPixivCommentReplies(vault, commentId, page, workType));
  });

  app.get('/api/chapter/:site/:bookId/:chapterId', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId, chapterId } = req.params;
    const authorOnly =
      req.query.authorOnly !== 'false' && req.query.authorOnly !== '0';
    const dir = req.query.dir === 'prev' ? 'prev' : 'next';

    try {
      if (site === 'alicesw') {
        res.json(await getAliceswChapter(vault, bookId, chapterId));
        return;
      }
      if (site === 'chromaso') {
        res.json(await getChromasoChapter(vault, bookId, chapterId, authorOnly, dir));
        return;
      }
      res.json(await getPixivChapter(vault, bookId, chapterId));
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : '获取章节内容失败',
      });
    }
  });

  app.get('/api/export/:site/:bookId/:chapterId', async (req, res) => {
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId, chapterId } = req.params;
    const authorOnly =
      req.query.authorOnly !== 'false' && req.query.authorOnly !== '0';
    const dir = req.query.dir === 'prev' ? 'prev' : 'next';

    try {
      const content =
        site === 'alicesw'
          ? await getAliceswChapter(vault, bookId, chapterId)
          : site === 'chromaso'
            ? await getChromasoChapter(vault, bookId, chapterId, authorOnly, dir)
            : await getPixivChapter(vault, bookId, chapterId);

      if (!content.canRead) {
        res.status(401).send(content.lockReason || '请先登录后导出章节内容');
        return;
      }

      const textBody = [
        content.bookTitle,
        content.title,
        `作者：${content.author}`,
        '========================================',
        '',
        ...content.paragraphs,
      ].join('\n\n');

      const safeFilename = encodeURIComponent(`${content.bookTitle}-${content.title}.txt`);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${safeFilename}`);
      res.send(textBody);
    } catch (err) {
      res.status(502).send(err instanceof Error ? err.message : '导出失败');
    }
  });

  // Native interaction: submit comment or reply
  app.post('/api/interact/:site/comment', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId, content } = req.body || {};
    if (!bookId || !content || !String(content).trim()) {
      res.status(400).json({ error: '评论内容不能为空' });
      return;
    }

    try {
      const origin = getSiteOrigin(vault[site].baseUrl);
      if (site === 'alicesw') {
        const { internalId } = await resolveAliceInternalId(vault, String(bookId));
        const numericId = Number(internalId);
        const upRes = await fetchFromSite(
          vault,
          'alicesw',
          `${origin}/api/v1/comments`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              target_type: 'book',
              target_id: Number.isFinite(numericId) && numericId > 0 ? numericId : internalId,
              content: String(content).trim(),
            }),
          }
        );
        if (upRes.status >= 200 && upRes.status < 300) {
          res.json({ ok: true, message: '评论已提交至爱丽丝书屋' });
          return;
        }
        let errMsg = '提交评论失败（请先在「书源与账号」登录爱丽丝书屋账号）';
        try {
          const j = JSON.parse(upRes.text || '{}');
          if (j?.error || j?.message) {
            errMsg = `${j.error || j.message}（请确认已登录爱丽丝书屋账号）`;
          }
        } catch {
          // keep default
        }
        res.status(upRes.status === 401 ? 401 : 400).json({
          ok: false,
          message: errMsg,
        });
        return;
      }

      if (site === 'chromaso') {
        const form = new URLSearchParams({
          content: String(content).trim(),
          markdown: '1',
        }).toString();
        const upRes = await fetchFromSite(
          vault,
          'chromaso',
          `${origin}/thread/${encodeURIComponent(String(bookId))}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form,
          }
        );
        if (
          upRes.status >= 200 &&
          upRes.status < 400 &&
          !upRes.text.includes('你需要登入后才可以执行此操作') &&
          !upRes.text.includes('你需要登入後才可以執行此操作')
        ) {
          res.json({ ok: true, message: '回复已发送至 M系镜像' });
          return;
        }
        res.status(401).json({
          ok: false,
          message: '请先在「书源与账号」登录 M系镜像 账号后回复',
        });
        return;
      }

      if (site === 'pixiv') {
        const { workType, parentCommentId } = req.body || {};
        const result = await postPixivComment(vault, String(bookId), String(content), {
          workType: workType === 'illust' ? 'illust' : 'novel',
          parentCommentId: parentCommentId ? String(parentCommentId) : undefined,
        });
        res.status(result.ok ? 200 : result.status || 400).json({
          ok: result.ok,
          message: result.message,
        });
        return;
      }

      res.status(400).json({ ok: false, message: '该书源暂不支持此操作' });
    } catch (err) {
      res.status(502).json({
        ok: false,
        message: err instanceof Error ? err.message : '提交互动失败',
      });
    }
  });

  // Native interaction: delete own comment on pixiv
  app.post('/api/interact/pixiv/comment/delete', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId, commentId, workType } = req.body || {};
    if (!bookId || !commentId) {
      res.status(400).json({ ok: false, message: '缺少作品或评论 ID' });
      return;
    }
    try {
      const result = await deletePixivComment(
        vault,
        String(bookId),
        String(commentId),
        workType === 'illust' ? 'illust' : 'novel'
      );
      res.status(result.ok ? 200 : result.status || 400).json(result);
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '删除评论失败' });
    }
  });

  // Native interaction: cloud bookmark add/update/remove on pixiv
  app.post('/api/interact/pixiv/favorite', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId, action, workType, restrict, tags } = req.body || {};
    if (!bookId) {
      res.status(400).json({ ok: false, message: '缺少作品 ID' });
      return;
    }
    try {
      const resolvedAction =
        action === 'remove' ? 'remove' : action === 'update' ? 'update' : 'add';
      const result = await togglePixivBookmark(vault, String(bookId), resolvedAction, {
        workType: workType === 'illust' ? 'illust' : 'novel',
        restrict: restrict === 'hide' ? 'hide' : 'show',
        tags: Array.isArray(tags) ? tags.map(String) : undefined,
      });
      res.status(result.ok ? 200 : result.status || 400).json({
        ok: result.ok,
        inCloudBookshelf: result.inCloudBookshelf,
        bookmarkRestrict: result.bookmarkRestrict,
        bookmarkTags: result.bookmarkTags,
        message: result.message,
      });
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '操作失败' });
    }
  });

  // Native interaction: like novel or illust on pixiv
  app.post('/api/interact/pixiv/like', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId, workType } = req.body || {};
    if (!bookId) {
      res.status(400).json({ ok: false, message: '缺少作品 ID' });
      return;
    }
    try {
      const result = await likePixivWork(
        vault,
        String(bookId),
        workType === 'illust' ? 'illust' : 'novel'
      );
      res.status(result.ok ? 200 : result.status || 400).json({
        ok: result.ok,
        isLiked: result.isLiked,
        message: result.message,
      });
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '操作失败' });
    }
  });

  // Native interaction: follow / quiet follow / unfollow author on pixiv
  app.post('/api/interact/pixiv/follow', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { userId, action, restrict } = req.body || {};
    if (!userId) {
      res.status(400).json({ ok: false, message: '缺少作者 ID' });
      return;
    }
    try {
      const result = await togglePixivFollowUser(
        vault,
        String(userId),
        action === 'unfollow' ? 'unfollow' : 'follow',
        restrict === 'hide' ? 'hide' : 'show'
      );
      res.status(result.ok ? 200 : result.status || 400).json(result);
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '关注操作失败' });
    }
  });

  // Native interaction: watch / unwatch novel or manga series on pixiv
  app.post('/api/interact/pixiv/watch', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { seriesId, workType, action } = req.body || {};
    if (!seriesId) {
      res.status(400).json({ ok: false, message: '缺少系列 ID' });
      return;
    }
    try {
      const result = await togglePixivSeriesWatch(
        vault,
        String(seriesId),
        workType === 'manga' ? 'manga' : 'novel',
        action === 'unwatch' ? 'unwatch' : 'watch'
      );
      res.status(result.ok ? 200 : result.status || 400).json(result);
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '追更操作失败' });
    }
  });

  // Native interaction: publish community post (alicesw) or new BBS thread (chromaso)
  app.post('/api/interact/:site/post', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const site = req.params.site;
    if (!isValidSite(site)) {
      res.status(400).json({ error: '无效书源标识' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { title, content, forumId, isAnonymous } = req.body || {};

    if (!content || !String(content).trim()) {
      res.status(400).json({ error: '发布内容不能为空' });
      return;
    }

    try {
      const origin = getSiteOrigin(vault[site].baseUrl);
      if (site === 'alicesw') {
        const upRes = await fetchFromSite(vault, 'alicesw', `${origin}/api/v1/posts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: String(content).trim(),
            is_anonymous: Boolean(isAnonymous),
          }),
        });
        const j = JSON.parse(upRes.text || '{}');
        if (upRes.status >= 200 && upRes.status < 300) {
          res.json({ ok: true, message: '动态已发布到爱丽丝书屋动态广场' });
          return;
        }
        res.status(upRes.status === 401 ? 401 : 400).json({
          ok: false,
          message: j?.message || '发布动态失败（请确认已登录爱丽丝书屋账号）',
        });
        return;
      }

      if (site === 'chromaso') {
        if (!title || !String(title).trim()) {
          res.status(400).json({ ok: false, message: '请输入主题标题' });
          return;
        }
        const targetForum = String(forumId || '18').replace(/[^0-9]/g, '') || '18';
        const form = new URLSearchParams({
          title: String(title).trim(),
          content: String(content).trim(),
          markdown: '1',
        }).toString();
        const upRes = await fetchFromSite(
          vault,
          'chromaso',
          `${origin}/post/f${targetForum}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form,
          }
        );
        if (upRes.status >= 200 && upRes.status < 400 && !upRes.text.includes('你需要登入')) {
          res.json({ ok: true, message: '主题帖已提交至 M系镜像' });
          return;
        }
        res.status(401).json({
          ok: false,
          message: '请先登录 M系镜像 账号后再发表主题帖',
        });
        return;
      }

      res.status(400).json({ ok: false, message: '暂不支持此站点的原生发帖' });
    } catch (err) {
      res.status(502).json({
        ok: false,
        message: err instanceof Error ? err.message : '提交发布失败',
      });
    }
  });

  // Native interaction: cloud favorite / bookshelf sync on alicesw (verified real endpoint: /api/v1/bookshelf/books/:id)
  app.post('/api/interact/alicesw/favorite', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId, action } = req.body || {};
    if (!bookId) {
      res.status(400).json({ ok: false, message: '缺少作品 ID' });
      return;
    }
    const origin = getSiteOrigin(vault.alicesw.baseUrl);
    const isRemove = action === 'remove';
    try {
      const { internalId } = await resolveAliceInternalId(vault, String(bookId));
      const upRes = await fetchFromSite(
        vault,
        'alicesw',
        `${origin}/api/v1/bookshelf/books/${encodeURIComponent(internalId)}`,
        { method: isRemove ? 'DELETE' : 'POST' }
      );
      if (upRes.status >= 200 && upRes.status < 300) {
        res.json({
          ok: true,
          inCloudBookshelf: !isRemove,
          message: isRemove ? '已从爱丽丝书屋云端书架移出' : '已同步收藏至爱丽丝书屋云端书架',
        });
        return;
      }
      res.status(upRes.status === 401 ? 401 : 400).json({
        ok: false,
        message: '同步原站云端书架需先登录爱丽丝书屋账号',
      });
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '操作失败' });
    }
  });

  // Native interaction: like/unlike community post on alicesw
  app.post('/api/interact/alicesw/post/like', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { postId, liked } = req.body || {};
    if (!postId) {
      res.status(400).json({ ok: false, message: '缺少动态 ID' });
      return;
    }
    const origin = getSiteOrigin(vault.alicesw.baseUrl);
    try {
      const upRes = await fetchFromSite(
        vault,
        'alicesw',
        `${origin}/api/v1/posts/${encodeURIComponent(String(postId))}/like`,
        { method: liked ? 'DELETE' : 'POST' }
      );
      if (upRes.status >= 200 && upRes.status < 300) {
        res.json({ ok: true, liked: !liked });
        return;
      }
      res.status(upRes.status === 401 ? 401 : 400).json({
        ok: false,
        message: '请先登录爱丽丝书屋账号后再点赞',
      });
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '操作失败' });
    }
  });

  // Native interaction: like/unlike comment on alicesw
  app.post('/api/interact/alicesw/comment/like', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { commentId, liked } = req.body || {};
    if (!commentId) {
      res.status(400).json({ ok: false, message: '缺少评论 ID' });
      return;
    }
    const origin = getSiteOrigin(vault.alicesw.baseUrl);
    try {
      const upRes = await fetchFromSite(
        vault,
        'alicesw',
        `${origin}/api/v1/comments/${encodeURIComponent(String(commentId))}/like`,
        { method: liked ? 'DELETE' : 'POST' }
      );
      if (upRes.status >= 200 && upRes.status < 300) {
        res.json({ ok: true, liked: !liked });
        return;
      }
      res.status(upRes.status === 401 ? 401 : 400).json({
        ok: false,
        message: '请先登录爱丽丝书屋账号后再点赞',
      });
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '操作失败' });
    }
  });

  // Native interaction: create novel on alicesw author center
  app.post('/api/interact/alicesw/book', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { title, categoryId, synopsis, isOriginal } = req.body || {};
    if (!title || !String(title).trim()) {
      res.status(400).json({ ok: false, message: '请输入作品名称' });
      return;
    }
    const origin = getSiteOrigin(vault.alicesw.baseUrl);
    try {
      const upRes = await fetchFromSite(vault, 'alicesw', `${origin}/api/v1/author/books`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: String(title).trim(),
          category_id: Number(categoryId) || 20,
          synopsis: String(synopsis || '').trim(),
          is_original: isOriginal !== false,
        }),
      });
      const j = JSON.parse(upRes.text || '{}');
      if (upRes.status >= 200 && upRes.status < 300) {
        res.json({ ok: true, message: '新书已创建，可继续发布章节', data: j?.data });
        return;
      }
      res.status(upRes.status === 401 ? 401 : 400).json({
        ok: false,
        message: j?.message || '创建作品失败（请先登录爱丽丝书屋账号并开通作者身份）',
      });
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '请求失败' });
    }
  });

  // Native interaction: publish chapter on alicesw
  app.post('/api/interact/alicesw/chapter', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: '跨域请求被拒绝' });
      return;
    }
    const { vault } = getOrCreateSession(req, res);
    const { bookId, title, content } = req.body || {};
    if (!bookId || !title || !content) {
      res.status(400).json({ ok: false, message: '请填写作品 ID、章节标题与正文' });
      return;
    }
    const origin = getSiteOrigin(vault.alicesw.baseUrl);
    try {
      const { internalId } = await resolveAliceInternalId(vault, String(bookId));
      const upRes = await fetchFromSite(
        vault,
        'alicesw',
        `${origin}/api/v1/author/books/${encodeURIComponent(internalId)}/chapters`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: String(title).trim(),
            content: String(content),
            status: 'published',
          }),
        }
      );
      const j = JSON.parse(upRes.text || '{}');
      if (upRes.status >= 200 && upRes.status < 300) {
        res.json({ ok: true, message: '章节已提交发布' });
        return;
      }
      res.status(upRes.status === 401 ? 401 : 400).json({
        ok: false,
        message: j?.message || '发布章节失败（请确认已登录并拥有该作品权限）',
      });
    } catch (err) {
      res.status(502).json({ ok: false, message: err instanceof Error ? err.message : '请求失败' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await ensureOwnerVaultHydrated(true).catch(() => {});

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
