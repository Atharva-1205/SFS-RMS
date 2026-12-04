import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Edit3,
  FolderPlus,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { MenuCategoryRecord } from './menuTypes';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

interface CategorySidebarPanelProps {
  categories: MenuCategoryRecord[];
  selectedCategoryId: string;
  onSelectCategory: (id: string) => void;
  totalActiveItemCount: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileDrawerOpen: boolean;
  onMobileDrawerChange: (open: boolean) => void;
  canManageCategories: boolean;
  isReordering: boolean;
  onMoveCategory: (index: number, direction: -1 | 1) => void;
  onEditCategory: (cat: MenuCategoryRecord) => void;
  onAddCategory: () => void;
}

function CategoryListBody({
  categories,
  selectedCategoryId,
  onSelectCategory,
  totalActiveItemCount,
  canManageCategories,
  isReordering,
  onMoveCategory,
  onEditCategory,
  onAddCategory,
  isDrawer = false,
}: Omit<
  CategorySidebarPanelProps,
  'collapsed' | 'onToggleCollapsed' | 'mobileDrawerOpen' | 'onMobileDrawerChange'
> & { isDrawer?: boolean }) {
  return (
    <div className="flex h-full flex-col">
      {/* Pinned All Items Row */}
      <div className={cn('px-3 pt-3 pb-2', isDrawer && 'px-0 pt-0')}>
        <button
          type="button"
          onClick={() => onSelectCategory('ALL')}
          className={cn(
            'flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]',
            selectedCategoryId === 'ALL'
              ? 'border-[#501744]/35 bg-[#501744]/[0.07] text-[#501744]'
              : 'border-transparent bg-[#FAF8F5] text-[#202A32] hover:border-[#202A32]/10 hover:bg-[#F2F3F1]'
          )}
        >
          <span className="flex items-center gap-2 text-xs font-semibold">
            <Layers className="h-3.5 w-3.5 shrink-0" />
            All Items
          </span>
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
              selectedCategoryId === 'ALL'
                ? 'bg-[#501744] text-[#FFF9E8]'
                : 'bg-[#202A32]/10 text-[#202A32]/75'
            )}
          >
            {totalActiveItemCount}
          </span>
        </button>
      </div>

      {/* Scrollable Category List */}
      <div
        role="listbox"
        aria-label="Menu categories"
        className={cn(
          'flex-1 space-y-1 overflow-y-auto px-3 py-1.5',
          isDrawer ? 'max-h-[55vh] px-0' : 'max-h-[calc(100vh-23rem)]'
        )}
      >
        {categories.map((cat, idx) => {
          const isSelected = selectedCategoryId === cat.id;
          const activeCount = cat.items.filter(
            (i) => i.availabilityStatus !== 'ARCHIVED'
          ).length;

          return (
            <div
              key={cat.id}
              role="option"
              aria-selected={isSelected}
              className={cn(
                'group flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 transition-colors',
                isSelected
                  ? 'border-[#501744]/35 bg-[#501744]/[0.07]'
                  : 'border-transparent bg-white hover:border-[#202A32]/10 hover:bg-[#FAF8F5]',
                !cat.isActive && 'opacity-65'
              )}
            >
              <button
                type="button"
                onClick={() => onSelectCategory(cat.id)}
                className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744] rounded"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'truncate text-xs font-medium',
                      isSelected ? 'font-semibold text-[#501744]' : 'text-[#202A32]'
                    )}
                    title={cat.name}
                  >
                    {cat.name}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums',
                      isSelected
                        ? 'bg-[#501744] text-[#FFF9E8]'
                        : 'bg-[#202A32]/8 text-[#202A32]/70'
                    )}
                  >
                    {activeCount}
                  </span>
                </div>
                {!cat.isActive && (
                  <div className="mt-1">
                    <Badge variant="neutral" className="text-[10px] px-1.5 py-0">
                      Inactive
                    </Badge>
                  </div>
                )}
              </button>

              {canManageCategories && (
                <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <button
                    type="button"
                    disabled={idx === 0 || isReordering}
                    onClick={() => onMoveCategory(idx, -1)}
                    className="rounded p-1 text-[#202A32]/65 hover:bg-[#202A32]/10 hover:text-[#202A32] disabled:opacity-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]"
                    title={`Move ${cat.name} up`}
                    aria-label={`Move category ${cat.name} up`}
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === categories.length - 1 || isReordering}
                    onClick={() => onMoveCategory(idx, 1)}
                    className="rounded p-1 text-[#202A32]/65 hover:bg-[#202A32]/10 hover:text-[#202A32] disabled:opacity-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]"
                    title={`Move ${cat.name} down`}
                    aria-label={`Move category ${cat.name} down`}
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditCategory(cat)}
                    className="rounded p-1 text-[#501744] hover:bg-[#501744]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]"
                    title={`Edit ${cat.name}`}
                    aria-label={`Edit category ${cat.name}`}
                  >
                    <Edit3 className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Add Category pinned at bottom */}
      {canManageCategories && (
        <div
          className={cn(
            'border-t border-[#202A32]/10 p-3',
            isDrawer && 'px-0 pb-0 pt-3'
          )}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onAddCategory}
            className="w-full justify-center border-dashed border-[#501744]/35 text-[#501744] hover:bg-[#501744]/5"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Add Category
          </Button>
        </div>
      )}
    </div>
  );
}

