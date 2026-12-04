import { type ChangeEvent, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  FolderPlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { FoodTypeDto } from '@sfs-rms/shared';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { useRmsStore } from '@/stores/useRmsStore';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/ui/StatePanels';
import { useToast } from '@/components/ui/ToastProvider';
import { cn } from '@/lib/utils';
import { CategoryEditorDialog } from './CategoryEditorDialog';
import { CategorySidebarPanel } from './CategorySidebarPanel';
import { ItemEditorDialog } from './ItemEditorDialog';
import { MenuItemRow } from './MenuItemRow';
import { MenuSummaryCards } from './MenuSummaryCards';
import {
  type AdminCatalogPayload,
  type AvailabilityFilter,
  type CategoryFormState,
  formatMenuSyncMeta,
  type ItemFormState,
  type MenuAddonRecord,
  type MenuCategoryRecord,
  type MenuItemRecord,
  readFileAsBase64,
  type VisibilityFilter,
} from './menuTypes';

function MenuManagementSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading menu catalog">
      {/* Header skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-7 w-72 rounded-md bg-[#202A32]/10" />
          <div className="h-4 w-96 max-w-full rounded bg-[#202A32]/8" />
        </div>
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-28 rounded-md bg-[#202A32]/8" />
          <div className="h-9 w-32 rounded-md bg-[#202A32]/10" />
          <div className="h-9 w-36 rounded-md bg-[#501744]/20" />
        </div>
      </div>

      {/* 4 Summary cards skeleton */}
      <div className="grid grid-cols-1 gap-3 min-[460px]:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-24 rounded-xl border border-[#202A32]/10 bg-white p-4 flex items-center justify-between"
          >
            <div className="space-y-2">
              <div className="h-3 w-24 rounded bg-[#202A32]/10" />
              <div className="h-6 w-12 rounded bg-[#202A32]/15" />
              <div className="h-3 w-28 rounded bg-[#202A32]/8" />
            </div>
            <div className="h-10 w-10 rounded-lg bg-[#202A32]/8" />
          </div>
        ))}
      </div>

      {/* Split panel skeleton */}
      <div className="flex flex-col gap-5 md:flex-row">
        <div className="hidden md:block md:w-[248px] xl:w-[272px] shrink-0 rounded-xl border border-[#202A32]/10 bg-white p-3 space-y-2.5">
          <div className="h-9 rounded-lg bg-[#501744]/10" />
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-8 rounded-lg bg-[#202A32]/6" />
          ))}
        </div>

        <div className="flex-1 space-y-3">
          <div className="h-24 rounded-xl border border-[#202A32]/10 bg-white p-4" />
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-4 rounded-xl border border-[#202A32]/10 bg-white p-4"
            >
              <div className="h-[68px] w-[68px] rounded-lg bg-[#202A32]/10 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-48 rounded bg-[#202A32]/12" />
                <div className="h-3 w-72 max-w-full rounded bg-[#202A32]/8" />
                <div className="h-3 w-36 rounded bg-[#202A32]/6" />
              </div>
              <div className="h-8 w-24 rounded-md bg-[#202A32]/10" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function MenuManagementPage() {
  const { hasPermission, serverUrl } = useRmsStore();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const canCreateItem = hasPermission('menu:create') || hasPermission('menu:manage');
  const canEditItem = hasPermission('menu:edit') || hasPermission('menu:manage');
  const canUpdatePrice = hasPermission('menu:update_price') || hasPermission('menu:manage');
  const canToggleAvail = hasPermission('menu:toggle_availability') || hasPermission('menu:manage');
  const canArchive = hasPermission('menu:archive') || hasPermission('menu:manage');
  const canManageCategories =
    hasPermission('menu:manage_categories') || hasPermission('menu:manage');

  // Navigation, Layout & Filter state
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileCatDrawerOpen, setMobileCatDrawerOpen] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<AvailabilityFilter>('ALL');
  const [foodFilter, setFoodFilter] = useState<string>('ALL');
  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>('ALL');

  // Editor & Confirmation state
  const [itemDialogOpen, setItemDialogOpen] = useState(false);
  const [itemForm, setItemForm] = useState<ItemFormState | null>(null);
  const [itemFormError, setItemFormError] = useState('');
  const [uploadingItemImage, setUploadingItemImage] = useState(false);

  const [catDialogOpen, setCatDialogOpen] = useState(false);
  const [catForm, setCatForm] = useState<CategoryFormState | null>(null);
  const [uploadingCatImage, setUploadingCatImage] = useState(false);

  const [archiveTarget, setArchiveTarget] = useState<MenuItemRecord | null>(null);

  // Inline quick Add-on state inside ItemEditorDialog
  const [addonName, setAddonName] = useState('');
  const [addonPrice, setAddonPrice] = useState('0');
  const [addonDiet, setAddonDiet] = useState<FoodTypeDto>('VEG');

  const catalogQuery = useQuery({
    queryKey: ['menu-catalog', 'admin'],
    queryFn: () =>
      apiRequest<AdminCatalogPayload>(
        '/api/v1/menu/catalog?includeArchived=true&includeInactiveCategories=true'
      ),
  });

  const invalidateMenuQueries = () => {
    void qc.invalidateQueries({ queryKey: ['menu-catalog'] });
    void qc.invalidateQueries({ queryKey: ['pos-menu'] });
    void qc.invalidateQueries({ queryKey: ['operations-summary'] });
  };

  const toggleAvailMutation = useMutation({
    mutationFn: ({ id, next }: { id: string; next: boolean }) =>
      apiRequest(`/api/v1/menu/items/${id}/availability`, {
        method: 'PATCH',
        body: JSON.stringify({
          isAvailable: next,
          availabilityStatus: next ? 'AVAILABLE' : 'UNAVAILABLE',
        }),
      }),
    onSuccess: (_res, vars) => {
      invalidateMenuQueries();
      pushToast({
        tone: 'success',
        title: vars.next
          ? 'Dish marked available & synced'
          : 'Dish marked unavailable & synced',
      });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Availability update failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const archiveMutation = useMutation({
    mutationFn: ({ id, restore }: { id: string; restore: boolean }) =>
      apiRequest(`/api/v1/menu/items/${id}/${restore ? 'restore' : 'archive'}`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (_res, vars) => {
      setArchiveTarget(null);
      invalidateMenuQueries();
      pushToast({
        tone: 'success',
        title: vars.restore
          ? 'Dish restored to active menu'
          : 'Dish archived (historical orders preserved)',
      });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Archive action failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const reorderCategoriesMutation = useMutation({
    mutationFn: (categoryIds: string[]) =>
      apiRequest('/api/v1/menu/categories/reorder', {
        method: 'POST',
        body: JSON.stringify({ categoryIds }),
      }),
    onSuccess: () => {
      invalidateMenuQueries();
      pushToast({ tone: 'success', title: 'Category ordering updated & synced' });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Category reorder failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const reorderItemsMutation = useMutation({
    mutationFn: (itemIds: string[]) =>
      apiRequest('/api/v1/menu/items/reorder', {
        method: 'POST',
        body: JSON.stringify({ itemIds }),
      }),
    onSuccess: () => {
      invalidateMenuQueries();
      pushToast({ tone: 'success', title: 'Dish ordering updated & synced' });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Dish reorder failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const saveCategoryMutation = useMutation({
    mutationFn: async (form: CategoryFormState) => {
      const payload = {
        name: form.name.trim(),
        ...(form.slug.trim() ? { slug: form.slug.trim() } : {}),
        description: form.description.trim() || null,
        imageUrl: form.imageUrl.trim() || null,
        isActive: form.isActive,
      };
      if (form.id) {
        return apiRequest(`/api/v1/menu/categories/${form.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/api/v1/menu/categories', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setCatDialogOpen(false);
      setCatForm(null);
      invalidateMenuQueries();
      pushToast({ tone: 'success', title: 'Category saved & synchronized' });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Category save failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const saveItemMutation = useMutation({
    mutationFn: async (form: ItemFormState) => {
      const priceNum = Number(form.price);
      if (!Number.isFinite(priceNum) || priceNum < 0) {
        throw new Error('Price must be a valid non-negative number');
      }

      const payload: Record<string, unknown> = {
        categoryId: form.categoryId,
        stationId: form.stationId,
        taxConfigId: form.taxConfigId || null,
        name: form.name.trim(),
        description: form.description.trim() || null,
        imageUrl: form.imageUrl.trim() || null,
        foodType: form.foodType,
        isChefSpecial: form.isChefSpecial,
        isApc: form.isApc,
        displayOnPublicMenu: form.displayOnPublicMenu,
        displayOnQrMenu: form.displayOnQrMenu,
        addonIds: form.addonIds,
        variants: form.variants.map((v, idx) => ({
          ...(v.id ? { id: v.id } : {}),
          name: v.name.trim(),
          price: Number(v.price),
          isDefault: v.isDefault,
          sortOrder: idx,
          isActive: true,
        })),
      };

      if (form.id) {
        if (canUpdatePrice) {
          payload.price = priceNum;
        }
        if (canToggleAvail || canArchive) {
          payload.availabilityStatus = form.availabilityStatus;
        }
        return apiRequest(`/api/v1/menu/items/${form.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }

      return apiRequest('/api/v1/menu/items', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          ...(form.sku.trim() ? { sku: form.sku.trim() } : {}),
          price: priceNum,
          availabilityStatus: form.availabilityStatus,
        }),
      });
    },
    onSuccess: () => {
      setItemDialogOpen(false);
      setItemForm(null);
      setItemFormError('');
      invalidateMenuQueries();
      pushToast({ tone: 'success', title: 'Menu item saved & synchronized' });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiRequestError || err instanceof Error
          ? err.message
          : 'Failed to save item';
      setItemFormError(msg);
      pushToast({ tone: 'error', title: 'Save failed', description: msg });
    },
  });

  const createAddonMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ addon: MenuAddonRecord }>('/api/v1/menu/addons', {
        method: 'POST',
        body: JSON.stringify({
          name: addonName.trim(),
          price: Number(addonPrice) || 0,
          dietType: addonDiet,
          isActive: true,
        }),
      }),
    onSuccess: (res) => {
      setAddonName('');
      setAddonPrice('0');
      setItemForm((prev) =>
        prev ? { ...prev, addonIds: [...prev.addonIds, res.addon.id] } : prev
      );
      invalidateMenuQueries();
      pushToast({ tone: 'success', title: `Add-on "${res.addon.name}" added` });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Unable to create add-on',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const categories = catalogQuery.data?.categories ?? [];
  const stations = catalogQuery.data?.stations ?? [];
  const taxConfigs = catalogQuery.data?.taxConfigs ?? [];
  const allAddons = catalogQuery.data?.allAddons ?? [];

  // Backend-derived live inventory summary metrics (zero hardcoded counts)
  const summary = useMemo(() => {
    let available = 0;
    let unavailable = 0;
    let archived = 0;
    let activeCategories = 0;

    for (const cat of categories) {
      if (cat.isActive) activeCategories += 1;
      for (const item of cat.items) {
        if (item.availabilityStatus === 'AVAILABLE') available += 1;
        else if (item.availabilityStatus === 'UNAVAILABLE') unavailable += 1;
        else if (item.availabilityStatus === 'ARCHIVED') archived += 1;
      }
    }

    return {
      totalActiveItems: available + unavailable,
      availableItems: available,
      unavailableItems: unavailable,
      archivedItems: archived,
      totalCategories: categories.length,
      activeCategories,
    };
  }, [categories]);

  const selectedCategory =
    selectedCategoryId === 'ALL'
      ? null
      : categories.find((c) => c.id === selectedCategoryId) ?? null;

  const statusTabCounts = useMemo(() => {
    const scopeItems = selectedCategory
      ? selectedCategory.items
      : categories.flatMap((c) => c.items);
    let available = 0;
    let unavailable = 0;
    let archived = 0;

    for (const item of scopeItems) {
      if (item.availabilityStatus === 'AVAILABLE') available += 1;
      else if (item.availabilityStatus === 'UNAVAILABLE') unavailable += 1;
      else if (item.availabilityStatus === 'ARCHIVED') archived += 1;
    }
    return {
      ALL: available + unavailable,
      AVAILABLE: available,
      UNAVAILABLE: unavailable,
      ARCHIVED: archived,
    };
  }, [categories, selectedCategory]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: { item: MenuItemRecord; category: MenuCategoryRecord }[] = [];

    for (const cat of categories) {
      if (selectedCategoryId !== 'ALL' && cat.id !== selectedCategoryId) continue;
      for (const it of cat.items) {
        if (statusFilter === 'ALL') {
          if (it.availabilityStatus === 'ARCHIVED') continue;
        } else if (it.availabilityStatus !== statusFilter) {
          continue;
        }

        if (foodFilter !== 'ALL' && it.foodType !== foodFilter) continue;
        if (visibilityFilter === 'PUBLIC' && !it.displayOnPublicMenu) continue;
        if (visibilityFilter === 'QR' && !it.displayOnQrMenu) continue;

        if (q) {
          const hit =
            it.name.toLowerCase().includes(q) ||
            (it.description || '').toLowerCase().includes(q) ||
            it.sku.toLowerCase().includes(q) ||
            cat.name.toLowerCase().includes(q);
          if (!hit) continue;
        }

        list.push({ item: it, category: cat });
      }
    }
    return list;
  }, [
    categories,
    foodFilter,
    search,
    selectedCategoryId,
    statusFilter,
    visibilityFilter,
  ]);

  const hasActiveFilters =
    search.trim().length > 0 ||
    foodFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    visibilityFilter !== 'ALL' ||
    selectedCategoryId !== 'ALL';

  const clearAllFilters = () => {
    setSearch('');
    setFoodFilter('ALL');
    setStatusFilter('ALL');
    setVisibilityFilter('ALL');
    setSelectedCategoryId('ALL');
  };

  const openNewCategoryModal = () => {
    setCatForm({
      name: '',
      slug: '',
      description: '',
      imageUrl: '',
      isActive: true,
    });
    setCatDialogOpen(true);
  };

  const openEditCategoryModal = (cat: MenuCategoryRecord) => {
    setCatForm({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      description: cat.description ?? '',
      imageUrl: cat.imageUrl ?? '',
      isActive: cat.isActive,
    });
    setCatDialogOpen(true);
  };

  const openCreateItemModal = () => {
    const defaultCatId =
      selectedCategoryId !== 'ALL' ? selectedCategoryId : categories[0]?.id ?? '';
    const defaultTax = taxConfigs.find((t) => t.isDefault) ?? taxConfigs[0];
    setItemFormError('');
    setItemForm({
      categoryId: defaultCatId,
      stationId: stations[0]?.id ?? '',
      taxConfigId: defaultTax?.id ?? '',
      sku: '',
      name: '',
      description: '',
      price: '',
      imageUrl: '',
      foodType: 'VEG',
      isChefSpecial: false,
      isApc: false,
      availabilityStatus: 'AVAILABLE',
      displayOnPublicMenu: true,
      displayOnQrMenu: true,
      variants: [],
      addonIds: [],
    });
    setItemDialogOpen(true);
  };

  const openEditItemModal = (item: MenuItemRecord) => {
    setItemFormError('');
    setItemForm({
      id: item.id,
      categoryId: item.categoryId,
      stationId: item.stationId,
      taxConfigId: item.taxConfigId ?? '',
      sku: item.sku,
      name: item.name,
      description: item.description ?? '',
      price: String(item.basePrice),
      imageUrl: item.imageUrl ?? '',
      foodType: item.foodType,
      isChefSpecial: item.isChefSpecial,
      isApc: item.isApc,
      availabilityStatus: item.availabilityStatus,
      displayOnPublicMenu: item.displayOnPublicMenu,
      displayOnQrMenu: item.displayOnQrMenu,
      variants: item.variants.map((v) => ({ ...v })),
      addonIds: item.addons.map((a) => a.id),
    });
    setItemDialogOpen(true);
  };

  const handleUploadImageFile = async (
    e: ChangeEvent<HTMLInputElement>,
    target: 'ITEM' | 'CATEGORY'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const allowed = ['image/jpeg', 'image/png', 'image/webp'] as const;
    if (!allowed.includes(file.type as (typeof allowed)[number])) {
      pushToast({ tone: 'error', title: 'Please upload a JPEG, PNG, or WebP image' });
      return;
    }

    if (target === 'ITEM') setUploadingItemImage(true);
    else setUploadingCatImage(true);

    try {
      const dataUrl = await readFileAsBase64(file);
      const res = await apiRequest<{ imageUrl: string }>('/api/v1/menu/images', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          dataBase64: dataUrl,
        }),
      });
      if (target === 'ITEM') {
        setItemForm((prev) => (prev ? { ...prev, imageUrl: res.imageUrl } : prev));
      } else {
        setCatForm((prev) => (prev ? { ...prev, imageUrl: res.imageUrl } : prev));
      }
      pushToast({ tone: 'success', title: 'Image uploaded cleanly' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Image upload failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    } finally {
      if (target === 'ITEM') setUploadingItemImage(false);
      else setUploadingCatImage(false);
    }
  };

  const moveCategory = (index: number, direction: -1 | 1) => {
    const swapIdx = index + direction;
    if (swapIdx < 0 || swapIdx >= categories.length) return;
    const ids = categories.map((c) => c.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(swapIdx, 0, moved);
    reorderCategoriesMutation.mutate(ids);
  };

  const moveItemInCategory = (
    item: MenuItemRecord,
    category: MenuCategoryRecord,
    direction: -1 | 1
  ) => {
    const catItems = category.items;
    const index = catItems.findIndex((x) => x.id === item.id);
    const swapIdx = index + direction;
    if (index < 0 || swapIdx < 0 || swapIdx >= catItems.length) return;
    const ids = catItems.map((x) => x.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(swapIdx, 0, moved);
    reorderItemsMutation.mutate(ids);
  };

  if (catalogQuery.isLoading) {
    return <MenuManagementSkeleton />;
  }

  if (catalogQuery.error || !catalogQuery.data) {
    return (
      <ErrorState
        message={
          catalogQuery.error instanceof Error
            ? catalogQuery.error.message
            : 'Failed to load centralized menu catalog'
        }
        onRetry={() => void catalogQuery.refetch()}
      />
    );
  }

  const syncMeta = formatMenuSyncMeta(catalogQuery.data.menuVersion);
  const categoryHasZeroItems =
    selectedCategory &&
    selectedCategory.items.filter((i) => i.availabilityStatus !== 'ARCHIVED').length === 0 &&
    !search.trim() &&
    foodFilter === 'ALL' &&
    visibilityFilter === 'ALL' &&
    statusFilter !== 'ARCHIVED';

  return (
    <div className="mx-auto max-w-[1440px] space-y-5">
      {/* Page Header */}
      <header className="flex flex-col gap-4 border-b border-[#202A32]/10 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#202A32] sm:text-2xl">
            Centralized Menu Management
          </h1>
          <p className="mt-1 text-xs text-[#202A32]/65">
            Single source of truth for Staff POS, Website Public Menu, and Table QR Ordering.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            title={`Menu Sync Version: ${catalogQuery.data.menuVersion}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#202A32]/12 bg-white px-3 py-1.5 text-[11px] font-medium text-[#202A32]/75"
          >
            <Clock className="h-3.5 w-3.5 text-[#28563C]" />
            <span>{syncMeta.syncedAtLabel}</span>
            <span className="font-mono text-[10px] text-[#202A32]/50">
              ({syncMeta.versionLabel})
            </span>
          </span>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={catalogQuery.isFetching}
            onClick={() => void catalogQuery.refetch()}
            title="Refresh menu catalog from server"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', catalogQuery.isFetching && 'animate-spin')} />
            Refresh
          </Button>

          {canManageCategories && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openNewCategoryModal}
            >
              <FolderPlus className="h-3.5 w-3.5 text-[#501744]" />
              Add Category
            </Button>
          )}

          {canCreateItem && (
            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={openCreateItemModal}
              className="shadow-sm"
            >
              <Plus className="h-4 w-4" />
              Add Menu Item
            </Button>
          )}
        </div>
      </header>

      {/* Summary Cards */}
      <MenuSummaryCards
        totalItems={summary.totalActiveItems}
        availableItems={summary.availableItems}
        unavailableItems={summary.unavailableItems}
        archivedItems={summary.archivedItems}
        totalCategories={summary.totalCategories}
        activeCategories={summary.activeCategories}
        statusFilter={statusFilter}
        onSelectStatusFilter={(f) => setStatusFilter(f)}
      />

      {/* Split Workspace: Category Panel (left) + Unified Toolbar & Dish List (right) */}
      <div className="flex flex-col gap-4 sm:gap-5 md:flex-row md:items-start">
        <CategorySidebarPanel
          categories={categories}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={(id) => setSelectedCategoryId(id)}
          totalActiveItemCount={summary.totalActiveItems}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={() => setSidebarCollapsed((c) => !c)}
          mobileDrawerOpen={mobileCatDrawerOpen}
          onMobileDrawerChange={setMobileCatDrawerOpen}
          canManageCategories={canManageCategories}
          isReordering={reorderCategoriesMutation.isPending}
          onMoveCategory={moveCategory}
          onEditCategory={openEditCategoryModal}
          onAddCategory={openNewCategoryModal}
        />

        {/* Right: Unified Filters + Item Rows */}
        <div className="min-w-0 flex-1 space-y-4">
          {/* Unified Search & Filter Toolbar */}
          <div className="rounded-xl border border-[#202A32]/10 bg-white p-3.5 sm:p-4 shadow-sm space-y-3">
            <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center">
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#202A32]/45" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by item name, description, or SKU..."
                  aria-label="Search menu items"
                  className="h-10 w-full rounded-lg border border-[#202A32]/15 bg-[#FAF8F5]/60 pl-9 pr-9 text-xs text-[#202A32] placeholder:text-[#202A32]/45 focus:border-[#501744] focus:bg-white focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear search query"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#202A32]/50 hover:bg-[#202A32]/10 hover:text-[#202A32]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={foodFilter}
                  onChange={(e) => setFoodFilter(e.target.value)}
                  aria-label="Filter by food type"
                  className="h-10 flex-1 min-w-[140px] sm:flex-initial rounded-lg border border-[#202A32]/15 bg-white px-3 text-xs font-medium text-[#202A32] focus:border-[#501744] focus:outline-none"
                >
                  <option value="ALL">Food Type: All</option>
                  <option value="VEG">Veg</option>
                  <option value="NON_VEG">Non-Veg</option>
                  <option value="VEGAN">Vegan</option>
                  <option value="EGG">Egg</option>
                  <option value="BOTH">Veg / Non-Veg Options</option>
                  <option value="OTHER">Other</option>
                </select>

                <select
                  value={visibilityFilter}
                  onChange={(e) => setVisibilityFilter(e.target.value as VisibilityFilter)}
                  aria-label="Filter by menu channel visibility"
                  className="h-10 flex-1 min-w-[155px] sm:flex-initial rounded-lg border border-[#202A32]/15 bg-white px-3 text-xs font-medium text-[#202A32] focus:border-[#501744] focus:outline-none"
                >
                  <option value="ALL">Visibility: All Menus</option>
                  <option value="PUBLIC">Public Website Menu</option>
                  <option value="QR">QR Table Ordering</option>
                </select>

                {hasActiveFilters && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={clearAllFilters}
                    className="h-10 px-3 text-xs text-[#501744] hover:bg-[#501744]/8"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Clear Filters
                  </Button>
                )}
              </div>
            </div>

            {/* Availability Segmented Bar & Scope Counter */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#202A32]/8 pt-3">
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="tablist"
                aria-label="Availability filter"
              >
                {(
                  [
                    { key: 'ALL', label: 'All', count: statusTabCounts.ALL },
                    { key: 'AVAILABLE', label: 'Available', count: statusTabCounts.AVAILABLE },
                    {
                      key: 'UNAVAILABLE',
                      label: 'Unavailable',
                      count: statusTabCounts.UNAVAILABLE,
                    },
                    { key: 'ARCHIVED', label: 'Archived', count: statusTabCounts.ARCHIVED },
                  ] as const
                ).map((tab) => {
                  const active = statusFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStatusFilter(tab.key)}
                      className={cn(
                        'inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]',
                        active
                          ? 'border-[#501744] bg-[#501744] text-[#FFF9E8]'
                          : 'border-[#202A32]/12 bg-[#FAF8F5] text-[#202A32]/75 hover:border-[#202A32]/25 hover:text-[#202A32]'
                      )}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={cn(
                          'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                          active
                            ? 'bg-white/20 text-[#FFF9E8]'
                            : 'bg-[#202A32]/8 text-[#202A32]/65'
                        )}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-[#202A32]/60">
                Showing <strong className="text-[#202A32]">{filteredItems.length}</strong>{' '}
                {filteredItems.length === 1 ? 'item' : 'items'}
                {selectedCategory ? ` in ${selectedCategory.name}` : ''}
              </p>
            </div>
          </div>

          {/* Empty or Filtered List */}
          {filteredItems.length === 0 ? (
            categoryHasZeroItems ? (
              <EmptyState
                title={`No items in "${selectedCategory.name}" yet`}
                description="This category does not have any active dishes configured. Add your first item to publish it across POS and website menus."
                action={
                  canCreateItem ? (
                    <Button size="sm" onClick={openCreateItemModal}>
                      <Plus className="h-3.5 w-3.5" />
                      Add Item to {selectedCategory.name}
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <EmptyState
                title="No menu items match these filters"
                description="Try clearing your search, food type, availability, or channel visibility filters."
                action={
                  hasActiveFilters ? (
                    <Button variant="outline" size="sm" onClick={clearAllFilters}>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Clear All Filters
                    </Button>
                  ) : undefined
                }
              />
            )
          ) : (
            <div className="space-y-2.5" aria-label="Menu items list">
              {filteredItems.map(({ item, category }) => {
                const catIdx = category.items.findIndex((i) => i.id === item.id);
                return (
                  <MenuItemRow
                    key={item.id}
                    item={item}
                    category={category}
                    serverUrl={serverUrl}
                    showReorderControls={selectedCategoryId !== 'ALL'}
                    canEdit={canEditItem}
                    canUpdatePrice={canUpdatePrice}
                    canToggleAvailability={canToggleAvail}
                    canArchive={canArchive}
                    isAvailabilityPending={
                      toggleAvailMutation.isPending || archiveMutation.isPending
                    }
                    isReorderPending={reorderItemsMutation.isPending}
                    catItemIndex={catIdx}
                    catItemsLength={category.items.length}
                    onToggleAvailability={(targetItem, next) =>
                      toggleAvailMutation.mutate({ id: targetItem.id, next })
                    }
                    onEdit={openEditItemModal}
                    onArchivePrompt={(targetItem) => setArchiveTarget(targetItem)}
                    onRestore={(targetItem) =>
                      archiveMutation.mutate({ id: targetItem.id, restore: true })
                    }
                    onMove={moveItemInCategory}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ITEM ADD / EDIT MODAL */}
      <ItemEditorDialog
        open={itemDialogOpen}
        onOpenChange={(open) => {
          setItemDialogOpen(open);
          if (!open) {
            setItemForm(null);
            setItemFormError('');
          }
        }}
        itemForm={itemForm}
        onChangeForm={(next) => setItemForm(next)}
        formError={itemFormError}
        onClearError={() => setItemFormError('')}
        categories={categories}
        stations={stations}
        taxConfigs={taxConfigs}
        allAddons={allAddons}
        serverUrl={serverUrl}
        canCreateItem={canCreateItem}
        canEditItem={canEditItem}
        canUpdatePrice={canUpdatePrice}
        canToggleAvail={canToggleAvail}
        canArchive={canArchive}
        uploadingImage={uploadingItemImage}
        isSaving={saveItemMutation.isPending}
        addonName={addonName}
        addonPrice={addonPrice}
        addonDiet={addonDiet}
        isCreatingAddon={createAddonMutation.isPending}
        onChangeAddonName={setAddonName}
        onChangeAddonPrice={setAddonPrice}
        onChangeAddonDiet={setAddonDiet}
        onCreateAddon={() => createAddonMutation.mutate()}
        onUploadImage={(e) => void handleUploadImageFile(e, 'ITEM')}
        onSave={(form) => saveItemMutation.mutate(form)}
      />

      {/* CATEGORY ADD / EDIT MODAL */}
      <CategoryEditorDialog
        open={catDialogOpen}
        onOpenChange={(open) => {
          setCatDialogOpen(open);
          if (!open) setCatForm(null);
        }}
        catForm={catForm}
        onChangeForm={(next) => setCatForm(next)}
        serverUrl={serverUrl}
        uploadingImage={uploadingCatImage}
        isSaving={saveCategoryMutation.isPending}
        onUploadImage={(e) => void handleUploadImageFile(e, 'CATEGORY')}
        onSave={(form) => saveCategoryMutation.mutate(form)}
      />

      {/* DESTRUCTIVE ARCHIVE CONFIRMATION DIALOG */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
        title={`Archive "${archiveTarget?.name ?? ''}"?`}
        description="Archived dishes are immediately hidden from Staff POS, Public Website Menu, and QR Table Ordering while preserving all historical order records."
        confirmLabel="Archive Dish"
        isLoading={archiveMutation.isPending}
        onConfirm={() => {
          if (archiveTarget) {
            archiveMutation.mutate({ id: archiveTarget.id, restore: false });
          }
        }}
      />
    </div>
  );
}
