import { useEffect, useRef, useState } from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Edit3,
  Eye,
  EyeOff,
  MoreVertical,
  QrCode,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import {
  FOOD_TYPE_META,
  type MenuCategoryRecord,
  type MenuItemRecord,
  resolveAdminImageUrl,
} from './menuTypes';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { formatCurrency, cn } from '@/lib/utils';

interface MenuItemRowProps {
  item: MenuItemRecord;
  category: MenuCategoryRecord;
  serverUrl: string;
  showReorderControls: boolean;
  canEdit: boolean;
  canUpdatePrice: boolean;
  canToggleAvailability: boolean;
  canArchive: boolean;
  isAvailabilityPending: boolean;
  isReorderPending: boolean;
  catItemIndex: number;
  catItemsLength: number;
  onToggleAvailability: (item: MenuItemRecord, nextAvailable: boolean) => void;
  onEdit: (item: MenuItemRecord) => void;
  onArchivePrompt: (item: MenuItemRecord) => void;
  onRestore: (item: MenuItemRecord) => void;
  onMove: (item: MenuItemRecord, category: MenuCategoryRecord, direction: -1 | 1) => void;
}

export function MenuItemRow({
  item,
  category,
  serverUrl,
  showReorderControls,
  canEdit,
  canUpdatePrice,
  canToggleAvailability,
  canArchive,
  isAvailabilityPending,
  isReorderPending,
  catItemIndex,
  catItemsLength,
  onToggleAvailability,
  onEdit,
  onArchivePrompt,
  onRestore,
  onMove,
}: MenuItemRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const overflowRef = useRef<HTMLDivElement | null>(null);

  const imgSrc = !imgFailed ? resolveAdminImageUrl(item.imageUrl, serverUrl) : null;
  const isArchived = item.availabilityStatus === 'ARCHIVED';
  const foodMeta = FOOD_TYPE_META[item.foodType] ?? FOOD_TYPE_META.OTHER;
  const variantCount = item.variants.length;
  const addonCount = item.addons.length;

  useEffect(() => {
    setImgFailed(false);
  }, [item.imageUrl]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleOutside = (e: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const hasOverflowActions =
    (showReorderControls && canEdit) ||
    canArchive ||
    (!isArchived && canToggleAvailability);

  return (
    <article
      className={cn(
        'group rounded-xl border bg-white p-3.5 sm:p-4 transition-all',
        isArchived
          ? 'border-[#202A32]/10 bg-[#FAF8F5] opacity-75'
          : 'border-[#202A32]/10 hover:border-[#501744]/30 hover:shadow-sm'
      )}
    >
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between min-[1420px]:items-center">
        {/* LEFT + MIDDLE */}
        <div className="flex min-w-0 flex-1 flex-col gap-3 min-[1420px]:flex-row min-[1420px]:items-center min-[1420px]:gap-4">
          {/* LEFT: Square Thumbnail + Core Identity */}
          <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-3.5">
            {imgSrc ? (
              <img
                src={imgSrc}
                alt={item.name}
                loading="lazy"
                onError={() => setImgFailed(true)}
                className="h-16 w-16 sm:h-[70px] sm:w-[70px] shrink-0 rounded-lg border border-[#202A32]/10 object-cover bg-[#FAF8F5]"
              />
            ) : (
              <div
                aria-hidden="true"
                className="flex h-16 w-16 sm:h-[70px] sm:w-[70px] shrink-0 items-center justify-center rounded-lg border border-dashed border-[#202A32]/15 bg-[#FAF8F5] text-[#202A32]/30"
              >
                <UtensilsCrossed className="h-5 w-5" />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-[15px] font-semibold leading-snug text-[#202A32]">
                  {item.name}
                </h3>
                {item.isChefSpecial && (
                  <Badge variant="ivory" className="py-0.5 text-[11px]">
                    <Sparkles className="h-3 w-3" />
                    Chef&apos;s Special
                  </Badge>
                )}
              </div>

              <p className="mt-1 text-xs leading-relaxed text-[#202A32]/65 line-clamp-2">
                {item.description || 'No description added yet.'}
              </p>

              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#202A32]/65">
                <span className="font-medium text-[#202A32]/85">{category.name}</span>
                {item.sku && (
                  <>
                    <span className="text-[#202A32]/25">·</span>
                    <span className="rounded bg-[#F2F3F1] px-1.5 py-0.5 font-mono text-[11px] text-[#202A32]/75">
                      {item.sku}
                    </span>
                  </>
                )}
                <span className="text-[#202A32]/25">·</span>
                <span className="text-[11px] text-[#202A32]/55">{item.station.name}</span>
              </div>
            </div>
          </div>

          {/* MIDDLE: Classification, Options & Publishing Channels */}
          <div className="flex flex-wrap items-center gap-1.5 sm:pl-[84px] min-[1420px]:pl-0 min-[1420px]:w-[300px] shrink-0">
            {/* Food Type */}
            <span
              className="inline-flex items-center gap-1.5 rounded-md border border-[#202A32]/12 bg-[#FAF8F5] px-2 py-0.5 text-[11px] font-medium text-[#202A32]"
              title={`Food type: ${foodMeta.label}`}
            >
              <span
                className={cn(
                  'inline-flex h-3 w-3 items-center justify-center rounded-[2px] border bg-white',
                  foodMeta.borderClass
                )}
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', foodMeta.dotClass)} />
              </span>
              {foodMeta.label}
            </span>

            {/* Availability Status */}
            <Badge
              variant={
                item.availabilityStatus === 'AVAILABLE'
                  ? 'forest'
                  : item.availabilityStatus === 'UNAVAILABLE'
                  ? 'warning'
                  : 'danger'
              }
            >
              {item.availabilityStatus === 'AVAILABLE'
                ? 'Available'
                : item.availabilityStatus === 'UNAVAILABLE'
                ? 'Unavailable'
                : 'Archived'}
            </Badge>

            {/* Variants & Add-ons summary */}
            {(variantCount > 0 || addonCount > 0) && (
              <span className="inline-flex items-center rounded-md border border-[#202A32]/10 bg-white px-2 py-0.5 text-[11px] font-medium text-[#202A32]/70">
                {[
                  variantCount > 0 ? `${variantCount} variant${variantCount === 1 ? '' : 's'}` : null,
                  addonCount > 0 ? `${addonCount} add-on${addonCount === 1 ? '' : 's'}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            )}

            {/* Channel Visibility */}
            <div className="flex items-center gap-1.5">
              <span
                title={
                  item.displayOnPublicMenu
                    ? 'Visible on Public Website Menu'
                    : 'Hidden from Public Website Menu'
                }
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium',
                  item.displayOnPublicMenu
                    ? 'bg-[#28563C]/10 text-[#28563C]'
                    : 'bg-[#F2F3F1] text-[#202A32]/45'
                )}
              >
                {item.displayOnPublicMenu ? (
                  <Eye className="h-3 w-3" />
                ) : (
                  <EyeOff className="h-3 w-3" />
                )}
                Public
              </span>

              <span
                title={
                  item.displayOnQrMenu
                    ? 'Visible on Table QR Ordering Menu'
                    : 'Hidden from Table QR Ordering Menu'
                }
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium',
                  item.displayOnQrMenu
                    ? 'bg-[#501744]/10 text-[#501744]'
                    : 'bg-[#F2F3F1] text-[#202A32]/45'
                )}
              >
                <QrCode className="h-3 w-3" />
                QR
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT: Price + Availability Switch + Edit + Overflow */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#202A32]/8 pt-3 sm:shrink-0 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0 min-[1420px]:flex-row min-[1420px]:items-center min-[1420px]:gap-3">
          <div className="text-left xl:text-right min-w-[84px]">
            <p className="text-base font-bold tabular-nums text-[#202A32]">
              {item.isApc ? 'APC' : formatCurrency(item.basePrice)}
            </p>
            {variantCount > 0 && !item.isApc && (
              <p className="text-[11px] text-[#202A32]/55">{variantCount} portions</p>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {canToggleAvailability && !isArchived && (
              <div className="flex items-center gap-2 rounded-lg border border-[#202A32]/10 bg-[#FAF8F5] px-2.5 py-1.5">
                <span className="text-[11px] font-medium text-[#202A32]/75">
                  {item.isAvailable ? 'In Stock' : 'Off'}
                </span>
                <SwitchPrimitive.Root
                  checked={item.isAvailable}
                  disabled={isAvailabilityPending}
                  onCheckedChange={(checked) => onToggleAvailability(item, checked)}
                  aria-label={`Toggle availability for ${item.name}`}
                  title={
                    item.isAvailable
                      ? `Mark ${item.name} unavailable`
                      : `Mark ${item.name} available`
                  }
                  className={cn(
                    'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744] disabled:cursor-not-allowed disabled:opacity-50',
                    item.isAvailable ? 'bg-[#28563C]' : 'bg-[#202A32]/25'
                  )}
                >
                  <SwitchPrimitive.Thumb
                    className={cn(
                      'pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform',
                      item.isAvailable ? 'translate-x-4' : 'translate-x-0.5'
                    )}
                  />
                </SwitchPrimitive.Root>
              </div>
            )}

            {isArchived ? (
              canArchive && (
                <Button
                  type="button"
                  size="sm"
                  variant="forest"
                  disabled={isAvailabilityPending}
                  onClick={() => onRestore(item)}
                  aria-label={`Restore ${item.name}`}
                >
                  <ArchiveRestore className="h-3.5 w-3.5" />
                  Restore
                </Button>
              )
            ) : (
              (canEdit || canUpdatePrice) && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onEdit(item)}
                  aria-label={`Edit ${item.name}`}
                  title={`Edit details or pricing for ${item.name}`}
                  className="hover:border-[#501744]/40 hover:text-[#501744]"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit
                </Button>
              )
            )}

            {hasOverflowActions && (
              <div className="relative" ref={overflowRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  aria-label={`More actions for ${item.name}`}
                  title="More actions"
                  className="flex h-8 w-8 items-center justify-center rounded-md border border-[#202A32]/15 bg-white text-[#202A32]/75 transition-colors hover:bg-[#FAF8F5] hover:text-[#501744] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]"
                >
                  <MoreVertical className="h-4 w-4" />
                </button>

                {menuOpen && (
                  <div
                    role="menu"
                    aria-label={`Actions for ${item.name}`}
                    className="absolute right-0 top-9 z-30 w-48 rounded-lg border border-[#202A32]/15 bg-white py-1 shadow-lg"
                  >
                    {showReorderControls && canEdit && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={catItemIndex <= 0 || isReorderPending}
                          onClick={() => {
                            setMenuOpen(false);
                            onMove(item, category, -1);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#202A32] hover:bg-[#FAF8F5] disabled:opacity-40"
                        >
                          <ArrowUp className="h-3.5 w-3.5 text-[#202A32]/60" />
                          Move Up in Category
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={catItemIndex >= catItemsLength - 1 || isReorderPending}
                          onClick={() => {
                            setMenuOpen(false);
                            onMove(item, category, 1);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#202A32] hover:bg-[#FAF8F5] disabled:opacity-40"
                        >
                          <ArrowDown className="h-3.5 w-3.5 text-[#202A32]/60" />
                          Move Down in Category
                        </button>
                        <div className="my-1 border-t border-[#202A32]/10" />
                      </>
                    )}

                    {!isArchived && (canEdit || canUpdatePrice) && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          onEdit(item);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#202A32] hover:bg-[#FAF8F5]"
                      >
                        <Edit3 className="h-3.5 w-3.5 text-[#501744]" />
                        Edit Dish Details
                      </button>
                    )}

                    {canArchive && !isArchived && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          onArchivePrompt(item);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        <Archive className="h-3.5 w-3.5" />
                        Archive Dish
                      </button>
                    )}

                    {canArchive && isArchived && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          onRestore(item);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-[#28563C] hover:bg-[#28563C]/10"
                      >
                        <ArchiveRestore className="h-3.5 w-3.5" />
                        Restore to Active Menu
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