export function CategorySidebarPanel(props: CategorySidebarPanelProps) {
  const {
    categories,
    selectedCategoryId,
    onSelectCategory,
    collapsed,
    onToggleCollapsed,
    mobileDrawerOpen,
    onMobileDrawerChange,
  } = props;

  const selectedCategory =
    selectedCategoryId === 'ALL'
      ? null
      : categories.find((c) => c.id === selectedCategoryId) ?? null;

  return (
    <>
      {/* Mobile Compact Dropdown + Drawer Trigger */}
      <div className="flex items-center gap-2 md:hidden">
        <div className="flex-1 min-w-0">
          <label htmlFor="menu-mobile-cat-select" className="sr-only">
            Filter by category
          </label>
          <select
            id="menu-mobile-cat-select"
            value={selectedCategoryId}
            onChange={(e) => onSelectCategory(e.target.value)}
            className="h-10 w-full rounded-lg border border-[#202A32]/15 bg-white px-3 text-xs font-medium text-[#202A32] focus:border-[#501744] focus:outline-none"
          >
            <option value="ALL">All Categories ({props.totalActiveItemCount})</option>
            {categories.map((c) => {
              const count = c.items.filter((i) => i.availabilityStatus !== 'ARCHIVED').length;
              return (
                <option key={c.id} value={c.id}>
                  {c.name} ({count}){!c.isActive ? ' · Inactive' : ''}
                </option>
              );
            })}
          </select>
        </div>
        <Button
          type="button"
          variant="outline"
          size="md"
          onClick={() => onMobileDrawerChange(true)}
          aria-label="Open category manager drawer"
          title="Manage & reorder categories"
        >
          <Layers className="h-4 w-4 text-[#501744]" />
          <span>Manage</span>
        </Button>
      </div>

      {/* Mobile / Tablet Category Drawer Dialog */}
      <Dialog open={mobileDrawerOpen} onOpenChange={onMobileDrawerChange}>
        <DialogContent
          title="Categories"
          description="Select a category to filter dishes, or reorder and edit categories."
          className="max-w-md"
        >
          <CategoryListBody
            {...props}
            onSelectCategory={(id) => {
              onSelectCategory(id);
              onMobileDrawerChange(false);
            }}
            isDrawer
          />
        </DialogContent>
      </Dialog>

      {/* Tablet & Desktop Sticky Collapsible Category Panel (248-272px expanded / 56px collapsed) */}
      <aside
        aria-label="Category Navigation"
        className={cn(
          'hidden shrink-0 rounded-xl border border-[#202A32]/10 bg-white shadow-sm transition-all duration-200 md:flex md:flex-col',
          collapsed ? 'w-[56px]' : 'md:w-[248px] xl:w-[272px]'
        )}
      >
        {collapsed ? (
          <div className="flex flex-col items-center gap-3 py-3">
            <button
              type="button"
              onClick={onToggleCollapsed}
              title="Expand category panel"
              aria-label="Expand category panel"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#202A32]/15 text-[#202A32]/75 hover:bg-[#FAF8F5] hover:text-[#501744] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
            <div className="h-px w-7 bg-[#202A32]/10" />
            <span
              className="text-[10px] font-semibold uppercase tracking-widest text-[#202A32]/55"
              style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
            >
              {selectedCategory ? selectedCategory.name : `Categories (${categories.length})`}
            </span>
            <button
              type="button"
              onClick={onToggleCollapsed}
              title="Expand categories"
              aria-label="Show categories"
              className="mt-auto rounded-lg p-2 text-[#501744] hover:bg-[#501744]/8"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-[#202A32]/10 px-4 py-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#202A32]/80">
                  Categories
                </h2>
                <p className="text-[11px] text-[#202A32]/55">{categories.length} sections</p>
              </div>
              <button
                type="button"
                onClick={onToggleCollapsed}
                title="Collapse category panel"
                aria-label="Collapse category panel"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#202A32]/55 hover:bg-[#FAF8F5] hover:text-[#202A32] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </div>

            <CategoryListBody {...props} />
          </>
        )}
      </aside>
    </>
  );
}
