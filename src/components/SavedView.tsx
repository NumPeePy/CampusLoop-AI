import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, Clock, FolderPlus, Search, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ResourceImage } from './CategoryArtwork';
import { EmptyStateCard, StatusTag } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import type { ResourceRecord } from '../shared/types';

interface SavedSearchItem {
  id: number;
  label: string;
  created_at: string;
  parsedQuery?: { query?: string; categoryId?: string; location?: string; sharingMethod?: string };
}

interface SavedPayload {
  favorites: ResourceRecord[];
  favoriteWishlistMap?: Record<number, number | null>;
  wishlists: Array<{ id: number; name: string }>;
  savedSearches: SavedSearchItem[];
  waitlists: Array<{
    id: number;
    resource_id: number;
    title: string;
    resource_status: string;
    location: string;
    status: string;
  }>;
  recentlyViewed: ResourceRecord[];
  recentSearches?: string[];
}

export function SavedView({
  onOpenResource,
  onRunSavedSearch,
}: {
  onOpenResource: (id: number) => void;
  onRunSavedSearch?: (preset: { query?: string; categoryId?: string; location?: string; sharingMethod?: string }) => void;
}) {
  const { pushToast, confirmAction } = useFeedback();
  const [data, setData] = useState<SavedPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [newWishlist, setNewWishlist] = useState('');
  const [selectedWishlistId, setSelectedWishlistId] = useState<number | 'all'>('all');

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<SavedPayload>('/api/saved');
      setData(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load saved items.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreateWishlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWishlist.trim()) return;
    try {
      await apiFetch('/api/wishlists', { method: 'POST', body: { name: newWishlist } });
      setNewWishlist('');
      pushToast('Wishlist created.');
      await load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not create wishlist.', 'error');
    }
  };

  const handleDeleteWishlist = async (wl: { id: number; name: string }) => {
    const ok = await confirmAction({
      title: `Delete wishlist "${wl.name}"?`,
      message: 'Items inside this folder will remain in All Saved.',
      confirmLabel: 'Delete Wishlist',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/wishlists/${wl.id}`, { method: 'DELETE' });
      if (selectedWishlistId === wl.id) setSelectedWishlistId('all');
      pushToast('Wishlist deleted.', 'info');
      await load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not delete wishlist.', 'error');
    }
  };

  const handleRemoveFavorite = async (resourceId: number) => {
    try {
      await apiFetch('/api/favorites/toggle', { method: 'POST', body: { resourceId } });
      pushToast('Removed from saved resources.', 'info');
      await load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not remove saved item.', 'error');
    }
  };

  const assignToWishlist = async (resourceId: number, wishlistId: number | null) => {
    try {
      await apiFetch('/api/favorites/wishlist', {
        method: 'POST',
        body: { resourceId, wishlistId },
      });
      pushToast('Saved resource wishlist updated.', 'info');
      await load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not move item to wishlist.', 'error');
    }
  };

  const removeSavedSearch = async (id: number) => {
    try {
      await apiFetch(`/api/saved-searches/${id}`, { method: 'DELETE' });
      pushToast('Saved search alert removed.', 'info');
      await load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not remove saved search.', 'error');
    }
  };

  const leaveWaitlist = async (resourceId: number, title: string) => {
    const ok = await confirmAction({
      title: 'Leave waitlist?',
      message: `Remove yourself from the notification waitlist for "${title}"?`,
      confirmLabel: 'Leave Waitlist',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/waitlists/${resourceId}`, { method: 'DELETE' });
      pushToast('Removed from waitlist.', 'info');
      await load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not leave waitlist.', 'error');
    }
  };

  const handleClearHistory = async () => {
    const ok = await confirmAction({
      title: 'Clear browsing history?',
      message: 'This clears your recently viewed resources list.',
      confirmLabel: 'Clear History',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiFetch('/api/recently-viewed', { method: 'DELETE' });
      pushToast('Browsing history cleared.', 'info');
      await load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not clear history.', 'error');
    }
  };

  const filteredFavorites = useMemo(() => {
    if (!data) return [];
    if (selectedWishlistId === 'all') return data.favorites;
    const map = data.favoriteWishlistMap ?? {};
    return data.favorites.filter((f) => map[f.id] === selectedWishlistId);
  }, [data, selectedWishlistId]);

  if (loading || !data) {
    return <div className="card-surface p-8 text-sm text-slate-500 animate-pulse">Loading saved items...</div>;
  }

  const wishlistMap = data.favoriteWishlistMap ?? {};

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Saved, Wishlists & Waitlists</h1>
        <p className="text-sm text-slate-500 mt-1">
          Organize saved resources into custom wishlists, manage search alerts, waitlists, and browsing history.
        </p>
      </div>

      {/* Favorites & Wishlists */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-indigo-800" /> Saved Resources ({filteredFavorites.length})
          </h2>
          <form onSubmit={handleCreateWishlist} className="flex gap-2">
            <input
              value={newWishlist}
              onChange={(e) => setNewWishlist(e.target.value)}
              placeholder="New wishlist name..."
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg inline-flex items-center gap-1"
            >
              <FolderPlus className="w-3.5 h-3.5" /> Add List
            </button>
          </form>
        </div>

        {/* Wishlist Filter Tabs */}
        {data.wishlists.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedWishlistId('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                selectedWishlistId === 'all'
                  ? 'bg-indigo-900 text-white border-indigo-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              All Saved ({data.favorites.length})
            </button>
            {data.wishlists.map((w) => (
              <div
                key={w.id}
                className={`inline-flex items-center rounded-lg border overflow-hidden ${
                  selectedWishlistId === w.id
                    ? 'bg-indigo-900 text-white border-indigo-900'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedWishlistId(w.id)}
                  className="px-3 py-1.5 text-xs font-semibold hover:opacity-90"
                >
                  {w.name}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteWishlist(w)}
                  aria-label={`Delete wishlist ${w.name}`}
                  className={`pr-2 pl-1 py-1.5 text-xs ${
                    selectedWishlistId === w.id ? 'text-indigo-200 hover:text-white' : 'text-slate-400 hover:text-red-700'
                  }`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {filteredFavorites.length === 0 ? (
          <EmptyStateCard
            icon={<Bookmark className="w-5 h-5" />}
            title="No saved resources in this list"
            description="Bookmark items in Explore or assign saved resources to this wishlist using the selector on any card."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredFavorites.map((item) => (
              <div key={item.id} className="card-interactive group overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="overflow-hidden aspect-[4/3] bg-slate-100 border-b border-slate-100">
                    <ResourceImage
                      src={item.images[0]}
                      alt={item.title}
                      category={item.categoryName}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500 truncate">
                        {item.categoryName} · {item.location}
                      </span>
                      <StatusTag status={item.status} />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                    {data.wishlists.length > 0 && (
                      <div>
                        <label className="sr-only" htmlFor={`wl-${item.id}`}>
                          Assign wishlist
                        </label>
                        <select
                          id={`wl-${item.id}`}
                          value={wishlistMap[item.id] ?? ''}
                          onChange={(e) =>
                            void assignToWishlist(item.id, e.target.value ? Number(e.target.value) : null)
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
                        >
                          <option value="">No wishlist folder</option>
                          {data.wishlists.map((w) => (
                            <option key={w.id} value={w.id}>
                              Wishlist: {w.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>
                <div className="px-4 pb-3 pt-2 border-t border-slate-100 flex justify-between items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRemoveFavorite(item.id)}
                    className="text-xs font-medium text-slate-500 hover:text-red-700"
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenResource(item.id)}
                    className="px-3 py-1.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800"
                  >
                    Open Listing
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Saved Searches & Waitlists */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="card-surface p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
            <Search className="w-4 h-4 text-indigo-800" /> Saved Search Alerts
          </h2>
          {data.savedSearches.length === 0 ? (
            <p className="text-xs text-slate-500">No saved search alerts.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {data.savedSearches.map((s) => (
                <li key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onRunSavedSearch?.(s.parsedQuery ?? { query: s.label })}
                    className="text-left min-w-0 flex-1 hover:text-indigo-800"
                  >
                    <span className="font-semibold text-slate-800 block truncate">{s.label}</span>
                    <span className="text-[11px] text-slate-400 tabular-nums">{s.created_at.slice(0, 10)} · Run search</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeSavedSearch(s.id)}
                    aria-label={`Remove saved search ${s.label}`}
                    className="p-1.5 text-slate-400 hover:text-red-700 rounded-lg hover:bg-red-50 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card-surface p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-800" /> Active Waitlists
          </h2>
          {data.waitlists.length === 0 ? (
            <p className="text-xs text-slate-500">Not waiting on any unavailable items.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {data.waitlists.map((w) => (
                <li key={w.id} className="py-2.5 flex justify-between items-center gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenResource(w.resource_id)}
                      className="font-semibold text-slate-900 hover:text-indigo-800 truncate block text-left"
                    >
                      {w.title}
                    </button>
                    <p className="text-slate-500">
                      {w.location} · <StatusTag status={w.resource_status} />
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void leaveWaitlist(w.resource_id, w.title)}
                    className="px-2.5 py-1 text-[11px] font-semibold text-red-700 border border-red-200 rounded-lg hover:bg-red-50 shrink-0"
                  >
                    Leave
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Recently Viewed */}
      <section className="card-surface p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Recently Viewed Resources</h2>
          {data.recentlyViewed.length > 0 && (
            <button
              type="button"
              onClick={handleClearHistory}
              className="text-xs text-slate-600 hover:text-red-700 inline-flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear History
            </button>
          )}
        </div>
        {data.recentlyViewed.length === 0 ? (
          <p className="text-xs text-slate-500">Browsing history is empty.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {data.recentlyViewed.map((rv) => (
              <button
                key={rv.id}
                type="button"
                onClick={() => onOpenResource(rv.id)}
                className="text-left p-2.5 border border-slate-200 rounded-xl hover:border-indigo-400 transition-colors flex items-center gap-3"
              >
                <ResourceImage
                  src={rv.images[0]}
                  alt={rv.title}
                  category={rv.categoryName}
                  className="w-12 h-12 rounded-lg object-cover shrink-0 border border-slate-200"
                  compact
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">{rv.title}</p>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">{rv.location}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
