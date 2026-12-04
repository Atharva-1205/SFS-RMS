import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  GitMerge,
  Grid2x2,
  History,
  Link2,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Scissors,
  ShoppingBag,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import type { PaymentMethodDto, TableStatusDto } from '@sfs-rms/shared';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { formatCurrency, formatDateTime, formatTimeOnly } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StatePanels';
import { useToast } from '@/components/ui/ToastProvider';

interface ActiveSessionSummary {
  id: string;
  sessionCode: string;
  status: string;
  source: string;
  guestLabel: string | null;
  guestCount: number;
  guestName: string | null;
  creatorName?: string | null;
  creatorEmail?: string | null;
  creatorPhone?: string | null;
  participantCount?: number;
  sharedCartCount?: number;
  sharedCartSubtotal?: number;
  openedAt: string;
  durationMinutes: number;
  openedByName: string;
  orderCount: number;
  pendingKotsCount: number;
  ordersTotal: number;
  unpaidAmount: number;
  latestInvoice: {
    id: string;
    invoiceNumber: string;
    grandTotal: number;
    paidAmount: number;
    status: string;
  } | null;
  isPrimaryTable: boolean;
  primaryTableId: string;
  linkedTables: { id: string; tableNumber: string; label: string }[];
}

interface FloorTableDto {
  id: string;
  floorId: string;
  tableNumber: string;
  label: string;
  capacity: number;
  status: TableStatusDto;
  qrToken: string | null;
  mergedIntoTableId: string | null;
  activeSession: ActiveSessionSummary | null;
}

interface FloorDto {
  id: string;
  name: string;
  sortOrder: number;
  tables: FloorTableDto[];
}

interface SessionDetailDto {
  id: string;
  sessionCode: string;
  tableId: string;
  status: string;
  source: string;
  guestLabel: string | null;
  guestCount: number;
  notes: string | null;
  openedAt: string;
  closedAt?: string | null;
  creatorName?: string | null;
  creatorEmail?: string | null;
  creatorPhone?: string | null;
  participantCount?: number;
  activeParticipantsCount?: number;
  table: { id: string; tableNumber: string; label: string; qrToken: string | null };
  guest: { id: string; fullName: string; phone: string | null; email?: string | null } | null;
  openedByEmployee: { fullName: string; employeeCode: string } | null;
  participants?: {
    id: string;
    displayName: string;
    isCreator: boolean;
    joinedAt: string;
    lastSeenAt: string;
    revokedAt: string | null;
  }[];
  sharedCartItems?: {
    id: string;
    menuItemId: string;
    itemName: string;
    variantName: string | null;
    addonNames: string[];
    unitPrice: number;
    quantity: number;
    subtotal: number;
    notes: string | null;
    addedByParticipantId: string;
    addedByName: string;
    addedAt: string;
  }[];
  sessionTables: {
    tableId: string;
    isPrimary: boolean;
    table: { id: string; tableNumber: string; label: string; status: TableStatusDto };
  }[];
  orders: {
    id: string;
    orderNumber: string;
    status: string;
    source: string;
    guestLabel: string | null;
    totalAmount: string | number;
    createdAt: string;
    items: {
      id: string;
      itemNameSnapshot: string;
      variantNameSnapshot: string | null;
      addedByNameSnapshot?: string | null;
      quantity: number;
      cancelledQuantity: number;
      status: string;
      lineTotal: string | number;
    }[];
  }[];
  invoices: {
    id: string;
    invoiceNumber: string;
    subtotal: string | number;
    discountAmount: string | number;
    cgstAmount: string | number;
    sgstAmount: string | number;
    roundOff: string | number;
    grandTotal: string | number;
    paidAmount: string | number;
    status: string;
  }[];
  summary: {
    subtotal: number;
    taxAmount: number;
    discountAmount: number;
    totalAmount: number;
    sharedCartCount?: number;
    sharedCartSubtotal?: number;
    sharedCartTax?: number;
    sharedCartTotal?: number;
  };
}

interface SessionListEntry {
  id: string;
  sessionCode: string;
  tableId: string;
  tableNumber: string;
  tableLabel: string;
  guestCount: number;
  status: string;
  source: string;
  creatorName: string | null;
  creatorEmail: string | null;
  creatorPhone: string | null;
  participantCount: number;
  activeParticipantsCount: number;
  sharedCartCount: number;
  sharedCartTotal: number;
  orderCount: number;
  ordersTotal: number;
  openedAt: string;
  closedAt: string | null;
}

