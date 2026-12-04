import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BellOff,
  Check,
  Clock,
  Flame,
  RefreshCw,
  Utensils,
} from 'lucide-react';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { formatElapsed, formatTimeOnly } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StatePanels';
import { useToast } from '@/components/ui/ToastProvider';

interface StationDto {
  id: string;
  code: string;
  name: string;
}

interface KotItemDto {
  id: string;
  itemNameSnapshot: string;
  quantity: number;
  notes: string | null;
  status: string;
}

interface KotTicketDto {
  id: string;
  kotNumber: string;
  status: 'NEW' | 'ACCEPTED' | 'PREPARING' | 'PARTIALLY_READY' | 'READY' | 'SERVED' | 'CANCELLED';
  priority: 'NORMAL' | 'RUSH';
  createdAt: string;
  elapsedSeconds: number;
  station: StationDto;
  createdByEmployee: { fullName: string; employeeCode: string } | null;
  order: {
    id: string;
    orderNumber: string;
    orderType: string;
    source: string;
    guestLabel: string | null;
    notes: string | null;
    table: { id: string; tableNumber: string; label: string } | null;
  };
  items: KotItemDto[];
}

function playKotChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  } catch {
    // Ignore autoplay restriction before user interaction
  }
}

export function KitchenPage() {
  const { hasPermission } = useRmsStore();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const canPrep = hasPermission('kitchen:update_status');
  const canMarkReady = hasPermission('kitchen:mark_ready');
  const canServe = hasPermission('kitchen:serve');

  const [stationId, setStationId] = useState<string>('ALL');
  const [bucket, setBucket] = useState<'active' | 'ready' | 'served' | 'all'>('active');
  const [orderType, setOrderType] = useState<'ALL' | 'DINE_IN' | 'TAKEAWAY'>('ALL');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Tick every second for accurate preparation timers
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Listen to WebSocket new-KOT notifications
  useEffect(() => {
    const handler = (evt: Event) => {
      const detail = (evt as CustomEvent<{ kotNumber?: string; stationName?: string }>).detail;
      if (soundEnabled) playKotChime();
      pushToast({
        tone: 'info',
        title: `New KOT ${detail?.kotNumber ?? ''}`,
        description: detail?.stationName ? `Station: ${detail.stationName}` : undefined,
      });
    };
    window.addEventListener('sfs:kot-created', handler);
    return () => window.removeEventListener('sfs:kot-created', handler);
  }, [soundEnabled, pushToast]);

  const kotsQuery = useQuery({
    queryKey: ['kots', stationId, bucket, orderType],
    queryFn: () => {
      const qs = new URLSearchParams({ bucket });
      if (stationId !== 'ALL') qs.set('stationId', stationId);
      if (orderType !== 'ALL') qs.set('orderType', orderType);
      return apiRequest<{ stations: StationDto[]; tickets: KotTicketDto[] }>(
        `/api/v1/kitchen/kots?${qs.toString()}`
      );
    },
    refetchInterval: 30000,
  });

  const ticketStatusMutation = useMutation({
    mutationFn: ({
      kotId,
      status,
    }: {
      kotId: string;
      status: 'ACCEPTED' | 'PREPARING' | 'READY' | 'SERVED';
    }) =>
      apiRequest(`/api/v1/kitchen/kots/${kotId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['kots'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'KOT status update failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  const itemStatusMutation = useMutation({
    mutationFn: ({
      itemId,
      status,
    }: {
      itemId: string;
      status: 'PREPARING' | 'READY' | 'SERVED';
    }) =>
      apiRequest(`/api/v1/kitchen/kot-items/${itemId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['kots'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) =>
      pushToast({
        tone: 'error',
        title: 'Item update failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      }),
  });

  if (kotsQuery.isLoading) return <LoadingState message="Connecting Kitchen Display queues..." />;
  if (kotsQuery.error || !kotsQuery.data) {
    return (
      <ErrorState
        message={kotsQuery.error instanceof Error ? kotsQuery.error.message : 'Unable to load KDS'}
        onRetry={() => void kotsQuery.refetch()}
      />
    );
  }

  const { stations, tickets } = kotsQuery.data;

  return (
    <div className="space-y-5">
      {/* KDS Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-[#202A32]">
            <Flame className="h-6 w-6 text-[#501744]" />
            Kitchen Display System (KDS)
          </h1>
          <p className="mt-1 text-xs text-[#202A32]/70">
            Real-time station-routed KOT tickets with live prep timers and item-level readiness.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) playKotChime();
            }}
          >
            {soundEnabled ? (
              <Bell className="h-3.5 w-3.5 text-[#28563C]" />
            ) : (
              <BellOff className="h-3.5 w-3.5 text-[#202A32]/50" />
            )}
            {soundEnabled ? 'Sound Alerts On' : 'Alerts Muted'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void kotsQuery.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#202A32]/10 bg-white p-3 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setStationId('ALL')}
            className={`rounded-md px-3 py-1.5 font-medium ${
              stationId === 'ALL'
                ? 'bg-[#202A32] text-[#FFF9E8]'
                : 'bg-[#F2F3F1] text-[#202A32]/80'
            }`}
          >
            All Stations
          </button>
          {stations.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStationId(st.id)}
              className={`rounded-md px-3 py-1.5 font-medium ${
                stationId === st.id
                  ? 'bg-[#202A32] text-[#FFF9E8]'
                  : 'bg-[#F2F3F1] text-[#202A32]/80'
              }`}
            >
              {st.name}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md bg-[#F2F3F1] p-0.5 font-medium">
            {(
              [
                { k: 'active', label: 'Incoming & Prep' },
                { k: 'ready', label: 'Ready' },
                { k: 'served', label: 'Served / Past' },
                { k: 'all', label: 'All' },
              ] as const
            ).map((b) => (
              <button
                key={b.k}
                type="button"
                onClick={() => setBucket(b.k)}
                className={`rounded px-2.5 py-1 ${
                  bucket === b.k ? 'bg-[#501744] text-[#FFF9E8]' : 'text-[#202A32]/75'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>

          <select
            value={orderType}
            onChange={(e) => setOrderType(e.target.value as 'ALL' | 'DINE_IN' | 'TAKEAWAY')}
            className="h-8 rounded border border-[#202A32]/20 bg-white px-2 text-xs"
          >
            <option value="ALL">All Types</option>
            <option value="DINE_IN">Dine-In</option>
            <option value="TAKEAWAY">Takeaway</option>
          </select>
        </div>
      </div>

      {/* KOT Cards Grid */}
      {tickets.length === 0 ? (
        <EmptyState
          title="Kitchen queue is clear"
          description="New KOTs dispatched from POS or Table QR orders appear here automatically."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tickets.map((kot) => {
            const elapsedSec = Math.max(
              0,
              Math.floor((nowMs - new Date(kot.createdAt).getTime()) / 1000)
            );
            const isOverdue = elapsedSec >= 1080; // 18 mins
            const isWarn = elapsedSec >= 600 && !isOverdue;

            return (
              <Card
                key={kot.id}
                className={`flex flex-col border-2 ${
                  kot.priority === 'RUSH'
                    ? 'border-red-500'
                    : kot.status === 'READY'
                    ? 'border-[#28563C]'
                    : kot.status === 'CANCELLED'
                    ? 'border-red-300 opacity-75'
                    : 'border-[#202A32]/15'
                }`}
              >
                <CardHeader className="bg-[#202A32] text-[#FFF9E8] py-3 px-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold">{kot.kotNumber}</span>
                        {kot.priority === 'RUSH' && (
                          <Badge variant="danger" className="uppercase">
                            RUSH
                          </Badge>
                        )}
                        {kot.order.source === 'CUSTOMER_QR' || kot.order.source === 'QR' ? (
                          <Badge variant="ivory">Customer QR</Badge>
                        ) : (
                          <Badge variant="neutral">Staff POS</Badge>
                        )}
                        {kot.status === 'NEW' && (
                          <Badge variant="warning">Review</Badge>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-[#FFF9E8]/80">
                        {kot.order.table
                          ? `Table ${kot.order.table.tableNumber}`
                          : kot.order.orderType}{' '}
                        · {kot.order.orderNumber}
                      </p>
                    </div>

                    <div className="text-right">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-xs font-semibold ${
                          isOverdue
                            ? 'bg-red-600 text-white'
                            : isWarn
                            ? 'bg-amber-400 text-[#202A32]'
                            : 'bg-white/15 text-[#FFF9E8]'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {formatElapsed(elapsedSec)}
                      </span>
                      <p className="mt-1 text-[10px] text-[#D0EDE3]">{kot.station.name}</p>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="flex flex-1 flex-col justify-between p-4 text-xs">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-[11px] text-[#202A32]/65">
                      <span>Ordered: {formatTimeOnly(kot.createdAt)}</span>
                      <span>
                        By:{' '}
                        {kot.createdByEmployee?.fullName ??
                          (kot.order.guestLabel || 'Guest QR')}
                      </span>
                    </div>

                    {kot.order.notes && (
                      <div className="rounded bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 border border-amber-200">
                        Order Note: {kot.order.notes}
                      </div>
                    )}

                    {/* Individual KOT Line Items */}
                    <div className="divide-y divide-[#202A32]/10 rounded border border-[#202A32]/10">
                      {kot.items.map((item) => (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 ${
                            item.status === 'CANCELLED'
                              ? 'bg-red-50 line-through text-red-700'
                              : item.status === 'READY' || item.status === 'SERVED'
                              ? 'bg-[#28563C]/5'
                              : ''
                          }`}
                        >
                          <div>
                            <p className="font-semibold text-[#202A32]">
                              <span className="mr-1.5 inline-block rounded bg-[#501744] px-1.5 py-0.5 text-[11px] font-bold text-white">
                                {item.quantity}×
                              </span>
                              {item.itemNameSnapshot}
                            </p>
                            {item.notes && (
                              <p className="mt-0.5 text-[11px] text-[#501744]">{item.notes}</p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {item.status === 'CANCELLED' ? (
                              <Badge variant="danger">CANCELLED</Badge>
                            ) : item.status === 'SERVED' ? (
                              <Badge variant="neutral">SERVED</Badge>
                            ) : item.status === 'READY' ? (
                              <>
                                <Badge variant="forest">READY</Badge>
                                {canServe && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      itemStatusMutation.mutate({
                                        itemId: item.id,
                                        status: 'SERVED',
                                      })
                                    }
                                    className="rounded border border-[#202A32]/20 px-1.5 py-0.5 text-[10px] hover:bg-[#F2F3F1]"
                                  >
                                    Serve
                                  </button>
                                )}
                              </>
                            ) : (
                              <>
                                {canPrep && item.status !== 'PREPARING' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      itemStatusMutation.mutate({
                                        itemId: item.id,
                                        status: 'PREPARING',
                                      })
                                    }
                                    className="rounded border border-amber-400 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-900"
                                  >
                                    Prep
                                  </button>
                                )}
                                {canMarkReady && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      itemStatusMutation.mutate({
                                        itemId: item.id,
                                        status: 'READY',
                                      })
                                    }
                                    className="rounded border border-[#28563C] bg-[#28563C] px-2 py-1 text-[10px] font-medium text-white"
                                  >
                                    Ready
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Ticket-level Actions */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#202A32]/10 pt-3">
                    <Badge
                      variant={
                        kot.status === 'READY'
                          ? 'forest'
                          : kot.status === 'CANCELLED'
                          ? 'danger'
                          : 'plum'
                      }
                    >
                      {kot.status}
                    </Badge>

                    <div className="flex flex-wrap gap-1.5">
                      {canPrep && kot.status === 'NEW' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            ticketStatusMutation.mutate({ kotId: kot.id, status: 'ACCEPTED' })
                          }
                        >
                          Accept
                        </Button>
                      )}
                      {canPrep && (kot.status === 'NEW' || kot.status === 'ACCEPTED') && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            ticketStatusMutation.mutate({ kotId: kot.id, status: 'PREPARING' })
                          }
                        >
                          Start Prep
                        </Button>
                      )}
                      {canMarkReady &&
                        (kot.status === 'NEW' ||
                          kot.status === 'ACCEPTED' ||
                          kot.status === 'PREPARING' ||
                          kot.status === 'PARTIALLY_READY') && (
                          <Button
                            size="sm"
                            variant="forest"
                            onClick={() =>
                              ticketStatusMutation.mutate({ kotId: kot.id, status: 'READY' })
                            }
                          >
                            <Check className="h-3.5 w-3.5" />
                            Mark Ready
                          </Button>
                        )}
                      {canServe &&
                        (kot.status === 'READY' || kot.status === 'PARTIALLY_READY') && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() =>
                              ticketStatusMutation.mutate({ kotId: kot.id, status: 'SERVED' })
                            }
                          >
                            <Utensils className="h-3.5 w-3.5" />
                            Served
                          </Button>
                        )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

