import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CheckCircle2,
  CreditCard,
  Percent,
  Receipt,
  RefreshCw,
  Send,
  Utensils,
} from 'lucide-react';
import type { PaymentMethodDto } from '@sfs-rms/shared';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { formatCurrency, formatDateTime, formatTimeOnly } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StatePanels';
import { useToast } from '@/components/ui/ToastProvider';

interface OrderRecord {
  id: string;
  orderNumber: string;
  orderType: string;
  status: string;
  source: string;
  guestLabel: string | null;
  revision: number;
  notes: string | null;
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  cancelReason: string | null;
  createdAt: string;
  table: { id: string; tableNumber: string; label: string } | null;
  guest?: { id: string; fullName: string; phone: string | null; email: string | null } | null;
  session: {
    id: string;
    sessionCode: string;
    status: string;
    guest?: { id: string; fullName: string; phone: string | null; email: string | null } | null;
  } | null;
  createdByEmployee: { fullName: string; employeeCode: string } | null;
  items: {
    id: string;
    itemNameSnapshot: string;
    variantNameSnapshot: string | null;
    quantity: number;
    kottedQuantity: number;
    cancelledQuantity: number;
    addedByNameSnapshot?: string | null;
    status: string;
    cancelReason: string | null;
    lineTotal: number;
    modifiers: { id: string; nameSnapshot: string }[];
  }[];
  kotTickets: {
    id: string;
    kotNumber: string;
    status: string;
    station: { name: string };
    items: { id: string; itemNameSnapshot: string; quantity: number; status: string }[];
  }[];
  statusHistory: {
    id: string;
    fromStatus: string | null;
    toStatus: string;
    source: string;
    reason: string | null;
    createdAt: string;
    changedByEmployee: { fullName: string } | null;
  }[];
}

