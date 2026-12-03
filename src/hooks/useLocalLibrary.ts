import { useCallback, useEffect, useState } from 'react';
import type {
  BookshelfEntry,
  ReaderSettings,
  SiteId,
  UnifiedBook,
  UnifiedChapterContent,
} from '../types/novel';

const LIBRARY_STORAGE_KEY = 'moyun_library_v1';
const SETTINGS_STORAGE_KEY = 'moyun_reader_settings_v1';
const IMPORTED_CHAPTERS_KEY = 'moyun_imported_chapters_v1';

const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'light',
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.85,
  columnWidth: 'medium',
  chromasoAuthorOnly: true,
};

function loadLibrary(): BookshelfEntry[] {
  try {
    const raw = localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSettings(): ReaderSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function makeBookKey(source: SiteId, id: string): string {
  return `${source}:${id}`;
}

function loadImportedMap(): Record<string, UnifiedChapterContent & { savedAt?: number }> {
  try {
    const raw = localStorage.getItem(IMPORTED_CHAPTERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeImportedMap(map: Record<string, UnifiedChapterContent & { savedAt?: number }>): void {
  const entries = Object.entries(map).sort(
    (a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0)
  );
  let trimmed = entries.slice(0, 25);
  while (trimmed.length > 0) {
    try {
      localStorage.setItem(IMPORTED_CHAPTERS_KEY, JSON.stringify(Object.fromEntries(trimmed)));
      return;
    } catch {
      trimmed = trimmed.slice(0, Math.max(0, trimmed.length - 1));
    }
  }
}

export function useLocalLibrary() {
  const [entries, setEntries] = useState<BookshelfEntry[]>(loadLibrary);
  const [settings, setSettings] = useState<ReaderSettings>(loadSettings);

  useEffect(() => {
    try {
      localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // ignore quota errors
    }
  }, [entries]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore quota errors
    }
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings]);

  const toggleBookshelf = useCallback((book: UnifiedBook) => {
    const key = makeBookKey(book.source, book.id);
    setEntries((prev) => {
      const existing = prev.find((e) => e.key === key);
      if (existing) {
        return prev.map((e) =>
          e.key === key ? { ...e, inBookshelf: !e.inBookshelf, book } : e
        );
      }
      return [
        {
          key,
          book,
          addedAt: Date.now(),
          lastReadAt: Date.now(),
          inBookshelf: true,
        },
        ...prev,
      ];
    });
  }, []);

  const toggleLiked = useCallback((book: UnifiedBook) => {
    const key = makeBookKey(book.source, book.id);
    setEntries((prev) => {
      const existing = prev.find((e) => e.key === key);
      if (existing) {
        return prev.map((e) =>
          e.key === key ? { ...e, liked: !e.liked, book } : e
        );
      }
      return [
        {
          key,
          book,
          addedAt: Date.now(),
          lastReadAt: Date.now(),
          inBookshelf: false,
          liked: true,
        },
        ...prev,
      ];
    });
  }, []);

  const recordReadingProgress = useCallback(
    (
      book: UnifiedBook,
      chapterId: string,
      chapterTitle: string,
      scrollPercent = 0
    ) => {
      const key = makeBookKey(book.source, book.id);
      setEntries((prev) => {
        const existing = prev.find((e) => e.key === key);
        const now = Date.now();
        if (existing) {
          return [
            {
              ...existing,
              book,
              lastChapterId: chapterId,
              lastChapterTitle: chapterTitle,
              scrollPercent,
              lastReadAt: now,
            },
            ...prev.filter((e) => e.key !== key),
          ];
        }
        return [
          {
            key,
            book,
            lastChapterId: chapterId,
            lastChapterTitle: chapterTitle,
            scrollPercent,
            addedAt: now,
            lastReadAt: now,
            inBookshelf: false,
          },
          ...prev,
        ];
      });
    },
    []
  );

  const saveImportedChapter = useCallback((bookKey: string, chapter: UnifiedChapterContent) => {
    const map = loadImportedMap();
    map[bookKey] = { ...chapter, savedAt: Date.now() };
    writeImportedMap(map);
  }, []);

  const getImportedChapter = useCallback((bookKey: string): UnifiedChapterContent | undefined => {
    const map = loadImportedMap();
    return map[bookKey];
  }, []);

  const removeEntry = useCallback((key: string) => {
    setEntries((prev) => prev.filter((e) => e.key !== key));
    const map = loadImportedMap();
    if (key in map) {
      delete map[key];
      writeImportedMap(map);
    }
  }, []);

  const isInBookshelf = useCallback(
    (source: SiteId, id: string) => {
      const key = makeBookKey(source, id);
      return Boolean(entries.find((e) => e.key === key && e.inBookshelf));
    },
    [entries]
  );

  const isLiked = useCallback(
    (source: SiteId, id: string) => {
      const key = makeBookKey(source, id);
      return Boolean(entries.find((e) => e.key === key && e.liked));
    },
    [entries]
  );

  const getEntry = useCallback(
    (source: SiteId, id: string) => {
      return entries.find((e) => e.key === makeBookKey(source, id));
    },
    [entries]
  );

  const updateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleTheme = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      theme: prev.theme === 'light' ? 'dark' : 'light',
    }));
  }, []);

  const exportLibraryJson = useCallback(() => {
    const blob = new Blob([JSON.stringify(entries, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `moyun-bookshelf-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [entries]);

  const importLibraryJson = useCallback((jsonText: string) => {
    const parsed = JSON.parse(jsonText);
    if (!Array.isArray(parsed)) {
      throw new Error('无效的书架备份文件');
    }
    setEntries((prev) => {
      const map = new Map<string, BookshelfEntry>();
      for (const item of prev) map.set(item.key, item);
      for (const item of parsed) {
        if (item && typeof item.key === 'string' && item.book) {
          map.set(item.key, item);
        }
      }
      return Array.from(map.values()).sort((a, b) => b.lastReadAt - a.lastReadAt);
    });
  }, []);

  return {
    entries,
    bookshelfItems: entries.filter((e) => e.inBookshelf),
    likedItems: entries.filter((e) => e.liked),
    historyItems: entries.slice(0, 20),
    settings,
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
    saveImportedChapter,
    getImportedChapter,
  };
}
