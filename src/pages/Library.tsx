import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueries, useInfiniteQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Search, Check, X, Plus, Copy, Pencil, Trash2, RotateCw, SlidersHorizontal, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Tag } from 'lucide-react';
import { type ShowroomProduct } from '../lib/firebase';
import {
  getLibraryProducts,
  searchLibraryPage,
  joinPages,
  getLibraryCount,
  getLibraryVariants,
  type LibraryPage,
} from '../lib/library';
import { loadLibraryIndex, fetchRecords, liveTagMembers, withLiveTags, type LibraryIndex } from '../lib/libraryIndex';
import {
  PAGE_SIZE, activeCount, canonicalTag, filtersFromParams, paramsFor, passes, searchMatcher, tagsMatching,
  sortEntries, sortFromParams, DEFAULT_SORT, type Entry, type Filters, type IndexRow, type SortKey,
} from '../lib/libraryFacets';
import { addTagToMany } from '../lib/tags';
import { useSelection } from '../lib/selection';
const PptDialog = lazy(() => import('../components/PptDialog'));
import { createCatalog, catalogUrl, EXPIRY_CHOICES } from '../lib/catalogs';
import { ProfilePicker } from '../components/ProfilePicker';
import { useCompanyProfiles } from '../lib/useCompanyProfiles';
import { forLink, type ProfileKey } from '../lib/companyProfiles';
import { currentUserEmail } from '../lib/auth';
import { thumb, heroImage, orderedImages } from '../lib/img';
import { NewProduct, type NewProductInitial } from '../components/NewProduct';
import { PhotoDrop } from '../components/PhotoDrop';
import { PhotoOrder } from '../components/PhotoOrder';
import { SlidePreview } from '../components/SlidePreview';
import type { SlideLayout } from '../lib/deckSlots';
import { EditProduct } from '../components/EditProduct';
import { deleteProduct, restoreProduct, rotatePhoto } from '../lib/productEdit';
import { useRotate, RotateButton } from '../components/Rotate';
import { CutoutButton, CutoutWorking, CutoutBar, CutoutTouch, TouchUpButton, EditPhotoButton, CutoutEdit } from '../components/PhotoCutout';
import { useCutout, ROUND_BUTTON } from '../lib/useCutout';
import { RoomSettingButton, RoomSettingRound, RoomSettingDialog, RoomRow } from '../components/RoomSetting';
import { useTabActive } from '../lib/tabContext';
import { useDeliveries, type Delivery, type LibraryDelivery } from '../lib/sendTo';
import type { Slot } from '../lib/photoSlots';
import { TrainingButton } from '../components/TrainingButton';
import { TearsheetButton } from '../components/TearsheetButton';
import { FilterButton, FilterPanel, ActiveFilters, SortSelect } from '../components/LibraryFilters';
import { TagChips, TagEditor, TagInput } from '../components/TagEditor';

/**
 * The library grid.
 *
 * Normally everything runs on the library index (lib/libraryIndex.ts): search,
 * filters, counts and numbered pages over both collections, with only the 60
 * records of each page on screen read in full. Pages load one after another
 * as she scrolls (infinite scroll), a sticky bar says which page is in view
 * and jumps to any page. Search, filters and page live in the URL (only while
 * the Library tab is in front), so a filtered view can be shared.
 *
 * If the index cannot be read, the older path takes over: server search on
 * showroom_products plus the archive prefix query, browse = newest 200.
 */