export function OrdersPage() {
  const { hasPermission } = useRmsStore();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const canDispatchKot = hasPermission('orders:create') || hasPermission('orders:modify');
  const canReviewKot = hasPermission('kitchen:update_status');
  const canCancelItem = hasPermission('orders:cancel_item');
  const canCancelOrder = hasPermission('orders:cancel_order');
  const canDiscount = hasPermission('orders:apply_discount');
  const canServe = hasPermission('kitchen:serve');
  const canBill = hasPermission('billing:generate_bill');
  const canPay = hasPermission('billing:accept_payment');

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'STAFF_POS' | 'CUSTOMER_QR'>('ALL');
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');

  // Action modals
  const [cancelTarget, setCancelTarget] = useState<{
    orderId: string;
    itemId?: string;
    label: string;
  } | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountForm, setDiscountForm] = useState<{
    type: 'PERCENT' | 'FLAT';
    value: string;
    reason: string;
  }>({ type: 'PERCENT', value: '10', reason: '' });

  // Standalone takeaway bill & settle state
  const [activeInvoice, setActiveInvoice] = useState<{
    id: string;
    invoiceNumber: string;
    grandTotal: number;
    paidAmount: number;
  } | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethodDto>('CASH');
  const [payKey, setPayKey] = useState(() => `ord-pay-${crypto.randomUUID()}`);

  const ordersQuery = useQuery({
    queryKey: ['orders', statusFilter, typeFilter, sourceFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (typeFilter !== 'ALL') qs.set('orderType', typeFilter);
      if (sourceFilter !== 'ALL') qs.set('source', sourceFilter);
      return apiRequest<{ orders: OrderRecord[] }>(`/api/v1/orders?${qs.toString()}`);
    },
  });

  const selectedOrder = useMemo(() => {
    const list = ordersQuery.data?.orders ?? [];
    return list.find((o) => o.id === selectedOrderId) ?? list[0] ?? null;
  }, [ordersQuery.data, selectedOrderId]);

  const sendKotMutation = useMutation({
    mutationFn: (orderId: string) =>
      apiRequest(`/api/v1/orders/${orderId}/kot`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['kots'] });
      pushToast({ tone: 'success', title: 'KOT dispatched to kitchen stations' });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Cannot dispatch KOT',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const cancelMutation = useMutation({
    mutationFn: () => {
      if (!cancelTarget) throw new Error('Missing cancel target');
      if (cancelTarget.itemId) {
        return apiRequest(
          `/api/v1/orders/${cancelTarget.orderId}/items/${cancelTarget.itemId}/cancel`,
          {
            method: 'POST',
            body: JSON.stringify({ reason: cancelReason }),
          }
        );
      }
      return apiRequest(`/api/v1/orders/${cancelTarget.orderId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason }),
      });
    },
    onSuccess: () => {
      setCancelTarget(null);
      setCancelReason('');
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['kots'] });
      void qc.invalidateQueries({ queryKey: ['tables'] });
      pushToast({ tone: 'success', title: 'Cancellation recorded in audit history' });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Cancellation failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const serveKotMutation = useMutation({
    mutationFn: (kotId: string) =>
      apiRequest(`/api/v1/kitchen/kots/${kotId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'SERVED' }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['kots'] });
      pushToast({ tone: 'success', title: 'Ticket marked as Served' });
    },
  });

  const acceptKotMutation = useMutation({
    mutationFn: (kotIds: string[]) =>
      Promise.all(
        kotIds.map((kotId) =>
          apiRequest(`/api/v1/kitchen/kots/${kotId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'ACCEPTED' }),
          })
        )
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['kots'] });
      pushToast({ tone: 'success', title: 'Order reviewed & accepted for kitchen prep' });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Approval failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const discountMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/orders/${selectedOrder!.id}/discount`, {
        method: 'POST',
        body: JSON.stringify({
          type: discountForm.type,
          value: Number(discountForm.value),
          reason: discountForm.reason,
        }),
      }),
    onSuccess: () => {
      setDiscountOpen(false);
      setDiscountForm({ type: 'PERCENT', value: '10', reason: '' });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      pushToast({ tone: 'success', title: 'Discount applied' });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Discount denied',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const generateOrderBillMutation = useMutation({
    mutationFn: (orderId: string) =>
      apiRequest<{
        invoice: { id: string; invoiceNumber: string; grandTotal: number; paidAmount: number };
      }>(`/api/v1/orders/${orderId}/bill`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (res) => {
      setActiveInvoice(res.invoice);
      setPayKey(`ord-pay-${crypto.randomUUID()}`);
      pushToast({ tone: 'success', title: `Bill ${res.invoice.invoiceNumber} generated` });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Bill error',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const settleTakeawayMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/invoices/${activeInvoice!.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: payKey,
          method: payMethod,
          amount: activeInvoice!.grandTotal - activeInvoice!.paidAmount,
        }),
      }),
    onSuccess: () => {
      setActiveInvoice(null);
      void qc.invalidateQueries({ queryKey: ['orders'] });
      pushToast({ tone: 'success', title: 'Takeaway order billed & completed' });
    },
  });

  if (ordersQuery.isLoading) return <LoadingState message="Loading live orders ledger..." />;
  if (ordersQuery.error) {
    return (
      <ErrorState
        message={ordersQuery.error.message}
        onRetry={() => void ordersQuery.refetch()}
      />
    );
  }

  const orders = ordersQuery.data?.orders ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#202A32]">Orders & Ticket Lifecycle</h1>
          <p className="mt-1 text-xs text-[#202A32]/70">
            Track live orders across Dine-In sessions & Takeaway, dispatch KOTs, handle cancellations, and verify status history.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void ordersQuery.refetch()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#202A32]/10 bg-white p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(['ALL', 'DINE_IN', 'TAKEAWAY'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`rounded-md px-3 py-1.5 font-medium ${
                  typeFilter === t ? 'bg-[#202A32] text-[#FFF9E8]' : 'bg-[#F2F3F1] text-[#202A32]/75'
                }`}
              >
                {t === 'ALL' ? 'All Types' : t === 'DINE_IN' ? 'Dine-In' : 'Takeaway'}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1 border-l border-[#202A32]/15 pl-2">
            {(
              [
                { k: 'ALL', label: 'All Sources' },
                { k: 'STAFF_POS', label: 'Staff POS' },
                { k: 'CUSTOMER_QR', label: 'Customer QR' },
              ] as const
            ).map((s) => (
              <button
                key={s.k}
                type="button"
                onClick={() => setSourceFilter(s.k)}
                className={`rounded-md px-2.5 py-1.5 font-medium ${
                  sourceFilter === s.k
                    ? 'bg-[#28563C] text-[#FFF9E8]'
                    : 'bg-[#F2F3F1] text-[#202A32]/75'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {['ALL', 'DRAFT', 'KOT_SENT', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'].map(
            (st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                  statusFilter === st
                    ? 'border-[#501744] bg-[#501744] text-[#FFF9E8]'
                    : 'border-[#202A32]/15 bg-white text-[#202A32]/75'
                }`}
              >
                {st}
              </button>
            )
          )}
        </div>
      </div>

      {orders.length === 0 ? (
        <EmptyState
          title="No orders match this view"
          description="Place dine-in or takeaway orders through POS or Table QR codes."
        />
      ) : (
        <div className="grid gap-5 xl:grid-cols-12">
          {/* Left Orders Table */}
          <div className="xl:col-span-6">
            <Card>
              <CardContent className="divide-y divide-[#202A32]/10 p-0">
                {orders.map((ord) => (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => setSelectedOrderId(ord.id)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-xs transition-colors hover:bg-[#FFF9E8]/50 ${
                      selectedOrder?.id === ord.id ? 'bg-[#FFF9E8]' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-[#202A32]">
                          {ord.orderNumber}
                        </span>
                        <Badge variant="neutral">
                          {ord.table ? ord.table.tableNumber : ord.orderType}
                        </Badge>
                        {ord.source === 'CUSTOMER_QR' || ord.source === 'QR' ? (
                          <Badge variant="ivory">Customer QR</Badge>
                        ) : (
                          <Badge variant="neutral">Staff POS</Badge>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-[#202A32]/65">
                        {ord.session ? `Session ${ord.session.sessionCode} · ` : ''}
                        {formatTimeOnly(ord.createdAt)} · {ord.items.length} line(s)
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="font-semibold text-[#501744]">
                        {formatCurrency(ord.totalAmount)}
                      </p>
                      <Badge
                        variant={
                          ord.status === 'READY' || ord.status === 'COMPLETED'
                            ? 'forest'
                            : ord.status === 'CANCELLED'
                            ? 'danger'
                            : 'plum'
                        }
                        className="mt-1"
                      >
                        {ord.status}
                      </Badge>
                    </div>
                  </button>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Right Order Detail */}
          {selectedOrder && (
            <div className="xl:col-span-6">
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 font-mono">
                        {selectedOrder.orderNumber}
                        <Badge variant="plum">{selectedOrder.status}</Badge>
                        {selectedOrder.source === 'CUSTOMER_QR' || selectedOrder.source === 'QR' ? (
                          <Badge variant="ivory">Customer QR</Badge>
                        ) : (
                          <Badge variant="neutral">Staff POS</Badge>
                        )}
                      </CardTitle>
                      <p className="mt-1 text-xs text-[#202A32]/65">
                        {selectedOrder.table
                          ? `${selectedOrder.table.label} (${selectedOrder.table.tableNumber})`
                          : 'Takeaway'}{' '}
                        · Rev {selectedOrder.revision} ·{' '}
                        {selectedOrder.createdByEmployee
                          ? selectedOrder.createdByEmployee.fullName
                          : `Customer QR (${selectedOrder.guestLabel || 'Table'})`}
                      </p>
                      {(selectedOrder.session?.guest || selectedOrder.guest) && (
                        <p className="mt-1 text-[11px] text-[#28563C]">
                          Table Contact:{' '}
                          <strong>
                            {(selectedOrder.session?.guest || selectedOrder.guest)!.fullName}
                          </strong>
                          {(selectedOrder.session?.guest || selectedOrder.guest)!.phone
                            ? ` · ${(selectedOrder.session?.guest || selectedOrder.guest)!.phone}`
                            : ''}
                          {(selectedOrder.session?.guest || selectedOrder.guest)!.email
                            ? ` · ${(selectedOrder.session?.guest || selectedOrder.guest)!.email}`
                            : ''}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {canReviewKot &&
                        selectedOrder.kotTickets.some((k) => k.status === 'NEW') && (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={acceptKotMutation.isPending}
                            onClick={() =>
                              acceptKotMutation.mutate(
                                selectedOrder.kotTickets
                                  .filter((k) => k.status === 'NEW')
                                  .map((k) => k.id)
                              )
                            }
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Approve &amp; Accept KOT
                          </Button>
                        )}
                      {canDispatchKot &&
                        selectedOrder.status !== 'COMPLETED' &&
                        selectedOrder.status !== 'CANCELLED' &&
                        selectedOrder.items.some(
                          (it) => it.status !== 'CANCELLED' && it.quantity - it.cancelledQuantity > it.kottedQuantity
                        ) && (
                          <Button
                            size="sm"
                            variant="forest"
                            disabled={sendKotMutation.isPending}
                            onClick={() => sendKotMutation.mutate(selectedOrder.id)}
                          >
                            <Send className="h-3.5 w-3.5" />
                            Send KOT
                          </Button>
                        )}
                      {canDiscount &&
                        selectedOrder.status !== 'COMPLETED' &&
                        selectedOrder.status !== 'CANCELLED' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setDiscountOpen(true)}
                          >
                            <Percent className="h-3.5 w-3.5" />
                            Discount
                          </Button>
                        )}
                      {canBill &&
                        !selectedOrder.session &&
                        selectedOrder.status !== 'COMPLETED' &&
                        selectedOrder.status !== 'CANCELLED' && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => generateOrderBillMutation.mutate(selectedOrder.id)}
                          >
                            <Receipt className="h-3.5 w-3.5" />
                            Bill Takeaway
                          </Button>
                        )}
                      {canCancelOrder &&
                        selectedOrder.status !== 'COMPLETED' &&
                        selectedOrder.status !== 'CANCELLED' && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() =>
                              setCancelTarget({
                                orderId: selectedOrder.id,
                                label: selectedOrder.orderNumber,
                              })
                            }
                          >
                            <Ban className="h-3.5 w-3.5" />
                            Cancel Order
                          </Button>
                        )}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 text-xs">
                  {/* Line Items */}
                  <div className="divide-y divide-[#202A32]/10 rounded border border-[#202A32]/10">
                    {selectedOrder.items.map((it) => (
                      <div
                        key={it.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2.5 ${
                          it.status === 'CANCELLED' ? 'bg-red-50/50 opacity-75' : ''
                        }`}
                      >
                        <div>
                          <p className="font-semibold text-[#202A32]">
                            {it.quantity}× {it.itemNameSnapshot}
                            {it.variantNameSnapshot ? ` (${it.variantNameSnapshot})` : ''}
                            {it.addedByNameSnapshot ? (
                              <span className="ml-1.5 text-[10px] font-normal text-[#202A32]/60">
                                · Added by {it.addedByNameSnapshot}
                              </span>
                            ) : null}
                          </p>
                          {it.modifiers.length > 0 && (
                            <p className="text-[11px] text-[#28563C]">
                              {it.modifiers.map((m) => m.nameSnapshot).join(', ')}
                            </p>
                          )}
                          {it.cancelReason && (
                            <p className="text-[11px] text-red-700">
                              Cancelled ({it.cancelledQuantity}): {it.cancelReason}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <Badge variant={it.status === 'CANCELLED' ? 'danger' : 'neutral'}>
                            {it.status}
                          </Badge>
                          <span className="w-16 text-right font-semibold">
                            {formatCurrency(it.lineTotal)}
                          </span>
                          {canCancelItem &&
                            it.status !== 'CANCELLED' &&
                            selectedOrder.status !== 'COMPLETED' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCancelTarget({
                                    orderId: selectedOrder.id,
                                    itemId: it.id,
                                    label: it.itemNameSnapshot,
                                  })
                                }
                                className="rounded p-1 text-red-700 hover:bg-red-50"
                                title="Cancel item with reason"
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Totals */}
                  <div className="rounded bg-[#F2F3F1] p-3 space-y-1">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>{formatCurrency(selectedOrder.subtotal)}</span>
                    </div>
                    {selectedOrder.discountAmount > 0 && (
                      <div className="flex justify-between text-[#28563C]">
                        <span>Discount</span>
                        <span>-{formatCurrency(selectedOrder.discountAmount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Taxes (GST)</span>
                      <span>{formatCurrency(selectedOrder.taxAmount)}</span>
                    </div>
                    <div className="flex justify-between border-t border-[#202A32]/10 pt-1 text-sm font-bold">
                      <span>Order Total</span>
                      <span>{formatCurrency(selectedOrder.totalAmount)}</span>
                    </div>
                  </div>

                  {/* Linked Station KOTs */}
                  {selectedOrder.kotTickets.length > 0 && (
                    <div>
                      <p className="mb-1.5 font-semibold text-[#501744]">
                        Kitchen Tickets ({selectedOrder.kotTickets.length})
                      </p>
                      <div className="space-y-2">
                        {selectedOrder.kotTickets.map((kot) => (
                          <div
                            key={kot.id}
                            className="flex items-center justify-between rounded border px-3 py-2"
                          >
                            <div>
                              <span className="font-mono font-semibold">{kot.kotNumber}</span> ·{' '}
                              <span className="text-[#28563C] font-medium">{kot.station.name}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge variant={kot.status === 'READY' ? 'forest' : 'neutral'}>
                                {kot.status}
                              </Badge>
                              {canServe &&
                                (kot.status === 'READY' || kot.status === 'PARTIALLY_READY') && (
                                  <Button
                                    size="sm"
                                    variant="forest"
                                    onClick={() => serveKotMutation.mutate(kot.id)}
                                    className="h-7 px-2.5 text-[11px]"
                                  >
                                    <Utensils className="h-3 w-3" />
                                    Serve
                                  </Button>
                                )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Audit Status History */}
                  <div>
                    <p className="mb-1.5 font-semibold text-[#202A32]">Status History</p>
                    <div className="space-y-1 text-[11px] text-[#202A32]/75">
                      {selectedOrder.statusHistory.map((h) => (
                        <div key={h.id} className="flex justify-between border-b border-dashed py-1">
                          <span>
                            {h.fromStatus ? `${h.fromStatus} → ` : ''}
                            <strong>{h.toStatus}</strong> ({h.source})
                            {h.reason ? ` — ${h.reason}` : ''}
                          </span>
                          <span>{formatDateTime(h.createdAt)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* CANCELLATION REASON MODAL */}
      <Dialog open={Boolean(cancelTarget)} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <DialogContent
          title={`Cancel ${cancelTarget?.label ?? 'Item'}`}
          description="Cancelled items remain visible in transaction history and audit logs."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              cancelMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="mb-1 block font-medium">Mandatory Cancellation Reason</label>
              <input
                required
                minLength={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Guest changed mind / Preparation error"
                className="h-9 w-full rounded border border-[#202A32]/20 px-3"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCancelTarget(null)}>
                Keep Item
              </Button>
              <Button type="submit" variant="danger" disabled={cancelMutation.isPending}>
                Confirm Cancellation
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* ORDER DISCOUNT MODAL */}
      <Dialog open={discountOpen} onOpenChange={setDiscountOpen}>
        <DialogContent title="Apply Order Discount">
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
                  <option value="FLAT">Flat (₹)</option>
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
              <label className="mb-1 block font-medium">Reason</label>
              <input
                required
                minLength={3}
                value={discountForm.reason}
                onChange={(e) => setDiscountForm((f) => ({ ...f, reason: e.target.value }))}
                className="h-9 w-full rounded border border-[#202A32]/20 px-2.5"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDiscountOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={discountMutation.isPending}>
                Apply Discount
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* TAKEAWAY BILL SETTLE MODAL */}
      <Dialog open={Boolean(activeInvoice)} onOpenChange={(o) => !o && setActiveInvoice(null)}>
        <DialogContent title={`Settle Takeaway ${activeInvoice?.invoiceNumber ?? ''}`}>
          {activeInvoice && (
            <div className="space-y-3 text-xs">
              <div className="rounded bg-[#FFF9E8] p-3 text-sm font-bold text-[#501744]">
                Payable: {formatCurrency(activeInvoice.grandTotal - activeInvoice.paidAmount)}
              </div>
              <div>
                <label className="mb-1 block font-medium">Payment Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethodDto)}
                  className="h-9 w-full rounded border bg-white px-2.5"
                >
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="CREDIT_CARD">Credit Card</option>
                  <option value="DEBIT_CARD">Debit Card</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setActiveInvoice(null)}>
                  Cancel
                </Button>
                {canPay && (
                  <Button
                    variant="forest"
                    disabled={settleTakeawayMutation.isPending}
                    onClick={() => settleTakeawayMutation.mutate()}
                  >
                    <CreditCard className="h-3.5 w-3.5" />
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Complete Payment
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

