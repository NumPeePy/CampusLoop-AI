import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Edit3,
  ImagePlus,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, uploadResourceImages } from '../lib/api';
import { ResourceImage } from './CategoryArtwork';
import { EmptyStateCard, StatusTag } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import { CAMPUS_ZONES } from '../shared/domain';
import type {
  CategoryRecord,
  PlatformSettings,
  ResourceCondition,
  ResourceRecord,
  SharingMethod,
  UserSummary,
} from '../shared/types';

interface ListResourceFormProps {
  user: UserSummary;
  categories: CategoryRecord[];
  settings: PlatformSettings;
  initialSubTab?: 'create' | 'mine';
  onOpenResource?: (id: number) => void;
  onCreated: () => void;
}

const WIZARD_STEPS = [
  '1. Resource Info',
  '2. Sharing Method',
  '3. Availability & Photos',
  '4. Preview & Publish',
] as const;

export function ListResourceForm({
  user,
  categories,
  settings,
  initialSubTab,
  onOpenResource,
  onCreated,
}: ListResourceFormProps) {
  const { pushToast, confirmAction } = useFeedback();
  const [subTab, setSubTab] = useState<'create' | 'mine'>(initialSubTab ?? 'create');
  const [step, setStep] = useState(0);
  const [myListings, setMyListings] = useState<ResourceRecord[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);

  // Create form state
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState<number>(categories[0]?.id ?? 1);
  const [subcategory, setSubcategory] = useState('');
  const [description, setDescription] = useState('');
  const [condition, setCondition] = useState<ResourceCondition>('good');
  const [quantity, setQuantity] = useState(1);
  const [location, setLocation] = useState(user.preferredLocation);
  const [maxBorrowDays, setMaxBorrowDays] = useState(7);
  const [sharingMethod, setSharingMethod] = useState<SharingMethod>('borrow');
  const [rentalPricePerDay, setRentalPricePerDay] = useState(0);
  const [rentalDeposit, setRentalDeposit] = useState(0);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [isBundle, setIsBundle] = useState(false);
  const [bundleItemsText, setBundleItemsText] = useState('');
  const [images, setImages] = useState<string[]>([]);

  const [uploadingImages, setUploadingImages] = useState(false);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [aiVisionAnalyzing, setAiVisionAnalyzing] = useState(false);
  const [aiSuggestedUsed, setAiSuggestedUsed] = useState(false);
  const [aiConfirmed, setAiConfirmed] = useState(true);
  const [aiNote, setAiNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');

  // Edit existing listing modal
  const [editing, setEditing] = useState<ResourceRecord | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editUploading, setEditUploading] = useState(false);
  const [editTags, setEditTags] = useState('');
  const [editBundleText, setEditBundleText] = useState('');

  const loadMine = async () => {
    setLoadingMine(true);
    try {
      const res = await apiFetch<{ resources: ResourceRecord[] }>('/api/resources?mine=1');
      setMyListings(res.resources);
    } finally {
      setLoadingMine(false);
    }
  };

  useEffect(() => {
    void loadMine();
  }, [user.id]);

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (subTab === 'mine') void loadMine();
  }, [subTab]);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditing(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing]);

  const handleMultipartUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remainingSlots = 4 - images.length;
    if (remainingSlots <= 0) {
      pushToast('Maximum of 4 images allowed per listing.', 'info');
      return;
    }
    const candidates = Array.from(files).slice(0, remainingSlots);
    const validFiles: File[] = [];
    for (const file of candidates) {
      if (!file.type.startsWith('image/')) {
        pushToast(`"${file.name}" is not a supported image file.`, 'error');
        continue;
      }
      if (file.size > 4_000_000) {
        pushToast(`"${file.name}" exceeds the 4MB upload limit.`, 'error');
        continue;
      }
      validFiles.push(file);
    }
    if (validFiles.length === 0) return;

    setUploadingImages(true);
    setError('');
    try {
      const uploaded = await uploadResourceImages(validFiles);
      const urls = uploaded.map((u) => u.url);
      setImages((prev) => [...prev, ...urls].slice(0, 4));
      pushToast(`Uploaded ${urls.length} image${urls.length > 1 ? 's' : ''}.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Image upload failed.';
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setUploadingImages(false);
    }
  };

  const handleRemoveImage = async (idx: number) => {
    const targetUrl = images[idx];
    setImages((prev) => prev.filter((_, i) => i !== idx));
    if (targetUrl && targetUrl.startsWith('/api/uploads/')) {
      const filename = targetUrl.replace('/api/uploads/', '');
      try {
        await apiFetch(`/api/uploads/${encodeURIComponent(filename)}`, { method: 'DELETE' });
      } catch {
        // Ignore cleanup failure for already-removed file
      }
    }
  };

  const handleAiTextSuggest = async () => {
    if (!title.trim()) {
      pushToast('Enter a Resource Name first so AI can suggest category, description, and tags.', 'info');
      return;
    }
    setAiAnalyzing(true);
    try {
      const res = await apiFetch<{
        aiPowered: boolean;
        category: string;
        subcategory: string;
        description: string;
        tags: string[];
        warning?: string;
      }>('/api/ai/listing-assist', {
        method: 'POST',
        body: { title, notes: description || subcategory },
      });
      const matched = categories.find((c) => c.name === res.category);
      if (matched) setCategoryId(matched.id);
      if (!subcategory) setSubcategory(res.subcategory);
      setDescription(res.description);
      setTagsText(res.tags.join(', '));
      setAiSuggestedUsed(true);
      setAiConfirmed(false);
      setAiNote(
        res.aiPowered
          ? 'AI drafted your description, category, and tags. Please review and confirm before publishing.'
          : res.warning || 'Smart template pre-filled details. Please review and confirm before publishing.'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Suggestion failed.', 'error');
    } finally {
      setAiAnalyzing(false);
    }
  };

  const resizeImageForVision = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read the selected image file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Unsupported image format for AI recognition.'));
        img.onload = () => {
          const maxDim = 1024;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(String(reader.result));
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

  const handleAiPhotoRecognize = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      pushToast('Please select a JPG, PNG, or WebP photo.', 'error');
      return;
    }
    if (file.size > 4_000_000) {
      pushToast('Selected photo exceeds the 4MB limit.', 'error');
      return;
    }

    setAiVisionAnalyzing(true);
    setError('');
    try {
      const imageDataUrl = await resizeImageForVision(file);
      const res = await apiFetch<{
        aiPowered: boolean;
        title?: string;
        category?: string;
        subcategory?: string;
        description?: string;
        tags?: string[];
        warning?: string;
      }>('/api/ai/recognize-image', {
        method: 'POST',
        body: { imageDataUrl, mimeType: 'image/jpeg' },
      });

      if (res.title) setTitle(res.title);
      if (res.category) {
        const matched = categories.find((c) => c.name === res.category);
        if (matched) setCategoryId(matched.id);
      }
      if (res.subcategory) setSubcategory(res.subcategory);
      if (res.description) setDescription(res.description);
      if (Array.isArray(res.tags) && res.tags.length > 0) setTagsText(res.tags.join(', '));
      setAiSuggestedUsed(true);
      setAiConfirmed(false);
      setAiNote(
        res.aiPowered
          ? 'AI identified this item from your photo. Please verify the pre-filled details before publishing.'
          : res.warning || 'Photo uploaded, but automatic AI recognition is not active. Complete details manually.'
      );

      if (images.length < 4) {
        const uploaded = await uploadResourceImages([file]);
        const urls = uploaded.map((u) => u.url);
        setImages((prev) => [...prev, ...urls].slice(0, 4));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Photo recognition failed.';
      setAiNote(msg);
      pushToast(msg, 'error');
    } finally {
      setAiVisionAnalyzing(false);
    }
  };

  const handleEditMultipartUpload = async (files: FileList | null) => {
    if (!editing || !files || files.length === 0) return;
    const remaining = 4 - editing.images.length;
    if (remaining <= 0) {
      pushToast('Maximum of 4 images allowed per listing.', 'info');
      return;
    }
    const candidates = Array.from(files).slice(0, remaining).filter((f) => f.type.startsWith('image/') && f.size <= 4_000_000);
    if (candidates.length === 0) {
      pushToast('Select valid image files under 4MB.', 'error');
      return;
    }
    setEditUploading(true);
    try {
      const uploaded = await uploadResourceImages(candidates);
      const urls = uploaded.map((u) => u.url);
      setEditing((prev) => (prev ? { ...prev, images: [...prev.images, ...urls].slice(0, 4) } : prev));
      pushToast(`Added ${urls.length} photo${urls.length > 1 ? 's' : ''}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Image upload failed.', 'error');
    } finally {
      setEditUploading(false);
    }
  };

  const validateStep = (targetStep: number): boolean => {
    setError('');
    if (targetStep >= 1) {
      if (title.trim().length < 3) {
        setError('Enter a clear resource name (at least 3 characters).');
        return false;
      }
      if (description.trim().length < 10) {
        setError('Provide a helpful description (at least 10 characters).');
        return false;
      }
    }
    if (targetStep >= 2 && sharingMethod === 'rent') {
      if (!Number.isFinite(rentalPricePerDay) || rentalPricePerDay < 0 || rentalPricePerDay > 2000) {
        setError('Daily rental fee must be between ₹0 and ₹2,000.');
        return false;
      }
      if (!Number.isFinite(rentalDeposit) || rentalDeposit < 0 || rentalDeposit > 5000) {
        setError('Refundable deposit must be between ₹0 and ₹5,000.');
        return false;
      }
    }
    return true;
  };

  const handleSubmit = async (isDraft: boolean) => {
    if (!isDraft && !validateStep(1)) return;
    if (!isDraft && aiSuggestedUsed && !aiConfirmed) {
      setError('Please confirm that the AI-assisted description and details match your actual item.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await apiFetch('/api/resources', {
        method: 'POST',
        body: {
          title,
          categoryId,
          subcategory,
          description: description || `${title} listed as draft.`,
          condition,
          quantity,
          location,
          maxBorrowDays,
          sharingMethod,
          rentalPricePerDay,
          rentalDeposit,
          specialInstructions,
          tags: tagsText
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          images,
          isBundle,
          bundleItems: isBundle
            ? bundleItemsText
                .split('\n')
                .map((x) => x.trim())
                .filter(Boolean)
            : [],
          isDraft,
        },
      });
      pushToast(isDraft ? 'Listing saved to drafts.' : 'Resource published to CampusLoop!');
      setTitle('');
      setSubcategory('');
      setDescription('');
      setTagsText('');
      setImages([]);
      setSpecialInstructions('');
      setAiSuggestedUsed(false);
      setAiConfirmed(true);
      setAiNote('');
      setStep(0);
      await loadMine();
      onCreated();
      setSubTab('mine');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create listing.';
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (id: number, status: string) => {
    try {
      await apiFetch(`/api/resources/${id}`, { method: 'PATCH', body: { status } });
      pushToast(`Listing status updated to ${status}.`);
      await loadMine();
      onCreated();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update listing.', 'error');
    }
  };

  const handleArchiveDelete = async (item: ResourceRecord) => {
    const ok = await confirmAction({
      title: 'Archive Listing',
      message: `Are you sure you want to archive "${item.title}"? Borrowers will no longer be able to discover or request it.`,
      confirmLabel: 'Archive Listing',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/resources/${item.id}`, { method: 'DELETE' });
      pushToast('Listing archived.');
      await loadMine();
      onCreated();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not archive listing.', 'error');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditSaving(true);
    try {
      await apiFetch(`/api/resources/${editing.id}`, {
        method: 'PATCH',
        body: {
          title: editing.title,
          categoryId: editing.categoryId,
          subcategory: editing.subcategory,
          description: editing.description,
          condition: editing.condition,
          quantity: editing.quantity,
          location: editing.location,
          maxBorrowDays: editing.maxBorrowDays,
          sharingMethod: editing.sharingMethod,
          rentalPricePerDay: editing.rentalPricePerDay,
          rentalDeposit: editing.rentalDeposit,
          specialInstructions: editing.specialInstructions,
          isBundle: editing.isBundle,
          images: editing.images,
          bundleItems: editing.isBundle
            ? editBundleText
                .split('\n')
                .map((x) => x.trim())
                .filter(Boolean)
            : [],
          tags: editTags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
      });
      pushToast('Resource listing updated.');
      setEditing(null);
      await loadMine();
      onCreated();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not save changes.', 'error');
    } finally {
      setEditSaving(false);
    }
  };

  const selectedCategoryName = categories.find((c) => c.id === categoryId)?.name ?? 'Resource';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">List & Manage Resources</h1>
          <p className="text-sm text-slate-500 mt-1">
            Publish textbooks, calculators, or lab kits in 4 simple steps, or manage your existing inventory.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('create')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-md min-h-[34px] ${
              subTab === 'create' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            New Listing
          </button>
          <button
            type="button"
            onClick={() => setSubTab('mine')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-md min-h-[34px] ${
              subTab === 'mine' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            My Listings ({myListings.length})
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
          {error}
        </p>
      )}

      {subTab === 'create' ? (
        <div className="card-surface p-5 sm:p-6 space-y-6 max-w-3xl">
          {/* 4-Step Progress Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-b border-slate-200 pb-4">
            {WIZARD_STEPS.map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (idx <= step || validateStep(idx)) setStep(idx);
                }}
                className={`text-left p-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                  idx === step
                    ? 'bg-indigo-900 text-white border-indigo-900'
                    : idx < step
                      ? 'bg-indigo-50 text-indigo-900 border-indigo-200'
                      : 'bg-slate-50 text-slate-500 border-slate-200'
                }`}
              >
                <span className="line-clamp-1">{label}</span>
              </button>
            ))}
          </div>

          {/* Step 1: Resource Info */}
          {step === 0 && (
            <div className="space-y-4">
              <div>
                <label htmlFor="res-title" className="block text-sm font-semibold text-slate-800 mb-1">
                  Resource Name
                </label>
                <input
                  id="res-title"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Casio FX-991EX Scientific Calculator"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="res-cat" className="block text-xs font-semibold text-slate-800 mb-1">
                    Category
                  </label>
                  <select
                    id="res-cat"
                    value={categoryId}
                    onChange={(e) => setCategoryId(Number(e.target.value))}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {categories
                      .filter((c) => !c.isRestricted)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="res-sub" className="block text-xs font-semibold text-slate-800 mb-1">
                    Model / Edition
                  </label>
                  <input
                    id="res-sub"
                    value={subcategory}
                    onChange={(e) => setSubcategory(e.target.value)}
                    placeholder="e.g. Non-Programmable"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="res-cond" className="block text-xs font-semibold text-slate-800 mb-1">
                    Condition
                  </label>
                  <select
                    id="res-cond"
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as ResourceCondition)}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="like_new">Like New</option>
                    <option value="good">Good</option>
                    <option value="fair">Fair</option>
                    <option value="worn">Worn</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-indigo-50/50 border border-indigo-200/80 rounded-xl p-3.5">
                <p className="text-xs text-slate-700">
                  Auto-fill title, category, description, and tags from a quick photo or your resource title.
                </p>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label
                    className={`px-3 py-1.5 text-xs font-semibold border border-indigo-300 bg-white text-indigo-900 rounded-lg hover:bg-indigo-50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      aiVisionAnalyzing ? 'opacity-50 pointer-events-none' : ''
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5 text-indigo-700" />
                    {aiVisionAnalyzing ? 'Scanning Photo...' : 'Identify from Photo (AI)'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={aiVisionAnalyzing}
                      onChange={(e) => {
                        void handleAiPhotoRecognize(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={aiAnalyzing || aiVisionAnalyzing}
                    onClick={() => void handleAiTextSuggest()}
                    className="px-3.5 py-1.5 text-xs font-semibold btn-primary-gradient text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {aiAnalyzing ? 'Suggesting...' : 'AI Auto-Fill Details'}
                  </button>
                </div>
              </div>
              {aiNote && (
                <p className="text-xs text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg p-2.5">{aiNote}</p>
              )}

              <div>
                <label htmlFor="res-desc" className="block text-sm font-semibold text-slate-800 mb-1">
                  Description & Included Accessories
                </label>
                <textarea
                  id="res-desc"
                  rows={3}
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Include edition, included cables/probes, manuals, and condition notes..."
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="res-tags" className="block text-xs font-semibold text-slate-800 mb-1">
                    Search Tags (comma-separated)
                  </label>
                  <input
                    id="res-tags"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="arduino, microcontroller, iot"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input type="checkbox" checked={isBundle} onChange={(e) => setIsBundle(e.target.checked)} />
                    Multi-Item Bundle (e.g. Drawing Kit)
                  </label>
                </div>
              </div>
              {isBundle && (
                <textarea
                  rows={3}
                  value={bundleItemsText}
                  onChange={(e) => setBundleItemsText(e.target.value)}
                  placeholder="Enter one included item per line..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              )}
            </div>
          )}

          {/* Step 2: Sharing Method */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label htmlFor="res-method" className="block text-sm font-semibold text-slate-800 mb-1">
                  How would you like to share this resource?
                </label>
                <select
                  id="res-method"
                  value={sharingMethod}
                  onChange={(e) => setSharingMethod(e.target.value as SharingMethod)}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="borrow">Borrow (Free Peer Loan)</option>
                  <option value="exchange">Exchange / Swap</option>
                  <option value="donate">Donate Permanently</option>
                  {settings.rentalsEnabled && <option value="rent">Rent (Admin-Enabled)</option>}
                </select>
              </div>

              {sharingMethod === 'rent' && settings.rentalsEnabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="res-rent-day" className="block text-xs font-medium text-slate-700 mb-1">
                      Daily Rental Fee (INR)
                    </label>
                    <input
                      id="res-rent-day"
                      type="number"
                      min={0}
                      value={rentalPricePerDay}
                      onChange={(e) => setRentalPricePerDay(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="res-rent-dep" className="block text-xs font-medium text-slate-700 mb-1">
                      Refundable Deposit (INR)
                    </label>
                    <input
                      id="res-rent-dep"
                      type="number"
                      min={0}
                      value={rentalDeposit}
                      onChange={(e) => setRentalDeposit(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 3: Availability & Multipart Image Upload */}
          {step === 2 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="res-loc" className="block text-xs font-semibold text-slate-800 mb-1">
                    Campus Pickup Zone
                  </label>
                  <select
                    id="res-loc"
                    value={location}
                    onChange={(e) => setLocation(e.target.value as typeof location)}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {CAMPUS_ZONES.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="res-qty" className="block text-xs font-semibold text-slate-800 mb-1">
                    Quantity Available
                  </label>
                  <input
                    id="res-qty"
                    type="number"
                    min={1}
                    max={20}
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="res-days" className="block text-xs font-semibold text-slate-800 mb-1">
                    Max Borrow Days
                  </label>
                  <input
                    id="res-days"
                    type="number"
                    min={1}
                    max={settings.maxBorrowDurationDays}
                    value={maxBorrowDays}
                    onChange={(e) => setMaxBorrowDays(Number(e.target.value))}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="res-inst" className="block text-xs font-semibold text-slate-800 mb-1">
                  Handover Instructions (Optional)
                </label>
                <input
                  id="res-inst"
                  value={specialInstructions}
                  onChange={(e) => setSpecialInstructions(e.target.value)}
                  placeholder="e.g. Meet outside Electronics Seminar Hall between 1 PM and 2 PM"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  void handleMultipartUpload(e.dataTransfer.files);
                }}
                className={`border-2 border-dashed rounded-xl p-6 text-center space-y-3 transition-colors ${
                  dragOver ? 'border-indigo-700 bg-indigo-50/50' : 'border-slate-300 bg-slate-50/60'
                }`}
              >
                <ImagePlus className="w-7 h-7 text-indigo-700 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900">
                    Upload up to 4 resource photos ({images.length}/4)
                  </p>
                  <p className="text-xs text-slate-500">
                    JPG, PNG, or WebP up to 4MB each. Stored safely on CampusLoop media storage.
                  </p>
                </div>
                <label className="px-4 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer inline-flex items-center gap-2">
                  <ImagePlus className="w-4 h-4" />
                  {uploadingImages ? 'Uploading...' : 'Choose Images'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    multiple
                    disabled={uploadingImages}
                    onChange={(e) => {
                      void handleMultipartUpload(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {images.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {images.map((src, idx) => (
                    <div key={src} className="relative group rounded-lg overflow-hidden border border-slate-200">
                      <img src={src} alt={`Upload preview ${idx + 1}`} className="w-full h-28 object-cover" />
                      <button
                        type="button"
                        aria-label={`Remove image ${idx + 1}`}
                        onClick={() => void handleRemoveImage(idx)}
                        className="absolute top-1.5 right-1.5 p-1 rounded-md bg-slate-900/80 text-white hover:bg-red-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                      {idx === 0 && (
                        <span className="absolute bottom-1 left-1 px-1.5 py-0.5 text-[10px] font-semibold bg-slate-900/80 text-white rounded">
                          Cover
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Step 4: Preview & Publish */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row gap-4">
                <ResourceImage
                  src={images[0]}
                  alt={title || 'Resource preview'}
                  category={selectedCategoryName}
                  className="w-full sm:w-44 h-36 object-cover rounded-lg border border-slate-200 shrink-0"
                />
                <div className="space-y-1.5 text-xs">
                  <p className="text-slate-500">
                    {selectedCategoryName} · {sharingMethod} · {condition.replace('_', ' ')}
                  </p>
                  <h3 className="text-base font-bold text-slate-900">{title || 'Untitled Listing'}</h3>
                  <p className="text-slate-700 leading-relaxed">{description}</p>
                  <p className="text-slate-500 tabular-nums pt-1">
                    {location} · Qty {quantity} · Max {maxBorrowDays} days
                  </p>
                  {tagsText && <p className="text-indigo-800">Tags: {tagsText}</p>}
                </div>
              </div>

              {aiSuggestedUsed && (
                <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiConfirmed}
                    onChange={(e) => setAiConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I have reviewed the AI-assisted category, description, and tags and confirm they accurately represent the item I am sharing.
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Wizard Footer Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
            <div className="flex items-center gap-2">
              {step > 0 && (
                <button
                  type="button"
                  onClick={() => setStep((s) => s - 1)}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 min-h-[38px]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>
              )}
              <button
                type="button"
                disabled={submitting || uploadingImages || title.trim().length < 3}
                onClick={() => void handleSubmit(true)}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-50 min-h-[38px]"
              >
                Save Draft
              </button>
            </div>

            {step < WIZARD_STEPS.length - 1 ? (
              <button
                type="button"
                disabled={uploadingImages}
                onClick={() => {
                  if (validateStep(step + 1)) setStep((s) => s + 1);
                }}
                className="px-5 py-2 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-1.5 min-h-[38px]"
              >
                Next Step <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting || uploadingImages || (aiSuggestedUsed && !aiConfirmed)}
                onClick={() => void handleSubmit(false)}
                className="px-5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 inline-flex items-center gap-1.5 disabled:opacity-50 min-h-[38px]"
              >
                <CheckCircle2 className="w-4 h-4" />
                {submitting ? 'Publishing...' : 'Publish Resource'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {loadingMine ? (
            <div className="card-surface p-8 text-center text-sm text-slate-500">Loading your listings...</div>
          ) : myListings.length === 0 ? (
            <EmptyStateCard
              icon={<Plus className="w-5 h-5" />}
              title="No resource listings yet"
              description="Share textbooks, calculators, or lab kits with fellow students in under two minutes."
              actionLabel="Create First Listing"
              onAction={() => setSubTab('create')}
            />
          ) : (
            <div className="card-surface divide-y divide-slate-200">
              {myListings.map((item) => (
                <div key={item.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <ResourceImage
                      src={item.images[0]}
                      alt={item.title}
                      category={item.categoryName}
                      className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                    />
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900 truncate">{item.title}</h3>
                        <StatusTag status={item.status} />
                      </div>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {item.categoryName} · {item.sharingMethod} · {item.viewsCount} views · {item.savesCount ?? 0}{' '}
                        saves · {item.txCount ?? 0} completed
                      </p>
                      <p className="text-xs text-slate-600 tabular-nums">
                        {item.location} · Available: {item.availableQty}/{item.quantity} · Max {item.maxBorrowDays}d
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onOpenResource && (
                      <button
                        type="button"
                        onClick={() => onOpenResource(item.id)}
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 min-h-[34px]"
                      >
                        Preview
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(item);
                        setEditTags(item.tags.join(', '));
                        setEditBundleText(item.bundleItems.join('\n'));
                      }}
                      className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1 min-h-[34px]"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit
                    </button>
                    {item.status === 'available' ? (
                      <button
                        type="button"
                        onClick={() => void handleStatusChange(item.id, 'paused')}
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1 min-h-[34px]"
                      >
                        <Pause className="w-3.5 h-3.5" /> Pause
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleStatusChange(item.id, 'available')}
                        className="px-3 py-1.5 text-xs font-medium border border-emerald-300 text-emerald-800 rounded-lg hover:bg-emerald-50 inline-flex items-center gap-1 min-h-[34px]"
                      >
                        <Play className="w-3.5 h-3.5" /> Republish
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleArchiveDelete(item)}
                      className="px-3 py-1.5 text-xs font-medium border border-red-200 text-red-700 rounded-lg hover:bg-red-50 inline-flex items-center gap-1 min-h-[34px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Archive
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Edit Existing Listing Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Edit resource listing"
        >
          <form onSubmit={handleSaveEdit} className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">Edit Listing: {editing.title}</h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Close edit modal"
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Title</label>
                <input
                  required
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={editing.categoryId}
                  onChange={(e) => setEditing({ ...editing, categoryId: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {categories
                    .filter((c) => !c.isRestricted)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Condition</label>
                <select
                  value={editing.condition}
                  onChange={(e) => setEditing({ ...editing, condition: e.target.value as ResourceCondition })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="like_new">Like New</option>
                  <option value="good">Good</option>
                  <option value="fair">Fair</option>
                  <option value="worn">Worn</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Subcategory / Model</label>
                <input
                  value={editing.subcategory}
                  onChange={(e) => setEditing({ ...editing, subcategory: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Sharing Mode</label>
                <select
                  value={editing.sharingMethod}
                  onChange={(e) => setEditing({ ...editing, sharingMethod: e.target.value as SharingMethod })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="borrow">Borrow</option>
                  <option value="exchange">Exchange</option>
                  <option value="donate">Donate</option>
                  {settings.rentalsEnabled && <option value="rent">Rent</option>}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Campus Zone</label>
                <select
                  value={editing.location}
                  onChange={(e) => setEditing({ ...editing, location: e.target.value as typeof editing.location })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {CAMPUS_ZONES.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Qty</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={editing.quantity}
                    onChange={(e) => setEditing({ ...editing, quantity: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Max Days</label>
                  <input
                    type="number"
                    min={1}
                    max={settings.maxBorrowDurationDays}
                    value={editing.maxBorrowDays}
                    onChange={(e) => setEditing({ ...editing, maxBorrowDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Description</label>
                <textarea
                  rows={3}
                  required
                  value={editing.description}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Tags (comma-separated)</label>
                <input
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Handover Note</label>
                <input
                  value={editing.specialInstructions}
                  onChange={(e) => setEditing({ ...editing, specialInstructions: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2 space-y-2 pt-1">
                <label className="inline-flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editing.isBundle)}
                    onChange={(e) => setEditing({ ...editing, isBundle: e.target.checked })}
                  />
                  Multi-item Resource Bundle
                </label>
                {editing.isBundle && (
                  <textarea
                    rows={3}
                    value={editBundleText}
                    onChange={(e) => setEditBundleText(e.target.value)}
                    placeholder="One included item per line..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                )}
              </div>
              <div className="sm:col-span-2 space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700">Photos ({editing.images.length}/4)</span>
                  {editing.images.length < 4 && (
                    <label className="px-2.5 py-1 border border-slate-300 rounded-lg text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1">
                      <ImagePlus className="w-3.5 h-3.5" />
                      {editUploading ? 'Uploading...' : 'Add Photos'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        multiple
                        disabled={editUploading}
                        onChange={(e) => {
                          void handleEditMultipartUpload(e.target.files);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
                {editing.images.length > 0 && (
                  <div className="grid grid-cols-4 gap-2">
                    {editing.images.map((imgUrl, idx) => (
                      <div key={`${imgUrl}-${idx}`} className="relative rounded-lg overflow-hidden border border-slate-200">
                        <img src={imgUrl} alt={`Listing photo ${idx + 1}`} className="w-full h-16 object-cover" />
                        <button
                          type="button"
                          aria-label={`Remove photo ${idx + 1}`}
                          onClick={() =>
                            setEditing({ ...editing, images: editing.images.filter((_, i) => i !== idx) })
                          }
                          className="absolute top-1 right-1 p-0.5 rounded bg-slate-900/80 text-white hover:bg-red-700"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editSaving}
                className="px-4 py-2 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 disabled:opacity-50"
              >
                {editSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