function SessionMetadataAndSharedView({
  sessDetail,
  compact = false,
}: {
  sessDetail: SessionDetailDto;
  compact?: boolean;
}) {
  const creatorName = sessDetail.creatorName ?? sessDetail.guest?.fullName ?? null;
  const creatorEmail = sessDetail.creatorEmail ?? sessDetail.guest?.email ?? null;
  const creatorPhone = sessDetail.creatorPhone ?? sessDetail.guest?.phone ?? null;
  const sharedCart = sessDetail.sharedCartItems ?? [];
  const participants = sessDetail.participants ?? [];

  return (
    <div className="space-y-3">
      <div className="rounded-md bg-[#F2F3F1] p-3 text-[11px] text-[#202A32]/85 space-y-1.5">
        <div className="flex items-center justify-between">
          <div>
            <span className="font-mono font-bold text-[#501744] text-xs">
              {sessDetail.sessionCode}
            </span>
            <span className="ml-2 font-mono text-[10px] text-[#202A32]/55">
              ID: {sessDetail.id.slice(0, 8)}...
            </span>
          </div>
          <Badge variant={sessDetail.status === 'CLOSED' ? 'neutral' : 'plum'}>
            {sessDetail.status}
          </Badge>
        </div>

        <div className="grid grid-cols-2 gap-x-2 gap-y-1">
          <span>
            Table: <strong>{sessDetail.table.tableNumber}</strong> ({sessDetail.table.label})
          </span>
          <span>
            Guests Seated: <strong>{sessDetail.guestCount}</strong>
          </span>
          <span>Created: {formatDateTime(sessDetail.openedAt)}</span>
          <span>
            Source:{' '}
            {sessDetail.openedByEmployee?.fullName ??
              (sessDetail.source === 'CUSTOMER_QR' || sessDetail.source === 'QR'
                ? 'Customer QR'
                : 'Staff')}
          </span>
          {sessDetail.closedAt && (
            <span className="col-span-2 text-[#202A32]/65">
              Closed: {formatDateTime(sessDetail.closedAt)}
            </span>
          )}
        </div>

        {(creatorName || creatorEmail || creatorPhone) && (
          <div className="rounded border border-[#202A32]/10 bg-white/80 p-2">
            <p className="font-semibold text-[#28563C]">Session Creator Details</p>
            <p className="mt-0.5">
              <strong>{creatorName || 'Guest'}</strong>
              {creatorPhone ? ` · ${creatorPhone}` : ''}
              {creatorEmail ? ` · ${creatorEmail}` : ''}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <span className="font-medium text-[#202A32]">
            Joined Participants ({sessDetail.participantCount ?? participants.length})
          </span>
          {participants.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {participants.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-medium border border-[#202A32]/10"
                >
                  {p.displayName}
                  {p.isCreator ? ' (Host)' : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Live Shared Cart Contents */}
      <div className="rounded-md border border-[#501744]/20 bg-[#FFF9E8]/60 p-2.5">
        <div className="flex items-center justify-between text-xs font-semibold text-[#501744]">
          <span>
            Live Shared Cart ({sessDetail.summary.sharedCartCount ?? sharedCart.length} item
            {(sessDetail.summary.sharedCartCount ?? 0) === 1 ? '' : 's'})
          </span>
          <span>
            {formatCurrency(sessDetail.summary.sharedCartTotal ?? sessDetail.summary.sharedCartSubtotal ?? 0)}
          </span>
        </div>
        {sharedCart.length === 0 ? (
          <p className="mt-1 text-[11px] text-[#202A32]/60">
            Shared cart is currently empty (all items submitted or awaiting selection).
          </p>
        ) : (
          <ul
            className={`mt-2 divide-y divide-[#501744]/10 rounded border border-[#501744]/10 bg-white px-2.5 ${
              compact ? 'max-h-36 overflow-y-auto' : 'max-h-52 overflow-y-auto'
            }`}
          >
            {sharedCart.map((ci) => (
              <li key={ci.id} className="flex items-start justify-between gap-2 py-1.5 text-[11px]">
                <div>
                  <p className="font-semibold text-[#202A32]">
                    {ci.quantity}× {ci.itemName}
                    {ci.variantName ? ` (${ci.variantName})` : ''}
                  </p>
                  {ci.addonNames.length > 0 && (
                    <p className="text-[10px] text-[#28563C]">+ {ci.addonNames.join(', ')}</p>
                  )}
                  <p className="text-[10px] text-[#202A32]/60">
                    Added by <strong>{ci.addedByName}</strong>
                    {ci.notes ? ` · "${ci.notes}"` : ''}
                  </p>
                </div>
                <span className="font-semibold text-[#202A32]">{formatCurrency(ci.subtotal)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const STATUS_STYLE: Record<
  TableStatusDto,
  { label: string; cardClass: string; badgeVariant: 'forest' | 'plum' | 'warning' | 'danger' | 'neutral' | 'ivory' }
> = {
  AVAILABLE: {
    label: 'Available',
    cardClass: 'border-[#28563C]/30 bg-white hover:border-[#28563C]',
    badgeVariant: 'forest',
  },
  OCCUPIED: {
    label: 'Occupied',
    cardClass: 'border-[#501744]/40 bg-[#FFF9E8]/70 hover:border-[#501744]',
    badgeVariant: 'plum',
  },
  RESERVED: {
    label: 'Reserved',
    cardClass: 'border-amber-400 bg-amber-50/70 hover:border-amber-500',
    badgeVariant: 'warning',
  },
  BILL_REQUESTED: {
    label: 'Billing',
    cardClass: 'border-indigo-400 bg-indigo-50/70 hover:border-indigo-600',
    badgeVariant: 'plum',
  },
  CLEANING: {
    label: 'Cleaning',
    cardClass: 'border-sky-400 bg-sky-50/70 hover:border-sky-600',
    badgeVariant: 'neutral',
  },
  OUT_OF_SERVICE: {
    label: 'Disabled',
    cardClass: 'border-red-300 bg-red-50/60 opacity-75',
    badgeVariant: 'danger',
  },
};

export function TablesPage() {
  const { hasPermission, serverUrl } = useRmsStore();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const canManageTables = hasPermission('tables:manage');
  const canOpenSession = hasPermission('sessions:open');
  const canModifySession = hasPermission('sessions:modify');
  const canCloseSession = hasPermission('sessions:close');
  const canBill = hasPermission('billing:generate_bill');
  const canPay = hasPermission('billing:accept_payment');
  const canPos = hasPermission('pos:access') || hasPermission('orders:create');

  const [selectedFloorId, setSelectedFloorId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [selectedTable, setSelectedTable] = useState<FloorTableDto | null>(null);

  // Open session modal state
  const [openGuestCount, setOpenGuestCount] = useState(2);
  const [openGuestName, setOpenGuestName] = useState('');
  const [openGuestPhone, setOpenGuestPhone] = useState('');
  const [openNotes, setOpenNotes] = useState('');

  // Add Floor / Add Table modals
  const [floorOpen, setFloorOpen] = useState(false);
  const [newFloorName, setNewFloorName] = useState('');
  const [tableOpen, setTableOpen] = useState(false);
  const [newTableForm, setNewTableForm] = useState({
    floorId: '',
    tableNumber: '',
    label: '',
    capacity: 4,
  });

  // Transfer & Merge modals
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeIds, setMergeIds] = useState<string[]>([]);

  // Payment modal state
  const [payOpen, setPayOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<PaymentMethodDto>('UPI');
  const [payAmount, setPayAmount] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payKey, setPayKey] = useState(() => `pay-${crypto.randomUUID()}`);

  // Generic Restaurant-Wide QR Modal state (opens /order with no table number)
  const [genericQrOpen, setGenericQrOpen] = useState(false);
  const [genericQrDataUrl, setGenericQrDataUrl] = useState('');

  // All Dining Sessions Directory & Historical Inspector state
  const [sessionsModalOpen, setSessionsModalOpen] = useState(false);
  const [sessionsFilter, setSessionsFilter] = useState<'ACTIVE' | 'CLOSED' | 'ALL'>('ALL');
  const [inspectedSessionId, setInspectedSessionId] = useState<string | null>(null);

  // QR Modal state
  const [qrModalTable, setQrModalTable] = useState<FloorTableDto | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [publicWebsiteOrigin, setPublicWebsiteOrigin] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('sfs_public_website_url');
      if (saved) return saved;
    } catch {
      // ignore storage failure
    }
    if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
      return `${window.location.protocol}//${window.location.hostname}:5174`;
    }
    return 'http://127.0.0.1:5174';
  });

  const genericLobbyQrUrl = useMemo(() => {
    const base = (publicWebsiteOrigin || 'http://127.0.0.1:5174').trim().replace(/\/$/, '');
    return `${base}/order`;
  }, [publicWebsiteOrigin]);

  useEffect(() => {
    if (!genericQrOpen) return undefined;
    let active = true;
    void QRCode.toDataURL(genericLobbyQrUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#202A32', light: '#FFFFFF' },
    }).then((url) => {
      if (active) setGenericQrDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [genericLobbyQrUrl, genericQrOpen]);

  const qrCustomerUrl = useMemo(() => {
    if (!qrModalTable?.qrToken) return '';
    const base = (publicWebsiteOrigin || 'http://127.0.0.1:5174').trim().replace(/\/$/, '');
    return `${base}/order/${qrModalTable.qrToken}`;
  }, [qrModalTable, publicWebsiteOrigin]);

  useEffect(() => {
    if (!qrCustomerUrl) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    void QRCode.toDataURL(qrCustomerUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#202A32', light: '#FFFFFF' },
    }).then((url) => {
      if (active) setQrDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [qrCustomerUrl]);

  const tablesQuery = useQuery({
    queryKey: ['tables'],
    queryFn: () => apiRequest<{ floors: FloorDto[] }>('/api/v1/tables'),
  });

  const liveSelectedTable = useMemo(() => {
    if (!selectedTable || !tablesQuery.data) return selectedTable;
    for (const f of tablesQuery.data.floors) {
      const found = f.tables.find((t) => t.id === selectedTable.id);
      if (found) return found;
    }
    return selectedTable;
  }, [selectedTable, tablesQuery.data]);

  const activeSessionId = liveSelectedTable?.activeSession?.id ?? null;

  const sessionQuery = useQuery({
    queryKey: ['session', activeSessionId],
    queryFn: () =>
      apiRequest<{ session: SessionDetailDto }>(`/api/v1/sessions/${activeSessionId}`),
    enabled: Boolean(activeSessionId),
  });

  const allSessionsQuery = useQuery({
    queryKey: ['sessions', sessionsFilter],
    queryFn: () =>
      apiRequest<{ sessions: SessionListEntry[] }>(
        `/api/v1/sessions?status=${sessionsFilter}&limit=50`
      ),
    enabled: sessionsModalOpen,
  });

  const inspectedSessionQuery = useQuery({
    queryKey: ['session', inspectedSessionId],
    queryFn: () =>
      apiRequest<{ session: SessionDetailDto }>(`/api/v1/sessions/${inspectedSessionId}`),
    enabled: Boolean(inspectedSessionId),
  });

  const availableTables = useMemo(() => {
    const out: FloorTableDto[] = [];
    for (const f of tablesQuery.data?.floors ?? []) {
      for (const t of f.tables) {
        if ((t.status === 'AVAILABLE' || t.status === 'RESERVED') && !t.activeSession) {
          out.push(t);
        }
      }
    }
    return out;
  }, [tablesQuery.data]);

  const openSessionMutation = useMutation({
    mutationFn: (goToPos: boolean) =>
      apiRequest<{ session: { id: string } }>('/api/v1/sessions', {
        method: 'POST',
        body: JSON.stringify({
          tableId: liveSelectedTable!.id,
          guestCount: openGuestCount,
          guestName: openGuestName || undefined,
          guestPhone: openGuestPhone || undefined,
          notes: openNotes || undefined,
        }),
      }).then((res) => ({ ...res, goToPos })),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['tables'] });
      pushToast({ tone: 'success', title: `Session started on ${liveSelectedTable?.tableNumber}` });
      if (res.goToPos && liveSelectedTable) {
        navigate(`/pos?tableId=${liveSelectedTable.id}&sessionId=${res.session.id}`);
      }
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Cannot start dining session',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ tableId, status }: { tableId: string; status: TableStatusDto }) =>
      apiRequest(`/api/v1/tables/${tableId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tables'] });
      pushToast({ tone: 'success', title: 'Table status updated' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Status transition rejected',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const updateGuestsMutation = useMutation({
    mutationFn: (guestCount: number) =>
      apiRequest(`/api/v1/sessions/${activeSessionId}/guests`, {
        method: 'PATCH',
        body: JSON.stringify({ guestCount }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['session', activeSessionId] });
      void qc.invalidateQueries({ queryKey: ['tables'] });
      pushToast({ tone: 'success', title: 'Guest count updated' });
    },
  });

  const transferMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/sessions/${activeSessionId}/transfer`, {
        method: 'POST',
        body: JSON.stringify({ targetTableId: transferTargetId }),
      }),
    onSuccess: () => {
      setTransferOpen(false);
      setSelectedTable(null);
      void qc.invalidateQueries({ queryKey: ['tables'] });
      pushToast({ tone: 'success', title: 'Session transferred cleanly' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Transfer failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const mergeMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/sessions/${activeSessionId}/merge`, {
        method: 'POST',
        body: JSON.stringify({ secondaryTableIds: mergeIds }),
      }),
    onSuccess: () => {
      setMergeOpen(false);
      setMergeIds([]);
      void qc.invalidateQueries({ queryKey: ['tables'] });
      void qc.invalidateQueries({ queryKey: ['session', activeSessionId] });
      pushToast({ tone: 'success', title: 'Tables merged into dining session' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Merge failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const splitMutation = useMutation({
    mutationFn: (tableId: string) =>
      apiRequest(`/api/v1/sessions/${activeSessionId}/split-table`, {
        method: 'POST',
        body: JSON.stringify({ tableId }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tables'] });
      void qc.invalidateQueries({ queryKey: ['session', activeSessionId] });
      pushToast({ tone: 'success', title: 'Merged table released to Available' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Split failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const billMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ invoice: { id: string; grandTotal: number; paidAmount: number; invoiceNumber: string } }>(
        `/api/v1/sessions/${activeSessionId}/bill`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['tables'] });
      void qc.invalidateQueries({ queryKey: ['session', activeSessionId] });
      pushToast({
        tone: 'success',
        title: `Consolidated Bill ${res.invoice.invoiceNumber} generated`,
        description: `Payable: ${formatCurrency(res.invoice.grandTotal)}`,
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Cannot generate bill',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const paymentMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      apiRequest(`/api/v1/invoices/${invoiceId}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: payKey,
          method: payMethod,
          amount: Number(payAmount),
          referenceNo: payRef || undefined,
        }),
      }),
    onSuccess: () => {
      setPayOpen(false);
      setPayKey(`pay-${crypto.randomUUID()}`);
      void qc.invalidateQueries({ queryKey: ['tables'] });
      void qc.invalidateQueries({ queryKey: ['session', activeSessionId] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      pushToast({ tone: 'success', title: 'Payment recorded successfully' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Payment failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const closeSessionMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/sessions/${activeSessionId}/close`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tables'] });
      void qc.invalidateQueries({ queryKey: ['session', activeSessionId] });
      void qc.invalidateQueries({ queryKey: ['operations-summary'] });
      pushToast({
        tone: 'success',
        title: 'Dining session closed',
        description: 'Table status updated (Cleaning / Available).',
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Cannot close session',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const createFloorMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/floors', {
        method: 'POST',
        body: JSON.stringify({
          name: newFloorName,
          sortOrder: (tablesQuery.data?.floors.length ?? 0) + 1,
        }),
      }),
    onSuccess: () => {
      setFloorOpen(false);
      setNewFloorName('');
      void qc.invalidateQueries({ queryKey: ['tables'] });
      pushToast({ tone: 'success', title: 'Floor section created' });
    },
  });

  const createTableMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/tables', {
        method: 'POST',
        body: JSON.stringify(newTableForm),
      }),
    onSuccess: () => {
      setTableOpen(false);
      setNewTableForm({ floorId: '', tableNumber: '', label: '', capacity: 4 });
      void qc.invalidateQueries({ queryKey: ['tables'] });
      pushToast({ tone: 'success', title: 'Dining table created' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Failed to create table',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  if (tablesQuery.isLoading) return <LoadingState message="Loading live restaurant floor plan..." />;
  if (tablesQuery.error || !tablesQuery.data) {
    return (
      <ErrorState
        message={tablesQuery.error instanceof Error ? tablesQuery.error.message : 'Failed to load floor plan'}
        onRetry={() => void tablesQuery.refetch()}
      />
    );
  }

  const floors = tablesQuery.data.floors;
  const visibleFloors = floors
    .filter((f) => selectedFloorId === 'ALL' || f.id === selectedFloorId)
    .map((f) => ({
      ...f,
      tables: f.tables.filter((t) => statusFilter === 'ALL' || t.status === statusFilter),
    }))
    .filter((f) => f.tables.length > 0 || selectedFloorId === f.id);

  const sessDetail = sessionQuery.data?.session;
  const openInvoice = sessDetail?.invoices.find((i) => i.status !== 'VOID');

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#202A32]">Floor Plan & Dining Sessions</h1>
          <p className="mt-1 text-xs text-[#202A32]/70">
            Live table availability, multi-order dining sessions, merging/transferring, and settlement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" onClick={() => setGenericQrOpen(true)}>
            <QrCode className="h-3.5 w-3.5" />
            Table Ordering QR
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSessionsModalOpen(true)}>
            <History className="h-3.5 w-3.5" />
            All Sessions
          </Button>
          <Button variant="outline" size="sm" onClick={() => void tablesQuery.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          {canManageTables && (
            <>
              <Button variant="outline" size="sm" onClick={() => setFloorOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add Floor
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setNewTableForm((prev) => ({
                    ...prev,
                    floorId: prev.floorId || floors[0]?.id || '',
                  }));
                  setTableOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Table
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#202A32]/10 bg-white p-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedFloorId('ALL')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${
              selectedFloorId === 'ALL'
                ? 'bg-[#202A32] text-[#FFF9E8]'
                : 'bg-[#F2F3F1] text-[#202A32]/80 hover:bg-[#202A32]/10'
            }`}
          >
            All Floors
          </button>
          {floors.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSelectedFloorId(f.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                selectedFloorId === f.id
                  ? 'bg-[#202A32] text-[#FFF9E8]'
                  : 'bg-[#F2F3F1] text-[#202A32]/80 hover:bg-[#202A32]/10'
              }`}
            >
              {f.name}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {(['ALL', 'AVAILABLE', 'OCCUPIED', 'RESERVED', 'BILL_REQUESTED', 'CLEANING', 'OUT_OF_SERVICE'] as const).map(
            (st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-full border px-2.5 py-1 font-medium ${
                  statusFilter === st
                    ? 'border-[#501744] bg-[#501744] text-[#FFF9E8]'
                    : 'border-[#202A32]/15 bg-white text-[#202A32]/75'
                }`}
              >
                {st === 'ALL' ? 'All States' : STATUS_STYLE[st].label}
              </button>
            )
          )}
        </div>
      </div>

      {/* Main Floor Grid + Side Inspector */}
      <div className="grid gap-6 xl:grid-cols-12">
        <div className={liveSelectedTable ? 'space-y-6 xl:col-span-7' : 'space-y-6 xl:col-span-12'}>
          {visibleFloors.length === 0 ? (
            <EmptyState
              title="No tables match this filter"
              description="Try clearing the status filter or add tables to this floor."
            />
          ) : (
            visibleFloors.map((floor) => (
              <div key={floor.id} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-[#28563C]">
                    <Grid2x2 className="h-4 w-4" />
                    {floor.name}
                  </h2>
                  <span className="text-xs text-[#202A32]/60">
                    {floor.tables.filter((t) => t.status === 'AVAILABLE').length} / {floor.tables.length}{' '}
                    available
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                  {floor.tables.map((t) => {
                    const style = STATUS_STYLE[t.status];
                    const isSelected = liveSelectedTable?.id === t.id;
                    const sess = t.activeSession;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setSelectedTable(t);
                          setOpenGuestCount(Math.min(t.capacity, 2));
                        }}
                        className={`flex flex-col justify-between rounded-lg border-2 p-3.5 text-left transition-all ${style.cardClass} ${
                          isSelected ? 'ring-2 ring-[#501744] ring-offset-2' : ''
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="text-base font-bold text-[#202A32]">
                                {t.tableNumber}
                              </span>
                              <p className="text-[11px] text-[#202A32]/65">{t.label}</p>
                            </div>
                            <Badge variant={style.badgeVariant}>{style.label}</Badge>
                          </div>

                          {sess ? (
                            <div className="mt-3 space-y-1 border-t border-[#202A32]/10 pt-2 text-[11px]">
                              <div className="flex items-center justify-between font-medium text-[#501744]">
                                <span className="font-mono">{sess.sessionCode}</span>
                                <span className="inline-flex items-center gap-1">
                                  <Users className="h-3 w-3" />
                                  {sess.guestCount}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[#202A32]/80">
                                <span>
                                  {sess.orderCount} order(s)
                                  {(sess.participantCount ?? 0) > 0
                                    ? ` · ${sess.participantCount} joined`
                                    : ''}
                                </span>
                                <span className="font-semibold">
                                  {formatCurrency(sess.ordersTotal)}
                                </span>
                              </div>
                              {(sess.sharedCartCount ?? 0) > 0 && (
                                <div className="flex items-center justify-between rounded bg-[#501744]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#501744]">
                                  <span>Shared Cart: {sess.sharedCartCount} item(s)</span>
                                  <span>{formatCurrency(sess.sharedCartSubtotal ?? 0)}</span>
                                </div>
                              )}
                              <div className="flex items-center justify-between text-[#202A32]/60">
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {sess.durationMinutes}m
                                </span>
                                {sess.linkedTables.length > 1 && (
                                  <span className="inline-flex items-center gap-0.5 text-[#28563C] font-medium">
                                    <Link2 className="h-3 w-3" />
                                    {sess.linkedTables.map((l) => l.tableNumber).join('+')}
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="mt-4 flex items-center justify-between text-[11px] text-[#202A32]/60">
                              <span className="inline-flex items-center gap-1">
                                <Users className="h-3 w-3" />
                                {t.capacity} seats
                              </span>
                              <span>{t.qrToken ? 'QR Ready' : ''}</span>
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Selected Table & Dining Session Operations Panel */}
        {liveSelectedTable && (
          <div className="xl:col-span-5">
            <Card className="sticky top-4 border-[#501744]/20">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      {liveSelectedTable.label} ({liveSelectedTable.tableNumber})
                      <Badge variant={STATUS_STYLE[liveSelectedTable.status].badgeVariant}>
                        {STATUS_STYLE[liveSelectedTable.status].label}
                      </Badge>
                    </CardTitle>
                    <p className="mt-0.5 text-xs text-[#202A32]/65">
                      Seating Capacity: {liveSelectedTable.capacity} guests
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {liveSelectedTable.qrToken && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setQrModalTable(liveSelectedTable)}
                        title="View QR Ordering Code"
                      >
                        <QrCode className="h-3.5 w-3.5" />
                        QR
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedTable(null)}
                      className="rounded p-1 text-[#202A32]/50 hover:text-[#202A32]"
                      aria-label="Close inspector"
                    >
                      <XCircle className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4 text-xs">
                {/* CASE 1: AVAILABLE or RESERVED -> Start Session */}
                {!liveSelectedTable.activeSession &&
                  (liveSelectedTable.status === 'AVAILABLE' ||
                    liveSelectedTable.status === 'RESERVED') && (
                    <div className="space-y-3">
                      <p className="font-semibold text-[#202A32]">Start Dining Session</p>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block font-medium">Guest Count</label>
                          <input
                            type="number"
                            min={1}
                            max={60}
                            value={openGuestCount}
                            onChange={(e) => setOpenGuestCount(Math.max(1, Number(e.target.value)))}
                            className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-medium">Guest Name (Optional)</label>
                          <input
                            value={openGuestName}
                            onChange={(e) => setOpenGuestName(e.target.value)}
                            placeholder="Walk-in / Reservation"
                            className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block font-medium">Phone (Optional)</label>
                          <input
                            value={openGuestPhone}
                            onChange={(e) => setOpenGuestPhone(e.target.value)}
                            className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-medium">Notes</label>
                          <input
                            value={openNotes}
                            onChange={(e) => setOpenNotes(e.target.value)}
                            placeholder="Birthday / Corner"
                            className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                          />
                        </div>
                      </div>

                      {canOpenSession && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            variant="forest"
                            size="sm"
                            disabled={openSessionMutation.isPending}
                            onClick={() => openSessionMutation.mutate(true)}
                          >
                            <ShoppingBag className="h-3.5 w-3.5" />
                            Start Session & Open POS
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={openSessionMutation.isPending}
                            onClick={() => openSessionMutation.mutate(false)}
                          >
                            Open Session Only
                          </Button>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2 border-t border-[#202A32]/10 pt-3">
                        {liveSelectedTable.status === 'AVAILABLE' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              statusMutation.mutate({
                                tableId: liveSelectedTable.id,
                                status: 'RESERVED',
                              })
                            }
                          >
                            Mark Reserved
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              statusMutation.mutate({
                                tableId: liveSelectedTable.id,
                                status: 'AVAILABLE',
                              })
                            }
                          >
                            Release Reservation
                          </Button>
                        )}
                        {canManageTables && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              statusMutation.mutate({
                                tableId: liveSelectedTable.id,
                                status: 'OUT_OF_SERVICE',
                              })
                            }
                          >
                            Disable Table
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                {/* CASE 2: CLEANING */}
                {!liveSelectedTable.activeSession && liveSelectedTable.status === 'CLEANING' && (
                  <div className="space-y-3 rounded-md border border-sky-200 bg-sky-50 p-4">
                    <p className="font-semibold text-sky-900">Table Clearing & Sanitizing</p>
                    <p className="text-sky-800">
                      Previous dining session is closed. Mark table cleaned once ready to seat the next party.
                    </p>
                    <Button
                      variant="forest"
                      size="sm"
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate({
                          tableId: liveSelectedTable.id,
                          status: 'AVAILABLE',
                        })
                      }
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Mark Cleaned & Available
                    </Button>
                  </div>
                )}

                {/* CASE 3: OUT OF SERVICE */}
                {!liveSelectedTable.activeSession &&
                  liveSelectedTable.status === 'OUT_OF_SERVICE' && (
                    <div className="space-y-3 rounded-md border border-red-200 bg-red-50 p-4">
                      <p className="font-semibold text-red-900">Table Disabled</p>
                      {canManageTables && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            statusMutation.mutate({
                              tableId: liveSelectedTable.id,
                              status: 'AVAILABLE',
                            })
                          }
                        >
                          Enable Table (Available)
                        </Button>
                      )}
                    </div>
                  )}

                {/* CASE 4: ACTIVE SESSION */}
                {liveSelectedTable.activeSession && sessDetail && (
                  <div className="space-y-4">
                    <SessionMetadataAndSharedView sessDetail={sessDetail} compact />

                    <div className="rounded-md bg-[#F2F3F1] px-3 py-2 text-xs">
                      {/* Guest count control */}
                      <div className="flex items-center justify-between">
                        <span className="font-medium">Seated Guests:</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={sessDetail.guestCount <= 1 || updateGuestsMutation.isPending}
                            onClick={() => updateGuestsMutation.mutate(sessDetail.guestCount - 1)}
                            className="h-6 w-6 rounded border bg-white font-bold"
                          >
                            -
                          </button>
                          <span className="w-6 text-center font-semibold">
                            {sessDetail.guestCount}
                          </span>
                          <button
                            type="button"
                            disabled={updateGuestsMutation.isPending}
                            onClick={() => updateGuestsMutation.mutate(sessDetail.guestCount + 1)}
                            className="h-6 w-6 rounded border bg-white font-bold"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Linked / Merged Tables */}
                    {sessDetail.sessionTables.length > 1 && (
                      <div className="rounded-md border border-[#28563C]/20 p-2.5">
                        <p className="mb-1.5 text-[11px] font-semibold text-[#28563C]">
                          Merged Tables in Session
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {sessDetail.sessionTables.map((st) => (
                            <div
                              key={st.tableId}
                              className="inline-flex items-center gap-1 rounded border bg-white px-2 py-0.5 text-[11px]"
                            >
                              <span className="font-semibold">{st.table.tableNumber}</span>
                              {st.isPrimary ? (
                                <span className="text-[#501744]">(Primary)</span>
                              ) : (
                                canModifySession && (
                                  <button
                                    type="button"
                                    onClick={() => splitMutation.mutate(st.tableId)}
                                    className="ml-1 text-red-700 hover:underline"
                                    title="Split table back to Available"
                                  >
                                    <Scissors className="h-3 w-3" />
                                  </button>
                                )
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Orders List inside Session */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">
                          Session Orders ({sessDetail.orders.length})
                        </span>
                        <span className="font-semibold text-[#501744]">
                          {formatCurrency(sessDetail.summary.totalAmount)}
                        </span>
                      </div>
                      {sessDetail.orders.length === 0 ? (
                        <p className="rounded border border-dashed p-3 text-center text-[#202A32]/60">
                          No orders placed yet. Open POS or scan Table QR to order.
                        </p>
                      ) : (
                        <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                          {sessDetail.orders.map((ord) => (
                            <div
                              key={ord.id}
                              className="rounded border border-[#202A32]/10 bg-white p-2.5"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-mono font-semibold text-[#202A32]">
                                  {ord.orderNumber}
                                  {ord.source === 'CUSTOMER_QR' || ord.source === 'QR' ? (
                                    <Badge variant="ivory" className="ml-1.5">
                                      Customer QR{ord.guestLabel ? ` · ${ord.guestLabel}` : ''}
                                    </Badge>
                                  ) : (
                                    <Badge variant="neutral" className="ml-1.5">
                                      Staff POS
                                    </Badge>
                                  )}
                                </span>
                                <Badge variant="neutral">{ord.status}</Badge>
                              </div>
                              <ul className="mt-1 space-y-0.5 text-[11px] text-[#202A32]/75">
                                {ord.items.map((it) => (
                                  <li key={it.id} className="flex justify-between">
                                    <span>
                                      {it.quantity - it.cancelledQuantity}× {it.itemNameSnapshot}
                                      {it.variantNameSnapshot ? ` (${it.variantNameSnapshot})` : ''}
                                      {it.addedByNameSnapshot ? ` · by ${it.addedByNameSnapshot}` : ''}
                                      {it.status === 'CANCELLED' ? ' [CANCELLED]' : ''}
                                    </span>
                                    <span>{formatCurrency(it.lineTotal)}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Consolidated Invoice Summary */}
                    {openInvoice && (
                      <div className="rounded-md border border-[#501744]/25 bg-[#FFF9E8] p-3">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-[#501744]">
                            {openInvoice.invoiceNumber}
                          </span>
                          <Badge
                            variant={openInvoice.status === 'PAID' ? 'forest' : 'warning'}
                          >
                            {openInvoice.status}
                          </Badge>
                        </div>
                        <div className="mt-2 space-y-1 text-[11px]">
                          <div className="flex justify-between">
                            <span>Subtotal</span>
                            <span>{formatCurrency(openInvoice.subtotal)}</span>
                          </div>
                          {Number(openInvoice.discountAmount) > 0 && (
                            <div className="flex justify-between text-[#28563C]">
                              <span>Discount</span>
                              <span>-{formatCurrency(openInvoice.discountAmount)}</span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span>CGST + SGST</span>
                            <span>
                              {formatCurrency(
                                Number(openInvoice.cgstAmount) + Number(openInvoice.sgstAmount)
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between border-t border-[#501744]/15 pt-1 text-xs font-bold text-[#202A32]">
                            <span>Grand Total</span>
                            <span>{formatCurrency(openInvoice.grandTotal)}</span>
                          </div>
                          <div className="flex justify-between text-[#28563C]">
                            <span>Paid</span>
                            <span>{formatCurrency(openInvoice.paidAmount)}</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Action Controls */}
                    <div className="flex flex-wrap gap-2 border-t border-[#202A32]/10 pt-3">
                      {canPos &&
                        (sessDetail.status === 'OPEN' ||
                          sessDetail.status === 'ORDERING' ||
                          sessDetail.status === 'REOPENED') && (
                          <Button
                            size="sm"
                            variant="forest"
                            onClick={() =>
                              navigate(
                                `/pos?tableId=${sessDetail.tableId}&sessionId=${sessDetail.id}`
                              )
                            }
                          >
                            <ShoppingBag className="h-3.5 w-3.5" />
                            Add Order in POS
                          </Button>
                        )}

                      {canModifySession &&
                        (sessDetail.status === 'OPEN' ||
                          sessDetail.status === 'ORDERING' ||
                          sessDetail.status === 'REOPENED') && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setTransferTargetId(availableTables[0]?.id ?? '');
                                setTransferOpen(true);
                              }}
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5" />
                              Transfer
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setMergeIds([]);
                                setMergeOpen(true);
                              }}
                            >
                              <GitMerge className="h-3.5 w-3.5" />
                              Merge
                            </Button>
                          </>
                        )}

                      {canBill &&
                        sessDetail.orders.length > 0 &&
                        sessDetail.status !== 'PAID' &&
                        sessDetail.status !== 'CLOSED' && (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={billMutation.isPending}
                            onClick={() => billMutation.mutate()}
                          >
                            <Receipt className="h-3.5 w-3.5" />
                            {openInvoice ? 'Refresh Consolidated Bill' : 'Generate Consolidated Bill'}
                          </Button>
                        )}

                      {canPay &&
                        openInvoice &&
                        openInvoice.status !== 'PAID' && (
                          <Button
                            size="sm"
                            variant="forest"
                            onClick={() => {
                              const rem = Math.max(
                                0,
                                Number(openInvoice.grandTotal) - Number(openInvoice.paidAmount)
                              );
                              setPayAmount(rem.toFixed(2));
                              setPayKey(`pay-${crypto.randomUUID()}`);
                              setPayOpen(true);
                            }}
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                            Settle Bill
                          </Button>
                        )}

                      {canCloseSession &&
                        (sessDetail.orders.length === 0 ||
                          (openInvoice && openInvoice.status === 'PAID')) && (
                          <Button
                            size="sm"
                            variant="charcoal"
                            disabled={closeSessionMutation.isPending}
                            onClick={() => closeSessionMutation.mutate()}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Close Session
                          </Button>
                        )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      {/* ADD FLOOR MODAL */}
      <Dialog open={floorOpen} onOpenChange={setFloorOpen}>
        <DialogContent title="Create Floor / Section">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createFloorMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="mb-1 block font-medium">Floor / Zone Name</label>
              <input
                required
                value={newFloorName}
                onChange={(e) => setNewFloorName(e.target.value)}
                placeholder="e.g. Private Dining Room"
                className="h-9 w-full rounded-md border border-[#202A32]/20 px-3"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setFloorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createFloorMutation.isPending}>
                Create Floor
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* ADD TABLE MODAL */}
      <Dialog open={tableOpen} onOpenChange={setTableOpen}>
        <DialogContent title="Add Dining Table">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createTableMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="mb-1 block font-medium">Floor</label>
              <select
                required
                value={newTableForm.floorId}
                onChange={(e) => setNewTableForm((f) => ({ ...f, floorId: e.target.value }))}
                className="h-9 w-full rounded-md border border-[#202A32]/20 bg-white px-2.5"
              >
                {floors.map((fl) => (
                  <option key={fl.id} value={fl.id}>
                    {fl.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Table Number</label>
                <input
                  required
                  value={newTableForm.tableNumber}
                  onChange={(e) => setNewTableForm((f) => ({ ...f, tableNumber: e.target.value }))}
                  placeholder="T11"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Seating Capacity</label>
                <input
                  type="number"
                  min={1}
                  max={40}
                  required
                  value={newTableForm.capacity}
                  onChange={(e) =>
                    setNewTableForm((f) => ({ ...f, capacity: Number(e.target.value) }))
                  }
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium">Display Label</label>
              <input
                required
                value={newTableForm.label}
                onChange={(e) => setNewTableForm((f) => ({ ...f, label: e.target.value }))}
                placeholder="Table 11"
                className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setTableOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createTableMutation.isPending}>
                Create Table
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* TRANSFER SESSION MODAL */}
      <Dialog open={transferOpen} onOpenChange={setTransferOpen}>
        <DialogContent
          title="Transfer Dining Session"
          description="Moves all active orders and KOT associations to an open destination table."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              transferMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="mb-1 block font-medium">Target Available Table</label>
              <select
                required
                value={transferTargetId}
                onChange={(e) => setTransferTargetId(e.target.value)}
                className="h-9 w-full rounded-md border border-[#202A32]/20 bg-white px-2.5"
              >
                {availableTables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.tableNumber} · {t.label} ({t.capacity} seats)
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setTransferOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!transferTargetId || transferMutation.isPending}
              >
                Confirm Transfer
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* MERGE TABLES MODAL */}
      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent
          title="Merge Tables Into Session"
          description="Select available tables to join into this dining session."
        >
          <div className="space-y-3 text-xs">
            {availableTables.length === 0 ? (
              <p className="text-[#202A32]/70">No available tables left to merge.</p>
            ) : (
              <div className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto">
                {availableTables.map((t) => {
                  const checked = mergeIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className="flex cursor-pointer items-center gap-2 rounded border p-2 hover:bg-[#F2F3F1]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setMergeIds((prev) =>
                            checked ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                          )
                        }
                      />
                      <span>
                        <strong>{t.tableNumber}</strong> ({t.capacity} seats)
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setMergeOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={mergeIds.length === 0 || mergeMutation.isPending}
                onClick={() => mergeMutation.mutate()}
              >
                Merge Selected ({mergeIds.length})
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* SETTLE BILL MODAL */}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent
          title={`Settle ${openInvoice?.invoiceNumber ?? 'Bill'}`}
          description="Idempotent payment settlement updates session status and completes orders."
        >
          {openInvoice && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                paymentMutation.mutate(openInvoice.id);
              }}
              className="space-y-3 text-xs"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium">Payment Method</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethodDto)}
                    className="h-9 w-full rounded-md border border-[#202A32]/20 bg-white px-2.5"
                  >
                    <option value="UPI">UPI</option>
                    <option value="CASH">Cash</option>
                    <option value="CREDIT_CARD">Credit Card</option>
                    <option value="DEBIT_CARD">Debit Card</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium">Amount (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5 font-semibold"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium">Reference / UTR (Optional)</label>
                <input
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="UPI Txn / Card Last 4"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setPayOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="forest" disabled={paymentMutation.isPending}>
                  {paymentMutation.isPending ? 'Recording...' : 'Confirm Payment'}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* QR TABLE LINK MODAL */}
      <Dialog open={Boolean(qrModalTable)} onOpenChange={(o) => !o && setQrModalTable(null)}>
        <DialogContent
          title={`Table ${qrModalTable?.tableNumber ?? ''} Self-Ordering QR`}
          description="Customers scanning this table QR code order directly into the table's shared active dining session."
        >
          {qrModalTable?.qrToken && (
            <div className="space-y-4 text-xs">
              {qrDataUrl && (
                <div className="flex flex-col items-center rounded-lg border border-[#202A32]/15 bg-white p-4">
                  <img
                    src={qrDataUrl}
                    alt={`Table ${qrModalTable.tableNumber} QR Code`}
                    className="h-48 w-48 rounded"
                  />
                  <p className="mt-2 font-serif text-sm font-semibold text-[#501744]">
                    Table {qrModalTable.tableNumber} · {qrModalTable.label}
                  </p>
                </div>
              )}
              <div className="space-y-2 rounded-md bg-[#F2F3F1] p-3">
                <div>
                  <label className="block font-medium text-[#202A32]">
                    Public Website Origin (for Printed QR Links):
                  </label>
                  <input
                    value={publicWebsiteOrigin}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPublicWebsiteOrigin(val);
                      try {
                        localStorage.setItem('sfs_public_website_url', val);
                      } catch {
                        // ignore
                      }
                    }}
                    placeholder="http://127.0.0.1:5174"
                    className="mt-1 h-8 w-full rounded border border-[#202A32]/20 bg-white px-2 font-mono text-[11px]"
                  />
                </div>
                <div>
                  <p className="font-medium text-[#202A32]">Customer Self-Ordering Route:</p>
                  <p className="mt-1 break-all font-mono text-[11px] font-semibold text-[#28563C]">
                    {qrCustomerUrl}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(qrCustomerUrl);
                    pushToast({ tone: 'success', title: 'QR ordering URL copied' });
                  }}
                >
                  Copy URL
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    window.open(qrCustomerUrl, '_blank', 'noopener,noreferrer');
                  }}
                >
                  Open Website /order Page
                </Button>
                <Button
                  variant="forest"
                  onClick={() => {
                    const token = qrModalTable.qrToken!;
                    setQrModalTable(null);
                    navigate(`/qr/${token}`);
                  }}
                >
                  Preview in Staff App
                </Button>
                <Button onClick={() => setQrModalTable(null)}>Close</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* SINGLE GENERIC TABLE ORDERING QR MODAL */}
      <Dialog open={genericQrOpen} onOpenChange={setGenericQrOpen}>
        <DialogContent
          title="Restaurant Table Ordering QR (Single Generic Standee)"
          description="Customers scan this single QR code to open the Table Lobby, then create or join their table's shared ordering session."
        >
          <div className="space-y-4 text-xs">
            {genericQrDataUrl && (
              <div className="flex flex-col items-center rounded-lg border border-[#202A32]/15 bg-white p-4">
                <img
                  src={genericQrDataUrl}
                  alt="Generic Table Self-Ordering QR Code"
                  className="h-52 w-52 rounded"
                />
                <p className="mt-2 font-serif text-sm font-semibold text-[#501744]">
                  SEA.FIRE.SALT. · Shared Table Ordering
                </p>
                <p className="text-[11px] text-[#202A32]/65">
                  Does not hardcode a table number — guests enter their table in the lobby
                </p>
              </div>
            )}
            <div className="space-y-2 rounded-md bg-[#F2F3F1] p-3">
              <div>
                <label className="block font-medium text-[#202A32]">
                  Public Website Origin:
                </label>
                <input
                  value={publicWebsiteOrigin}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPublicWebsiteOrigin(val);
                    try {
                      localStorage.setItem('sfs_public_website_url', val);
                    } catch {
                      // ignore
                    }
                  }}
                  placeholder="http://127.0.0.1:5174"
                  className="mt-1 h-8 w-full rounded border border-[#202A32]/20 bg-white px-2 font-mono text-[11px]"
                />
              </div>
              <div>
                <p className="font-medium text-[#202A32]">Hidden Lobby Route:</p>
                <p className="mt-1 break-all font-mono text-[11px] font-semibold text-[#28563C]">
                  {genericLobbyQrUrl}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  void navigator.clipboard?.writeText(genericLobbyQrUrl);
                  pushToast({ tone: 'success', title: 'Generic ordering QR URL copied' });
                }}
              >
                Copy URL
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  window.open(genericLobbyQrUrl, '_blank', 'noopener,noreferrer');
                }}
              >
                Open Ordering Lobby
              </Button>
              <Button onClick={() => setGenericQrOpen(false)}>Close</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ALL DINING SESSIONS DIRECTORY & INSPECTOR MODAL */}
      <Dialog
        open={sessionsModalOpen}
        onOpenChange={(o) => {
          setSessionsModalOpen(o);
          if (!o) setInspectedSessionId(null);
        }}
      >
        <DialogContent
          title="Dining Sessions Directory & Live Inspector"
          description="Inspect active or closed table sessions, creator contacts, joined participants, shared cart items, and submitted orders."
          className="max-w-4xl"
        >
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5">
                {(['ALL', 'ACTIVE', 'CLOSED'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setSessionsFilter(f)}
                    className={`rounded-full border px-3 py-1 text-[11px] font-semibold ${
                      sessionsFilter === f
                        ? 'border-[#501744] bg-[#501744] text-[#FFF9E8]'
                        : 'border-[#202A32]/15 bg-white text-[#202A32]/75'
                    }`}
                  >
                    {f === 'ALL' ? 'All Sessions' : f === 'ACTIVE' ? 'Active Only' : 'Closed History'}
                  </button>
                ))}
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void allSessionsQuery.refetch()}
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </Button>
            </div>

            {allSessionsQuery.isLoading ? (
              <LoadingState message="Loading dining sessions..." />
            ) : (allSessionsQuery.data?.sessions ?? []).length === 0 ? (
              <EmptyState title="No dining sessions found" description="Try another status filter." />
            ) : (
              <div className="grid gap-4 md:grid-cols-12">
                <div className="max-h-96 divide-y divide-[#202A32]/10 overflow-y-auto rounded-md border border-[#202A32]/15 bg-white md:col-span-5">
                  {(allSessionsQuery.data?.sessions ?? []).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setInspectedSessionId(s.id)}
                      className={`w-full px-3 py-2.5 text-left hover:bg-[#FFF9E8]/60 ${
                        inspectedSessionId === s.id ? 'bg-[#FFF9E8]' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-[#501744]">
                          {s.sessionCode}
                        </span>
                        <Badge variant={s.status === 'CLOSED' ? 'neutral' : 'plum'}>
                          {s.status}
                        </Badge>
                      </div>
                      <p className="mt-1 font-medium text-[#202A32]">
                        Table {s.tableNumber} · {s.guestCount} guests · {s.participantCount} joined
                      </p>
                      <p className="mt-0.5 text-[10px] text-[#202A32]/65">
                        {s.creatorName || 'Walk-in Guest'} · {s.orderCount} order(s) (
                        {formatCurrency(s.ordersTotal)})
                        {s.sharedCartCount > 0 ? ` · Cart: ${s.sharedCartCount}` : ''}
                      </p>
                    </button>
                  ))}
                </div>

                <div className="md:col-span-7">
                  {!inspectedSessionId ? (
                    <div className="rounded-md border border-dashed p-6 text-center text-[#202A32]/60">
                      Select any session from the list to inspect full metadata, participants, shared cart, and orders.
                    </div>
                  ) : inspectedSessionQuery.isLoading || !inspectedSessionQuery.data ? (
                    <LoadingState message="Loading session detail..." />
                  ) : (
                    <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
                      <SessionMetadataAndSharedView
                        sessDetail={inspectedSessionQuery.data.session}
                      />
                      <div className="space-y-1.5">
                        <p className="font-semibold text-[#202A32]">
                          Submitted Orders ({inspectedSessionQuery.data.session.orders.length}) ·{' '}
                          {formatCurrency(inspectedSessionQuery.data.session.summary.totalAmount)}
                        </p>
                        {inspectedSessionQuery.data.session.orders.map((ord) => (
                          <div
                            key={ord.id}
                            className="rounded border border-[#202A32]/10 bg-white p-2"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono font-semibold">
                                {ord.orderNumber} ({ord.source})
                              </span>
                              <div className="flex items-center gap-1.5">
                                <Badge variant="neutral">{ord.status}</Badge>
                                <span className="font-semibold">
                                  {formatCurrency(ord.totalAmount)}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