export function Library() {
  const location = useLocation();
  // The URL this page opened with, when it opened on the Library tab itself.
  const [initial] = useState(() => new URLSearchParams(location.pathname === '/' ? location.search : ''));
  const [term, setTerm] = useState(() => initial.get('q') || '');
  const [debounced, setDebounced] = useState(() => (initial.get('q') || '').trim());
  const [filters, setFilters] = useState<Filters>(() => filtersFromParams(initial));
  const [sort, setSort] = useState<SortKey>(() => sortFromParams(initial));
  const [open, setOpen] = useState<ShowroomProduct | null>(null);
  /** Opened from a card's Edit photo: the preview opens straight into the photo editor. */
  const [editOnOpen, setEditOnOpen] = useState(false);
  // null: closed. An object: open, prefilled from it (empty for a fresh design).
  const [creating, setCreating] = useState<NewProductInitial | null>(null);
  // The design a new colour variant is being added to.
  const [addingVariant, setAddingVariant] = useState<ShowroomProduct | null>(null);
  const [editing, setEditing] = useState<ShowroomProduct | null>(null);
  // Photos sent from Background Removal into New design, and who to tell
  // when the design is created (or the form is closed without creating it).
  const [incoming, setIncoming] = useState<{ nonce: number; slots: Slot[] } | null>(null);
  const waiting = useRef<Extract<LibraryDelivery, { action: 'new' }>[]>([]);
  // The last design deleted, offered back for a few seconds.
  const [undo, setUndo] = useState<ShowroomProduct | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const tray = useSelection();
  const navigate = useNavigate();
  const tabActive = useTabActive();
  const qc = useQueryClient();

  // ------------------------------------------------------------- the index
  const indexQ = useQuery({
    queryKey: ['library-index'],
    queryFn: loadLibraryIndex,
    staleTime: Infinity,
    retry: 1,
  });
  const index = indexQ.data;
  const legacy = indexQ.isError;
  /** Records were added, deleted or renamed: re-read the index (6 reads plus what changed since the build). */
  const refreshIndex = useCallback(() => { qc.invalidateQueries({ queryKey: ['library-index'] }); }, [qc]);

  function afterRotate(p: ShowroomProduct) {
    if (tray.has(p.id)) tray.replace(p);
    qc.invalidateQueries({ queryKey: ['library'] });
    // colourway tiles in an open preview show each record's hero
    qc.invalidateQueries({ queryKey: ['variants'] });
  }

  // A slide layout saved from the preview. Merged into the copies on screen
  // and in the tray rather than replacing them, so a photo reorder saved in
  // the meantime is not undone by an older copy.
  function afterLayout(id: string, slideLayout: SlideLayout | undefined) {
    setOpen((cur) => (cur && cur.id === id ? { ...cur, slideLayout } : cur));
    const inTray = tray.items.find((x) => x.id === id);
    if (inTray) tray.replace({ ...inTray, slideLayout });
    qc.invalidateQueries({ queryKey: ['library'] });
    qc.invalidateQueries({ queryKey: ['variants'] });
  }

  function afterDelete(p: ShowroomProduct) {
    setOpen(null);
    if (tray.has(p.id)) tray.toggle(p);
    setUndo(p);
    qc.invalidateQueries({ queryKey: ['library'] });
    qc.invalidateQueries({ queryKey: ['variants'] });
    refreshIndex();
  }

  /** Tags changed on these records: lay them over the index at once, no re-read needed. */
  const afterTags = useCallback((changed: ShowroomProduct[], tag: string) => {
    const byId = new Map(changed.map((p) => [p.id, p.tags || []]));
    qc.setQueryData<LibraryIndex>(['library-index'], (old) => old && {
      ...old,
      tags: old.tags.includes(tag) || !changed.some((p) => p.tags?.includes(tag)) ? old.tags : [...old.tags, tag].sort((a, b) => a.localeCompare(b)),
      entries: old.entries.map((e) => {
        const t = byId.get(e.row.i);
        return t ? { ...e, tags: t, row: { ...e.row, tg: t } } : e;
      }),
    });
    qc.invalidateQueries({ queryKey: ['tag-live', tag] });
    qc.invalidateQueries({ queryKey: ['library'] });
    changed.forEach((p) => { if (tray.has(p.id)) tray.replace(p); });
    setOpen((cur) => (cur && byId.has(cur.id) ? { ...cur, tags: byId.get(cur.id) } : cur));
  }, [qc, tray]);

  const onDelivery = useCallback((d: Delivery) => {
    if (d.to !== 'library') return;
    if (d.action === 'open') {
      setOpen(d.product);
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['variants'] });
      return;
    }
    waiting.current.push(d);
    setCreating((c) => c || {});
    setIncoming({ nonce: Date.now() + Math.random(), slots: d.slots });
  }, [qc]);
  useDeliveries('library', onDelivery);
  const settleWaiting = (p: ShowroomProduct | null) => {
    const list = waiting.current;
    waiting.current = [];
    setIncoming(null);
    list.forEach((d) => (p ? d.onCreated(p) : d.onCancel()));
  };

  useEffect(() => {
    const t = setTimeout(() => setDebounced(term.trim()), 150);
    return () => clearTimeout(t);
  }, [term]);

  // ------------------------------------------------------------- search, tags, filters
  const tagHits = useMemo(() => (index ? tagsMatching(debounced, index.tags) : []), [index, debounced]);
  // Tags in a filter or matched by the search are read live, so a tag added a
  // minute ago (by anyone) already counts, whatever the index says.
  const liveTags = useMemo(() => [...new Set([...filters.tag, ...tagHits])].sort(), [filters.tag, tagHits]);
  const liveQs = useQueries({
    queries: liveTags.map((t) => ({
      queryKey: ['tag-live', t],
      queryFn: () => liveTagMembers(t),
      staleTime: 30_000,
      enabled: !!index,
    })),
  });
  const liveKey = liveQs.map((q, i) => `${liveTags[i]}@${q.dataUpdatedAt}`).join('|');
  const entries = useMemo(() => {
    if (!index) return [];
    const live = new Map<string, { ids: string[]; rows: IndexRow[] }>();
    liveQs.forEach((q, i) => { if (q.data) live.set(liveTags[i], q.data); });
    return withLiveTags(index.entries, live);
    // liveKey stands for liveQs, whose array identity changes every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, liveKey]);
  // Chips show tags some rug carries now; the autocomplete keeps every tag ever used.
  const tagsInUse = useMemo(() => {
    const seen = new Set<string>();
    for (const e of entries) e.tags.forEach((t) => seen.add(t));
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [entries]);
  const matched = useMemo(() => {
    if (!debounced) return entries;
    const found = entries.filter(searchMatcher(debounced, tagHits));
    if (!tagHits.length) return found;
    // A term that names a tag: the rugs carrying it come first, then rugs
    // that only mention the word somewhere in their text.
    const hit = new Set(tagHits);
    const tagged = found.filter((e) => e.tags.some((t) => hit.has(t)));
    return tagged.length ? [...tagged, ...found.filter((e) => !e.tags.some((t) => hit.has(t)))] : found;
  }, [entries, debounced, tagHits]);
  // An explicit sort orders the whole result set, live tag hits included (all
  // in memory, never partial); the default keeps tagged rugs first for a tag search.
  const results = useMemo(() => {
    const list = matched.filter((e) => passes(e, filters));
    if (sort !== DEFAULT_SORT || !tagHits.length) return sortEntries(list, sort);
    const hit = new Set(tagHits);
    const isTagged = (e: Entry) => e.tags.some((t) => hit.has(t));
    return [...sortEntries(list.filter(isTagged), sort), ...sortEntries(list.filter((e) => !isTagged(e)), sort)];
  }, [matched, filters, sort, tagHits]);
  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const tagsLoading = liveQs.some((q) => q.isLoading);

  // ------------------------------------------------------------- pages
  const [start, setStart] = useState(() => Math.max(1, Number(initial.get('page')) || 1));
  const [loaded, setLoaded] = useState(1);
  const [visible, setVisible] = useState(start);
  const queryKey = `${debounced}\u0000${JSON.stringify(filters)}\u0000${sort}`;
  const firstKey = useRef(queryKey);
  useEffect(() => {
    if (firstKey.current === queryKey) return;
    firstKey.current = '';
    setStart(1); setLoaded(1); setVisible(1);
  }, [queryKey]);
  // A shared link can point past the end once records are gone.
  useEffect(() => {
    if (index && start > totalPages) { setStart(totalPages); setLoaded(1); setVisible(totalPages); }
  }, [index, start, totalPages]);

  const pageNums = useMemo(() => {
    const last = Math.min(start + loaded - 1, totalPages);
    return Array.from({ length: Math.max(0, last - start + 1) }, (_, i) => start + i);
  }, [start, loaded, totalPages]);
  const idsOf = useCallback((p: number) => results.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE).map((e) => e.row.i), [results]);
  const pageQs = useQueries({
    queries: pageNums.map((p) => {
      const ids = idsOf(p);
      return {
        queryKey: ['library', 'page', ids],
        queryFn: () => fetchRecords(ids),
        enabled: !!index && ids.length > 0,
        staleTime: 60_000,
        placeholderData: p === start ? keepPreviousData : undefined,
      };
    }),
  });
  const pages = pageNums.map((p, i) => ({ n: p, items: pageQs[i]?.data || [], loading: !pageQs[i]?.data, placeholder: !!pageQs[i]?.isPlaceholderData }));
  const lastPage = pageNums[pageNums.length - 1] || start;

  const pageEls = useRef(new Map<number, HTMLElement>());
  const resultsTop = useRef<HTMLDivElement>(null);
  function goTo(p: number) {
    const n = Math.min(Math.max(1, Math.round(p) || 1), totalPages);
    const el = pageEls.current.get(n);
    if (el && pageNums.includes(n)) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); setVisible(n); return; }
    setStart(n); setLoaded(1); setVisible(n);
    requestAnimationFrame(() => resultsTop.current?.scrollIntoView({ block: 'start' }));
  }

  /** A new order starts at page 1, so take the grid back to its top if she had scrolled down. */
  function changeSort(next: SortKey) {
    if (next === sort) return;
    setSort(next);
    requestAnimationFrame(() => {
      const el = resultsTop.current;
      if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
    });
  }

  // Which page is in view: the last loaded page whose top has passed a line
  // 40% down the window (the first loaded page while above it). Worked out on
  // scroll, in any scroll container (the shell scrolls each tab panel itself).
  useEffect(() => {
    if (!index || !tabActive) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const line = window.innerHeight * 0.4;
      let cur = pageNums[0];
      for (const n of pageNums) {
        const el = pageEls.current.get(n);
        if (el && el.getBoundingClientRect().top <= line) cur = n;
      }
      if (cur) setVisible(cur);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(measure); };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => { document.removeEventListener('scroll', onScroll, { capture: true }); if (raf) cancelAnimationFrame(raf); };
  }, [index, tabActive, pageNums]);

  // Infinite scroll: the next page loads when the end comes within a screen.
  const sentinel = useRef<HTMLDivElement>(null);
  const lastReady = !!pageQs[pageQs.length - 1]?.data;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !index || !lastReady || lastPage >= totalPages) return;
    const io = new IntersectionObserver(
      (list) => { if (list.some((e) => e.isIntersecting)) setLoaded((c) => c + 1); },
      { root: scrollParent(el), rootMargin: '0px 0px 1200px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [index, lastReady, lastPage, totalPages]);

  // ------------------------------------------------------------- URL
  // Only while Library is the tab in front: it stays mounted behind others.
  const written = useRef<string>(location.pathname === '/' ? location.search.replace(/^\?/, '') : '');
  useEffect(() => {
    if (!tabActive || location.pathname !== '/') return;
    const qs = paramsFor(filters, debounced, index ? visible : 1, sort).toString();
    if (qs === written.current) return;
    written.current = qs;
    navigate({ pathname: '/', search: qs ? `?${qs}` : '' }, { replace: true });
  }, [filters, debounced, sort, visible, index, tabActive, location.pathname, navigate]);
  // Back / forward to another filtered view.
  useEffect(() => {
    if (!tabActive || location.pathname !== '/') return;
    const qs = location.search.replace(/^\?/, '');
    if (qs === written.current) return;
    written.current = qs;
    const p = new URLSearchParams(qs);
    setTerm(p.get('q') || ''); setDebounced((p.get('q') || '').trim());
    setFilters(filtersFromParams(p));
    setSort(sortFromParams(p));
    const pg = Math.max(1, Number(p.get('page')) || 1);
    firstKey.current = `${(p.get('q') || '').trim()}\u0000${JSON.stringify(filtersFromParams(p))}\u0000${sortFromParams(p)}`;
    setStart(pg); setLoaded(1); setVisible(pg);
  }, [location.search, location.pathname, tabActive]);

  // ------------------------------------------------------------- the older path
  useEffect(() => { if (legacy) fetch('/api/search?warm=1').catch(() => {}); }, [legacy]);
  const { data: statsTotal } = useQuery({ queryKey: ['library-count'], queryFn: getLibraryCount, enabled: legacy });
  const old = useInfiniteQuery({
    queryKey: ['library', 'legacy', debounced],
    queryFn: ({ pageParam }): Promise<LibraryPage> =>
      debounced
        ? searchLibraryPage(debounced, pageParam)
        : getLibraryProducts(200).then((items) => ({ items, nextOffset: null })),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    placeholderData: keepPreviousData,
    enabled: legacy,
  });
  const oldProducts = useMemo(() => (old.data ? joinPages(old.data.pages) : []), [old.data]);
  const oldSentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = oldSentinel.current;
    if (!legacy || !el || !old.hasNextPage || old.isFetchingNextPage) return;
    const io = new IntersectionObserver((list) => { if (list.some((e) => e.isIntersecting)) old.fetchNextPage(); },
      { root: scrollParent(el), rootMargin: '0px 0px 1200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [legacy, old, oldProducts.length]);

  // ------------------------------------------------------------- what is on screen
  const shown = useMemo(
    () => (legacy ? oldProducts.filter((p) => !filters.photos || !heroImage(p)) : pages.flatMap((p) => p.items)),
    [legacy, oldProducts, filters.photos, pages]
  );
  const allShownSelected = shown.length > 0 && shown.every((p) => tray.has(p.id));
  const total = index ? index.entries.length : statsTotal;
  const firstShown = (start - 1) * PAGE_SIZE + 1;
  const lastShown = Math.min(lastPage * PAGE_SIZE, results.length);
  const refreshing = index ? pageQs.some((q) => q.isFetching && q.isPlaceholderData) || tagsLoading : old.isFetching && !old.isFetchingNextPage;
  const loadingFirst = index ? pages.length > 0 && pages[0].loading && !pages[0].placeholder && results.length > 0 : old.isLoading || indexQ.isLoading;

  const card = (p: ShowroomProduct) => (
    <Card
      key={p.id}
      product={p}
      selected={tray.has(p.id)}
      onToggle={() => tray.toggle(p)}
      onOpen={() => { setEditOnOpen(false); setOpen(p); }}
      onEditPhoto={() => { setEditOnOpen(true); setOpen(p); }}
      onEdit={() => setEditing(p)}
      onRotated={afterRotate}
      onDelete={async () => { await deleteProduct(p); afterDelete(p); }}
    />
  );
  const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-[26px] sm:grid-cols-[repeat(auto-fill,minmax(178px,1fr))] sm:gap-x-[22px] sm:gap-y-[30px]';

  return (
    <div className="flex min-h-full flex-col bg-white text-neutral-900">

      <div className="mx-auto w-full max-w-[1400px] px-4 sm:px-7">
        <div className="flex justify-end">
          <TrainingButton videoId="library" className="-mb-4 mt-5" />
        </div>
        <label
          className={
            'mt-8 flex items-center gap-4 rounded-md border bg-white px-5 transition-colors ' +
            (term
              ? 'border-[#2F4C69]'
              : 'border-neutral-200 hover:border-neutral-300 focus-within:border-[#2F4C69]')
          }
        >
          <Search className="h-[22px] w-[22px] shrink-0 text-neutral-400" strokeWidth={1.6} />
          <input
            autoFocus
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            aria-label="Search designs by name, number, colour, material or tag"
            placeholder={`Search ${total ? `${total.toLocaleString()} ` : ''}designs by name, number or tag`}
            className="w-full border-0 bg-transparent py-[18px] text-[19px] outline-none placeholder:text-neutral-400"
          />
          {term && (
            <button
              onClick={() => setTerm('')}
              aria-label="Clear search"
              className="shrink-0 rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          )}
        </label>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-5">
          <button
            onClick={() => setCreating({})}
            className="flex items-center gap-1.5 rounded-sm bg-[#2F4C69] px-3 py-1.5 text-[12.5px] font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={3} /> New design
          </button>
          <Chip on={filters.photos} onClick={() => setFilters({ ...filters, photos: !filters.photos })}>
            Needs photos
          </Chip>
          {!!tagsInUse.length && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="group" aria-label="Filter by tag">
              <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-400">
                <Tag className="h-3 w-3" aria-hidden="true" /> Tags
              </span>
              {tagsInUse.map((t) => (
                <Chip key={t} on={filters.tag.includes(t)}
                  onClick={() => setFilters({ ...filters, tag: filters.tag.includes(t) ? filters.tag.filter((x) => x !== t) : [...filters.tag, t] })}>
                  {t}
                </Chip>
              ))}
            </div>
          )}

          <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-neutral-500">
            {index && <SortSelect id="library-sort" value={sort} onChange={changeSort} className="hidden sm:flex" />}
            <span aria-live="polite">
              {index
                ? results.length
                  ? `Showing ${firstShown === 1 ? '' : `${firstShown.toLocaleString()} to `}${lastShown.toLocaleString()} of ${results.length.toLocaleString()}`
                  : ''
                : legacy ? `${shown.length} shown` : 'Loading the library…'}
            </span>
            {shown.length > 0 && (
              <button
                onClick={() => shown.forEach((p) => { if (tray.has(p.id) === allShownSelected) tray.toggle(p); })}
                className="font-semibold text-[#2F4C69] hover:underline"
              >
                {allShownSelected ? 'Unselect all' : `Select all ${shown.length}`}
              </button>
            )}
          </span>
        </div>
        {index && <ActiveFilters filters={filters} onChange={setFilters} />}
        {legacy && (
          <p className="pt-3 text-[12.5px] text-[#98671A]">Filters, sorting and page numbers are not available right now. Search still works.</p>
        )}
      </div>

      {index && results.length > PAGE_SIZE && (
        <PageBar page={visible} pages={totalPages} onGo={goTo} />
      )}

      <div ref={resultsTop} className="relative mx-auto w-full max-w-[1400px] flex-1 scroll-mt-16 px-4 sm:px-7">
        <ProgressBar on={refreshing && !loadingFirst} />
        {loadingFirst ? (
          <SkeletonGrid />
        ) : index ? (
          !results.length ? (
            <p className="py-16 text-center text-sm text-neutral-400">
              {debounced ? `Nothing matches “${debounced}”${activeCount(filters) ? ' with these filters' : ''}.` : activeCount(filters) ? 'Nothing matches these filters.' : 'Nothing here.'}
            </p>
          ) : (
            <>
              {start > 1 && (
                <div className="pt-6 text-center">
                  <button onClick={() => { setStart(start - 1); setLoaded(loaded + 1); }}
                    className="min-h-10 rounded-sm border border-neutral-200 px-4 text-[13px] font-semibold text-[#2F4C69] hover:border-neutral-400">
                    Show page {start - 1}
                  </button>
                </div>
              )}
              {pages.map((pg) => (
                <section
                  key={pg.n}
                  data-page={pg.n}
                  ref={(el) => { if (el) pageEls.current.set(pg.n, el); else pageEls.current.delete(pg.n); }}
                  aria-label={`Page ${pg.n} of ${totalPages}`}
                  className="scroll-mt-16"
                >
                  {(pg.n !== start || start > 1) && (
                    <div className="flex items-center gap-3 pt-6 text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-400">
                      <span>Page {pg.n}</span><span className="h-px flex-1 bg-neutral-100" />
                    </div>
                  )}
                  {pg.loading && !pg.placeholder ? (
                    <SkeletonGrid rows={6} />
                  ) : (
                    <div aria-busy={pg.placeholder} className={GRID + ' py-6 transition-opacity duration-150 ' + (pg.placeholder ? 'opacity-60' : '')}>
                      {pg.items.map(card)}
                    </div>
                  )}
                </section>
              ))}
              {lastPage < totalPages && (
                <div ref={sentinel} className="pb-10 text-center text-[12.5px] text-neutral-400">
                  {lastReady ? ' ' : 'Loading more…'}
                </div>
              )}
            </>
          )
        ) : !shown.length && !old.hasNextPage ? (
          <p className={'py-16 text-center text-sm text-neutral-400 transition-opacity ' + (old.isPlaceholderData ? 'opacity-50' : '')}>
            {debounced ? `Nothing matches “${debounced}”.` : 'Nothing here.'}
          </p>
        ) : (
          <>
            <div aria-busy={refreshing} className={GRID + ' py-8 transition-opacity duration-150 ' + (old.isPlaceholderData ? 'opacity-60' : '')}>
              {shown.map(card)}
            </div>
            {old.hasNextPage && (
              <div ref={oldSentinel} className="pb-10 text-center text-[12.5px] text-neutral-400">
                {old.isFetchingNextPage ? 'Loading more…' : ' '}
              </div>
            )}
          </>
        )}
      </div>

      <div className="pointer-events-none sticky bottom-0 z-30">
        {index && (
          <div className="flex justify-end px-4 pb-4 sm:px-7">
            <FilterButton ref={filterButton} count={activeCount(filters)} open={filtersOpen}
              onClick={() => setFiltersOpen(true)} controls="library-filters" />
          </div>
        )}
        <div className="pointer-events-auto">
          <Tray onDone={(id) => navigate(`/links?new=${id}`)} onRotated={afterRotate}
            knownTags={index?.tags || []} onTagged={afterTags} />
        </div>
      </div>
      {filtersOpen && index && (
        <FilterPanel id="library-filters" entries={matched} applied={filters} onApply={setFilters}
          sort={sort} onSort={changeSort}
          onClose={() => setFiltersOpen(false)} returnFocus={filterButton} />
      )}
      {open && (
        <Detail
          key={open.id}
          product={open}
          editOnOpen={editOnOpen}
          knownTags={index?.tags || []}
          onTagged={afterTags}
          onClose={() => setOpen(null)}
          // Only the preview still open on that record is updated: a save that
          // finishes after the dialog closed must not open it again.
          onChanged={(p) => { setOpen((cur) => (cur && cur.id === p.id ? p : cur)); afterRotate(p); }}
          onLayoutSaved={afterLayout}
          onEdit={(p) => setEditing(p)}
          onDeleted={afterDelete}
          onOpenVariant={(p) => setOpen(p)}
          onAddVariant={(p) => { setOpen(null); setAddingVariant(p); }}
          onCopy={(p) => {
            setOpen(null);
            setCreating({
              construction: p.construction, materials: p.materials,
              color: p.color, size: p.size, gsm: p.gsm,
            });
          }}
        />
      )}
      {editing && (
        <EditProduct
          product={editing}
          onClose={() => setEditing(null)}
          onSaved={(p) => {
            setEditing(null);
            // Reopen the detail only if the edit started there.
            if (open) setOpen(p);
            qc.invalidateQueries({ queryKey: ['library'] });
            qc.invalidateQueries({ queryKey: ['variants'] });
            refreshIndex();
          }}
        />
      )}
      {undo && (
        <UndoToast
          product={undo}
          onDone={() => setUndo(null)}
          onRestored={() => { setUndo(null); qc.invalidateQueries({ queryKey: ['library'] }); refreshIndex(); }}
        />
      )}
      {creating && (
        <NewProduct
          initial={creating}
          incoming={incoming}
          onClose={() => { setCreating(null); settleWaiting(null); }}
          onCreated={(p) => {
            setCreating(null);
            settleWaiting(p);
            qc.invalidateQueries({ queryKey: ['library'] });
            qc.invalidateQueries({ queryKey: ['variants'] });
            refreshIndex();
            setOpen(p);
          }}
          onOpenExisting={(p) => { setCreating(null); settleWaiting(null); setOpen(p); }}
        />
      )}
      {addingVariant && (
        <NewProduct
          variantOf={addingVariant}
          onClose={() => { setOpen(addingVariant); setAddingVariant(null); }}
          onCreated={(p) => {
            setAddingVariant(null);
            qc.invalidateQueries({ queryKey: ['library'] });
            qc.invalidateQueries({ queryKey: ['variants'] });
            refreshIndex();
            setOpen(p);
          }}
          onOpenExisting={(p) => { setAddingVariant(null); setOpen(p); }}
        />
      )}
    </div>
  );
}

/**
 * The element that scrolls this one. The shell scrolls each tab panel itself,
 * and an observer on the window would have its margin clipped by that panel,
 * so the next page only started loading once the very end was on screen.
 */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
}

/**
 * Which page is in view, and a way to any other: first, previous, next, last
 * and a page number box. Sticky, so it stays at hand while scrolling.
 */
function PageBar({ page, pages, onGo }: { page: number; pages: number; onGo: (p: number) => void }) {
  const [typed, setTyped] = useState('');
  const btn = 'grid h-10 w-10 place-items-center rounded text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-30 disabled:hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]';
  return (
    <nav aria-label="Pages" className="sticky top-0 z-20 mt-4 border-y border-neutral-100 bg-white/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center gap-1 px-4 py-1.5 sm:px-7">
        <button className={btn} onClick={() => onGo(1)} disabled={page <= 1} aria-label="First page"><ChevronsLeft className="h-4 w-4" /></button>
        <button className={btn} onClick={() => onGo(page - 1)} disabled={page <= 1} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
        <span className="px-2 text-[13px] tabular-nums text-neutral-700" aria-live="polite" aria-atomic="true">
          Page <b>{page.toLocaleString()}</b> of {pages.toLocaleString()}
        </span>
        <button className={btn} onClick={() => onGo(page + 1)} disabled={page >= pages} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
        <button className={btn} onClick={() => onGo(pages)} disabled={page >= pages} aria-label="Last page"><ChevronsRight className="h-4 w-4" /></button>
        <form className="ml-auto flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (typed) { onGo(Number(typed)); setTyped(''); } }}>
          <label className="flex items-center gap-2 text-[12.5px] text-neutral-500">
            Go to page
            <input inputMode="numeric" pattern="[0-9]*" value={typed}
              onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
              className="h-9 w-16 rounded-sm border border-neutral-300 px-2 text-[13px] text-neutral-900 outline-none focus:border-[#2F4C69]" />
          </label>
          <button type="submit" disabled={!typed}
            className="h-9 rounded-sm border border-neutral-200 px-3 text-[12.5px] font-semibold hover:border-neutral-400 disabled:opacity-40">Go</button>
        </form>
      </div>
    </nav>
  );
}

/** A thin sweep along the top of the results while a search is in flight. */
function ProgressBar({ on }: { on: boolean }) {
  return (
    <div
      role="progressbar"
      aria-label="Searching"
      aria-hidden={!on}
      className={
        'pointer-events-none absolute inset-x-7 top-3 h-[2px] overflow-hidden rounded-full bg-[#2F4C69]/10 transition-opacity duration-200 ' +
        (on ? 'opacity-100' : 'opacity-0')
      }
    >
      <div className="h-full w-1/3 animate-[em-sweep_1.1s_ease-in-out_infinite] rounded-full bg-[#2F4C69]" />
    </div>
  );
}

/** Placeholder tiles shaped like Card, for the first load when nothing is on screen yet. */
function SkeletonGrid({ rows = 18 }: { rows?: number }) {
  return (
    <div
      aria-label="Loading designs"
      className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-[26px] py-8 sm:grid-cols-[repeat(auto-fill,minmax(178px,1fr))] sm:gap-x-[22px] sm:gap-y-[30px]"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="animate-pulse">
          <div className="aspect-[4/5] rounded-sm bg-neutral-100" />
          <div className="mt-3 h-3.5 w-3/4 rounded-sm bg-neutral-100" />
          <div className="mt-1.5 h-2.5 w-1/2 rounded-sm bg-neutral-100" />
          <div className="mt-2 h-2.5 w-1/3 rounded-sm bg-neutral-100" />
        </div>
      ))}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={
        'border-b-[1.5px] pb-0.5 text-[13px] transition-colors ' +
        (on
          ? 'border-[#2F4C69] font-semibold text-neutral-900'
          : 'border-transparent text-neutral-400 hover:text-neutral-700')
      }
    >
      {children}
    </button>
  );
}

