import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Flame,
  Minus,
  Percent,
  Plus,
  Receipt,
  Send,
  ShoppingBag,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { cn, formatCurrency } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StatePanels';
import { useToast } from '@/components/ui/ToastProvider';

interface MenuVariantDto {
  id: string;
  name: string;
  price: number;
  isDefault: boolean;
}

interface MenuAddonDto {
  id: string;
  name: string;
  price: number;
  dietType: string;
}

interface MenuItemDto {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  basePrice: number;
  isApc: boolean;
  dietType: 'VEG' | 'NON_VEG' | 'VEGAN' | 'EGG' | 'BOTH';
  isChefSpecial: boolean;
  isAvailable: boolean;
  station: { id: string; code: string; name: string };
  taxRatePercent: number;
  variants: MenuVariantDto[];
  addons: MenuAddonDto[];
}

interface MenuCategoryDto {
  id: string;
  slug: string;
  name: string;
  items: MenuItemDto[];
}

interface FloorTableDto {
  id: string;
  tableNumber: string;
  label: string;
  capacity: number;
  status: string;
  activeSession: {
    id: string;
    sessionCode: string;
    status: string;
    guestCount: number;
    ordersTotal: number;
  } | null;
}

interface SessionOrderDto {
  id: string;
  orderNumber: string;
  status: string;
  totalAmount: number;
}

interface CartLine {
  key: string;
  menuItem: MenuItemDto;
  variant: MenuVariantDto | null;
  addons: MenuAddonDto[];
  quantity: number;
  notes: string;
}

function DietIndicator({ diet }: { diet: MenuItemDto['dietType'] }) {
  const isVeg = diet === 'VEG' || diet === 'VEGAN';
  const isBoth = diet === 'BOTH';
  return (
    <span
      className={cn(
        'inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm border',
        isVeg
          ? 'border-[#28563C]'
          : isBoth
          ? 'border-amber-600'
          : 'border-[#501744]'
      )}
      title={diet}
    >
      <span
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          isVeg ? 'bg-[#28563C]' : isBoth ? 'bg-amber-600' : 'bg-[#501744]'
        )}
      />
    </span>
  );
}

