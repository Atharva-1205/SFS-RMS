import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import {
  AlertCircle,
  Eye,
  ImagePlus,
  Plus,
  QrCode,
  Sparkles,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import type { FoodTypeDto, MenuAvailabilityStatusDto } from '@sfs-rms/shared';
import {
  type ItemFormState,
  type MenuAddonRecord,
  type MenuCategoryRecord,
  resolveAdminImageUrl,
} from './menuTypes';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { cn, formatCurrency } from '@/lib/utils';

interface ItemEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  itemForm: ItemFormState | null;
  onChangeForm: (next: ItemFormState) => void;
  formError: string;
  onClearError: () => void;
  categories: MenuCategoryRecord[];
  stations: { id: string; code: string; name: string }[];
  taxConfigs: { id: string; code: string; name: string; isDefault: boolean }[];
  allAddons: MenuAddonRecord[];
  serverUrl: string;
  canCreateItem: boolean;
  canEditItem: boolean;
  canUpdatePrice: boolean;
  canToggleAvail: boolean;
  canArchive: boolean;
  uploadingImage: boolean;
  isSaving: boolean;
  addonName: string;
  addonPrice: string;
  addonDiet: FoodTypeDto;
  isCreatingAddon: boolean;
  onChangeAddonName: (val: string) => void;
  onChangeAddonPrice: (val: string) => void;
  onChangeAddonDiet: (val: FoodTypeDto) => void;
  onCreateAddon: () => void;
  onUploadImage: (e: ChangeEvent<HTMLInputElement>) => void;
  onSave: (form: ItemFormState) => void;
}

function ToggleCard({
  id,
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
  icon: Icon,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-3 transition-colors',
        checked
          ? 'border-[#501744]/35 bg-[#501744]/[0.04]'
          : 'border-[#202A32]/12 bg-white hover:bg-[#FAF8F5]',
        disabled && 'cursor-not-allowed opacity-60'
      )}
    >
      <div className="flex items-start gap-2.5">
        <Icon
          className={cn('mt-0.5 h-4 w-4 shrink-0', checked ? 'text-[#501744]' : 'text-[#202A32]/45')}
        />
        <div>
          <p className="text-xs font-semibold text-[#202A32]">{label}</p>
          <p className="mt-0.5 text-[11px] text-[#202A32]/60">{description}</p>
        </div>
      </div>
      <SwitchPrimitive.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className={cn(
          'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]',
          checked ? 'bg-[#501744]' : 'bg-[#202A32]/25'
        )}
      >
        <SwitchPrimitive.Thumb
          className={cn(
            'pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform',
            checked ? 'translate-x-4' : 'translate-x-0.5'
          )}
        />
      </SwitchPrimitive.Root>
    </label>
  );
}