function Card({
  product, selected, onToggle, onOpen, onEditPhoto, onEdit, onDelete, onRotated,
}: {
  product: ShowroomProduct; selected: boolean; onToggle: () => void; onOpen: () => void; onEditPhoto: () => void;
  onEdit: () => void; onDelete: () => Promise<void>; onRotated: (p: ShowroomProduct) => void;
}) {
  const hasPhoto = !!product.firebaseUrl;
  const hero = heroImage(product);
  const turn = useRotate(product, hero, onRotated);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function remove() {
    setDeleting(true); setFailed(false);
    try { await onDelete(); }
    catch { setFailed(true); setDeleting(false); }
  }

  const iconCls =
    'grid h-7 w-7 place-items-center rounded bg-white/95 shadow-[0_1px_2px_rgba(0,0,0,0.15)] transition-colors';
  return (
    <div className="group">
      <div
        className={
          'relative aspect-[4/5] overflow-hidden rounded-sm bg-white transition-shadow ' +
          (selected
            ? 'shadow-[0_0_0_2px_#2F4C69]'
            : 'shadow-[inset_0_0_0_1px_rgba(0,0,0,0.05)] group-hover:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.14)]')
        }
      >
        {/* The image opens the detail. The checkbox selects. Two jobs, two targets. */}
        <button onClick={onOpen} className="block h-full w-full" aria-label={`Open ${product.displayName}`}>
          {hasPhoto ? (
            <img src={thumb(hero, 420)} alt={product.displayName} loading="lazy"
              style={turn.style} className="h-full w-full object-contain" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-[11px] text-neutral-400">
              No photo
            </span>
          )}
        </button>

        <button
          onClick={(e) => { e.stopPropagation(); onToggle(); }}
          role="checkbox"
          aria-checked={selected}
          aria-label={selected ? `Unselect ${product.displayName}` : `Select ${product.displayName}`}
          className={
            'absolute left-2 top-2 grid h-6 w-6 place-items-center rounded border transition-colors ' +
            (selected
              ? 'border-[#2F4C69] bg-[#2F4C69] text-white'
              : 'border-neutral-300 bg-white/95 text-transparent hover:border-neutral-500')
          }
        >
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        </button>

        {/* Always visible on touch screens, on hover with a mouse. */}
        <div className={
          'absolute right-2 top-2 flex gap-1.5 transition-opacity ' +
          (turn.busy ? 'opacity-100' : 'opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-within:opacity-100')
        }>
          {hasPhoto && (
            <RotateButton onClick={turn.rotate} busy={turn.busy} label="Turn the main photo 90° clockwise"
              className={iconCls + ' text-neutral-600 hover:text-[#2F4C69] disabled:text-[#2F4C69]'} />
          )}
          {hasPhoto && (
            <button onClick={(e) => { e.stopPropagation(); onEditPhoto(); }}
              aria-label={`Edit the main photo of ${product.displayName}`} title="Edit photo: skew, crop, colour, brightness"
              className={iconCls + ' text-neutral-600 hover:text-[#2F4C69]'}>
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
          )}
          <button onClick={(e) => { e.stopPropagation(); onEdit(); }}
            aria-label={`Edit ${product.displayName}`} title="Edit design details"
            className={iconCls + ' text-neutral-600 hover:text-[#2F4C69]'}>
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button onClick={(e) => { e.stopPropagation(); setConfirming(true); }}
            aria-label={`Delete ${product.displayName}`} title="Delete"
            className={iconCls + ' text-neutral-600 hover:text-red-700'}>
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {turn.error && (
          <p role="alert" className="absolute inset-x-0 bottom-0 bg-red-700/90 px-2 py-1 text-[11px] text-white">
            {turn.error}
          </p>
        )}

        {confirming && (
          <div role="alertdialog" aria-label={`Delete ${product.displayName}?`}
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white/90 p-3 text-center backdrop-blur-[1px]">
            <span className="text-[13px] font-semibold text-neutral-900">
              {failed ? 'Could not delete it.' : 'Delete this design?'}
            </span>
            <div className="flex gap-2">
              <button onClick={() => { setConfirming(false); setFailed(false); }} disabled={deleting}
                className="rounded-sm border border-neutral-300 bg-white px-3 py-1.5 text-[12.5px] hover:border-neutral-500">
                Cancel
              </button>
              <button onClick={remove} disabled={deleting} autoFocus
                className="rounded-sm bg-red-700 px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-60">
                {deleting ? 'Deleting…' : failed ? 'Try again' : 'Delete'}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="pt-3">
        <button onClick={onOpen} className="block text-left text-sm font-semibold leading-tight hover:underline">
          {product.displayName}
        </button>
        {product.styleNumber && product.styleNumber !== product.displayName && (
          <div className="font-mono text-[10.5px] text-neutral-400">{product.styleNumber}</div>
        )}
        {(product.construction || product.materials || product.color || product.size) && (
          <div className="mt-1 text-[11.5px] leading-snug text-neutral-500">
            {[product.construction, product.materials].filter(Boolean).join(' · ')}
            {(product.construction || product.materials) && (product.color || product.size) ? <br /> : null}
            {[product.color, product.size].filter(Boolean).join(' · ')}
          </div>
        )}
        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-neutral-500">
          <i className={'h-[5px] w-[5px] shrink-0 rounded-full ' + (hasPhoto ? 'bg-[#4C7459]' : 'bg-[#98671A]')} />
          {hasPhoto ? 'Photo ready' : 'Needs photo'}
        </div>
        <TagChips tags={product.tags} />
      </div>
    </div>
  );
}

function Detail({ product, editOnOpen, knownTags, onTagged, onClose, onChanged, onLayoutSaved, onCopy, onEdit, onDeleted, onOpenVariant, onAddVariant }: {
  product: ShowroomProduct; editOnOpen?: boolean; onClose: () => void; onChanged?: (p: ShowroomProduct) => void;
  knownTags: string[]; onTagged: (changed: ShowroomProduct[], tag: string) => void;
  onLayoutSaved?: (id: string, layout: SlideLayout | undefined) => void;
  onCopy?: (p: ShowroomProduct) => void;
  onOpenVariant?: (p: ShowroomProduct) => void;
  onAddVariant?: (p: ShowroomProduct) => void;
  onEdit?: (p: ShowroomProduct) => void;
  onDeleted?: (p: ShowroomProduct) => void;
}) {
  const tray = useSelection();
  const selected = tray.has(product.id);
  const [shot, setShot] = useState(heroImage(product));
  // Follow the hero when the product is replaced after an edit.
  // Keep the photo being viewed when the design saves (a reorder or a turn);
  // a turned photo has a new address, so follow it by its position.
  const shotAt = useRef(-1);
  useEffect(() => {
    const g = orderedImages(product);
    setShot((s) => (g.includes(s) ? s : g[shotAt.current] || heroImage(product)));
    shotAt.current = -1;
  }, [product]);
  const turn = useRotate(product, shot, (p) => {
    shotAt.current = orderedImages(product).indexOf(shot);
    onChanged?.(p);
  });
  // Remove background / Restore original on the photo being viewed. The new
  // file has a new address, so the view follows it by its position.
  const cut = useCutout(product, shot, (p, at) => {
    shotAt.current = at;
    onChanged?.(p);
  });
  // A card's Edit photo opens the preview straight into the editor, once.
  const editStarted = useRef(false);
  useEffect(() => {
    if (!editOnOpen || editStarted.current) return;
    editStarted.current = true;
    void cut.edit();
  }, [editOnOpen, cut]);
  const [roomOpen, setRoomOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  async function remove() {
    setDeleting(true); setDeleteError('');
    try {
      await deleteProduct(product);
      onDeleted?.(product);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Could not delete it.');
    } finally {
      setDeleting(false);
    }
  }

  const { data: variants = [] } = useQuery({
    queryKey: ['variants', product.baseStyleNumber],
    queryFn: () => getLibraryVariants(product.baseStyleNumber),
    enabled: !!product.baseStyleNumber,
  });

  // Keys belong to the visible tab only: this dialog stays mounted while its tab is hidden.
  const tabActive = useTabActive();
  useEffect(() => {
    if (!tabActive) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [onClose, tabActive]);

  const gallery = orderedImages(product);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={product.displayName}
    >
      <div
        className="w-full max-w-4xl rounded-md bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-4 border-b border-neutral-100 px-6 py-5">
          <div>
            <h2 className="font-serif text-[22px]">{product.displayName}</h2>
            <p className="font-mono text-[11px] text-neutral-400">{product.styleNumber}</p>
          </div>
          <div className="flex-1" />
          <button onClick={onClose} aria-label="Close" className="rounded p-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid gap-7 p-6 sm:grid-cols-[1.2fr_1fr]">
          <div>
            <div className={
              'relative aspect-[4/5] overflow-hidden rounded-sm shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)] ' +
              // a cutout on show sits on a checkerboard, so what was removed is plain to see
              (cut.result ? 'bg-[conic-gradient(#ececec_0_25%,#fff_0_50%,#ececec_0_75%,#fff_0)] bg-[length:18px_18px]' : 'bg-white')
            }>
              {shot ? (
                <>
                  {/* keyed, so a swapped photo never shows the old picture while the new one loads */}
                  <img key={cut.result ? cut.result.preview : shot} src={cut.result ? cut.result.preview : thumb(shot, 900)} alt={product.displayName}
                    style={cut.result ? undefined : turn.style} className="h-full w-full object-contain" />
                  <div className="absolute right-3 top-3 flex flex-col gap-2">
                    <RotateButton onClick={turn.rotate} busy={turn.busy} disabled={cut.busy || !!cut.result}
                      label="Turn this photo 90° clockwise" className={ROUND_BUTTON + ' [&_svg]:h-4 [&_svg]:w-4'} />
                    <CutoutButton cut={cut} disabled={turn.pendingTurn} />
                    <TouchUpButton cut={cut} disabled={turn.pendingTurn} />
                    <EditPhotoButton cut={cut} disabled={turn.pendingTurn} />
                    <RoomSettingRound onClick={() => setRoomOpen(true)} disabled={cut.busy || !!cut.result} />
                  </div>
                  <CutoutWorking cut={cut} />
                  {turn.error && (
                    <p role="alert" className="absolute inset-x-0 bottom-0 bg-red-700/90 px-3 py-1.5 text-[12px] text-white">{turn.error}</p>
                  )}
                </>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-neutral-400">No photo yet</div>
              )}
            </div>
            <CutoutBar cut={cut} />
            <CutoutTouch cut={cut} />
            <CutoutEdit cut={cut} />
            {gallery.length > 0 && <RoomSettingButton onClick={() => setRoomOpen(true)} disabled={cut.busy || !!cut.result} />}
            {roomOpen && <RoomSettingDialog product={product} startPhoto={shot} onClose={() => setRoomOpen(false)} onKept={(p) => onChanged?.(p)} />}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <PhotoOrder product={product} photos={gallery} shot={shot} onShot={setShot}
                onEdit={(u) => { setShot(u); void cut.edit(u); }}
                onSaved={(p) => onChanged?.(p)} />
              <PhotoDrop product={product} onUploaded={(p) => onChanged?.(p)} />
            </div>
            <RoomRow product={product} onChanged={(p) => onChanged?.(p)} />
            <SlidePreview product={product} photos={gallery} onPick={setShot} onLayoutSaved={onLayoutSaved} />
          </div>

          <div>
            <dl className="divide-y divide-neutral-100 border-y border-neutral-100 text-sm">
              <Row k="Design" v={product.baseStyleNumber} />
              <Row k="Style number" v={product.styleNumber} />
              <Row k="Colour" v={product.color} />
              <Row k="Construction" v={product.construction} />
              <Row k="Materials" v={product.materials} />
              <Row k="Size" v={product.size} />
              <Row k="GSM" v={product.gsm} />
              <Row k="Photos" v={`${gallery.length}`} />
            </dl>

            <TagEditor product={product} known={knownTags} onChanged={(p, t) => onTagged([p], t)} />

            {(variants.length > 1 || onAddVariant) && (
              <div className="mt-5">
                {onAddVariant && (
                  <button onClick={() => onAddVariant(product)}
                    className="group flex w-full items-center gap-3.5 rounded-md border-2 border-dashed border-[#2F4C69]/40 bg-[#2F4C69]/[0.04] px-4 py-3.5 text-left transition-colors hover:border-[#2F4C69] hover:bg-[#2F4C69]/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#2F4C69] text-white transition-transform group-hover:scale-105">
                      <Plus className="h-5 w-5" strokeWidth={2.5} />
                    </span>
                    <span>
                      <span className="block text-[15px] font-semibold text-[#2F4C69]">Add colourway</span>
                      <span className="block text-[12.5px] text-neutral-500">Add another colour of this design, with its own photos</span>
                    </span>
                  </button>
                )}
                {variants.length > 1 && (
                  <div className="mt-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-400">
                    {variants.length} colourways
                  </div>
                )}
                {variants.length > 1 && (
                  <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-5">
                    {variants.map((v) => {
                      const name = v.color || v.styleNumber.replace(v.baseStyleNumber, '').replace(/^-/, '') || 'Base';
                      const current = v.id === product.id;
                      const picked = tray.has(v.id);
                      const hero = heroImage(v);
                      return (
                        <div key={v.id} className="relative">
                          <button
                            onClick={() => !current && onOpenVariant?.(v)}
                            title={current ? `${name} (showing)` : `Open ${name}`}
                            aria-current={current || undefined}
                            className={
                              'block w-full overflow-hidden rounded-sm text-left ' +
                              (current ? 'shadow-[0_0_0_2px_#2F4C69]' : 'shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)] hover:shadow-[0_0_0_1px_#a3a3a3]')
                            }
                          >
                            <div className="aspect-square bg-neutral-100">
                              {hero && <img src={thumb(hero, 160)} alt="" loading="lazy" className="h-full w-full bg-white object-contain" />}
                            </div>
                            <div className="truncate px-1 py-1 text-[10.5px] text-neutral-700">{name}</div>
                          </button>
                          <button
                            onClick={() => tray.toggle(v)}
                            aria-label={picked ? `Unselect ${name}` : `Select ${name}`}
                            aria-pressed={picked}
                            className={
                              'absolute left-1 top-1 grid h-5 w-5 place-items-center rounded border ' +
                              (picked ? 'border-[#2F4C69] bg-[#2F4C69] text-white' : 'border-neutral-300 bg-white/90 text-transparent hover:border-neutral-500')
                            }
                          >
                            <Check className="h-3 w-3" strokeWidth={3} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                onClick={() => tray.toggle(product)}
                className={
                  'rounded-sm px-[18px] py-2.5 text-[13px] font-semibold ' +
                  (selected
                    ? 'border border-neutral-200 text-neutral-900 hover:border-neutral-400'
                    : 'bg-[#2F4C69] text-white')
                }
              >
                {selected ? 'Remove from selection' : 'Add to selection'}
              </button>
              {onCopy && (
                <button
                  onClick={() => onCopy(product)}
                  title="Start a new design with this construction, material, colour, size and GSM"
                  className="flex items-center gap-1.5 rounded-sm border border-neutral-200 px-[18px] py-2.5 text-[13px] font-semibold hover:border-neutral-400"
                >
                  <Copy className="h-3.5 w-3.5" /> Copy as new design
                </button>
              )}
              <TearsheetButton product={product} />
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-neutral-100 pt-4">
              {onEdit && (
                <button onClick={() => onEdit(product)}
                  className="flex items-center gap-1.5 text-[13px] font-semibold text-[#2F4C69] hover:underline">
                  <Pencil className="h-3.5 w-3.5" /> Edit design
                </button>
              )}
              {onDeleted && !confirmDelete && (
                <button onClick={() => setConfirmDelete(true)}
                  className="flex items-center gap-1.5 text-[13px] font-semibold text-red-700 hover:underline">
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              )}
              {confirmDelete && (
                <div role="alert" className="flex w-full flex-wrap items-center gap-3 border-l-2 border-red-600 bg-red-50 px-3 py-2 text-[12.5px] text-red-800">
                  <span className="flex-1">Remove {product.styleNumber} from the library? Buyer links already sent keep it.</span>
                  <button onClick={() => setConfirmDelete(false)} disabled={deleting}
                    className="text-neutral-600 hover:text-neutral-900">Cancel</button>
                  <button onClick={remove} disabled={deleting}
                    className="rounded-sm bg-red-700 px-3 py-1.5 font-semibold text-white disabled:opacity-60">
                    {deleting ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              )}
              {deleteError && <p className="w-full text-[12.5px] text-red-600">{deleteError}</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v?: string }) {
  return (
    <div className="flex gap-4 py-2">
      <dt className="w-32 shrink-0 text-neutral-400">{k}</dt>
      <dd className={'m-0 ' + (v ? '' : 'text-neutral-300')}>{v || 'Not recorded'}</dd>
    </div>
  );
}

function Tray({ onDone, onRotated, knownTags, onTagged }: {
  onDone: (id: string) => void; onRotated: (p: ShowroomProduct) => void;
  knownTags: string[]; onTagged: (changed: ShowroomProduct[], tag: string) => void;
}) {
  const tray = useSelection();
  const [tagging, setTagging] = useState(false);
  const [tagText, setTagText] = useState('');
  const [tagState, setTagState] = useState<{ done: number; total: number; tag: string; failed?: number; finished?: boolean } | null>(null);
  const [busy, setBusy] = useState<'link' | null>(null);
  const [turning, setTurning] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [pptOpen, setPptOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [buyer, setBuyer] = useState('');
  const [expiryDays, setExpiryDays] = useState(0);
  const [profileKey, setProfileKey] = useState('');
  const profiles = useCompanyProfiles().data;
  const [error, setError] = useState('');

  if (!tray.count) {
    return (
      <div className="border-t border-neutral-200 bg-white py-4 text-center text-[13px] text-neutral-400">
        Tick a rug to start a catalog
      </div>
    );
  }

  const noPhotos = tray.items.filter((p) => !p.firebaseUrl).length;

  // One at a time: each is a download, a turn and an upload of a large photo.
  async function rotateMains() {
    const list = tray.items.filter((p) => p.firebaseUrl);
    let failed = 0;
    setTurning({ done: 0, total: list.length, failed: 0 });
    for (let i = 0; i < list.length; i++) {
      try { onRotated(await rotatePhoto(list[i], heroImage(list[i]), 1)); }
      catch { failed++; }
      setTurning({ done: i + 1, total: list.length, failed });
    }
    setTimeout(() => setTurning(null), failed ? 6000 : 2500);
  }

  // One tag on every ticked rug. Each write only adds to `tags` (arrayUnion).
  async function tagAll() {
    const tag = canonicalTag(tagText, knownTags);
    if (!tag) return;
    const list = tray.items;
    setTagState({ done: 0, total: list.length, tag });
    try {
      const r = await addTagToMany(list, tag, (done, total) => setTagState({ done, total, tag }));
      onTagged(r.done, tag);
      setTagState({ done: list.length, total: list.length, tag, failed: r.failed.length, finished: true });
      setTagText(''); setTagging(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not tag them.');
      setTagState(null);
    }
    setTimeout(() => setTagState((s) => (s?.finished ? null : s)), 6000);
  }

  async function makeLink() {
    if (!buyer.trim()) return setError('Type who this is for.');
    setBusy('link'); setError('');
    try {
      const id = await createCatalog(tray.items, buyer, currentUserEmail() || undefined, expiryDays,
        forLink(profiles?.[profileKey as ProfileKey]));
      await navigator.clipboard.writeText(catalogUrl(id)).catch(() => {});
      tray.clear(); setAsking(false); setBuyer(''); setExpiryDays(0); setProfileKey(''); onDone(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the link.');
    } finally { setBusy(null); }
  }

  return (
    <div className="border-t border-neutral-200 bg-white">
      <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center gap-3 px-4 py-4 sm:px-7">
        <span className="font-serif text-xl">{tray.count} selected</span>
        <button onClick={tray.clear} className="text-[13px] text-neutral-500 hover:text-neutral-900">Clear</button>
        {noPhotos > 0 && (
          <span className="text-[12px] text-[#98671A]">
            {noPhotos} without a photo {noPhotos === 1 ? 'is' : 'are'} left out of the link
          </span>
        )}
        <div className="flex-1" />

        {tagState && (
          <span role="status" className="text-[12.5px] text-neutral-600">
            {!tagState.finished
              ? `Tagging ${tagState.done} of ${tagState.total}…`
              : tagState.failed
                ? `Tagged ${tagState.total - tagState.failed} with ${tagState.tag}. ${tagState.failed} could not be tagged.`
                : `Tagged ${tagState.total} with ${tagState.tag}.`}
          </span>
        )}
        {tagging ? (
          <>
            <TagInput value={tagText} onChange={setTagText} onEnter={tagAll} known={knownTags} autoFocus
              label={`Tag for the ${tray.count} selected`} className="w-48" />
            <button onClick={() => { setTagging(false); setTagText(''); }} className="min-h-10 px-1 text-[13px] text-neutral-500 hover:text-neutral-900">
              Cancel
            </button>
            <button onClick={tagAll} disabled={!tagText.trim() || (!!tagState && !tagState.finished)}
              className="min-h-10 rounded-sm bg-[#2F4C69] px-[18px] text-[13px] font-semibold text-white disabled:opacity-60">
              Tag {tray.count}
            </button>
          </>
        ) : asking ? (
          <>
            <input
              autoFocus value={buyer} onChange={(e) => setBuyer(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && makeLink()}
              placeholder="Who is this for?"
              className="w-52 border-b border-neutral-300 bg-transparent pb-1 text-sm outline-none placeholder:text-neutral-400 focus:border-[#2F4C69]"
            />
            <label className="flex items-center gap-1.5 text-[12.5px] text-neutral-500">
              Expires
              <select
                value={expiryDays}
                onChange={(e) => setExpiryDays(Number(e.target.value))}
                className="border-b border-neutral-300 bg-transparent pb-1 text-sm text-neutral-900 outline-none focus:border-[#2F4C69]"
              >
                {EXPIRY_CHOICES.map((c) => <option key={c.days} value={c.days}>{c.label}</option>)}
              </select>
            </label>
            <ProfilePicker value={profileKey} onChange={setProfileKey} profiles={profiles}
              className="max-w-[230px] border-b border-neutral-300 bg-transparent pb-1 text-sm text-neutral-900 outline-none focus:border-[#2F4C69]" />
            <button onClick={() => { setAsking(false); setError(''); }} className="px-1 text-[13px] text-neutral-500 hover:text-neutral-900">
              Cancel
            </button>
            <button onClick={makeLink} disabled={busy !== null}
              className="rounded-sm bg-[#2F4C69] px-[18px] py-2.5 text-[13px] font-semibold text-white disabled:opacity-60">
              {busy === 'link' ? 'Creating…' : 'Create link'}
            </button>
          </>
        ) : (
          <>
            {turning ? (
              <span className="text-[12.5px] text-neutral-500" role="status">
                {turning.done < turning.total
                  ? `Turning ${turning.done + 1} of ${turning.total}…`
                  : turning.failed
                    ? `${turning.failed} could not be turned. The rest are done.`
                    : `Turned ${turning.total}. Click again to keep turning.`}
              </span>
            ) : null}
            <button onClick={() => { setError(''); setTagging(true); }} disabled={busy !== null || (!!tagState && !tagState.finished)}
              title="Add one tag to every selected design"
              className="flex items-center gap-2 rounded-sm border border-neutral-200 px-[14px] py-2.5 text-[13px] font-semibold hover:border-neutral-400 disabled:opacity-60">
              <Tag className="h-3.5 w-3.5" aria-hidden="true" />
              Tag selected
            </button>
            <button onClick={rotateMains} disabled={busy !== null || (!!turning && turning.done < turning.total) || tray.count === noPhotos}
              title="Turn the main photo of every selected design 90° clockwise"
              className="flex items-center gap-2 rounded-sm border border-neutral-200 px-[14px] py-2.5 text-[13px] font-semibold hover:border-neutral-400 disabled:opacity-60">
              <RotateCw className={'h-3.5 w-3.5 ' + (turning && turning.done < turning.total ? 'animate-spin' : '')} />
              Rotate main photo
            </button>
            <button onClick={() => { setError(''); setPptOpen(true); }} disabled={busy !== null}
              className="rounded-sm border border-neutral-200 px-[18px] py-2.5 text-[13px] font-semibold hover:border-neutral-400 disabled:opacity-60">
              Download PPT
            </button>
            <button onClick={() => setAsking(true)}
              className="rounded-sm bg-[#2F4C69] px-[18px] py-2.5 text-[13px] font-semibold text-white">
              Create link
            </button>
          </>
        )}
      </div>
      {error && <p className="px-7 pb-3 text-[12.5px] text-red-600">{error}</p>}
      {pptOpen && <Suspense fallback={null}><PptDialog products={tray.items} onClose={() => setPptOpen(false)} /></Suspense>}
    </div>
  );
}

/** "Deleted, Undo" for a few seconds after a delete. */
function UndoToast({ product, onDone, onRestored }: {
  product: ShowroomProduct; onDone: () => void; onRestored: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (busy || error) return;
    const t = setTimeout(onDone, 8000);
    return () => clearTimeout(t);
  }, [product, busy, error, onDone]);

  async function restore() {
    setBusy(true); setError('');
    try { await restoreProduct(product); onRestored(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not restore it.'); setBusy(false); }
  }

  return (
    <div role="status" className="fixed bottom-24 left-1/2 z-[70] md:left-[calc(50%+110px)] flex -translate-x-1/2 items-center gap-4 rounded-md bg-neutral-900 px-5 py-3 text-[13px] text-white shadow-lg">
      <span>{error || `${product.styleNumber} deleted.`}</span>
      <button onClick={restore} disabled={busy} className="font-semibold text-[#9cc0e3] hover:underline disabled:opacity-60">
        {busy ? 'Restoring…' : 'Undo'}
      </button>
      <button onClick={onDone} aria-label="Dismiss" className="text-neutral-400 hover:text-white"><X className="h-4 w-4" /></button>
    </div>
  );
}
