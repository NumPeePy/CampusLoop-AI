import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Columns3,
  History,
  LayoutGrid,
  List,
  MapPin,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ResourceImage } from './CategoryArtwork';
import { SavedView } from './SavedView';
import { EmptyStateCard, SkeletonGrid, StatusTag } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import { CAMPUS_ZONES } from '../shared/domain';
import type { CategoryRecord, ResourceRecord } from '../shared/types';

interface ExploreMarketplaceProps {
  categories: CategoryRecord[];
  departments: Array<{ id: number; name: string }>;
  searchPreset?: {
    query?: string;
    categoryId?: string;
    location?: string;
    sharingMethod?: string;
    nonce: number;
  } | null;
  initialSubTab?: 'browse' | 'saved';
  onSubTabChange?: (sub: 'browse' | 'saved') => void;
  onOpenResource: (id: number) => void;
}

const PAGE_SIZE = 9;

const CATEGORY_CHIPS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'books', label: 'Books' },
  { id: 'calculators', label: 'Calculators' },
  { id: 'electronics', label: 'Electronics' },
  { id: 'lab', label: 'Lab Equipment' },
  { id: 'tools', label: 'Tools' },
  { id: 'other', label: 'Other' },
];

export function ExploreMarketplace({
  categories,
  departments,
  searchPreset,
  initialSubTab = 'browse',
  onSubTabChange,
  onOpenResource,
}: ExploreMarketplaceProps) {
  const { pushToast } = useFeedback();
  const [subTab, setSubTab] = useState<'browse' | 'saved'>(initialSubTab);

  const [query, setQuery] = useState(searchPreset?.query ?? '');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [aiMode, setAiMode] = useState(false);
  const [aiInfo, setAiInfo] = useState<{ purpose?: string; aiPowered?: boolean; warning?: string } | null>(null);

  const [categoryGroup, setCategoryGroup] = useState('all');
  const [categoryId, setCategoryId] = useState(searchPreset?.categoryId ?? '');
  const [location, setLocation] = useState(searchPreset?.location ?? '');
  const [condition, setCondition] = useState('');
  const [sharingMethod, setSharingMethod] = useState(searchPreset?.sharingMethod ?? '');
  const [availability, setAvailability] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [maxDays, setMaxDays] = useState('');
  const [minTrust, setMinTrust] = useState('');
  const [sort, setSort] = useState('newest');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [resources, setResources] = useState<ResourceRecord[]>([]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savedIds, setSavedIds] = useState<Set<number>>(new Set());
  const [compareList, setCompareList] = useState<ResourceRecord[]>([]);
  const [showCompare, setShowCompare] = useState(false);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const fetchResources = async (
    useSemantic = aiMode,
    overrideQuery?: string,
    overrideFilters?: {
      categoryGroup?: string;
      categoryId?: string;
      location?: string;
      condition?: string;
      sharingMethod?: string;
      availability?: string;
      departmentId?: string;
      maxDays?: string;
      minTrust?: string;
      sort?: string;
    }
  ) => {
    const activeQ = (overrideQuery !== undefined ? overrideQuery : query).trim();
    const fGroup = overrideFilters?.categoryGroup !== undefined ? overrideFilters.categoryGroup : categoryGroup;
    const fCategoryId = overrideFilters?.categoryId !== undefined ? overrideFilters.categoryId : categoryId;
    const fLocation = overrideFilters?.location !== undefined ? overrideFilters.location : location;
    const fCondition = overrideFilters?.condition !== undefined ? overrideFilters.condition : condition;
    const fSharing = overrideFilters?.sharingMethod !== undefined ? overrideFilters.sharingMethod : sharingMethod;
    const fAvail = overrideFilters?.availability !== undefined ? overrideFilters.availability : availability;
    const fDept = overrideFilters?.departmentId !== undefined ? overrideFilters.departmentId : departmentId;
    const fMaxDays = overrideFilters?.maxDays !== undefined ? overrideFilters.maxDays : maxDays;
    const fMinTrust = overrideFilters?.minTrust !== undefined ? overrideFilters.minTrust : minTrust;
    const fSort = overrideFilters?.sort !== undefined ? overrideFilters.sort : sort;

    setLoading(true);
    setError('');
    setShowSuggestions(false);
    try {
      if (useSemantic && activeQ.length > 0) {
        const res = await apiFetch<{
          resources: ResourceRecord[];
          purpose: string;
          aiPowered: boolean;
          warning?: string;
        }>('/api/ai/semantic-search', {
          method: 'POST',
          body: { query: activeQ },
        });
        setResources(res.resources);
        setVisibleCount(PAGE_SIZE);
        setAiInfo({ purpose: res.purpose, aiPowered: res.aiPowered, warning: res.warning });
      } else {
        setAiInfo(null);
        const params = new URLSearchParams();
        if (activeQ) params.set('q', activeQ);
        if (fCategoryId) params.set('categoryId', fCategoryId);
        else if (fGroup && fGroup !== 'all') params.set('categoryGroup', fGroup);
        if (fLocation) params.set('location', fLocation);
        if (fCondition) params.set('condition', fCondition);
        if (fSharing) params.set('sharingMethod', fSharing);
        if (fAvail) params.set('availability', fAvail);
        if (fDept) params.set('departmentId', fDept);
        if (fMaxDays) params.set('maxDays', fMaxDays);
        if (fMinTrust) params.set('minTrust', fMinTrust);
        if (fSort) params.set('sort', fSort);
        const res = await apiFetch<{ resources: ResourceRecord[]; recentSearches?: string[] }>(
          `/api/resources?${params.toString()}`
        );
        setResources(res.resources);
        setVisibleCount(PAGE_SIZE);
        if (res.recentSearches) setRecentSearches(res.recentSearches);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch resources.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (subTab === 'browse') {
      void fetchResources(false);
    }
  }, [categoryGroup, categoryId, location, condition, sharingMethod, availability, departmentId, maxDays, minTrust, sort, subTab]);

  useEffect(() => {
    if (!searchPreset) return;
    const nextQ = searchPreset.query ?? '';
    const nextCat = searchPreset.categoryId ?? '';
    const nextLoc = searchPreset.location ?? '';
    const nextShare = searchPreset.sharingMethod ?? '';
    setQuery(nextQ);
    setCategoryId(nextCat);
    setLocation(nextLoc);
    setSharingMethod(nextShare);
    setCategoryGroup('all');
    setAiMode(false);
    setSubTab('browse');
    void fetchResources(false, nextQ, {
      categoryGroup: 'all',
      categoryId: nextCat,
      location: nextLoc,
      sharingMethod: nextShare,
    });
  }, [searchPreset?.nonce]);

  useEffect(() => {
    apiFetch<{ favorites: ResourceRecord[]; recentSearches?: string[] }>('/api/saved')
      .then((res) => {
        setSavedIds(new Set(res.favorites.map((f) => f.id)));
        if (res.recentSearches) setRecentSearches(res.recentSearches);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!showCompare) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCompare(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCompare]);

  const handleToggleFavorite = async (id: number) => {
    try {
      const res = await apiFetch<{ saved: boolean }>('/api/favorites/toggle', {
        method: 'POST',
        body: { resourceId: id },
      });
      setSavedIds((prev) => {
        const next = new Set(prev);
        if (res.saved) next.add(id);
        else next.delete(id);
        return next;
      });
      pushToast(res.saved ? 'Saved to your bookmarks.' : 'Removed from saved items.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update bookmark.', 'error');
    }
  };

  const handleSaveSearch = async () => {
    const label =
      query.trim() ||
      [
        categoryGroup !== 'all' ? CATEGORY_CHIPS.find((c) => c.id === categoryGroup)?.label : '',
        location ? `near ${location}` : '',
        sharingMethod,
      ]
        .filter(Boolean)
        .join(' ');
    if (!label) {
      pushToast('Enter a search term or pick a filter to save an alert.', 'info');
      return;
    }
    try {
      await apiFetch('/api/saved-searches', {
        method: 'POST',
        body: { label, query: { query, categoryId, location, sharingMethod } },
      });
      pushToast(`Saved search alert: "${label}".`);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not save search alert.', 'error');
    }
  };

  const toggleCompare = (item: ResourceRecord) => {
    setCompareList((prev) => {
      if (prev.some((x) => x.id === item.id)) return prev.filter((x) => x.id !== item.id);
      if (prev.length >= 4) {
        pushToast('You can compare up to 4 resources at a time.', 'info');
        return prev;
      }
      return [...prev, item];
    });
  };

  const clearFilters = () => {
    setQuery('');
    setCategoryGroup('all');
    setCategoryId('');
    setLocation('');
    setCondition('');
    setSharingMethod('');
    setAvailability('');
    setDepartmentId('');
    setMaxDays('');
    setMinTrust('');
    setSort('newest');
    setAiMode(false);
    setAiInfo(null);
    void fetchResources(false, '', {
      categoryGroup: 'all',
      categoryId: '',
      location: '',
      condition: '',
      sharingMethod: '',
      availability: '',
      departmentId: '',
      maxDays: '',
      minTrust: '',
      sort: 'newest',
    });
  };

  const titleSuggestions =
    query.trim().length >= 2
      ? resources
          .filter((r) => r.title.toLowerCase().includes(query.trim().toLowerCase()))
          .map((r) => r.title)
          .slice(0, 4)
      : [];

  const visibleResources = resources.slice(0, visibleCount);
  const activeAdvancedCount = [condition, location, departmentId, maxDays, minTrust, categoryId].filter(Boolean).length;
  const hasFilters = Boolean(query || categoryGroup !== 'all' || sharingMethod || availability || activeAdvancedCount > 0);

  return (
    <div className="space-y-6">
      {/* Header + Browse / Saved Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Explore Resources</h1>
          <p className="text-sm text-slate-500 mt-1 tabular-nums">
            {subTab === 'browse'
              ? `Showing ${visibleResources.length} of ${resources.length} verified campus resources`
              : 'Your bookmarks, custom wishlists, waitlists, and saved search alerts'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setSubTab('browse');
                onSubTabChange?.('browse');
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md min-h-[34px] ${
                subTab === 'browse' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Browse
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('saved');
                onSubTabChange?.('saved');
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md min-h-[34px] inline-flex items-center gap-1.5 ${
                subTab === 'saved' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
              Saved & Lists
            </button>
          </div>

          {subTab === 'browse' && compareList.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCompare(true)}
              className="px-3.5 py-2 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-1.5 min-h-[38px]"
            >
              <Columns3 className="w-3.5 h-3.5" />
              Compare ({compareList.length}/4)
            </button>
          )}
        </div>
      </div>

      {subTab === 'saved' ? (
        <SavedView
          onOpenResource={onOpenResource}
          onRunSavedSearch={(preset) => {
            setQuery(preset.query ?? '');
            setCategoryId(preset.categoryId ?? '');
            setLocation(preset.location ?? '');
            setSharingMethod(preset.sharingMethod ?? '');
            setSubTab('browse');
            onSubTabChange?.('browse');
          }}
        />
      ) : (
        <>
          {/* 7 Clean Horizontally Scrollable Category Chips */}
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1" role="tablist" aria-label="Resource categories">
            {CATEGORY_CHIPS.map((chip) => {
              const active = categoryGroup === chip.id && !categoryId;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => {
                    setCategoryId('');
                    setCategoryGroup(chip.id);
                  }}
                  className={`px-4 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 min-h-[38px] transition-colors ${
                    active
                      ? 'bg-indigo-900 text-white border-indigo-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {/* Search Bar + Essential Quick Toggles + Collapsible Filters */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void fetchResources(aiMode);
            }}
            className="card-surface p-4 space-y-3.5"
          >
            <div className="flex flex-col md:flex-row gap-2.5">
              <div className="flex-1 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  value={query}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => window.setTimeout(() => setShowSuggestions(false), 180)}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setShowSuggestions(true);
                  }}
                  placeholder={
                    aiMode
                      ? 'Describe what you need: "Scientific calculator for Friday exam"'
                      : 'Search books, calculators, lab kits, tags...'
                  }
                  aria-label="Search resources"
                  className="w-full pl-10 pr-9 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery('');
                      void fetchResources(aiMode, '');
                    }}
                    className="absolute right-2.5 top-2.5 p-1 text-slate-400 hover:text-slate-700 rounded"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                {showSuggestions && (recentSearches.length > 0 || titleSuggestions.length > 0) && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-20 p-2 space-y-1">
                    {titleSuggestions.length > 0 && (
                      <div className="pb-1 border-b border-slate-100">
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Suggestions
                        </p>
                        {titleSuggestions.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onMouseDown={() => {
                              setQuery(s);
                              void fetchResources(aiMode, s);
                            }}
                            className="w-full text-left px-2.5 py-1.5 text-xs text-slate-800 hover:bg-slate-50 rounded-lg flex items-center gap-2"
                          >
                            <Search className="w-3.5 h-3.5 text-slate-400" />
                            <span>{s}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {recentSearches.length > 0 && (
                      <div>
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Recent Searches
                        </p>
                        {recentSearches.map((rs) => (
                          <button
                            key={rs}
                            type="button"
                            onMouseDown={() => {
                              setQuery(rs);
                              void fetchResources(aiMode, rs);
                            }}
                            className="w-full text-left px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2"
                          >
                            <History className="w-3.5 h-3.5 text-slate-400" />
                            <span>{rs}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    const nextAi = !aiMode;
                    setAiMode(nextAi);
                    if (query.trim().length > 0) void fetchResources(nextAi);
                  }}
                  className={`px-3.5 py-2.5 text-xs font-semibold rounded-lg border inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 min-h-[42px] disabled:opacity-60 ${
                    aiMode ? 'bg-indigo-50 border-indigo-700 text-indigo-900' : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                  {aiMode ? 'AI On' : 'AI Search'}
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2.5 text-xs font-semibold btn-primary-gradient text-white rounded-lg whitespace-nowrap shrink-0 min-h-[42px] disabled:opacity-60"
                >
                  {loading ? 'Searching...' : 'Search'}
                </button>
              </div>
            </div>

            {/* Quick Pills + Sort + Filters Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAvailability((prev) => (prev === 'available' ? '' : 'available'))}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                    availability === 'available'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Available Only
                </button>
                {(['borrow', 'exchange', 'donate'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSharingMethod((prev) => (prev === m ? '' : m))}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border capitalize ${
                      sharingMethod === m
                        ? 'bg-indigo-900 text-white border-indigo-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {m}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setFiltersOpen((prev) => !prev)}
                  aria-expanded={filtersOpen}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 ${
                    filtersOpen || activeAdvancedCount > 0
                      ? 'bg-indigo-50 text-indigo-900 border-indigo-300'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Filters{activeAdvancedCount > 0 ? ` (${activeAdvancedCount})` : ''}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Sort results"
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="newest">Sort: Recently Added</option>
                  <option value="relevance">Sort: Relevance</option>
                  <option value="nearest">Sort: Nearest Zone</option>
                  <option value="trust">Sort: Highest Trust</option>
                  <option value="popular">Sort: Most Viewed</option>
                </select>
                <div className="flex items-center border border-slate-300 rounded-lg bg-white p-0.5">
                  <button
                    type="button"
                    aria-label="Grid view"
                    onClick={() => setViewMode('grid')}
                    className={`p-1.5 rounded ${viewMode === 'grid' ? 'bg-indigo-900 text-white' : 'text-slate-600'}`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="List view"
                    onClick={() => setViewMode('list')}
                    className={`p-1.5 rounded ${viewMode === 'list' ? 'bg-indigo-900 text-white' : 'text-slate-600'}`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* 1 Collapsible Advanced Filters Panel */}
            {filtersOpen && (
              <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <select
                  aria-label="Filter by campus zone"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">All Campus Zones</option>
                  {CAMPUS_ZONES.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by condition"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Any Condition</option>
                  <option value="like_new">Like New</option>
                  <option value="good">Good</option>
                  <option value="fair">Fair</option>
                </select>

                <select
                  aria-label="Filter by maximum borrow duration"
                  value={maxDays}
                  onChange={(e) => setMaxDays(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Any Borrow Window</option>
                  <option value="3">At least 3 days</option>
                  <option value="7">At least 7 days</option>
                  <option value="14">At least 14 days</option>
                </select>

                <select
                  aria-label="Filter by minimum owner trust"
                  value={minTrust}
                  onChange={(e) => setMinTrust(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Any Owner Trust</option>
                  <option value="75">Trust 75+ (Silver+)</option>
                  <option value="90">Trust 90+ (Gold)</option>
                </select>

                <select
                  aria-label="Filter by department"
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(hasFilters || aiInfo) && (
              <div className="space-y-2 pt-1.5 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-4">
                    {hasFilters && (
                      <button type="button" onClick={clearFilters} className="text-slate-600 hover:text-slate-900 underline">
                        Clear Filters
                      </button>
                    )}
                    <button type="button" onClick={() => void handleSaveSearch()} className="text-indigo-700 hover:underline font-semibold">
                      Save Search Alert
                    </button>
                  </div>
                  {aiInfo && (
                    <span className="text-indigo-800 font-medium">
                      {aiInfo.aiPowered ? 'AI Intent Match' : 'Keyword Intent Match'} · {aiInfo.purpose}
                    </span>
                  )}
                </div>
                {aiInfo?.warning && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-3 py-1.5">
                    {aiInfo.warning}
                  </p>
                )}
              </div>
            )}
          </form>

          {error && <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg p-4">{error}</p>}

          {loading ? (
            <SkeletonGrid count={6} />
          ) : resources.length === 0 ? (
            <EmptyStateCard
              icon={<Search className="w-5 h-5" />}
              title="No resources matched your search"
              description="Try clearing filters, broadening keywords, or switching on AI Search."
              actionLabel="Clear Filters"
              onAction={clearFilters}
            />
          ) : viewMode === 'grid' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {visibleResources.map((item) => {
                  const isSaved = savedIds.has(item.id);
                  const inCompare = compareList.some((c) => c.id === item.id);
                  const isAvailable = item.status === 'available' && item.availableQty > 0;
                  return (
                    <article key={item.id} className="card-interactive group overflow-hidden flex flex-col justify-between">
                      <div>
                        <div className="overflow-hidden aspect-[4/3] bg-slate-100 border-b border-slate-100 relative">
                          <ResourceImage
                            src={item.images[0]}
                            alt={item.title}
                            category={item.categoryName}
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleToggleFavorite(item.id)}
                            aria-label={`Save ${item.title}`}
                            className={`absolute top-2.5 right-2.5 p-2 rounded-lg shadow-xs transition-colors ${
                              isSaved
                                ? 'bg-indigo-700 text-white'
                                : 'bg-white/90 text-slate-600 hover:text-indigo-700'
                            }`}
                          >
                            <Bookmark className="w-4 h-4" fill={isSaved ? 'currentColor' : 'none'} />
                          </button>
                        </div>
                        <div className="p-4 space-y-1.5">
                          <h3 className="text-base font-bold text-slate-900 line-clamp-1">{item.title}</h3>
                          <p className="text-xs text-slate-500 flex items-center gap-1 truncate">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{item.categoryName} · {item.location}</span>
                          </p>
                          <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                            <span className="text-slate-700 capitalize font-medium">
                              {item.sharingMethod} · {item.ownerName}
                            </span>
                            <StatusTag status={isAvailable ? 'available' : 'waiting'} />
                          </div>
                        </div>
                      </div>
                      <div className="px-4 pb-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleCompare(item)}
                          className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border min-h-[36px] ${
                            inCompare
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {inCompare ? 'Added' : 'Compare'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenResource(item.id)}
                          className="flex-1 px-3.5 py-1.5 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 min-h-[36px]"
                        >
                          View Details
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              {visibleCount < resources.length && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                    className="px-5 py-2.5 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 tabular-nums"
                  >
                    Load More ({visibleResources.length} of {resources.length})
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="card-surface divide-y divide-slate-200">
              {visibleResources.map((item) => {
                const isAvailable = item.status === 'available' && item.availableQty > 0;
                return (
                  <div key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <ResourceImage
                        src={item.images[0]}
                        alt={item.title}
                        category={item.categoryName}
                        className="w-16 h-16 rounded-lg object-cover shrink-0 border border-slate-200"
                      />
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900 truncate">{item.title}</h3>
                          <StatusTag status={isAvailable ? 'available' : 'waiting'} />
                        </div>
                        <p className="text-xs text-slate-500">
                          {item.categoryName} · {item.location} · <span className="capitalize">{item.sharingMethod}</span>
                        </p>
                        <p className="text-xs text-slate-600">{item.ownerName}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleCompare(item)}
                        className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg min-h-[36px]"
                      >
                        {compareList.some((c) => c.id === item.id) ? 'In Compare' : 'Compare'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenResource(item.id)}
                        className="px-4 py-1.5 text-xs font-semibold bg-indigo-700 text-white rounded-lg min-h-[36px]"
                      >
                        View Details
                      </button>
                    </div>
                  </div>
                );
              })}
              {visibleCount < resources.length && (
                <div className="p-4 text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                    className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Load More ({visibleResources.length} of {resources.length})
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Comparison Modal */}
      {showCompare && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Compare resources"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full p-6 space-y-4 overflow-x-auto my-8">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Resource Comparison ({compareList.length}/4)</h2>
                <p className="text-xs text-slate-500">Side-by-side comparison across condition, zone, trust, and loan rules</p>
              </div>
              <button
                type="button"
                onClick={() => setShowCompare(false)}
                aria-label="Close comparison"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse min-w-[540px]">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className="py-2 pr-4 font-semibold text-slate-500 w-36">Resource</th>
                    {compareList.map((c) => (
                      <th key={c.id} className="py-2 px-3 font-semibold text-slate-900 align-top">
                        <div className="space-y-2">
                          <ResourceImage
                            src={c.images[0]}
                            alt={c.title}
                            category={c.categoryName}
                            className="w-full h-24 object-cover rounded-lg border border-slate-200"
                          />
                          <p className="line-clamp-2">{c.title}</p>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  <tr>
                    <td className="py-2.5 pr-4 text-slate-500">Condition</td>
                    {compareList.map((c) => (
                      <td key={c.id} className="py-2.5 px-3 capitalize">
                        {c.condition.replace('_', ' ')}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-slate-500">Availability</td>
                    {compareList.map((c) => (
                      <td key={c.id} className="py-2.5 px-3">
                        {c.availableQty} / {c.quantity}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-slate-500">Campus Zone</td>
                    {compareList.map((c) => (
                      <td key={c.id} className="py-2.5 px-3">
                        {c.location}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-slate-500">Owner</td>
                    {compareList.map((c) => (
                      <td key={c.id} className="py-2.5 px-3">
                        {c.ownerName} ({c.ownerTrustScore}/100)
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-slate-500">Max Borrow Days</td>
                    {compareList.map((c) => (
                      <td key={c.id} className="py-2.5 px-3">
                        {c.maxBorrowDays} days
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-slate-500">Action</td>
                    {compareList.map((c) => (
                      <td key={c.id} className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setShowCompare(false);
                              onOpenResource(c.id);
                            }}
                            className="px-3 py-1.5 bg-indigo-700 text-white rounded-lg font-semibold hover:bg-indigo-800"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCompare(c)}
                            className="text-slate-500 hover:text-red-700"
                          >
                            Remove
                          </button>
                        </div>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