export function ItemEditorDialog({
  open,
  onOpenChange,
  itemForm,
  onChangeForm,
  formError,
  onClearError,
  categories,
  stations,
  taxConfigs,
  allAddons,
  serverUrl,
  canCreateItem,
  canEditItem,
  canUpdatePrice,
  canToggleAvail,
  canArchive,
  uploadingImage,
  isSaving,
  addonName,
  addonPrice,
  addonDiet,
  isCreatingAddon,
  onChangeAddonName,
  onChangeAddonPrice,
  onChangeAddonDiet,
  onCreateAddon,
  onUploadImage,
  onSave,
}: ItemEditorDialogProps) {
  const [validationMsg, setValidationMsg] = useState('');
  const isEditing = Boolean(itemForm?.id);
  const detailsLocked = Boolean(isEditing && !canEditItem);
  const resolvedPreviewUrl = itemForm
    ? resolveAdminImageUrl(itemForm.imageUrl, serverUrl)
    : null;

  useEffect(() => {
    setValidationMsg('');
  }, [open, itemForm?.id]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!itemForm) return;
    setValidationMsg('');
    onClearError();

    if (itemForm.name.trim().length < 2) {
      setValidationMsg('Dish name must be at least 2 characters long.');
      return;
    }
    if (!itemForm.categoryId) {
      setValidationMsg('Please select a menu category.');
      return;
    }
    const priceNum = Number(itemForm.price);
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setValidationMsg('Base price must be zero or a valid positive amount.');
      return;
    }
    for (const v of itemForm.variants) {
      if (!v.name.trim()) {
        setValidationMsg('Every variant must have a portion/size label.');
        return;
      }
      if (!Number.isFinite(Number(v.price)) || Number(v.price) < 0) {
        setValidationMsg(`Variant "${v.name}" must have a valid price.`);
        return;
      }
    }

    onSave(itemForm);
  };

  const activeError = validationMsg || formError;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={isEditing ? `Edit Dish · ${itemForm?.name || ''}` : 'Add Menu Item'}
        description="Updates synchronize across Staff POS, Public Website Menu, and QR Table Ordering."
        className="max-w-3xl max-h-[90dvh] overflow-y-auto p-4 sm:p-6"
      >
        {itemForm && (
          <form onSubmit={handleSubmit} className="space-y-5 text-xs">
            {activeError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{activeError}</span>
              </div>
            )}

            {/* 1. BASIC INFORMATION */}
            <section className="rounded-xl border border-[#202A32]/10 bg-[#FAF8F5]/60 p-4 space-y-3.5">
              <div className="border-b border-[#202A32]/10 pb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#202A32]/80">
                  Basic Information
                </h3>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="dish-name" className="mb-1.5 block font-medium text-[#202A32]">
                    Item Name *
                  </label>
                  <input
                    id="dish-name"
                    required
                    disabled={detailsLocked}
                    value={itemForm.name}
                    onChange={(e) => onChangeForm({ ...itemForm, name: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-3 text-xs text-[#202A32] focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                    placeholder="e.g. Konkan Crab Masala"
                  />
                </div>

                <div>
                  <label htmlFor="dish-category" className="mb-1.5 block font-medium text-[#202A32]">
                    Category *
                  </label>
                  <select
                    id="dish-category"
                    required
                    disabled={detailsLocked}
                    value={itemForm.categoryId}
                    onChange={(e) => onChangeForm({ ...itemForm, categoryId: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-2.5 text-xs text-[#202A32] focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="dish-sku" className="mb-1.5 block font-medium text-[#202A32]">
                    SKU Code
                  </label>
                  <input
                    id="dish-sku"
                    disabled={isEditing}
                    value={itemForm.sku}
                    onChange={(e) => onChangeForm({ ...itemForm, sku: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-3 font-mono text-xs text-[#202A32] focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1] disabled:text-[#202A32]/65"
                    placeholder={isEditing ? 'Assigned SKU' : 'Auto-generated if left blank'}
                  />
                </div>

                <div>
                  <label htmlFor="dish-station" className="mb-1.5 block font-medium text-[#202A32]">
                    Kitchen / Bar Station *
                  </label>
                  <select
                    id="dish-station"
                    disabled={detailsLocked}
                    value={itemForm.stationId}
                    onChange={(e) => onChangeForm({ ...itemForm, stationId: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-2.5 text-xs text-[#202A32] focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                  >
                    {stations.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="dish-desc" className="mb-1.5 block font-medium text-[#202A32]">
                  Description
                </label>
                <textarea
                  id="dish-desc"
                  rows={2}
                  disabled={detailsLocked}
                  value={itemForm.description}
                  onChange={(e) => onChangeForm({ ...itemForm, description: e.target.value })}
                  className="w-full rounded-lg border border-[#202A32]/15 bg-white p-2.5 text-xs text-[#202A32] focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                  placeholder="Describe preparation, regional spices, or serving accompaniments..."
                />
              </div>
            </section>

            {/* 2. PRICING, VARIANTS & ADD-ONS */}
            <section className="rounded-xl border border-[#202A32]/10 bg-white p-4 space-y-4">
              <div className="border-b border-[#202A32]/10 pb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#202A32]/80">
                  Pricing, Variants &amp; Add-ons
                </h3>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-3">
                <div>
                  <label htmlFor="dish-price" className="mb-1.5 block font-medium text-[#202A32]">
                    Base Price (₹) * {!canUpdatePrice && '(Read-only)'}
                  </label>
                  <input
                    id="dish-price"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    disabled={!canUpdatePrice}
                    value={itemForm.price}
                    onChange={(e) => onChangeForm({ ...itemForm, price: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-3 text-xs font-semibold tabular-nums text-[#202A32] focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                  />
                </div>

                <div>
                  <label htmlFor="dish-tax" className="mb-1.5 block font-medium text-[#202A32]">
                    Tax Slab
                  </label>
                  <select
                    id="dish-tax"
                    disabled={detailsLocked}
                    value={itemForm.taxConfigId}
                    onChange={(e) => onChangeForm({ ...itemForm, taxConfigId: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-2.5 text-xs text-[#202A32] focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                  >
                    <option value="">Restaurant Default Tax</option>
                    {taxConfigs.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end pb-1">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#202A32]/12 bg-[#FAF8F5] px-3 py-2 font-medium text-[#202A32]">
                    <input
                      type="checkbox"
                      disabled={detailsLocked}
                      checked={itemForm.isApc}
                      onChange={(e) => onChangeForm({ ...itemForm, isApc: e.target.checked })}
                      className="rounded border-[#202A32]/30 text-[#501744] focus:ring-[#501744]"
                    />
                    As Per Catch (APC Rate)
                  </label>
                </div>
              </div>

              {/* Variants */}
              <div className="rounded-lg border border-[#202A32]/10 bg-[#FAF8F5]/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#501744]">
                    Portion / Size Variants ({itemForm.variants.length})
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!canUpdatePrice}
                    onClick={() =>
                      onChangeForm({
                        ...itemForm,
                        variants: [
                          ...itemForm.variants,
                          {
                            name: '',
                            price: Number(itemForm.price) || 0,
                            isDefault: itemForm.variants.length === 0,
                          },
                        ],
                      })
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Variant
                  </Button>
                </div>

                {itemForm.variants.length === 0 ? (
                  <p className="text-[11px] text-[#202A32]/55">
                    No variants configured — guests order using the single base price above.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {itemForm.variants.map((v, vIdx) => (
                      <div key={vIdx} className="flex flex-wrap items-center gap-2">
                        <input
                          required
                          disabled={detailsLocked}
                          value={v.name}
                          onChange={(e) => {
                            const next = [...itemForm.variants];
                            next[vIdx] = { ...next[vIdx], name: e.target.value };
                            onChangeForm({ ...itemForm, variants: next });
                          }}
                          placeholder="e.g. Half / 30ml / Prawns"
                          aria-label={`Variant ${vIdx + 1} name`}
                          className="h-8 flex-1 min-w-[140px] rounded-md border border-[#202A32]/15 bg-white px-2.5 text-xs focus:border-[#501744] focus:outline-none"
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          disabled={!canUpdatePrice}
                          value={v.price}
                          onChange={(e) => {
                            const next = [...itemForm.variants];
                            next[vIdx] = { ...next[vIdx], price: Number(e.target.value) };
                            onChangeForm({ ...itemForm, variants: next });
                          }}
                          aria-label={`Variant ${vIdx + 1} price`}
                          className="h-8 w-24 rounded-md border border-[#202A32]/15 bg-white px-2 text-xs tabular-nums focus:border-[#501744] focus:outline-none"
                        />
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[#202A32]/80">
                          <input
                            type="radio"
                            name="defaultVariant"
                            checked={v.isDefault}
                            onChange={() => {
                              const next = itemForm.variants.map((itemVar, i) => ({
                                ...itemVar,
                                isDefault: i === vIdx,
                              }));
                              onChangeForm({ ...itemForm, variants: next });
                            }}
                          />
                          Default
                        </label>
                        <button
                          type="button"
                          disabled={!canUpdatePrice}
                          onClick={() =>
                            onChangeForm({
                              ...itemForm,
                              variants: itemForm.variants.filter((_, i) => i !== vIdx),
                            })
                          }
                          aria-label={`Remove variant ${v.name || vIdx + 1}`}
                          className="rounded-md p-1.5 text-red-700 hover:bg-red-50 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Add-ons */}
              <div className="rounded-lg border border-[#202A32]/10 bg-[#FAF8F5]/70 p-3 space-y-2.5">
                <span className="block font-semibold text-[#28563C]">
                  Add-ons &amp; Preparation Modifiers ({itemForm.addonIds.length} selected)
                </span>
                <div className="flex flex-wrap gap-2">
                  {allAddons
                    .filter((a) => a.isActive)
                    .map((addon) => {
                      const checked = itemForm.addonIds.includes(addon.id);
                      return (
                        <label
                          key={addon.id}
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] transition-colors',
                            checked
                              ? 'border-[#28563C] bg-[#28563C]/10 font-medium text-[#28563C]'
                              : 'border-[#202A32]/15 bg-white text-[#202A32]/75 hover:border-[#28563C]/40'
                          )}
                        >
                          <input
                            type="checkbox"
                            className="sr-only"
                            checked={checked}
                            disabled={detailsLocked}
                            onChange={() =>
                              onChangeForm({
                                ...itemForm,
                                addonIds: checked
                                  ? itemForm.addonIds.filter((id) => id !== addon.id)
                                  : [...itemForm.addonIds, addon.id],
                              })
                            }
                          />
                          <span>
                            {addon.name}
                            {addon.price > 0 ? ` (+${formatCurrency(addon.price)})` : ''}
                          </span>
                        </label>
                      );
                    })}
                </div>

                {canEditItem && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-[#202A32]/10 pt-2.5">
                    <input
                      value={addonName}
                      onChange={(e) => onChangeAddonName(e.target.value)}
                      placeholder="New add-on name (e.g. Extra Butter)"
                      aria-label="New add-on name"
                      className="h-8 w-full sm:w-auto sm:flex-1 sm:min-w-[160px] rounded-md border border-[#202A32]/15 bg-white px-2.5 text-xs focus:border-[#501744] focus:outline-none"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={addonPrice}
                      onChange={(e) => onChangeAddonPrice(e.target.value)}
                      placeholder="Price ₹"
                      aria-label="New add-on price"
                      className="h-8 w-20 rounded-md border border-[#202A32]/15 bg-white px-2 text-xs tabular-nums focus:border-[#501744] focus:outline-none"
                    />
                    <select
                      value={addonDiet}
                      onChange={(e) => onChangeAddonDiet(e.target.value as FoodTypeDto)}
                      aria-label="New add-on food type"
                      className="h-8 rounded-md border border-[#202A32]/15 bg-white px-2 text-xs"
                    >
                      <option value="VEG">VEG</option>
                      <option value="NON_VEG">NON_VEG</option>
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!addonName.trim() || isCreatingAddon}
                      onClick={onCreateAddon}
                    >
                      Create Add-on
                    </Button>
                  </div>
                )}
              </div>
            </section>

            {/* 3. CLASSIFICATION */}
            <section className="rounded-xl border border-[#202A32]/10 bg-white p-4 space-y-3.5">
              <div className="border-b border-[#202A32]/10 pb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#202A32]/80">
                  Classification
                </h3>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="dish-foodtype" className="mb-1.5 block font-medium text-[#202A32]">
                    Dietary / Food Type *
                  </label>
                  <select
                    id="dish-foodtype"
                    disabled={detailsLocked}
                    value={itemForm.foodType}
                    onChange={(e) =>
                      onChangeForm({ ...itemForm, foodType: e.target.value as FoodTypeDto })
                    }
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-2.5 text-xs focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                  >
                    <option value="VEG">Vegetarian (VEG)</option>
                    <option value="NON_VEG">Non-Vegetarian (NON_VEG)</option>
                    <option value="VEGAN">Vegan (VEGAN)</option>
                    <option value="EGG">Eggetarian (EGG)</option>
                    <option value="BOTH">Veg / Non-Veg Options (BOTH)</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="dish-avail" className="mb-1.5 block font-medium text-[#202A32]">
                    Availability Status *
                  </label>
                  <select
                    id="dish-avail"
                    disabled={!canToggleAvail && !canArchive}
                    value={itemForm.availabilityStatus}
                    onChange={(e) =>
                      onChangeForm({
                        ...itemForm,
                        availabilityStatus: e.target.value as MenuAvailabilityStatusDto,
                      })
                    }
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-2.5 text-xs focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                  >
                    <option value="AVAILABLE">Available (In Stock)</option>
                    <option value="UNAVAILABLE">Unavailable (Temporarily Off)</option>
                    {canArchive && <option value="ARCHIVED">Archived (Hidden)</option>}
                  </select>
                </div>
              </div>

              <ToggleCard
                id="dish-chef-special"
                icon={Sparkles}
                label="Chef's Special Selection"
                description="Highlight this dish with the signature Chef's Special badge across menus."
                checked={itemForm.isChefSpecial}
                disabled={detailsLocked}
                onCheckedChange={(checked) =>
                  onChangeForm({ ...itemForm, isChefSpecial: checked })
                }
              />
            </section>

            {/* 4. MEDIA */}
            <section className="rounded-xl border border-[#202A32]/10 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#202A32]/10 pb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#202A32]/80">
                  Media
                </h3>
                {(canEditItem || canCreateItem) && (
                  <div className="flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#501744]/40 bg-white px-3 py-1.5 text-[11px] font-medium text-[#501744] hover:bg-[#501744]/5">
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>
                        {uploadingImage
                          ? 'Uploading...'
                          : resolvedPreviewUrl
                          ? 'Replace Image'
                          : 'Upload Image'}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        disabled={uploadingImage}
                        onChange={onUploadImage}
                      />
                    </label>
                    {itemForm.imageUrl && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => onChangeForm({ ...itemForm, imageUrl: '' })}
                        className="text-red-700 hover:bg-red-50 hover:text-red-800"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                {resolvedPreviewUrl ? (
                  <img
                    src={resolvedPreviewUrl}
                    alt="Dish preview"
                    className="h-20 w-20 shrink-0 rounded-lg border border-[#202A32]/15 object-cover bg-[#FAF8F5]"
                  />
                ) : (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-dashed border-[#202A32]/20 bg-[#FAF8F5] text-[#202A32]/35">
                    <UtensilsCrossed className="h-5 w-5" />
                  </div>
                )}

                <div className="flex-1 space-y-1.5">
                  <label htmlFor="dish-image-url" className="block font-medium text-[#202A32]">
                    Media Path / URL
                  </label>
                  <input
                    id="dish-image-url"
                    disabled={detailsLocked}
                    value={itemForm.imageUrl}
                    onChange={(e) => onChangeForm({ ...itemForm, imageUrl: e.target.value })}
                    placeholder="/api/public/media/menu/... or https://..."
                    className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-2.5 font-mono text-[11px] text-[#202A32] focus:border-[#501744] focus:outline-none disabled:bg-[#F2F3F1]"
                  />
                  <p className="text-[11px] text-[#202A32]/55">
                    Supports JPEG, PNG, or WebP uploads up to 5 MB.
                  </p>
                </div>
              </div>
            </section>

            {/* 5. PUBLISHING */}
            <section className="rounded-xl border border-[#202A32]/10 bg-white p-4 space-y-3">
              <div className="border-b border-[#202A32]/10 pb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#202A32]/80">
                  Publishing Channels
                </h3>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <ToggleCard
                  id="dish-pub-website"
                  icon={Eye}
                  label="Display on Public Website"
                  description="Show this dish on the live restaurant website menu."
                  checked={itemForm.displayOnPublicMenu}
                  disabled={detailsLocked}
                  onCheckedChange={(checked) =>
                    onChangeForm({ ...itemForm, displayOnPublicMenu: checked })
                  }
                />

                <ToggleCard
                  id="dish-pub-qr"
                  icon={QrCode}
                  label="Display on QR Ordering Page"
                  description="Allow diners scanning table QR codes to order this item."
                  checked={itemForm.displayOnQrMenu}
                  disabled={detailsLocked}
                  onCheckedChange={(checked) =>
                    onChangeForm({ ...itemForm, displayOnQrMenu: checked })
                  }
                />
              </div>
            </section>

            {/* ACTIONS */}
            <div className="flex justify-end gap-2.5 border-t border-[#202A32]/10 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving || uploadingImage}>
                {isSaving ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Menu Item'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
