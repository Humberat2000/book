import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';
import type {
  BookshelfEntry,
  CloudSyncStatus,
  ReaderSettings,
  SiteId,
  UnifiedBook,
  UnifiedChapterContent,
} from '../types/novel';

const LIBRARY_STORAGE_KEY = 'moyun_library_v1';
const TOMBSTONES_STORAGE_KEY = 'moyun_library_tombstones_v1';
const SETTINGS_STORAGE_KEY = 'moyun_reader_settings_v1';
const SETTINGS_UPDATED_KEY = 'moyun_reader_settings_updated_v1';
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

function loadTombstones(): Record<string, BookshelfEntry> {
  try {
    const raw = localStorage.getItem(TOMBSTONES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveTombstones(map: Record<string, BookshelfEntry>): void {
  try {
    localStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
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

function loadSettingsUpdatedAt(): number {
  try {
    const raw = localStorage.getItem(SETTINGS_UPDATED_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function saveSettingsUpdatedAt(ts: number): void {
  try {
    localStorage.setItem(SETTINGS_UPDATED_KEY, String(ts));
  } catch {
    // ignore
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

function getEffectiveUpdatedAt(e: BookshelfEntry): number {
  return e.updatedAt || e.lastReadAt || e.addedAt || 0;
}

function mergeTwoEntries(a: BookshelfEntry | undefined, b: BookshelfEntry): BookshelfEntry {
  if (!a) return b;
  const aUpdated = getEffectiveUpdatedAt(a);
  const bUpdated = getEffectiveUpdatedAt(b);
  const newer = bUpdated >= aUpdated ? b : a;
  const older = newer === b ? a : b;
  const latestRead = (b.lastReadAt || 0) >= (a.lastReadAt || 0) ? b : a;

  return {
    key: newer.key,
    book: newer.book,
    addedAt: Math.min(a.addedAt || b.addedAt, b.addedAt || a.addedAt),
    updatedAt: Math.max(aUpdated, bUpdated),
    deleted: Boolean(newer.deleted),
    inBookshelf: newer.deleted ? false : Boolean(newer.inBookshelf),
    liked: newer.deleted ? false : Boolean(newer.liked),
    lastChapterId: newer.deleted
      ? undefined
      : latestRead.lastChapterId ?? older.lastChapterId,
    lastChapterTitle: newer.deleted
      ? undefined
      : latestRead.lastChapterTitle ?? older.lastChapterTitle,
    scrollPercent: newer.deleted
      ? 0
      : latestRead.lastChapterId
        ? latestRead.scrollPercent ?? 0
        : older.scrollPercent ?? 0,
    lastReadAt: Math.max(a.lastReadAt || 0, b.lastReadAt || 0),
  };
}

export function useLocalLibrary() {
  const [entries, setEntries] = useState<BookshelfEntry[]>(loadLibrary);
  const [settings, setSettings] = useState<ReaderSettings>(loadSettings);
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>({
    configured: false,
    connected: false,
    tableReady: false,
    lastSyncedAt: null,
  });
  const [cloudSyncing, setCloudSyncing] = useState(false);

  const entriesRef = useRef<BookshelfEntry[]>(entries);
  entriesRef.current = entries;

  const settingsRef = useRef<ReaderSettings>(settings);
  settingsRef.current = settings;

  const tombstonesRef = useRef<Record<string, BookshelfEntry>>(loadTombstones());
  const settingsUpdatedAtRef = useRef<number>(loadSettingsUpdatedAt());
  const progressTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const lastChapterByBookRef = useRef<Map<string, string>>(new Map());
  const settingsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncRunRef = useRef<number>(0);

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

  const pushEntryImmediate = useCallback((entry: BookshelfEntry) => {
    const pending = progressTimersRef.current.get(entry.key);
    if (pending) {
      clearTimeout(pending);
      progressTimersRef.current.delete(entry.key);
    }
    void apiFetch('/api/library/entry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d?.lastSyncedAt) {
          setCloudStatus((prev) => ({
            ...prev,
            tableReady: Boolean(d.tableReady),
            lastSyncedAt: d.lastSyncedAt,
          }));
        }
      })
      .catch(() => {
        // local state remains authoritative until next sync
      });
  }, []);

  const schedulePushEntry = useCallback(
    (entry: BookshelfEntry, delayMs = 1200) => {
      const existingTimer = progressTimersRef.current.get(entry.key);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => {
        progressTimersRef.current.delete(entry.key);
        pushEntryImmediate(entry);
      }, delayMs);
      progressTimersRef.current.set(entry.key, timer);
    },
    [pushEntryImmediate]
  );

  const schedulePushSettings = useCallback((nextSettings: ReaderSettings, updatedAt: number) => {
    if (settingsTimerRef.current) clearTimeout(settingsTimerRef.current);
    settingsTimerRef.current = setTimeout(() => {
      settingsTimerRef.current = null;
      void apiFetch('/api/library/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: nextSettings, updatedAt }),
      }).catch(() => {
        // ignore network hiccup; synced on next cycle
      });
    }, 350);
  }, []);

  const applyMergedCloudPayload = useCallback(
    (
      cloudEntries: BookshelfEntry[],
      cloudSettings: ReaderSettings | null,
      cloudSettingsUpdatedAt: number
    ) => {
      const localMap = new Map<string, BookshelfEntry>();
      for (const e of entriesRef.current) {
        localMap.set(e.key, e);
      }
      for (const [k, t] of Object.entries(tombstonesRef.current)) {
        const existing = localMap.get(k);
        localMap.set(k, existing ? mergeTwoEntries(existing, t) : t);
      }

      const cloudMap = new Map<string, BookshelfEntry>();
      for (const c of cloudEntries) {
        if (c && typeof c.key === 'string' && c.book) {
          cloudMap.set(c.key, c);
        }
      }

      const allKeys = new Set([...localMap.keys(), ...cloudMap.keys()]);
      const nextActive: BookshelfEntry[] = [];
      const nextTombstones: Record<string, BookshelfEntry> = {};
      const entriesToPush: BookshelfEntry[] = [];

      for (const key of allKeys) {
        const l = localMap.get(key);
        const c = cloudMap.get(key);
        let merged: BookshelfEntry;
        if (l && c) {
          merged = mergeTwoEntries(l, c);
          const lUpdated = getEffectiveUpdatedAt(l);
          const cUpdated = getEffectiveUpdatedAt(c);
          if (lUpdated > cUpdated || (l.lastReadAt || 0) > (c.lastReadAt || 0)) {
            entriesToPush.push(merged);
          }
        } else if (l) {
          merged = l;
          entriesToPush.push(l);
        } else {
          merged = c!;
        }

        if (merged.deleted) {
          nextTombstones[key] = merged;
        } else {
          nextActive.push(merged);
        }
      }

      nextActive.sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0));
      tombstonesRef.current = nextTombstones;
      saveTombstones(nextTombstones);
      setEntries(nextActive);

      // Merge settings by timestamp
      let settingsToPush: { settings: ReaderSettings; updatedAt: number } | null = null;
      const localSettingsTs = settingsUpdatedAtRef.current;
      if (cloudSettings && cloudSettingsUpdatedAt > localSettingsTs) {
        settingsUpdatedAtRef.current = cloudSettingsUpdatedAt;
        saveSettingsUpdatedAt(cloudSettingsUpdatedAt);
        setSettings({ ...DEFAULT_SETTINGS, ...cloudSettings });
      } else if (localSettingsTs > cloudSettingsUpdatedAt) {
        settingsToPush = {
          settings: settingsRef.current,
          updatedAt: localSettingsTs,
        };
      }

      return { entriesToPush, settingsToPush };
    },
    []
  );

  const syncWithCloud = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && now - lastSyncRunRef.current < 3500) return;
      lastSyncRunRef.current = now;
      setCloudSyncing(true);
      try {
        const res = await apiFetch('/api/library/sync');
        if (!res.ok) return;
        const data = await res.json();
        setCloudStatus({
          configured: Boolean(data.configured),
          connected: Boolean(data.configured && data.tableReady),
          tableReady: Boolean(data.tableReady),
          lastSyncedAt: data.lastSyncedAt || null,
          ...(typeof data.error === 'string' && data.error ? { error: data.error } : {}),
        });

        const cloudEntries: BookshelfEntry[] = Array.isArray(data.entries) ? data.entries : [];
        const cloudSettings: ReaderSettings | null =
          data.settings && typeof data.settings === 'object' ? data.settings : null;
        const cloudSettingsUpdatedAt = Number(data.settingsUpdatedAt) || 0;

        const { entriesToPush, settingsToPush } = applyMergedCloudPayload(
          cloudEntries,
          cloudSettings,
          cloudSettingsUpdatedAt
        );

        if (entriesToPush.length > 0 || settingsToPush) {
          const mergeRes = await apiFetch('/api/library/merge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              entries: entriesToPush,
              ...(settingsToPush
                ? {
                    settings: settingsToPush.settings,
                    settingsUpdatedAt: settingsToPush.updatedAt,
                  }
                : {}),
            }),
          });
          if (mergeRes.ok) {
            const mergedData = await mergeRes.json();
            setCloudStatus({
              configured: Boolean(mergedData.configured),
              connected: Boolean(mergedData.configured && mergedData.tableReady),
              tableReady: Boolean(mergedData.tableReady),
              lastSyncedAt: mergedData.lastSyncedAt || Date.now(),
              ...(typeof mergedData.error === 'string' && mergedData.error ? { error: mergedData.error } : {}),
            });
          }
        }
      } catch {
        // offline or transient failure; keep local cache intact
      } finally {
        setCloudSyncing(false);
      }
    },
    [applyMergedCloudPayload]
  );

  // Initial automatic cloud merge + cross-device focus/interval sync
  useEffect(() => {
    void syncWithCloud(true);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void syncWithCloud(false);
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncWithCloud(false);
      }
    }, 25000);

    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      clearInterval(interval);
    };
  }, [syncWithCloud]);

  const toggleBookshelf = useCallback(
    (book: UnifiedBook) => {
      const key = makeBookKey(book.source, book.id);
      const now = Date.now();
      if (key in tombstonesRef.current) {
        delete tombstonesRef.current[key];
        saveTombstones(tombstonesRef.current);
      }
      const existing = entriesRef.current.find((e) => e.key === key);
      const nextEntry: BookshelfEntry = existing
        ? {
            ...existing,
            inBookshelf: !existing.inBookshelf,
            book,
            updatedAt: now,
            deleted: false,
          }
        : {
            key,
            book,
            addedAt: now,
            lastReadAt: now,
            updatedAt: now,
            inBookshelf: true,
            deleted: false,
          };

      setEntries((prev) => {
        const has = prev.some((e) => e.key === key);
        return has
          ? prev.map((e) => (e.key === key ? nextEntry : e))
          : [nextEntry, ...prev];
      });
      pushEntryImmediate(nextEntry);
    },
    [pushEntryImmediate]
  );

  const toggleLiked = useCallback(
    (book: UnifiedBook) => {
      const key = makeBookKey(book.source, book.id);
      const now = Date.now();
      if (key in tombstonesRef.current) {
        delete tombstonesRef.current[key];
        saveTombstones(tombstonesRef.current);
      }
      const existing = entriesRef.current.find((e) => e.key === key);
      const nextEntry: BookshelfEntry = existing
        ? {
            ...existing,
            liked: !existing.liked,
            book,
            updatedAt: now,
            deleted: false,
          }
        : {
            key,
            book,
            addedAt: now,
            lastReadAt: now,
            updatedAt: now,
            inBookshelf: false,
            liked: true,
            deleted: false,
          };

      setEntries((prev) => {
        const has = prev.some((e) => e.key === key);
        return has
          ? prev.map((e) => (e.key === key ? nextEntry : e))
          : [nextEntry, ...prev];
      });
      pushEntryImmediate(nextEntry);
    },
    [pushEntryImmediate]
  );

  const recordReadingProgress = useCallback(
    (
      book: UnifiedBook,
      chapterId: string,
      chapterTitle: string,
      scrollPercent = 0
    ) => {
      const key = makeBookKey(book.source, book.id);
      const now = Date.now();
      if (key in tombstonesRef.current) {
        delete tombstonesRef.current[key];
        saveTombstones(tombstonesRef.current);
      }
      const prevChapterId = lastChapterByBookRef.current.get(key);
      const chapterChanged = prevChapterId !== undefined && prevChapterId !== chapterId;
      lastChapterByBookRef.current.set(key, chapterId);

      const existing = entriesRef.current.find((e) => e.key === key);
      const nextEntry: BookshelfEntry = existing
        ? {
            ...existing,
            book,
            lastChapterId: chapterId,
            lastChapterTitle: chapterTitle,
            scrollPercent,
            lastReadAt: now,
            updatedAt: now,
            deleted: false,
          }
        : {
            key,
            book,
            lastChapterId: chapterId,
            lastChapterTitle: chapterTitle,
            scrollPercent,
            addedAt: now,
            lastReadAt: now,
            updatedAt: now,
            inBookshelf: false,
            deleted: false,
          };

      setEntries((prev) => [nextEntry, ...prev.filter((e) => e.key !== key)]);

      if (chapterChanged || prevChapterId === undefined) {
        pushEntryImmediate(nextEntry);
      } else {
        schedulePushEntry(nextEntry, 1200);
      }
    },
    [pushEntryImmediate, schedulePushEntry]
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

  const removeEntry = useCallback(
    (key: string) => {
      const existing = entriesRef.current.find((e) => e.key === key);
      const now = Date.now();
      setEntries((prev) => prev.filter((e) => e.key !== key));
      const map = loadImportedMap();
      if (key in map) {
        delete map[key];
        writeImportedMap(map);
      }
      if (existing) {
        const tombstone: BookshelfEntry = {
          ...existing,
          inBookshelf: false,
          liked: false,
          deleted: true,
          updatedAt: now,
        };
        tombstonesRef.current[key] = tombstone;
        saveTombstones(tombstonesRef.current);
        pushEntryImmediate(tombstone);
      }
    },
    [pushEntryImmediate]
  );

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

  const updateSettings = useCallback(
    (patch: Partial<ReaderSettings>) => {
      const now = Date.now();
      settingsUpdatedAtRef.current = now;
      saveSettingsUpdatedAt(now);
      const next: ReaderSettings = { ...settingsRef.current, ...patch };
      setSettings(next);
      schedulePushSettings(next, now);
    },
    [schedulePushSettings]
  );

  const toggleTheme = useCallback(() => {
    const now = Date.now();
    settingsUpdatedAtRef.current = now;
    saveSettingsUpdatedAt(now);
    const next: ReaderSettings = {
      ...settingsRef.current,
      theme: settingsRef.current.theme === 'light' ? 'dark' : 'light',
    };
    setSettings(next);
    schedulePushSettings(next, now);
  }, [schedulePushSettings]);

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
    const now = Date.now();
    const map = new Map<string, BookshelfEntry>();
    for (const item of entriesRef.current) map.set(item.key, item);
    const importedEntries: BookshelfEntry[] = [];
    for (const item of parsed) {
      if (item && typeof item.key === 'string' && item.book) {
        const normalized: BookshelfEntry = {
          ...item,
          updatedAt: item.updatedAt || now,
          deleted: false,
        };
        if (normalized.key in tombstonesRef.current) {
          delete tombstonesRef.current[normalized.key];
        }
        const merged = mergeTwoEntries(map.get(normalized.key), normalized);
        map.set(normalized.key, merged);
        importedEntries.push(merged);
      }
    }
    saveTombstones(tombstonesRef.current);
    const nextList = Array.from(map.values()).sort((a, b) => b.lastReadAt - a.lastReadAt);
    setEntries(nextList);

    if (importedEntries.length > 0) {
      void apiFetch('/api/library/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: importedEntries }),
      }).catch(() => {});
    }
  }, []);

  return {
    entries,
    bookshelfItems: entries.filter((e) => e.inBookshelf),
    likedItems: entries.filter((e) => e.liked),
    historyItems: entries.slice(0, 20),
    settings,
    cloudStatus,
    cloudSyncing,
    syncNow: () => syncWithCloud(true),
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
