import type { FoodTypeDto, MenuAvailabilityStatusDto } from '@sfs-rms/shared';

export interface MenuVariantRecord {
  id?: string;
  name: string;
  price: number;
  isDefault: boolean;
  sortOrder?: number;
  isActive?: boolean;
}

export interface MenuAddonRecord {
  id: string;
  name: string;
  price: number;
  dietType: FoodTypeDto;
  isActive: boolean;
}

export interface MenuItemRecord {
  id: string;
  categoryId: string;
  sku: string;
  name: string;
  description: string | null;
  price: number;
  basePrice: number;
  isApc: boolean;
  foodType: FoodTypeDto;
  dietType: FoodTypeDto;
  allergens: string[];
  isChefSpecial: boolean;
  imageUrl: string | null;
  isAvailable: boolean;
  availabilityStatus: MenuAvailabilityStatusDto;
  displayOnPublicMenu: boolean;
  displayOnQrMenu: boolean;
  displayOrder: number;
  stationId: string;
  station: { id: string; code: string; name: string };
  taxConfigId: string | null;
  variants: MenuVariantRecord[];
  addons: MenuAddonRecord[];
}

export interface MenuCategoryRecord {
  id: string;
  slug: string;
  name: string;
  originalTitle: string | null;
  description: string | null;
  imageUrl: string | null;
  displayOrder: number;
  isActive: boolean;
  items: MenuItemRecord[];
}

export interface AdminCatalogPayload {
  menuVersion: string;
  categories: MenuCategoryRecord[];
  stations: { id: string; code: string; name: string }[];
  taxConfigs: { id: string; code: string; name: string; isDefault: boolean }[];
  allAddons: MenuAddonRecord[];
}

export interface ItemFormState {
  id?: string;
  categoryId: string;
  stationId: string;
  taxConfigId: string;
  sku: string;
  name: string;
  description: string;
  price: string;
  imageUrl: string;
  foodType: FoodTypeDto;
  isChefSpecial: boolean;
  isApc: boolean;
  availabilityStatus: MenuAvailabilityStatusDto;
  displayOnPublicMenu: boolean;
  displayOnQrMenu: boolean;
  variants: MenuVariantRecord[];
  addonIds: string[];
}

export interface CategoryFormState {
  id?: string;
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
  isActive: boolean;
}

export type AvailabilityFilter = 'ALL' | 'AVAILABLE' | 'UNAVAILABLE' | 'ARCHIVED';
export type VisibilityFilter = 'ALL' | 'PUBLIC' | 'QR';

export const FOOD_TYPE_META: Record<
  string,
  { label: string; dotClass: string; borderClass: string }
> = {
  VEG: {
    label: 'Veg',
    dotClass: 'bg-[#28563C]',
    borderClass: 'border-[#28563C]',
  },
  VEGAN: {
    label: 'Vegan',
    dotClass: 'bg-[#28563C]',
    borderClass: 'border-[#28563C]',
  },
  NON_VEG: {
    label: 'Non-Veg',
    dotClass: 'bg-red-700',
    borderClass: 'border-red-700',
  },
  EGG: {
    label: 'Egg',
    dotClass: 'bg-amber-600',
    borderClass: 'border-amber-600',
  },
  BOTH: {
    label: 'Veg / Non-Veg',
    dotClass: 'bg-[#501744]',
    borderClass: 'border-[#501744]',
  },
  OTHER: {
    label: 'Other',
    dotClass: 'bg-[#202A32]/65',
    borderClass: 'border-[#202A32]/40',
  },
};

export function resolveAdminImageUrl(
  url: string | null | undefined,
  serverUrl: string
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:')
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('/photos/')) {
    return `./photos/${trimmed.slice('/photos/'.length)}`;
  }
  if (trimmed.startsWith('/')) {
    return `${serverUrl.replace(/\/$/, '')}${trimmed}`;
  }
  return trimmed;
}

export function formatMenuSyncMeta(menuVersion: string | undefined | null): {
  versionLabel: string;
  syncedAtLabel: string;
} {
  if (!menuVersion) {
    return { versionLabel: '—', syncedAtLabel: 'Not yet synced' };
  }
  const match = /^v-(\d+)-(\d+)$/.exec(menuVersion.trim());
  if (!match) {
    return { versionLabel: menuVersion, syncedAtLabel: 'Synced' };
  }
  const ms = Number(match[1]);
  if (!Number.isFinite(ms) || ms <= 0) {
    return { versionLabel: menuVersion, syncedAtLabel: 'Synced' };
  }
  const formatted = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
  return {
    versionLabel: `v${match[2]}`,
    syncedAtLabel: `Synced ${formatted}`,
  };
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file'));
    reader.readAsDataURL(file);
  });
}

