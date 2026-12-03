import { useCallback, useEffect, useRef, useState } from 'react';
import { AggregatedHome } from './components/AggregatedHome';
import { AuthorProfileModal } from './components/AuthorProfileModal';
import { BookDetailModal } from './components/BookDetailModal';
import { BookshelfView } from './components/BookshelfView';
import { Header } from './components/Header';
import { ImmersiveReader } from './components/ImmersiveReader';
import { PixivIllustModal } from './components/PixivIllustModal';
import { PixivSeriesModal } from './components/PixivSeriesModal';
import { SiteBrowser } from './components/SiteBrowser';
import { SiteConfigModal } from './components/SiteConfigModal';
import { TagActionPopover, type TagOrAuthorAction } from './components/TagActionPopover';
import { WorkspaceToolbar } from './components/WorkspaceToolbar';
import { makeBookKey, useLocalLibrary } from './hooks/useLocalLibrary';
import { apiFetch } from './lib/apiFetch';
import type {
  ActiveTab,
  BookshelfEntry,
  CloudSyncStatus,
  PixivSeriesDetail,
  PixivWatchlistItem,
  SiteFilterState,
  SiteId,
  SiteSessionStatus,
  UnifiedBook,
  UnifiedChapterContent,
  UnifiedChapterSummary,
  ViewMode,
} from './types/novel';

