import { CheckCircle2, Layers, PauseCircle, UtensilsCrossed } from 'lucide-react';
import type { AvailabilityFilter } from './menuTypes';
import { cn } from '@/lib/utils';

interface MenuSummaryCardsProps {
  totalItems: number;
  availableItems: number;
  unavailableItems: number;
  archivedItems: number;
  totalCategories: number;
  activeCategories: number;
  statusFilter: AvailabilityFilter;
  onSelectStatusFilter: (filter: AvailabilityFilter) => void;
}

export function MenuSummaryCards({
  totalItems,
  availableItems,
  unavailableItems,
  archivedItems,
  totalCategories,
  activeCategories,
  statusFilter,
  onSelectStatusFilter,
}: MenuSummaryCardsProps) {
  const cards: Array<{
    key: string;
    label: string;
    value: number;
    subtext: string;
    icon: React.ComponentType<{ className?: string }>;
    iconWrapClass: string;
    iconClass: string;
    valueClass: string;
    filterTarget?: AvailabilityFilter;
  }> = [
    {
      key: 'total',
      label: 'Total Menu Items',
      value: totalItems,
      subtext:
        archivedItems > 0 ? `${archivedItems} archived hidden` : 'Active menu catalog',
      icon: UtensilsCrossed,
      iconWrapClass: 'bg-[#501744]/8 border-[#501744]/15',
      iconClass: 'text-[#501744]',
      valueClass: 'text-[#202A32]',
      filterTarget: 'ALL',
    },
    {
      key: 'available',
      label: 'Available Items',
      value: availableItems,
      subtext:
        totalItems > 0
          ? `${Math.round((availableItems / totalItems) * 100)}% ready to order`
          : 'No active dishes',
      icon: CheckCircle2,
      iconWrapClass: 'bg-[#28563C]/10 border-[#28563C]/20',
      iconClass: 'text-[#28563C]',
      valueClass: 'text-[#28563C]',
      filterTarget: 'AVAILABLE',
    },
    {
      key: 'unavailable',
      label: 'Unavailable Items',
      value: unavailableItems,
      subtext: unavailableItems > 0 ? 'Paused across channels' : 'All active items in stock',
      icon: PauseCircle,
      iconWrapClass:
        unavailableItems > 0
          ? 'bg-amber-50 border-amber-200'
          : 'bg-[#F2F3F1] border-[#202A32]/10',
      iconClass: unavailableItems > 0 ? 'text-amber-700' : 'text-[#202A32]/50',
      valueClass: unavailableItems > 0 ? 'text-amber-800' : 'text-[#202A32]',
      filterTarget: 'UNAVAILABLE',
    },
    {
      key: 'categories',
      label: 'Total Categories',
      value: totalCategories,
      subtext: `${activeCategories} active · ${totalCategories - activeCategories} inactive`,
      icon: Layers,
      iconWrapClass: 'bg-[#202A32]/5 border-[#202A32]/10',
      iconClass: 'text-[#202A32]/75',
      valueClass: 'text-[#202A32]',
    },
  ];

  return (
    <div
      className="grid grid-cols-1 gap-3 min-[460px]:grid-cols-2 xl:grid-cols-4"
      aria-label="Menu inventory summary"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        const isFilterActive =
          Boolean(card.filterTarget) && statusFilter === card.filterTarget;

        return (
          <button
            key={card.key}
            type="button"
            disabled={!card.filterTarget}
            onClick={() => card.filterTarget && onSelectStatusFilter(card.filterTarget)}
            title={
              card.filterTarget
                ? `Filter list by ${card.label.toLowerCase()}`
                : undefined
            }
            className={cn(
              'group flex items-center justify-between gap-2.5 rounded-xl border bg-white px-3.5 py-3 text-left transition-all sm:gap-3 sm:px-4 sm:py-3.5',
              card.filterTarget ? 'cursor-pointer hover:border-[#501744]/35 hover:shadow-sm' : 'cursor-default',
              isFilterActive
                ? 'border-[#501744]/40 ring-1 ring-[#501744]/15'
                : 'border-[#202A32]/10'
            )}
          >
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#202A32]/60">
                {card.label}
              </p>
              <p className={cn('mt-1 text-2xl font-semibold tabular-nums', card.valueClass)}>
                {card.value}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-[#202A32]/55">{card.subtext}</p>
            </div>
            <div
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors',
                card.iconWrapClass
              )}
            >
              <Icon className={cn('h-4 w-4', card.iconClass)} />
            </div>
          </button>
        );
      })}
    </div>
  );
}

