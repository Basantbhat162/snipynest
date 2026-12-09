import type { Clip, ClipFilter } from "../types/clip";

/** Rows per query. The database caps one query at 200. */
export const PAGE_SIZE = 100;
const MAX_QUERY = 200;

/** The Library's sections that list clips. Settings is not one of them. */
export type LibraryView = "recent" | "pinned" | "image" | "video" | "text" | "link" | "file" | "trash";

export interface HistorySnapshot {
  clips: Clip[];
  loading: boolean;
  error: string | null;
  /** More rows exist after the loaded ones. */
  hasMore: boolean;
  /** The view and search the clips belong to; null while a new list is loading. */
  view: { view: LibraryView; search: string } | null;
}

/** The query for one Library view. Text includes code ("words"); Recent is everything. */
export function filterFor(view: LibraryView, search: string): ClipFilter {
  const kinds: Partial<Record<LibraryView, string>> = { image: "image", video: "video", text: "words", link: "link", file: "file" };
  return {
    search: search.trim() || undefined,
    clip_type: kinds[view],
    pinned_only: view === "pinned",
    trash_only: view === "trash",
  };
}

/**
 * One endless, ordered list of clips. Rows load a page at a time as the list scrolls;
 * only the newest request may publish results, so a slow query never overwrites a newer view.
 */
export class HistoryController {
  snapshot: HistorySnapshot = { clips: [], loading: false, error: null, hasMore: false, view: null };
  private revision = 0;
  private listeners = new Set<() => void>();
  private query: (filter: ClipFilter) => Promise<Clip[]>;
  private current: { view: LibraryView; search: string } = { view: "recent", search: "" };
  constructor(query: (filter: ClipFilter) => Promise<Clip[]>) {
    this.query = query;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.snapshot;
  private publish(snapshot: HistorySnapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }
  /** Drops any request in flight. */
  invalidate() {
    this.revision++;
  }
  /** Empties the list at once, so stale rows are never actionable while a new view loads. */
  clear() {
    this.invalidate();
    this.publish({ clips: [], loading: true, error: null, hasMore: false, view: null });
  }
  private async fetch(offset: number, limit: number) {
    return this.query({ ...filterFor(this.current.view, this.current.search), limit, offset });
  }
  /** The first page of a view. */
  async load(view: LibraryView, search: string) {
    this.current = { view, search };
    const revision = ++this.revision;
    this.publish({ clips: [], loading: true, error: null, hasMore: false, view: null });
    try {
      const rows = await this.fetch(0, PAGE_SIZE + 1);
      if (revision !== this.revision) return;
      this.publish({ clips: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE, loading: false, error: null, view: { view, search } });
    } catch (error) {
      if (revision !== this.revision) return;
      this.publish({ clips: [], hasMore: false, loading: false, error: error instanceof Error ? error.message : String(error), view: null });
    }
  }
  /** The next page, appended. Rows already shown are never repeated. */
  async more() {
    const s = this.snapshot;
    if (!s.view || s.loading || !s.hasMore) return;
    const revision = ++this.revision;
    this.publish({ ...s, loading: true });
    try {
      const rows = await this.fetch(s.clips.length, PAGE_SIZE + 1);
      if (revision !== this.revision) return;
      const seen = new Set(s.clips.map((clip) => clip.id));
      const fresh = rows.slice(0, PAGE_SIZE).filter((clip) => !seen.has(clip.id));
      this.publish({ ...s, clips: [...s.clips, ...fresh], hasMore: rows.length > PAGE_SIZE, loading: false, error: null });
    } catch (error) {
      if (revision !== this.revision) return;
      this.publish({ ...s, loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  /**
   * Reloads as many rows as are shown (at least `atLeast`), keeping them on screen
   * meanwhile: used after a change, a new copy, or to reach a clip further down.
   */
  async refresh(atLeast = 0) {
    const s = this.snapshot;
    const wanted = Math.max(PAGE_SIZE, s.clips.length, atLeast);
    const revision = ++this.revision;
    this.publish({ ...s, loading: true });
    try {
      const rows: Clip[] = [];
      let more = true;
      while (more && rows.length < wanted) {
        const limit = Math.min(MAX_QUERY, wanted - rows.length + 1);
        const page = await this.fetch(rows.length, limit);
        if (revision !== this.revision) return;
        more = page.length === limit;
        rows.push(...page.slice(0, Math.min(page.length, wanted - rows.length)));
      }
      this.publish({ clips: rows, hasMore: more, loading: false, error: null, view: { ...this.current } });
    } catch (error) {
      if (revision !== this.revision) return;
      this.publish({ ...s, loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