const INITIAL_FILTERS: Record<SiteId, SiteFilterState> = {
  alicesw: { board: 'library', status: 'all', sort: 'latest', page: 1 },
  chromaso: { board: '18', sort: 'sort', page: 1 },
  pixiv: { board: 'discover', workLang: 'all', ageMode: 'all', sort: 'latest', page: 1 },
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [viewModes, setViewModes] = useState<Record<SiteId, ViewMode>>({
    alicesw: 'native',
    chromaso: 'native',
    pixiv: 'native',
  });
  const [filtersBySite, setFiltersBySite] =
    useState<Record<SiteId, SiteFilterState>>(INITIAL_FILTERS);
  const [boardOptionsBySite, setBoardOptionsBySite] = useState<
    Record<SiteId, Array<{ id: string; label: string }>>
  >({
    alicesw: [
      { id: 'library', label: '全站书库' },
      { id: 'rankings', label: '排行榜单' },
      { id: 'community', label: '动态广场' },
      { id: 'author_center', label: '创作与书架' },
    ],
    chromaso: [
      { id: '18', label: '小说文字区' },
      { id: '50', label: '小说求助与交流' },
      { id: 'home', label: '全站最新动态' },
      { id: '3', label: '插画同人及漫画' },
      { id: '11', label: '游戏与截图' },
      { id: '13', label: 'CG音声等' },
      { id: '22', label: '灌水区' },
    ],
    pixiv: [
      { id: 'discover', label: '发现书库' },
      { id: 'following', label: '关注更新' },
      { id: 'watchlist', label: '追更列表' },
      { id: 'rankings', label: '排行榜单' },
      { id: 'history', label: '浏览记录' },
    ],
  });

  const [originalPathOverride, setOriginalPathOverride] = useState<
    Partial<Record<SiteId, string>>
  >({});

  const [siteStatuses, setSiteStatuses] = useState<SiteSessionStatus[]>([
    {
      source: 'alicesw',
      name: '爱丽丝书屋',
      baseUrl: 'https://www.alicesw.com',
      defaultBaseUrl: 'https://www.alicesw.com',
      hasCookies: false,
      cookieCount: 0,
      hasCustomUserAgent: false,
      userAgent: '',
      loggedInUser: null,
    },
    {
      source: 'chromaso',
      name: 'M系镜像',
      baseUrl: 'https://mirror.chromaso.net',
      defaultBaseUrl: 'https://mirror.chromaso.net',
      hasCookies: false,
      cookieCount: 0,
      hasCustomUserAgent: false,
      userAgent: '',
      loggedInUser: null,
    },
    {
      source: 'pixiv',
      name: 'Pixiv 小说',
      baseUrl: 'https://www.pixiv.net/novel',
      defaultBaseUrl: 'https://www.pixiv.net/novel',
      hasCookies: false,
      cookieCount: 0,
      hasCustomUserAgent: false,
      userAgent: '',
      loggedInUser: null,
    },
  ]);

  const [selectedBook, setSelectedBook] = useState<UnifiedBook | null>(null);
  const [selectedIllustId, setSelectedIllustId] = useState<string | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<{
    workType: 'novel' | 'manga';
    seriesId: string;
  } | null>(null);
  const [readerState, setReaderState] = useState<{
    book: UnifiedBook;
    chapterId: string;
    chapters: UnifiedChapterSummary[];
    initialScrollPercent?: number;
    importedChapter?: UnifiedChapterContent;
  } | null>(null);
  const [configModalSite, setConfigModalSite] = useState<SiteId | null>(null);
  const [showConfigModal, setShowConfigModal] = useState(false);

  const [pendingAction, setPendingAction] = useState<TagOrAuthorAction | null>(null);
  const [authorModal, setAuthorModal] = useState<{
    source: SiteId;
    authorId: string;
    authorName: string;
  } | null>(null);
  const [externalSearchRequest, setExternalSearchRequest] = useState<{
    query: string;
    nonce: number;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const {
    entries,
    historyItems,
    settings,
    cloudStatus,
    cloudSyncing,
    syncNow,
    toggleBookshelf,
    toggleLiked,
    recordReadingProgress,
    removeEntry,
    isInBookshelf,
    isLiked,
    getEntry,
    updateSettings,
    toggleTheme,
    exportLibraryJson,
    importLibraryJson,
    getImportedChapter,
  } = useLocalLibrary();
  const [serverCloudStatus, setServerCloudStatus] = useState<CloudSyncStatus | null>(null);
  const effectiveCloudStatus = serverCloudStatus || cloudStatus;

  const refreshSiteStatuses = useCallback(() => {
    apiFetch('/api/sites/status')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.sites)) {
          setSiteStatuses(data.sites);
        }
        if (data?.cloud) {
          setServerCloudStatus(data.cloud);
        }
      })
      .catch(() => {
        // keep defaults
      });
  }, []);

  useEffect(() => {
    refreshSiteStatuses();
  }, [refreshSiteStatuses]);

  const handleOpenBookSmart = (book: UnifiedBook) => {
    if (
      book.source === 'pixiv' &&
      (book.workType === 'illust' || book.workType === 'manga')
    ) {
      setSelectedBook(null);
      setSelectedIllustId(book.id);
      return;
    }
    setSelectedIllustId(null);
    setSelectedBook(book);
  };

  const handleFocusSearch = () => {
    setReaderState(null);
    setSelectedBook(null);
    setSelectedIllustId(null);
    setSelectedSeries(null);
    setActiveTab('home');
    setTimeout(() => {
      searchInputRef.current?.focus();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 60);
  };

  const handleTriggerTagOrAuthor = (action: TagOrAuthorAction) => {
    if (action.kind === 'author' && action.id) {
      setAuthorModal({
        source: action.source,
        authorId: action.id,
        authorName: action.label,
      });
      return;
    }
    setPendingAction(action);
  };

  const cleanSearchLabel = (raw?: string): string =>
    String(raw || '').replace(/\s*\([^)]*\)$/, '').trim();

  const handleSearchAllSites = (keyword: string) => {
    const cleanKeyword = cleanSearchLabel(keyword) || keyword.trim();
    setReaderState(null);
    setSelectedBook(null);
    setSelectedIllustId(null);
    setSelectedSeries(null);
    setAuthorModal(null);
    setActiveTab('home');
    setExternalSearchRequest({ query: cleanKeyword, nonce: Date.now() });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFilterCurrentSite = (action: TagOrAuthorAction) => {
    setReaderState(null);
    setSelectedBook(null);
    setSelectedIllustId(null);
    setSelectedSeries(null);
    setAuthorModal(null);
    const targetSite = action.source;

    setFiltersBySite((prev) => {
      const current = prev[targetSite];
      if (action.kind === 'category') {
        return {
          ...prev,
          [targetSite]: {
            ...current,
            board: targetSite === 'alicesw' ? 'library' : current.board,
            categoryId: action.id,
            categoryName: action.label,
            tagId: undefined,
            tagName: undefined,
            tagMatchMode: undefined,
            searchMode: undefined,
            status: 'all',
            originalOnly: false,
            q: undefined,
            page: 1,
          },
        };
      }
      if (action.kind === 'tag') {
        return {
          ...prev,
          [targetSite]: {
            ...current,
            board:
              targetSite === 'alicesw'
                ? 'library'
                : targetSite === 'pixiv'
                  ? 'discover'
                  : current.board,
            discoverFeed: targetSite === 'pixiv' ? 'catalog' : current.discoverFeed,
            categoryId: undefined,
            categoryName: undefined,
            tagId: action.id,
            tagName: action.label,
            tagMatchMode: targetSite === 'alicesw' ? 'broad' : undefined,
            searchMode: targetSite === 'pixiv' ? 's_tag' : current.searchMode,
            minWords: targetSite === 'chromaso' && !action.id ? 0 : current.minWords,
            status: 'all',
            originalOnly: false,
            q: undefined,
            page: 1,
          },
        };
      }
      return {
        ...prev,
        [targetSite]: {
          ...current,
          board:
            targetSite === 'alicesw'
              ? 'library'
              : targetSite === 'pixiv'
                ? 'discover'
                : current.board,
          discoverFeed: targetSite === 'pixiv' ? 'catalog' : current.discoverFeed,
          categoryId: undefined,
          categoryName: undefined,
          tagId: undefined,
          tagName: undefined,
          tagMatchMode: undefined,
          searchMode: targetSite === 'pixiv' ? 'all' : undefined,
          minWords: targetSite === 'chromaso' ? 0 : current.minWords,
          status: 'all',
          originalOnly: false,
          q: cleanSearchLabel(action.label) || action.label,
          page: 1,
        },
      };
    });

    setViewModes((prev) => ({ ...prev, [targetSite]: 'native' }));
    setActiveTab(targetSite);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenOriginalMode = (site: SiteId, path: string) => {
    setReaderState(null);
    setSelectedBook(null);
    if (site === 'pixiv') {
      setViewModes((prev) => ({ ...prev, pixiv: 'native' }));
      setActiveTab('pixiv');
      return;
    }
    setOriginalPathOverride((prev) => ({ ...prev, [site]: path }));
    setViewModes((prev) => ({ ...prev, [site]: 'original' }));
    setActiveTab(site);
  };

  const handleStartChapter = (
    book: UnifiedBook,
    chapter: UnifiedChapterSummary,
    chapters: UnifiedChapterSummary[]
  ) => {
    setSelectedBook(null);
    const key = makeBookKey(book.source, book.id);
    const existing = getEntry(book.source, book.id);
    const savedImported = book.id.startsWith('local-') ? getImportedChapter(key) : undefined;
    const resumePct =
      existing && existing.lastChapterId === chapter.id ? existing.scrollPercent || 0 : 0;
    setReaderState({
      book,
      chapterId: chapter.id,
      chapters,
      initialScrollPercent: resumePct,
      importedChapter: savedImported,
    });
  };

  const handleReadWatchlistSeries = async (
    item: PixivWatchlistItem,
    mode: 'first' | 'latest'
  ) => {
    const buildNovelShell = (workId: string, title?: string): UnifiedBook => ({
      id: workId,
      source: 'pixiv',
      sourceName: 'Pixiv 小说',
      workType: 'novel',
      title: title || item.title,
      author: item.author,
      authorId: item.authorId,
      category: `系列 · ${item.title}`,
      tags: [],
      summary: '',
      coverUrl: item.coverUrl,
      seriesId: item.id,
      seriesTitle: item.title,
      sourcePath: `/novel/show.php?id=${workId}`,
      externalUrl: `https://www.pixiv.net/novel/show.php?id=${workId}`,
    });

    try {
      const res = await apiFetch(
        `/api/pixiv/series/${item.workType}/${encodeURIComponent(item.id)}?page=1`
      );
      let data: PixivSeriesDetail & { error?: string } = await res.json();

      // If asking for latest chapter and series has > 50 chapters without latestWorkId, fetch final page
      if (
        res.ok &&
        !data.error &&
        mode === 'latest' &&
        !item.latestWorkId &&
        data.hasMore &&
        data.totalCount > data.chapters.length
      ) {
        const lastPage = Math.max(1, Math.ceil(data.totalCount / 50));
        const lastRes = await apiFetch(
          `/api/pixiv/series/${item.workType}/${encodeURIComponent(item.id)}?page=${lastPage}`
        );
        if (lastRes.ok) {
          const lastData: PixivSeriesDetail & { error?: string } = await lastRes.json();
          if (!lastData.error && (lastData.chapters.length > 0 || lastData.works.length > 0)) {
            data = lastData;
          }
        }
      }

      if (!res.ok || data.error) {
        if (mode === 'latest' && item.latestWorkId) {
          if (item.workType === 'manga') {
            setSelectedIllustId(item.latestWorkId);
            return;
          }
          handleStartChapter(
            buildNovelShell(item.latestWorkId, item.latestWorkTitle),
            {
              id: item.latestWorkId,
              index: item.publishedContentCount || 1,
              title: item.latestWorkTitle || item.title,
              sourcePath: `/novel/show.php?id=${item.latestWorkId}`,
            },
            []
          );
          return;
        }
        setSelectedSeries({ workType: item.workType, seriesId: item.id });
        return;
      }

      if (item.workType === 'manga') {
        const targetId =
          mode === 'latest'
            ? item.latestWorkId ||
              data.works[data.works.length - 1]?.id ||
              data.works[0]?.id
            : data.works[0]?.id || item.latestWorkId;
        if (targetId) {
          setSelectedIllustId(targetId);
          return;
        }
        setSelectedSeries({ workType: 'manga', seriesId: item.id });
        return;
      }

      const chapters = data.chapters || [];
      if (mode === 'latest' && item.latestWorkId) {
        const matchedChapter = chapters.find((c) => c.id === item.latestWorkId);
        const matchedWork = data.works.find((w) => w.id === item.latestWorkId);
        const targetChapter: UnifiedChapterSummary = matchedChapter || {
          id: item.latestWorkId,
          index: item.publishedContentCount || chapters.length + 1,
          title: item.latestWorkTitle || item.title,
          sourcePath: `/novel/show.php?id=${item.latestWorkId}`,
        };
        const targetBook: UnifiedBook =
          matchedWork ||
          data.works[data.works.length - 1] ||
          data.works[0] ||
          buildNovelShell(item.latestWorkId, item.latestWorkTitle);
        handleStartChapter(targetBook, targetChapter, chapters);
        return;
      }

      const targetChapter =
        mode === 'latest' ? chapters[chapters.length - 1] : chapters[0];
      const targetBook =
        mode === 'latest'
          ? data.works[chapters.length - 1] || data.works[data.works.length - 1] || data.works[0]
          : data.works[0];

      if (targetChapter) {
        handleStartChapter(
          targetBook || buildNovelShell(targetChapter.id, targetChapter.title),
          targetChapter,
          chapters
        );
        return;
      }
      setSelectedSeries({ workType: item.workType, seriesId: item.id });
    } catch {
      if (mode === 'latest' && item.latestWorkId) {
        if (item.workType === 'manga') {
          setSelectedIllustId(item.latestWorkId);
          return;
        }
        handleStartChapter(
          buildNovelShell(item.latestWorkId, item.latestWorkTitle),
          {
            id: item.latestWorkId,
            index: item.publishedContentCount || 1,
            title: item.latestWorkTitle || item.title,
            sourcePath: `/novel/show.php?id=${item.latestWorkId}`,
          },
          []
        );
        return;
      }
      setSelectedSeries({ workType: item.workType, seriesId: item.id });
    }
  };

  const handleResumeReading = (entry: BookshelfEntry) => {
    if (
      entry.book.source === 'pixiv' &&
      (entry.book.workType === 'illust' || entry.book.workType === 'manga')
    ) {
      setSelectedIllustId(entry.book.id);
      return;
    }
    const savedImported = entry.book.id.startsWith('local-')
      ? getImportedChapter(entry.key)
      : undefined;
    if (!entry.lastChapterId && !savedImported) {
      setSelectedBook(entry.book);
      return;
    }
    setReaderState({
      book: entry.book,
      chapterId: entry.lastChapterId || savedImported?.chapterId || 'imported-1',
      chapters: savedImported
        ? [
            {
              id: savedImported.chapterId,
              index: 0,
              title: savedImported.title,
              wordCount: savedImported.wordCount,
              sourcePath: savedImported.sourcePath,
            },
          ]
        : [],
      initialScrollPercent: entry.scrollPercent || 0,
      importedChapter: savedImported,
    });
  };

  const handleOpenConfig = (site?: SiteId) => {
    setConfigModalSite(
      site ||
        (activeTab === 'alicesw' || activeTab === 'chromaso' || activeTab === 'pixiv'
          ? activeTab
          : 'alicesw')
    );
    setShowConfigModal(true);
  };

  if (readerState) {
    return (
      <>
        <ImmersiveReader
          book={readerState.book}
          initialChapterId={readerState.chapterId}
          initialScrollPercent={readerState.initialScrollPercent}
          importedChapter={readerState.importedChapter}
          chapters={readerState.chapters}
          settings={settings}
          inBookshelf={isInBookshelf(readerState.book.source, readerState.book.id)}
          liked={isLiked(readerState.book.source, readerState.book.id)}
          onUpdateSettings={updateSettings}
          onToggleTheme={toggleTheme}
          onToggleBookshelf={toggleBookshelf}
          onToggleLiked={toggleLiked}
          onProgress={recordReadingProgress}
          onOpenOriginalMode={handleOpenOriginalMode}
          onOpenAuthorProfile={(source, authorId, authorName) =>
            setAuthorModal({ source, authorId, authorName })
          }
          onOpenIllust={(illustId) => setSelectedIllustId(illustId)}
          onOpenSeries={(workType, seriesId) => setSelectedSeries({ workType, seriesId })}
          onOpenSiteConfig={(s) => {
            setReaderState(null);
            handleOpenConfig(s);
          }}
          onClose={() => setReaderState(null)}
        />

        {selectedIllustId && (
          <PixivIllustModal
            illustId={selectedIllustId}
            inBookshelf={isInBookshelf('pixiv', selectedIllustId)}
            liked={isLiked('pixiv', selectedIllustId)}
            onClose={() => setSelectedIllustId(null)}
            onToggleBookshelf={toggleBookshelf}
            onToggleLiked={toggleLiked}
            onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
            onOpenAuthorProfile={(source, authorId, authorName) =>
              setAuthorModal({ source, authorId, authorName })
            }
            onOpenSeries={(workType, seriesId) => setSelectedSeries({ workType, seriesId })}
            onOpenSiteConfig={(s) => {
              setReaderState(null);
              handleOpenConfig(s);
            }}
            onRecordView={(b) => recordReadingProgress(b, 'artwork', '站内看图', 100)}
          />
        )}

        {selectedSeries && (
          <PixivSeriesModal
            workType={selectedSeries.workType}
            seriesId={selectedSeries.seriesId}
            isInBookshelf={isInBookshelf}
            onToggleBookshelf={toggleBookshelf}
            onOpenBook={(b) => {
              setReaderState(null);
              handleOpenBookSmart(b);
            }}
            onStartChapter={handleStartChapter}
            onOpenAuthorProfile={(source, authorId, authorName) =>
              setAuthorModal({ source, authorId, authorName })
            }
            onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
            onOpenSiteConfig={(s) => {
              setReaderState(null);
              handleOpenConfig(s);
            }}
            onClose={() => setSelectedSeries(null)}
          />
        )}

        {authorModal && (
          <AuthorProfileModal
            source={authorModal.source}
            authorId={authorModal.authorId}
            authorName={authorModal.authorName}
            isInBookshelf={isInBookshelf}
            onToggleBookshelf={toggleBookshelf}
            onOpenBook={(b) => {
              setReaderState(null);
              handleOpenBookSmart(b);
            }}
            onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
            onSearchAllSites={handleSearchAllSites}
            onOpenSeries={(workType, seriesId) => setSelectedSeries({ workType, seriesId })}
            onOpenSiteConfig={(s) => {
              setReaderState(null);
              handleOpenConfig(s);
            }}
            onClose={() => setAuthorModal(null)}
          />
        )}
      </>
    );
  }

  const isSiteTab = activeTab === 'alicesw' || activeTab === 'chromaso' || activeTab === 'pixiv';

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-ink)]">
      <Header
        activeTab={activeTab}
        siteStatuses={siteStatuses}
        onSelectTab={(tab) => {
          if (tab === 'home' && activeTab === 'home') {
            handleFocusSearch();
          } else {
            setActiveTab(tab);
          }
        }}
        onOpenSiteConfig={() => handleOpenConfig()}
      />

      <WorkspaceToolbar
        activeTab={activeTab}
        viewMode={isSiteTab ? viewModes[activeTab] : 'native'}
        onChangeViewMode={(mode) => {
          if (isSiteTab && activeTab !== 'pixiv') {
            setViewModes((prev) => ({ ...prev, [activeTab]: mode }));
          }
        }}
        theme={settings.theme}
        onToggleTheme={toggleTheme}
        siteStatuses={siteStatuses}
        boards={isSiteTab ? boardOptionsBySite[activeTab] : undefined}
        activeBoard={isSiteTab ? filtersBySite[activeTab].board : undefined}
        onSelectBoard={(boardId) => {
          if (isSiteTab) {
            setFiltersBySite((prev) => ({
              ...prev,
              [activeTab]: {
                ...prev[activeTab],
                board: boardId,
                searchScope: activeTab === 'chromaso' ? undefined : prev[activeTab].searchScope,
                page: 1,
              },
            }));
          }
        }}
      />

      <main className="flex-1">
        {/* Keep AggregatedHome mounted across tab switches so search results & state persist */}
        <div className={activeTab === 'home' ? '' : 'hidden'}>
          <AggregatedHome
            searchInputRef={searchInputRef}
            externalSearchRequest={externalSearchRequest}
            historyItems={historyItems}
            siteStatuses={siteStatuses}
            isInBookshelf={isInBookshelf}
            onToggleBookshelf={toggleBookshelf}
            onOpenBook={handleOpenBookSmart}
            onResumeReading={handleResumeReading}
            onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
            onOpenSiteConfig={(site) => handleOpenConfig(site)}
          />
        </div>

        {isSiteTab && (
          <SiteBrowser
            site={activeTab}
            viewMode={activeTab === 'pixiv' ? 'native' : viewModes[activeTab]}
            filterState={filtersBySite[activeTab]}
            siteStatuses={siteStatuses}
            historyItems={historyItems}
            onUpdateFilter={(patch) =>
              setFiltersBySite((prev) => ({
                ...prev,
                [activeTab]: { ...prev[activeTab], ...patch },
              }))
            }
            onBoardsLoaded={(boards) =>
              setBoardOptionsBySite((prev) => ({ ...prev, [activeTab]: boards }))
            }
            isInBookshelf={isInBookshelf}
            onToggleBookshelf={toggleBookshelf}
            onOpenBook={handleOpenBookSmart}
            onOpenSeries={(workType, seriesId) => setSelectedSeries({ workType, seriesId })}
            onReadWatchlistSeries={handleReadWatchlistSeries}
            onOpenSiteConfig={handleOpenConfig}
            onRefreshSiteStatuses={refreshSiteStatuses}
            onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
            onOpenAuthorProfile={(source, authorId, authorName) =>
              setAuthorModal({ source, authorId, authorName })
            }
            initialOriginalPath={originalPathOverride[activeTab]}
          />
        )}

        {activeTab === 'bookshelf' && (
          <BookshelfView
            entries={entries}
            siteStatuses={siteStatuses}
            cloudStatus={effectiveCloudStatus}
            cloudSyncing={cloudSyncing}
            onSyncCloud={syncNow}
            isInBookshelf={isInBookshelf}
            onToggleBookshelf={toggleBookshelf}
            onToggleLiked={toggleLiked}
            onResumeReading={handleResumeReading}
            onOpenBook={handleOpenBookSmart}
            onRemoveEntry={removeEntry}
            onExportJson={exportLibraryJson}
            onImportJson={importLibraryJson}
            onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
            onOpenSiteConfig={(s) => handleOpenConfig(s)}
          />
        )}
      </main>

      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] py-6 text-center text-xs text-[var(--text-muted)]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          墨韵三阁 · 聚合爱丽丝书屋、M系镜像与 Pixiv 小说/插画漫画原生阅读与完整功能网关
        </div>
      </footer>

      {selectedBook && (
        <BookDetailModal
          book={selectedBook}
          importedChapter={
            selectedBook.id.startsWith('local-')
              ? getImportedChapter(makeBookKey(selectedBook.source, selectedBook.id))
              : undefined
          }
          lastChapterId={getEntry(selectedBook.source, selectedBook.id)?.lastChapterId}
          inBookshelf={isInBookshelf(selectedBook.source, selectedBook.id)}
          liked={isLiked(selectedBook.source, selectedBook.id)}
          onClose={() => setSelectedBook(null)}
          onToggleBookshelf={toggleBookshelf}
          onToggleLiked={toggleLiked}
          onStartChapter={handleStartChapter}
          onOpenOriginalMode={handleOpenOriginalMode}
          onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
          onOpenAuthorProfile={(source, authorId, authorName) =>
            setAuthorModal({ source, authorId, authorName })
          }
          onOpenSeries={(workType, seriesId) => setSelectedSeries({ workType, seriesId })}
          onOpenSiteConfig={(s) => handleOpenConfig(s)}
        />
      )}

      {selectedIllustId && (
        <PixivIllustModal
          illustId={selectedIllustId}
          inBookshelf={isInBookshelf('pixiv', selectedIllustId)}
          liked={isLiked('pixiv', selectedIllustId)}
          onClose={() => setSelectedIllustId(null)}
          onToggleBookshelf={toggleBookshelf}
          onToggleLiked={toggleLiked}
          onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
          onOpenAuthorProfile={(source, authorId, authorName) =>
            setAuthorModal({ source, authorId, authorName })
          }
          onOpenSeries={(workType, seriesId) => setSelectedSeries({ workType, seriesId })}
          onOpenSiteConfig={(s) => handleOpenConfig(s)}
          onRecordView={(b) => recordReadingProgress(b, 'artwork', '站内看图', 100)}
        />
      )}

      {selectedSeries && (
        <PixivSeriesModal
          workType={selectedSeries.workType}
          seriesId={selectedSeries.seriesId}
          isInBookshelf={isInBookshelf}
          onToggleBookshelf={toggleBookshelf}
          onOpenBook={handleOpenBookSmart}
          onStartChapter={handleStartChapter}
          onOpenAuthorProfile={(source, authorId, authorName) =>
            setAuthorModal({ source, authorId, authorName })
          }
          onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
          onOpenSiteConfig={(s) => handleOpenConfig(s)}
          onClose={() => setSelectedSeries(null)}
        />
      )}

      {pendingAction && (
        <TagActionPopover
          action={pendingAction}
          onClose={() => setPendingAction(null)}
          onFilterCurrentSite={handleFilterCurrentSite}
          onSearchAllSites={handleSearchAllSites}
          onOpenAuthorProfile={(source, authorId, authorName) =>
            setAuthorModal({ source, authorId, authorName })
          }
        />
      )}

      {authorModal && (
        <AuthorProfileModal
          source={authorModal.source}
          authorId={authorModal.authorId}
          authorName={authorModal.authorName}
          isInBookshelf={isInBookshelf}
          onToggleBookshelf={toggleBookshelf}
          onOpenBook={handleOpenBookSmart}
          onTriggerTagOrAuthor={handleTriggerTagOrAuthor}
          onSearchAllSites={handleSearchAllSites}
          onOpenSeries={(workType, seriesId) => setSelectedSeries({ workType, seriesId })}
          onOpenSiteConfig={(s) => handleOpenConfig(s)}
          onClose={() => setAuthorModal(null)}
        />
      )}

      {showConfigModal && (
        <SiteConfigModal
          initialSite={configModalSite || 'alicesw'}
          sites={siteStatuses}
          cloudStatus={effectiveCloudStatus}
          onClose={() => setShowConfigModal(false)}
          onStatusesUpdated={(updated, cloud) => {
            setSiteStatuses(updated);
            if (cloud) setServerCloudStatus(cloud);
          }}
          onRestoreLibrary={syncNow}
          onOpenOriginalMode={(s) =>
            handleOpenOriginalMode(s, s === 'chromaso' ? '/forum/18' : '/')
          }
        />
      )}
    </div>
  );
}