export function PosPage() {
  const { hasPermission } = useRmsStore();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const canToggleAvail = hasPermission('menu:toggle_availability');
  const canDiscount = hasPermission('orders:apply_discount');
  const canBill = hasPermission('billing:generate_bill');

  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  const [selectedTableId, setSelectedTableId] = useState<string>(
    () => searchParams.get('tableId') || ''
  );
  const [appendOrderId, setAppendOrderId] = useState<string>('');
  const [guestCount, setGuestCount] = useState<number>(2);

  // Cart state
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderNotes, setOrderNotes] = useState('');
  const [priority, setPriority] = useState<'NORMAL' | 'RUSH'>('NORMAL');

  // Customize dialog
  const [customItem, setCustomItem] = useState<MenuItemDto | null>(null);
  const [customVariantId, setCustomVariantId] = useState<string>('');
  const [customAddonIds, setCustomAddonIds] = useState<string[]>([]);
  const [customNotes, setCustomNotes] = useState('');
  const [customQty, setCustomQty] = useState(1);

  // Discount dialog on recent/selected order
  const [discountOrderId, setDiscountOrderId] = useState<string | null>(null);
  const [discountForm, setDiscountForm] = useState<{
    type: 'PERCENT' | 'FLAT';
    value: string;
    reason: string;
  }>({ type: 'PERCENT', value: '10', reason: '' });

  const catalogQuery = useQuery({
    queryKey: ['menu-catalog'],
    queryFn: () =>
      apiRequest<{ categories: MenuCategoryDto[] }>('/api/v1/menu/catalog'),
  });

  const tablesQuery = useQuery({
    queryKey: ['tables'],
    queryFn: () =>
      apiRequest<{ floors: { id: string; name: string; tables: FloorTableDto[] }[] }>(
        '/api/v1/tables'
      ),
  });

  const flatTables = useMemo(() => {
    const list: FloorTableDto[] = [];
    for (const fl of tablesQuery.data?.floors ?? []) {
      for (const t of fl.tables) {
        if (t.status !== 'OUT_OF_SERVICE' && t.status !== 'CLEANING') {
          list.push(t);
        }
      }
    }
    return list;
  }, [tablesQuery.data]);

  const activeTable = useMemo(
    () => flatTables.find((t) => t.id === selectedTableId) ?? null,
    [flatTables, selectedTableId]
  );

  const activeSessionId = activeTable?.activeSession?.id ?? null;

  const sessionOrdersQuery = useQuery({
    queryKey: ['session', activeSessionId, 'orders'],
    queryFn: () =>
      apiRequest<{
        session: {
          id: string;
          sessionCode: string;
          orders: SessionOrderDto[];
        };
      }>(`/api/v1/sessions/${activeSessionId}`),
    enabled: orderType === 'DINE_IN' && Boolean(activeSessionId),
  });

  const editableSessionOrders = useMemo(
    () =>
      (sessionOrdersQuery.data?.session.orders ?? []).filter(
        (o) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED'
      ),
    [sessionOrdersQuery.data]
  );

  const visibleItems = useMemo(() => {
    const cats = catalogQuery.data?.categories ?? [];
    return cats.flatMap((c) => c.items);
  }, [catalogQuery.data]);

  const addToCart = (
    item: MenuItemDto,
    variant: MenuVariantDto | null,
    addons: MenuAddonDto[],
    qty: number,
    notes: string
  ) => {
    if (!item.isAvailable) {
      pushToast({ tone: 'error', title: `${item.name} is marked unavailable` });
      return;
    }
    const addonKey = addons.map((a) => a.id).sort().join(',');
    const key = `${item.id}:${variant?.id ?? 'base'}:${addonKey}:${notes.trim()}`;

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + qty };
        return next;
      }
      return [...prev, { key, menuItem: item, variant, addons, quantity: qty, notes: notes.trim() }];
    });
  };

  const handleQuickItemClick = (item: MenuItemDto) => {
    if (!item.isAvailable) {
      pushToast({ tone: 'error', title: `"${item.name}" is currently out of stock` });
      return;
    }
    if (item.variants.length > 0 || item.addons.length > 0) {
      setCustomItem(item);
      const defVar = item.variants.find((v) => v.isDefault) ?? item.variants[0] ?? null;
      setCustomVariantId(defVar?.id ?? '');
      setCustomAddonIds([]);
      setCustomNotes('');
      setCustomQty(1);
    } else {
      addToCart(item, null, [], 1, '');
    }
  };

  const cartSummary = useMemo(() => {
    let subtotal = 0;
    let estTax = 0;
    for (const line of cart) {
      const unit =
        (line.variant ? line.variant.price : line.menuItem.basePrice) +
        line.addons.reduce((s, a) => s + a.price, 0);
      const lineSub = unit * line.quantity;
      subtotal += lineSub;
      estTax += lineSub * (line.menuItem.taxRatePercent / 100);
    }
    return {
      subtotal,
      estTax,
      total: subtotal + estTax,
    };
  }, [cart]);

  const submitOrderMutation = useMutation({
    mutationFn: async (submitToKitchen: boolean) => {
      const itemsPayload = cart.map((c) => ({
        menuItemId: c.menuItem.id,
        variantId: c.variant?.id ?? null,
        addonIds: c.addons.map((a) => a.id),
        quantity: c.quantity,
        notes: c.notes || null,
      }));

      if (orderType === 'DINE_IN' && appendOrderId) {
        return apiRequest<{ order: { id: string; orderNumber: string }; kots: { kotNumber: string }[] }>(
          `/api/v1/orders/${appendOrderId}/items`,
          {
            method: 'POST',
            body: JSON.stringify({
              items: itemsPayload,
              priority,
              submitToKitchen,
            }),
          }
        );
      }

      return apiRequest<{ order: { id: string; orderNumber: string }; kots: { kotNumber: string }[] }>(
        '/api/v1/orders',
        {
          method: 'POST',
          body: JSON.stringify({
            orderType,
            tableId: orderType === 'DINE_IN' ? selectedTableId : null,
            sessionId: orderType === 'DINE_IN' ? activeSessionId : null,
            guestCount: orderType === 'DINE_IN' && !activeSessionId ? guestCount : undefined,
            notes: orderNotes || null,
            priority,
            submitToKitchen,
            items: itemsPayload,
          }),
        }
      );
    },
    onSuccess: (res, submitToKitchen) => {
      setCart([]);
      setOrderNotes('');
      setAppendOrderId('');
      void qc.invalidateQueries({ queryKey: ['tables'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['kots'] });
      if (activeSessionId) {
        void qc.invalidateQueries({ queryKey: ['session', activeSessionId] });
      }
      pushToast({
        tone: 'success',
        title: submitToKitchen
          ? `Order ${res.order.orderNumber} sent to Kitchen (${res.kots.length} KOT)`
          : `Draft order ${res.order.orderNumber} saved`,
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Order submission failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const availabilityMutation = useMutation({
    mutationFn: ({ id, isAvailable }: { id: string; isAvailable: boolean }) =>
      apiRequest(`/api/v1/menu/items/${id}/availability`, {
        method: 'PATCH',
        body: JSON.stringify({ isAvailable }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['menu-catalog'] });
      pushToast({ tone: 'info', title: 'Menu item availability updated' });
    },
  });

  const discountMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/orders/${discountOrderId}/discount`, {
        method: 'POST',
        body: JSON.stringify({
          type: discountForm.type,
          value: Number(discountForm.value),
          reason: discountForm.reason,
        }),
      }),
    onSuccess: () => {
      setDiscountOrderId(null);
      setDiscountForm({ type: 'PERCENT', value: '10', reason: '' });
      void qc.invalidateQueries({ queryKey: ['session', activeSessionId] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['tables'] });
      pushToast({ tone: 'success', title: 'Discount applied to order' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Discount rejected',
        description: err instanceof ApiRequestError ? err.message : 'Permission exceeded',
      });
    },
  });

  if (catalogQuery.isLoading || tablesQuery.isLoading) {
    return <LoadingState message="Loading SEA.FIRE.SALT. POS catalog & floor tables..." />;
  }
  if (catalogQuery.error) {
    return <ErrorState message={catalogQuery.error.message} onRetry={() => void catalogQuery.refetch()} />;
  }

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col gap-3">
      {/* TOP POS CONTEXT HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#202A32]/10 bg-white px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md bg-[#F2F3F1] p-0.5 font-medium">
            <button
              type="button"
              onClick={() => setOrderType('DINE_IN')}
              className={`rounded px-3 py-1.5 ${
                orderType === 'DINE_IN' ? 'bg-[#501744] text-[#FFF9E8]' : 'text-[#202A32]/75'
              }`}
            >
              Dine-In
            </button>
            <button
              type="button"
              onClick={() => {
                setOrderType('TAKEAWAY');
                setAppendOrderId('');
              }}
              className={`rounded px-3 py-1.5 ${
                orderType === 'TAKEAWAY' ? 'bg-[#501744] text-[#FFF9E8]' : 'text-[#202A32]/75'
              }`}
            >
              Takeaway
            </button>
          </div>

          {orderType === 'DINE_IN' && (
            <>
              <select
                value={selectedTableId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedTableId(id);
                  setAppendOrderId('');
                  setSearchParams(id ? { tableId: id } : {});
                }}
                className="h-9 rounded-md border border-[#202A32]/20 bg-white px-2.5 font-medium"
              >
                <option value="">Select Table...</option>
                {flatTables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.tableNumber} · {t.label}{' '}
                    {t.activeSession ? `[${t.activeSession.sessionCode}]` : '(Available)'}
                  </option>
                ))}
              </select>

              {activeTable?.activeSession ? (
                <div className="flex items-center gap-2">
                  <Badge variant="plum">{activeTable.activeSession.sessionCode}</Badge>
                  <span className="text-[#202A32]/75">
                    {activeTable.activeSession.guestCount} guests · Current:{' '}
                    <strong>{formatCurrency(activeTable.activeSession.ordersTotal)}</strong>
                  </span>
                </div>
              ) : activeTable ? (
                <div className="flex items-center gap-2">
                  <Badge variant="forest">New Session on First Order</Badge>
                  <label className="flex items-center gap-1">
                    Guests:
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={guestCount}
                      onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value)))}
                      className="h-7 w-14 rounded border border-[#202A32]/20 px-1.5 text-center"
                    />
                  </label>
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {activeSessionId && canBill && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate('/tables')}
            >
              <Receipt className="h-3.5 w-3.5" />
              Table Billing & Session
            </Button>
          )}
        </div>
      </div>

      {/* TWO-PANEL POS BODY: Menu & Current Ticket */}
      <div className="grid min-h-0 flex-1 grid-cols-12 gap-3">
        {/* LEFT PANEL: Menu Cards */}
        <section className="col-span-8 min-h-0 overflow-y-auto rounded-lg border border-[#202A32]/10 bg-white p-3">
          {visibleItems.length === 0 ? (
            <EmptyState
              title="No menu items found"
              description="No dishes are currently configured in the menu catalog."
            />
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {visibleItems.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    'flex flex-col justify-between rounded-lg border p-3 transition-colors',
                    item.isAvailable
                      ? 'border-[#202A32]/15 bg-white hover:border-[#501744]'
                      : 'border-red-200 bg-red-50/40 opacity-70'
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-1.5">
                        <span className="mt-0.5 shrink-0">
                          <DietIndicator diet={item.dietType} />
                        </span>
                        <p className="text-xs font-semibold text-[#202A32]">{item.name}</p>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-[#501744]">
                        {item.isApc
                          ? 'APC'
                          : item.variants.length > 0
                          ? `${formatCurrency(item.variants[0].price)}+`
                          : formatCurrency(item.basePrice)}
                      </span>
                    </div>
                    {item.description && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-[#202A32]/65">
                        {item.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#202A32]/10 pt-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="rounded bg-[#F2F3F1] px-1.5 py-0.5 text-[10px] font-medium text-[#202A32]/75">
                        {item.station.name}
                      </span>
                      {item.isChefSpecial && (
                        <span title="Chef Special" className="inline-flex">
                          <Sparkles className="h-3 w-3 text-[#501744]" />
                        </span>
                      )}
                      {canToggleAvail && (
                        <button
                          type="button"
                          onClick={() =>
                            availabilityMutation.mutate({
                              id: item.id,
                              isAvailable: !item.isAvailable,
                            })
                          }
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            item.isAvailable
                              ? 'text-[#28563C] hover:bg-[#28563C]/10'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {item.isAvailable ? 'In Stock' : '86 / Out'}
                        </button>
                      )}
                    </div>

                    <Button
                      size="sm"
                      variant={item.isAvailable ? 'forest' : 'outline'}
                      disabled={!item.isAvailable}
                      onClick={() => handleQuickItemClick(item)}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* RIGHT PANEL: Active Cart & Order Controls */}
        <aside className="col-span-4 flex min-h-0 flex-col rounded-lg border border-[#202A32]/10 bg-white p-4 text-xs">
          <div className="flex items-center justify-between border-b border-[#202A32]/10 pb-2.5">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#202A32]">
              <ShoppingBag className="h-4 w-4 text-[#501744]" />
              Current Ticket ({cart.reduce((s, c) => s + c.quantity, 0)} items)
            </h2>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => setCart([])}
                className="text-[11px] text-red-700 hover:underline"
              >
                Clear Cart
              </button>
            )}
          </div>

          {/* Optional append to existing active order on this session */}
          {orderType === 'DINE_IN' && editableSessionOrders.length > 0 && (
            <div className="mt-2.5 rounded-md bg-[#F2F3F1] p-2">
              <div className="flex items-center justify-between gap-2">
                <label className="font-medium text-[#202A32]">Order Target:</label>
                <select
                  value={appendOrderId}
                  onChange={(e) => setAppendOrderId(e.target.value)}
                  className="h-7 flex-1 rounded border border-[#202A32]/20 bg-white px-2 text-[11px]"
                >
                  <option value="">New Order inside Session</option>
                  {editableSessionOrders.map((ord) => (
                    <option key={ord.id} value={ord.id}>
                      Add to {ord.orderNumber} ({ord.status})
                    </option>
                  ))}
                </select>
                {canDiscount && appendOrderId && (
                  <button
                    type="button"
                    onClick={() => setDiscountOrderId(appendOrderId)}
                    className="inline-flex h-7 items-center gap-1 rounded border bg-white px-2 text-[11px] text-[#501744] hover:bg-[#FFF9E8]"
                    title="Apply discount to selected order"
                  >
                    <Percent className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Cart Items */}
          <div className="my-3 flex-1 space-y-2 overflow-y-auto pr-1">
            {cart.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-[#202A32]/55">
                <ShoppingBag className="h-7 w-7 opacity-40" />
                <p className="mt-2">Tap items in the catalog to build an order.</p>
              </div>
            ) : (
              cart.map((line) => {
                const unitPrice =
                  (line.variant ? line.variant.price : line.menuItem.basePrice) +
                  line.addons.reduce((s, a) => s + a.price, 0);
                return (
                  <div
                    key={line.key}
                    className="rounded-md border border-[#202A32]/15 bg-[#F2F3F1]/50 p-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#202A32]">
                          {line.menuItem.name}
                          {line.variant ? ` · ${line.variant.name}` : ''}
                        </p>
                        {line.addons.length > 0 && (
                          <p className="text-[11px] text-[#28563C]">
                            {line.addons.map((a) => a.name).join(', ')}
                          </p>
                        )}
                      </div>
                      <span className="font-semibold">
                        {formatCurrency(unitPrice * line.quantity)}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <input
                        value={line.notes}
                        onChange={(e) =>
                          setCart((prev) =>
                            prev.map((c) =>
                              c.key === line.key ? { ...c, notes: e.target.value } : c
                            )
                          )
                        }
                        placeholder="Kitchen note..."
                        className="h-7 flex-1 rounded border border-[#202A32]/15 bg-white px-2 text-[11px]"
                      />
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev
                                .map((c) =>
                                  c.key === line.key ? { ...c, quantity: c.quantity - 1 } : c
                                )
                                .filter((c) => c.quantity > 0)
                            )
                          }
                          className="flex h-7 w-7 items-center justify-center rounded border bg-white hover:bg-[#F2F3F1]"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-6 text-center font-semibold">{line.quantity}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev.map((c) =>
                                c.key === line.key ? { ...c, quantity: c.quantity + 1 } : c
                              )
                            )
                          }
                          className="flex h-7 w-7 items-center justify-center rounded border bg-white hover:bg-[#F2F3F1]"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) => prev.filter((c) => c.key !== line.key))
                          }
                          className="ml-1 text-red-700 hover:text-red-900"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Order Notes & Rush Priority */}
          <div className="space-y-2 border-t border-[#202A32]/10 pt-2.5">
            <div className="flex items-center gap-2">
              <input
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Order-wide instructions (e.g. course timing)..."
                className="h-8 flex-1 rounded border border-[#202A32]/20 px-2.5 text-xs"
              />
              <button
                type="button"
                onClick={() => setPriority((p) => (p === 'NORMAL' ? 'RUSH' : 'NORMAL'))}
                className={cn(
                  'inline-flex h-8 items-center gap-1 rounded border px-2.5 text-[11px] font-semibold',
                  priority === 'RUSH'
                    ? 'border-red-600 bg-red-600 text-white'
                    : 'border-[#202A32]/20 bg-white text-[#202A32]/75'
                )}
              >
                <Flame className="h-3.5 w-3.5" />
                {priority}
              </button>
            </div>

            <div className="space-y-1 rounded bg-[#F2F3F1] p-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[#202A32]/75">Subtotal</span>
                <span>{formatCurrency(cartSummary.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#202A32]/75">Est. GST (Server-Calculated)</span>
                <span>{formatCurrency(cartSummary.estTax)}</span>
              </div>
              <div className="flex justify-between border-t border-[#202A32]/10 pt-1 text-sm font-bold text-[#202A32]">
                <span>Total Estimate</span>
                <span>{formatCurrency(cartSummary.total)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                variant="outline"
                disabled={
                  cart.length === 0 ||
                  submitOrderMutation.isPending ||
                  (orderType === 'DINE_IN' && !selectedTableId && !appendOrderId)
                }
                onClick={() => submitOrderMutation.mutate(false)}
              >
                Save Draft
              </Button>
              <Button
                variant="primary"
                disabled={
                  cart.length === 0 ||
                  submitOrderMutation.isPending ||
                  (orderType === 'DINE_IN' && !selectedTableId && !appendOrderId)
                }
                onClick={() => submitOrderMutation.mutate(true)}
              >
                <Send className="h-3.5 w-3.5" />
                {submitOrderMutation.isPending ? 'Sending...' : 'Send KOT'}
              </Button>
            </div>
          </div>
        </aside>
      </div>

      {/* CUSTOMIZE VARIANT / MODIFIERS MODAL */}
      <Dialog open={Boolean(customItem)} onOpenChange={(o) => !o && setCustomItem(null)}>
        <DialogContent title={customItem?.name ?? 'Customize Item'}>
          {customItem && (
            <div className="space-y-4 text-xs">
              {customItem.variants.length > 0 && (
                <div>
                  <p className="mb-1.5 font-semibold text-[#202A32]">Select Variant</p>
                  <div className="grid grid-cols-2 gap-2">
                    {customItem.variants.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setCustomVariantId(v.id)}
                        className={`flex items-center justify-between rounded border px-3 py-2 text-left ${
                          customVariantId === v.id
                            ? 'border-[#501744] bg-[#501744]/5 font-semibold text-[#501744]'
                            : 'border-[#202A32]/20'
                        }`}
                      >
                        <span>{v.name}</span>
                        <span>{formatCurrency(v.price)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {customItem.addons.length > 0 && (
                <div>
                  <p className="mb-1.5 font-semibold text-[#202A32]">Preparation Modifiers</p>
                  <div className="grid grid-cols-2 gap-2">
                    {customItem.addons.map((a) => {
                      const active = customAddonIds.includes(a.id);
                      return (
                        <label
                          key={a.id}
                          className="flex cursor-pointer items-center justify-between rounded border px-2.5 py-2 hover:bg-[#F2F3F1]"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={() =>
                                setCustomAddonIds((prev) =>
                                  active ? prev.filter((id) => id !== a.id) : [...prev, a.id]
                                )
                              }
                            />
                            {a.name}
                          </span>
                          {a.price > 0 && <span>+{formatCurrency(a.price)}</span>}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block font-medium">Quantity</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={customQty}
                    onChange={(e) => setCustomQty(Math.max(1, Number(e.target.value)))}
                    className="h-9 w-full rounded border border-[#202A32]/20 px-2.5"
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block font-medium">Special Instructions</label>
                  <input
                    value={customNotes}
                    onChange={(e) => setCustomNotes(e.target.value)}
                    placeholder="Allergy / cooking note..."
                    className="h-9 w-full rounded border border-[#202A32]/20 px-2.5"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setCustomItem(null)}>
                  Cancel
                </Button>
                <Button
                  variant="forest"
                  onClick={() => {
                    const variant =
                      customItem.variants.find((v) => v.id === customVariantId) ?? null;
                    const addons = customItem.addons.filter((a) =>
                      customAddonIds.includes(a.id)
                    );
                    addToCart(customItem, variant, addons, customQty, customNotes);
                    setCustomItem(null);
                  }}
                >
                  Add to Ticket
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ORDER DISCOUNT MODAL */}
      <Dialog open={Boolean(discountOrderId)} onOpenChange={(o) => !o && setDiscountOrderId(null)}>
        <DialogContent title="Apply Authorized Order Discount">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              discountMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Type</label>
                <select
                  value={discountForm.type}
                  onChange={(e) =>
                    setDiscountForm((f) => ({ ...f, type: e.target.value as 'PERCENT' | 'FLAT' }))
                  }
                  className="h-9 w-full rounded border border-[#202A32]/20 bg-white px-2.5"
                >
                  <option value="PERCENT">Percentage (%)</option>
                  <option value="FLAT">Flat Amount (₹)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">Value</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={discountForm.value}
                  onChange={(e) => setDiscountForm((f) => ({ ...f, value: e.target.value }))}
                  className="h-9 w-full rounded border border-[#202A32]/20 px-2.5"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium">Audit Reason</label>
              <input
                required
                minLength={3}
                value={discountForm.reason}
                onChange={(e) => setDiscountForm((f) => ({ ...f, reason: e.target.value }))}
                placeholder="Complimentary guest hospitality / Corporate rate"
                className="h-9 w-full rounded border border-[#202A32]/20 px-2.5"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDiscountOrderId(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={discountMutation.isPending}>
                Apply Discount
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
