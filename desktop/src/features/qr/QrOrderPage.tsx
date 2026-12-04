import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Clock,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { RESTAURANT_IDENTITY } from '@sfs-rms/shared';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { cn, formatCurrency } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { ErrorState, LoadingState } from '@/components/ui/StatePanels';
import { useToast } from '@/components/ui/ToastProvider';

interface QrVariant {
  id: string;
  name: string;
  price: number;
  isDefault: boolean;
}

interface QrAddon {
  id: string;
  name: string;
  price: number;
  dietType: string;
}

interface QrMenuItem {
  id: string;
  name: string;
  description: string | null;
  basePrice: number;
  isApc: boolean;
  dietType: 'VEG' | 'NON_VEG' | 'VEGAN' | 'EGG' | 'BOTH';
  allergens: string[];
  isChefSpecial: boolean;
  isAvailable: boolean;
  imageUrl: string | null;
  taxRatePercent: number;
  variants: QrVariant[];
  addons: QrAddon[];
}

interface QrMenuCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  items: QrMenuItem[];
}

interface QrTableState {
  canOrder: boolean;
  reason?: string;
  table: {
    tableNumber: string;
    label: string;
    capacity: number;
    floorName: string;
    status: string;
  };
  sessionState: {
    hasActiveSession: boolean;
    sessionStatus: string | null;
    canOrder: boolean;
    requiresContactInfo: boolean;
    guestCount: number | null;
  };
  menu: {
    categories: QrMenuCategory[];
  } | null;
}

interface TrackedOrderReceipt {
  orderNumber: string;
  tableNumber: string;
  status: string;
  source: string;
  guestLabel: string | null;
  notes: string | null;
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  createdAt: string;
  updatedAt: string;
  items: {
    name: string;
    variant: string | null;
    quantity: number;
    orderedQuantity: number;
    cancelledQuantity: number;
    status: string;
    notes: string | null;
    lineTotal: number;
    modifiers: { name: string; price: number }[];
  }[];
}

interface SavedOrderRef {
  orderNumber: string;
  trackingToken: string;
}

interface CartLine {
  key: string;
  item: QrMenuItem;
  variant: QrVariant | null;
  addons: QrAddon[];
  quantity: number;
  notes: string;
}

function getQrApiBaseUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const host = window.location.hostname;
  if (
    window.location.protocol.startsWith('http') &&
    host &&
    host !== '127.0.0.1' &&
    host !== 'localhost'
  ) {
    return `${window.location.protocol}//${host}:4000`;
  }
  return undefined;
}

function resolveDishAssetUrl(url: string | null): string | null {
  if (!url) return null;
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url;
  }
  if (url.startsWith('/photos/')) return `./photos/${url.slice('/photos/'.length)}`;
  if (url.startsWith('/api/') || url.startsWith('/uploads/')) {
    const base = getQrApiBaseUrl();
    if (base) return `${base}${url}`;
    if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
      return `http://127.0.0.1:4000${url}`;
    }
    return url;
  }
  return url;
}

function DietBadge({ diet }: { diet: QrMenuItem['dietType'] }) {
  const isVeg = diet === 'VEG' || diet === 'VEGAN';
  const isBoth = diet === 'BOTH';
  return (
    <span
      className={cn(
        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border bg-white',
        isVeg ? 'border-[#28563C]' : isBoth ? 'border-amber-600' : 'border-[#501744]'
      )}
      title={diet}
    >
      <span
        className={cn(
          'h-2 w-2 rounded-full',
          isVeg ? 'bg-[#28563C]' : isBoth ? 'bg-amber-600' : 'bg-[#501744]'
        )}
      />
    </span>
  );
}

const MENU_SECTIONS = [
  {
    key: 'soups-starters',
    label: 'Soups and Starters',
    slugs: ['soups-and-starters', 'vegetarian-starters', 'non-vegetarian-starters'],
  },
  {
    key: 'mains',
    label: 'Mains',
    slugs: ['seafood-specialities', 'vegetarian-main-course', 'non-vegetarian-main-course'],
  },
  {
    key: 'biryani-thali-rice',
    label: 'Biryani, Thali & Rice',
    slugs: ['biryani-thali-and-rice'],
  },
  {
    key: 'dal-sides-bread',
    label: 'Dal, Sides & Bread',
    slugs: ['dal-and-sides', 'indian-breads'],
  },
  {
    key: 'desserts',
    label: 'Desserts',
    slugs: ['desserts'],
  },
  {
    key: 'drinks',
    label: 'Drinks & Bar',
    slugs: [
      'cocktails-liit-sangria',
      'whiskey-scotch-single-malt',
      'beer-and-breezers',
      'wines-and-sparkling',
      'vodka-gin-tequila-rum',
    ],
  },
];

const ORDER_STATUS_META: Record<
  string,
  { label: string; step: number; badge: 'plum' | 'forest' | 'warning' | 'danger' | 'neutral' }
> = {
  DRAFT: { label: 'Received', step: 1, badge: 'neutral' },
  CONFIRMED: { label: 'Confirmed', step: 1, badge: 'plum' },
  KOT_SENT: { label: 'Sent to Kitchen', step: 1, badge: 'plum' },
  ACCEPTED: { label: 'Kitchen Accepted', step: 2, badge: 'plum' },
  PREPARING: { label: 'Preparing', step: 3, badge: 'warning' },
  PARTIALLY_READY: { label: 'Partially Ready', step: 3, badge: 'warning' },
  READY: { label: 'Ready to Serve', step: 4, badge: 'forest' },
  SERVED: { label: 'Served', step: 5, badge: 'forest' },
  COMPLETED: { label: 'Completed', step: 5, badge: 'forest' },
  CANCELLED: { label: 'Cancelled', step: 0, badge: 'danger' },
};

function storageKeyForQr(qrToken: string): string {
  return `sfs_qr_orders:${qrToken}`;
}

export function QrOrderPage() {
  const { qrToken } = useParams<{ qrToken: string }>();
  const { token: staffAuthToken } = useRmsStore();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const apiBase = useMemo(() => getQrApiBaseUrl(), []);

  // Contact form (required once per table session)
  const [contactForm, setContactForm] = useState({ name: '', email: '', phone: '' });
  const [contactVerified, setContactVerified] = useState<{
    name: string;
    email: string;
    phone: string;
  } | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);

  // Menu browsing state
  const [activeTab, setActiveTab] = useState<'MENU' | 'CART' | 'ORDERS'>('MENU');
  const [selectedSection, setSelectedSection] = useState('ALL');
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    'soups-starters': true,
  });
  const [dietFilter, setDietFilter] = useState<'ALL' | 'VEG' | 'NON_VEG'>('ALL');
  const [search, setSearch] = useState('');

  // Customize dialog
  const [customItem, setCustomItem] = useState<QrMenuItem | null>(null);
  const [customVariantId, setCustomVariantId] = useState('');
  const [customAddonIds, setCustomAddonIds] = useState<string[]>([]);
  const [customQty, setCustomQty] = useState(1);
  const [customNotes, setCustomNotes] = useState('');

  // Cart & guest label
  const [cart, setCart] = useState<CartLine[]>([]);
  const [guestLabel, setGuestLabel] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  // Device-local submitted order refs for tracking (never exposes other tables/guests)
  const [savedOrderRefs, setSavedOrderRefs] = useState<SavedOrderRef[]>(() => {
    if (!qrToken) return [];
    try {
      const raw = localStorage.getItem(storageKeyForQr(qrToken));
      return raw ? (JSON.parse(raw) as SavedOrderRef[]) : [];
    } catch {
      return [];
    }
  });
  const [trackedOrders, setTrackedOrders] = useState<TrackedOrderReceipt[]>([]);
  const [closedNotice, setClosedNotice] = useState(false);

  const persistOrderRefs = (refs: SavedOrderRef[]) => {
    setSavedOrderRefs(refs);
    if (!qrToken) return;
    try {
      localStorage.setItem(storageKeyForQr(qrToken), JSON.stringify(refs));
    } catch {
      // ignore storage quota failure
    }
  };

  const qrQuery = useQuery({
    queryKey: ['qr-table', qrToken],
    queryFn: () =>
      apiRequest<QrTableState>(`/api/v1/qr/tables/${qrToken}`, {}, apiBase),
    enabled: Boolean(qrToken),
    refetchInterval: 8000,
  });

  // Poll live status of ONLY orders submitted from this customer device via per-order trackingToken
  const refreshTrackedOrders = async (refs: SavedOrderRef[]) => {
    if (!qrToken || refs.length === 0) {
      setTrackedOrders([]);
      return;
    }
    const validRefs: SavedOrderRef[] = [];
    const results: TrackedOrderReceipt[] = [];
    let sawClosedSession = false;

    for (const ref of refs) {
      try {
        const res = await apiRequest<{ order: TrackedOrderReceipt }>(
          `/api/v1/qr/tables/${qrToken}/orders/${encodeURIComponent(ref.orderNumber)}`,
          { headers: { 'X-Order-Token': ref.trackingToken } },
          apiBase
        );
        results.push(res.order);
        validRefs.push(ref);
      } catch (err) {
        if (err instanceof ApiRequestError && err.code === 'SESSION_CLOSED') {
          sawClosedSession = true;
        }
      }
    }

    if (sawClosedSession) {
      setClosedNotice(true);
    }
    if (validRefs.length !== refs.length) {
      persistOrderRefs(validRefs);
    }
    setTrackedOrders(results);
  };

  useEffect(() => {
    void refreshTrackedOrders(savedOrderRefs);
    if (savedOrderRefs.length === 0) return;
    const timer = setInterval(() => {
      void refreshTrackedOrders(savedOrderRefs);
    }, 6000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrToken, savedOrderRefs.length]);

  const registerContactMutation = useMutation({
    mutationFn: () =>
      apiRequest<{
        ok: boolean;
        alreadyRecorded: boolean;
        sessionAttached: boolean;
      }>(
        `/api/v1/qr/tables/${qrToken}/contact`,
        {
          method: 'POST',
          body: JSON.stringify({
            customer: {
              name: contactForm.name.trim(),
              email: contactForm.email.trim(),
              phone: contactForm.phone.trim(),
            },
          }),
        },
        apiBase
      ),
    onSuccess: () => {
      setContactError(null);
      setContactVerified({
        name: contactForm.name.trim(),
        email: contactForm.email.trim(),
        phone: contactForm.phone.trim(),
      });
      setClosedNotice(false);
      void qrQuery.refetch();
      pushToast({
        tone: 'success',
        title: 'Table check-in complete',
        description: 'You can now browse the menu and place orders.',
      });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiRequestError ? err.message : 'Please enter valid name, email, and phone.';
      setContactError(msg);
    },
  });

  const submitMutation = useMutation({
    mutationFn: () => {
      const needsContact = qrQuery.data?.sessionState.requiresContactInfo ?? false;
      const customerPayload = needsContact
        ? contactVerified ?? {
            name: contactForm.name.trim(),
            email: contactForm.email.trim(),
            phone: contactForm.phone.trim(),
          }
        : undefined;

      return apiRequest<{ trackingToken: string; order: TrackedOrderReceipt }>(
        `/api/v1/qr/tables/${qrToken}/orders`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(customerPayload ? { customer: customerPayload } : {}),
            guestLabel:
              guestLabel.trim() || customerPayload?.name || undefined,
            notes: orderNotes.trim() || undefined,
            items: cart.map((c) => ({
              menuItemId: c.item.id,
              variantId: c.variant?.id ?? null,
              addonIds: c.addons.map((a) => a.id),
              quantity: c.quantity,
              notes: c.notes.trim() || null,
            })),
          }),
        },
        apiBase
      );
    },
    onSuccess: (res) => {
      setCart([]);
      setOrderNotes('');
      setContactVerified(null);
      setClosedNotice(false);
      const nextRefs = [
        { orderNumber: res.order.orderNumber, trackingToken: res.trackingToken },
        ...savedOrderRefs.filter((r) => r.orderNumber !== res.order.orderNumber),
      ];
      persistOrderRefs(nextRefs);
      setTrackedOrders((prev) => [
        res.order,
        ...prev.filter((o) => o.orderNumber !== res.order.orderNumber),
      ]);
      setActiveTab('ORDERS');
      void qrQuery.refetch();
      pushToast({
        tone: 'success',
        title: `Order ${res.order.orderNumber} confirmed!`,
        description: `Sent straight to the kitchen for Table ${res.order.tableNumber}.`,
      });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiRequestError ? err.message : 'Unable to place order. Please check your details.';
      pushToast({
        tone: 'error',
        title: 'Order not submitted',
        description: msg,
      });
      if (msg.toLowerCase().includes('email') || msg.toLowerCase().includes('phone') || msg.toLowerCase().includes('name')) {
        setContactError(msg);
      }
    },
  });

  const groupedSections = useMemo(() => {
    const cats = qrQuery.data?.menu?.categories ?? [];
    const q = search.trim().toLowerCase();

    const filterItems = (items: QrMenuItem[]) =>
      items.filter((item) => {
        if (dietFilter === 'VEG' && item.dietType !== 'VEG' && item.dietType !== 'VEGAN') {
          return false;
        }
        if (dietFilter === 'NON_VEG' && item.dietType !== 'NON_VEG' && item.dietType !== 'BOTH') {
          return false;
        }
        if (q) {
          return (
            item.name.toLowerCase().includes(q) ||
            (item.description || '').toLowerCase().includes(q)
          );
        }
        return true;
      });

    const catBySlug = new Map(cats.map((c) => [c.slug, c]));
    const assigned = new Set<string>();

    const sections = MENU_SECTIONS.map((sec) => {
      const subCategories: { id: string; name: string; items: QrMenuItem[] }[] = [];
      for (const slug of sec.slugs) {
        const cat = catBySlug.get(slug);
        if (!cat) continue;
        assigned.add(slug);
        const matched = filterItems(cat.items);
        if (matched.length > 0) {
          subCategories.push({ id: cat.id, name: cat.name, items: matched });
        }
      }
      return {
        key: sec.key,
        label: sec.label,
        subCategories,
        totalCount: subCategories.reduce((sum, s) => sum + s.items.length, 0),
      };
    });

    const unmapped = cats.filter((c) => !assigned.has(c.slug));
    if (unmapped.length > 0) {
      const extraSubs = unmapped
        .map((c) => ({ id: c.id, name: c.name, items: filterItems(c.items) }))
        .filter((s) => s.items.length > 0);
      if (extraSubs.length > 0) {
        sections.push({
          key: 'more-specials',
          label: 'More Specialties',
          subCategories: extraSubs,
          totalCount: extraSubs.reduce((sum, s) => sum + s.items.length, 0),
        });
      }
    }

    return sections.filter(
      (sec) => sec.totalCount > 0 && (selectedSection === 'ALL' || sec.key === selectedSection)
    );
  }, [qrQuery.data, selectedSection, dietFilter, search]);

  const addCartLine = (
    item: QrMenuItem,
    variant: QrVariant | null,
    addons: QrAddon[],
    quantity: number,
    notes: string
  ) => {
    const addonKey = addons.map((a) => a.id).sort().join(',');
    const key = `${item.id}:${variant?.id ?? 'base'}:${addonKey}:${notes.trim()}`;
    setCart((prev) => {
      const idx = prev.findIndex((p) => p.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + quantity };
        return next;
      }
      return [...prev, { key, item, variant, addons, quantity, notes: notes.trim() }];
    });
    pushToast({
      tone: 'success',
      title: `Added ${quantity}× ${item.name}`,
    });
  };

  const openCustomizeModal = (item: QrMenuItem) => {
    const defVar = item.variants.find((v) => v.isDefault) ?? item.variants[0] ?? null;
    setCustomItem(item);
    setCustomVariantId(defVar?.id ?? '');
    setCustomAddonIds([]);
    setCustomQty(1);
    setCustomNotes('');
  };

  const cartSummary = useMemo(() => {
    let subtotal = 0;
    let estTax = 0;
    let totalCount = 0;
    for (const c of cart) {
      const unit =
        (c.variant ? c.variant.price : c.item.basePrice) +
        c.addons.reduce((s, a) => s + a.price, 0);
      const lineSub = unit * c.quantity;
      subtotal += lineSub;
      estTax += lineSub * (c.item.taxRatePercent / 100);
      totalCount += c.quantity;
    }
    return {
      totalCount,
      subtotal,
      estTax,
      total: subtotal + estTax,
    };
  }, [cart]);

  if (qrQuery.isLoading) return <LoadingState message="Identifying your table & loading menu..." />;
  if (qrQuery.error || !qrQuery.data) {
    return (
      <ErrorState
        message={qrQuery.error instanceof Error ? qrQuery.error.message : 'Invalid or expired table QR code'}
        onRetry={() => void qrQuery.refetch()}
      />
    );
  }

  const data = qrQuery.data;
  const requiresContact = data.sessionState.requiresContactInfo && !contactVerified;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#FFF9E8] pb-24 text-[#202A32]">
      {/* Brand Header */}
      <header className="sticky top-0 z-30 border-b border-[#501744]/20 bg-[#202A32] px-3 py-3.5 text-[#FFF9E8] shadow-sm sm:px-5">
        <div className="mx-auto flex max-w-full items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-serif text-lg font-semibold tracking-[0.14em] sm:text-xl">
              {RESTAURANT_IDENTITY.brand}
            </p>
            <p className="truncate text-xs text-[#D0EDE3]">
              Table {data.table.tableNumber} ({data.table.floorName}) · Customer Self-Ordering
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {data.sessionState.hasActiveSession && (
              <Badge variant="forest" className="hidden sm:inline-flex">
                Active Dining Session
              </Badge>
            )}
            {staffAuthToken && (
              <Button variant="outline" size="sm" onClick={() => navigate('/tables')}>
                <ArrowLeft className="h-3.5 w-3.5" />
                Staff RMS
              </Button>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        {data.canOrder && !requiresContact && (
          <div className="mx-auto mt-3 flex max-w-full gap-2 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('MENU')}
              className={cn(
                'flex-1 rounded-md py-2 font-semibold transition-colors sm:flex-initial sm:px-4',
                activeTab === 'MENU'
                  ? 'bg-[#501744] text-[#FFF9E8]'
                  : 'bg-white/10 text-[#FFF9E8]/80 hover:bg-white/20'
              )}
            >
              Menu
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('CART')}
              className={cn(
                'flex-1 rounded-md py-2 font-semibold transition-colors sm:flex-initial sm:px-4',
                activeTab === 'CART'
                  ? 'bg-[#501744] text-[#FFF9E8]'
                  : 'bg-white/10 text-[#FFF9E8]/80 hover:bg-white/20'
              )}
            >
              Cart ({cartSummary.totalCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ORDERS')}
              className={cn(
                'flex-1 rounded-md py-2 font-semibold transition-colors sm:flex-initial sm:px-4',
                activeTab === 'ORDERS'
                  ? 'bg-[#501744] text-[#FFF9E8]'
                  : 'bg-white/10 text-[#FFF9E8]/80 hover:bg-white/20'
              )}
            >
              My Orders ({trackedOrders.length})
            </button>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-full space-y-5 px-3 py-4 sm:px-5 sm:py-5">
        {closedNotice && (
          <Card className="border-[#28563C]/30 bg-white">
            <CardContent className="flex items-center justify-between gap-3 p-4 text-xs">
              <div className="flex items-center gap-2 text-[#28563C]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Your previous dining session has been closed cleanly.</span>
              </div>
              <button
                type="button"
                onClick={() => setClosedNotice(false)}
                className="text-[#202A32]/60 hover:text-[#202A32]"
              >
                <X className="h-4 w-4" />
              </button>
            </CardContent>
          </Card>
        )}

        {/* TABLE UNAVAILABLE / BILLING BLOCKED */}
        {!data.canOrder ? (
          <div className="space-y-4">
            <Card className="border-amber-300 bg-amber-50">
              <CardContent className="p-6 text-center text-sm text-amber-900">
                <p className="font-semibold">Ordering Paused for Table {data.table.tableNumber}</p>
                <p className="mt-1 text-xs">
                  {data.reason || 'QR ordering is currently unavailable for this table.'}
                </p>
              </CardContent>
            </Card>
            {trackedOrders.length > 0 && (
              <OrderStatusList
                orders={trackedOrders}
                onRefresh={() => void refreshTrackedOrders(savedOrderRefs)}
              />
            )}
          </div>
        ) : requiresContact ? (
          /* MANDATORY FIRST-GUEST CHECK-IN (ONCE PER TABLE SESSION) */
          <Card className="mx-auto max-w-md border-[#501744]/20 bg-white shadow-sm">
            <CardContent className="space-y-4 p-6">
              <div className="flex items-start gap-3">
                <div className="rounded-full bg-[#501744]/10 p-2.5 text-[#501744]">
                  <UserCheck className="h-5 w-5" />
                </div>
                <div>
                  <h1 className="text-base font-semibold text-[#202A32]">
                    Welcome to Table {data.table.tableNumber}
                  </h1>
                  <p className="mt-0.5 text-xs text-[#202A32]/70">
                    Enter your contact details once to unlock ordering for your entire table. Other
                    guests at this table will not need to enter this again.
                  </p>
                </div>
              </div>

              {contactError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {contactError}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setContactError(null);
                  registerContactMutation.mutate();
                }}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="mb-1 block font-medium">
                    Full Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    required
                    minLength={2}
                    value={contactForm.name}
                    onChange={(e) => setContactForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Aarav Sharma"
                    className="h-10 w-full rounded-md border border-[#202A32]/20 px-3 text-sm focus:border-[#501744] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">
                    Email Address <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={contactForm.email}
                    onChange={(e) => setContactForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="e.g. aarav@example.com"
                    className="h-10 w-full rounded-md border border-[#202A32]/20 px-3 text-sm focus:border-[#501744] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">
                    Mobile Number <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    value={contactForm.phone}
                    onChange={(e) => setContactForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="e.g. +91 98765 43210"
                    className="h-10 w-full rounded-md border border-[#202A32]/20 px-3 text-sm focus:border-[#501744] focus:outline-none"
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  className="w-full"
                  disabled={registerContactMutation.isPending}
                >
                  {registerContactMutation.isPending ? 'Verifying...' : 'Continue to Menu'}
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : (
          /* MENU, CART & LIVE ORDER TRACKER */
          <div className="space-y-5">
            {activeTab === 'ORDERS' ? (
              <OrderStatusList
                orders={trackedOrders}
                onRefresh={() => void refreshTrackedOrders(savedOrderRefs)}
                onBrowseMenu={() => setActiveTab('MENU')}
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
                {/* MENU COLUMN */}
                <div
                  className={cn(
                    'min-w-0 space-y-4',
                    activeTab === 'CART' ? 'hidden lg:block' : 'block'
                  )}
                >
                  {/* Search + Diet Filter Bar */}
                  <div className="flex flex-col gap-2.5 rounded-lg border border-[#202A32]/10 bg-white p-3 sm:flex-row sm:items-center">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#202A32]/45" />
                      <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search coastal dishes, biryani, cocktails, whiskey..."
                        className="h-10 w-full rounded-md border border-[#202A32]/20 pl-9 pr-8 text-sm focus:border-[#501744] focus:outline-none"
                      />
                      {search && (
                        <button
                          type="button"
                          onClick={() => setSearch('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#202A32]/45 hover:text-[#202A32]"
                          aria-label="Clear search"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                    <div className="flex gap-1.5 text-xs">
                      {(
                        [
                          { k: 'ALL', label: 'All' },
                          { k: 'VEG', label: 'Veg' },
                          { k: 'NON_VEG', label: 'Non-Veg' },
                        ] as const
                      ).map((d) => (
                        <button
                          key={d.k}
                          type="button"
                          onClick={() => setDietFilter(d.k)}
                          className={cn(
                            'rounded-md border px-3 py-2 font-medium',
                            dietFilter === d.k
                              ? 'border-[#28563C] bg-[#28563C] text-[#FFF9E8]'
                              : 'border-[#202A32]/20 bg-white text-[#202A32]'
                          )}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Section Dropdown & Expand Toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <select
                      aria-label="Filter by menu section"
                      value={selectedSection}
                      onChange={(e) => {
                        const nextKey = e.target.value;
                        setSelectedSection(nextKey);
                        if (nextKey !== 'ALL') {
                          setOpenSections((prev) => ({ ...prev, [nextKey]: true }));
                        }
                      }}
                      className="h-9 min-w-[210px] rounded-md border border-[#501744]/25 bg-white px-3 text-xs font-semibold text-[#202A32]"
                    >
                      <option value="ALL">All Menu Sections</option>
                      {MENU_SECTIONS.map((sec) => (
                        <option key={sec.key} value={sec.key}>
                          {sec.label}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const allOpen =
                          groupedSections.length > 0 &&
                          groupedSections.every((s) => Boolean(openSections[s.key]));
                        const next: Record<string, boolean> = {};
                        for (const s of groupedSections) next[s.key] = !allOpen;
                        setOpenSections((prev) => ({ ...prev, ...next }));
                      }}
                    >
                      {groupedSections.length > 0 &&
                      groupedSections.every((s) => Boolean(openSections[s.key]))
                        ? 'Collapse All Sections'
                        : 'Expand All Sections'}
                    </Button>
                  </div>

                  {/* Sectioned Accordion Dropdowns */}
                  {groupedSections.length === 0 ? (
                    <Card>
                      <CardContent className="p-8 text-center text-xs text-[#202A32]/65">
                        No dishes match your filter. Try clearing the search box.
                      </CardContent>
                    </Card>
                  ) : (
                    <div className="space-y-3">
                      {groupedSections.map((sec) => {
                        const isAutoExpanded =
                          Boolean(search.trim()) ||
                          dietFilter !== 'ALL' ||
                          selectedSection !== 'ALL';
                        const isOpen = isAutoExpanded || Boolean(openSections[sec.key]);

                        return (
                          <div
                            key={sec.key}
                            className="overflow-hidden rounded-xl border border-[#28563C]/20 bg-white shadow-sm"
                          >
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              onClick={() =>
                                setOpenSections((prev) => ({
                                  ...prev,
                                  [sec.key]: !prev[sec.key],
                                }))
                              }
                              className="flex w-full items-center justify-between gap-3 bg-[#FFF9E8]/70 px-4 py-3 text-left hover:bg-[#FFF9E8]"
                            >
                              <div>
                                <h2 className="font-serif text-lg font-semibold text-[#501744]">
                                  {sec.label}
                                </h2>
                                <p className="text-[11px] text-[#202A32]/65">
                                  {sec.subCategories.map((sc) => sc.name).join(' · ')}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-2 text-[#501744]">
                                <Badge variant="plum">
                                  {sec.totalCount}{' '}
                                  {sec.key === 'drinks'
                                    ? sec.totalCount === 1
                                      ? 'drink'
                                      : 'drinks'
                                    : sec.totalCount === 1
                                    ? 'dish'
                                    : 'dishes'}
                                </Badge>
                                {isOpen ? (
                                  <ChevronUp className="h-4 w-4" />
                                ) : (
                                  <ChevronDown className="h-4 w-4" />
                                )}
                              </div>
                            </button>

                            {isOpen && (
                              <div className="space-y-4 border-t border-[#28563C]/15 p-3">
                                {sec.subCategories.map((sub) => (
                                  <div key={sub.id} className="space-y-2.5">
                                    {sec.subCategories.length > 1 && (
                                      <div className="flex items-center justify-between border-b border-[#28563C]/15 pb-1">
                                        <h3 className="font-serif text-base font-semibold text-[#28563C]">
                                          {sub.name}
                                        </h3>
                                        <span className="text-[11px] text-[#202A32]/55">
                                          {sub.items.length}
                                        </span>
                                      </div>
                                    )}
                                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                                      {sub.items.map((item) => {
                                        const defaultVar =
                                          item.variants.find((v) => v.isDefault) ??
                                          item.variants[0] ??
                                          null;
                                        const displayPrice = defaultVar
                                          ? defaultVar.price
                                          : item.basePrice;
                                        const imgSrc = resolveDishAssetUrl(item.imageUrl);

                                        return (
                                          <div
                                            key={item.id}
                                            className="flex min-w-0 flex-col justify-between overflow-hidden rounded-xl border border-[#202A32]/15 bg-white shadow-sm"
                                          >
                                            {imgSrc && (
                                              <div className="relative h-28 w-full bg-[#F2F3F1]">
                                                <img
                                                  src={imgSrc}
                                                  alt={item.name}
                                                  loading="lazy"
                                                  className="h-full w-full object-cover"
                                                />
                                                {item.isChefSpecial && (
                                                  <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-[#501744]/90 px-2 py-0.5 text-[10px] font-semibold text-[#FFF9E8]">
                                                    <Sparkles className="h-3 w-3" />
                                                    Chef&apos;s Special
                                                  </span>
                                                )}
                                              </div>
                                            )}

                                            <div className="flex flex-1 flex-col justify-between p-2.5 text-xs">
                                              <div>
                                                <div className="flex items-start justify-between gap-1.5">
                                                  <div className="flex min-w-0 items-start gap-1.5">
                                                    <DietBadge diet={item.dietType} />
                                                    <h4 className="font-semibold leading-snug text-[#202A32]">
                                                      {item.name}
                                                    </h4>
                                                  </div>
                                                  <span className="shrink-0 text-xs font-bold text-[#501744]">
                                                    {item.isApc
                                                      ? 'APC'
                                                      : item.variants.length > 0
                                                      ? `${formatCurrency(displayPrice)}+`
                                                      : formatCurrency(displayPrice)}
                                                  </span>
                                                </div>
                                                {item.description && (
                                                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[#202A32]/70">
                                                    {item.description}
                                                  </p>
                                                )}
                                              </div>

                                              <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-[#202A32]/10 pt-2">
                                                <span className="text-[11px] text-[#202A32]/60">
                                                  {!item.isAvailable ? (
                                                    <span className="font-semibold text-red-700">
                                                      Currently Unavailable
                                                    </span>
                                                  ) : item.variants.length > 0 ? (
                                                    `${item.variants.length} options`
                                                  ) : item.addons.length > 0 ? (
                                                    'Customizable'
                                                  ) : (
                                                    'Available'
                                                  )}
                                                </span>
                                                <Button
                                                  size="sm"
                                                  variant={item.isAvailable ? 'forest' : 'outline'}
                                                  disabled={!item.isAvailable}
                                                  className="h-7 px-2.5 text-[11px]"
                                                  onClick={() => openCustomizeModal(item)}
                                                >
                                                  <Plus className="h-3 w-3" />
                                                  {item.isAvailable ? 'Add' : 'Out'}
                                                </Button>
                                              </div>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* CART & CHECKOUT COLUMN */}
                <div
                  className={cn(
                    'min-w-0',
                    activeTab === 'CART' ? 'block' : 'hidden lg:block'
                  )}
                >
                  <Card className="sticky top-28 border-[#501744]/20 bg-white">
                    <CardContent className="space-y-3.5 p-4 text-xs">
                      <div className="flex items-center justify-between border-b pb-2.5">
                        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                          <ShoppingBag className="h-4 w-4 text-[#501744]" />
                          Your Table Cart ({cartSummary.totalCount})
                        </h3>
                        {cart.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setCart([])}
                            className="text-[11px] font-medium text-red-700 hover:underline"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      <div>
                        <label className="mb-1 block font-medium text-[#202A32]">
                          Your Name / Seat Note (Optional)
                        </label>
                        <input
                          value={guestLabel}
                          onChange={(e) => setGuestLabel(e.target.value)}
                          placeholder={contactVerified?.name || 'e.g. Person B / Corner Seat'}
                          className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5 text-xs"
                        />
                      </div>

                      <div className="max-h-72 space-y-2.5 overflow-y-auto border-t pt-2.5">
                        {cart.length === 0 ? (
                          <p className="py-4 text-center text-[#202A32]/60">
                            Select dishes from the menu to start your order.
                          </p>
                        ) : (
                          cart.map((c) => {
                            const unit =
                              (c.variant ? c.variant.price : c.item.basePrice) +
                              c.addons.reduce((s, a) => s + a.price, 0);
                            return (
                              <div
                                key={c.key}
                                className="rounded-md border border-[#202A32]/15 bg-[#F2F3F1]/60 p-2.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="font-semibold text-[#202A32]">
                                      {c.item.name}
                                      {c.variant ? ` · ${c.variant.name}` : ''}
                                    </p>
                                    {c.addons.length > 0 && (
                                      <p className="text-[11px] text-[#28563C]">
                                        + {c.addons.map((a) => a.name).join(', ')}
                                      </p>
                                    )}
                                    {c.notes && (
                                      <p className="mt-0.5 text-[11px] italic text-[#501744]">
                                        &ldquo;{c.notes}&rdquo;
                                      </p>
                                    )}
                                  </div>
                                  <span className="shrink-0 font-semibold">
                                    {formatCurrency(unit * c.quantity)}
                                  </span>
                                </div>

                                <div className="mt-2 flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCart((prev) =>
                                        prev
                                          .map((p) =>
                                            p.key === c.key
                                              ? { ...p, quantity: p.quantity - 1 }
                                              : p
                                          )
                                          .filter((p) => p.quantity > 0)
                                      )
                                    }
                                    className="flex h-7 w-7 items-center justify-center rounded border bg-white"
                                    aria-label="Decrease quantity"
                                  >
                                    <Minus className="h-3 w-3" />
                                  </button>
                                  <span className="w-6 text-center font-semibold">
                                    {c.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCart((prev) =>
                                        prev.map((p) =>
                                          p.key === c.key
                                            ? { ...p, quantity: p.quantity + 1 }
                                            : p
                                        )
                                      )
                                    }
                                    className="flex h-7 w-7 items-center justify-center rounded border bg-white"
                                    aria-label="Increase quantity"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCart((prev) => prev.filter((p) => p.key !== c.key))
                                    }
                                    className="ml-1 text-red-700"
                                    aria-label="Remove item"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      <div>
                        <label className="mb-1 block font-medium text-[#202A32]">
                          Kitchen Instructions (Optional)
                        </label>
                        <input
                          value={orderNotes}
                          onChange={(e) => setOrderNotes(e.target.value)}
                          placeholder="Allergies, plating, or spice preference..."
                          className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5 text-xs"
                        />
                      </div>

                      <div className="space-y-1 rounded-md bg-[#F2F3F1] p-3">
                        <div className="flex justify-between text-[#202A32]/75">
                          <span>Subtotal</span>
                          <span>{formatCurrency(cartSummary.subtotal)}</span>
                        </div>
                        <div className="flex justify-between text-[#202A32]/75">
                          <span>Est. GST</span>
                          <span>{formatCurrency(cartSummary.estTax)}</span>
                        </div>
                        <div className="flex justify-between border-t border-[#202A32]/15 pt-1 text-sm font-bold text-[#202A32]">
                          <span>Order Estimate</span>
                          <span>{formatCurrency(cartSummary.total)}</span>
                        </div>
                      </div>

                      <Button
                        className="w-full"
                        variant="primary"
                        disabled={cart.length === 0 || submitMutation.isPending}
                        onClick={() => submitMutation.mutate()}
                      >
                        <Send className="h-3.5 w-3.5" />
                        {submitMutation.isPending
                          ? 'Sending to Kitchen...'
                          : `Submit Order · Table ${data.table.tableNumber}`}
                      </Button>
                    </CardContent>
                  </Card>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Sticky Mobile Cart Bar */}
      {data.canOrder &&
        !requiresContact &&
        activeTab === 'MENU' &&
        cartSummary.totalCount > 0 && (
          <div className="fixed bottom-4 left-4 right-4 z-30 lg:hidden">
            <button
              type="button"
              onClick={() => setActiveTab('CART')}
              className="flex w-full items-center justify-between rounded-xl bg-[#501744] px-4 py-3.5 text-sm font-semibold text-[#FFF9E8] shadow-lg"
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4" />
                {cartSummary.totalCount} item{cartSummary.totalCount > 1 ? 's' : ''} in Cart
              </span>
              <span>{formatCurrency(cartSummary.total)} · Review →</span>
            </button>
          </div>
        )}

      {/* Dish Customization Dialog */}
      <Dialog open={Boolean(customItem)} onOpenChange={(o) => !o && setCustomItem(null)}>
        <DialogContent title={customItem?.name ?? 'Customize Dish'}>
          {customItem && (
            <div className="space-y-4 text-xs">
              {customItem.description && (
                <p className="text-[#202A32]/70">{customItem.description}</p>
              )}

              {customItem.variants.length > 0 && (
                <div>
                  <p className="mb-1.5 font-semibold text-[#202A32]">Choose Option / Variant</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {customItem.variants.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setCustomVariantId(v.id)}
                        className={cn(
                          'flex items-center justify-between rounded-md border px-3 py-2 text-left',
                          customVariantId === v.id
                            ? 'border-[#501744] bg-[#501744]/5 font-semibold text-[#501744]'
                            : 'border-[#202A32]/20'
                        )}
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
                  <p className="mb-1.5 font-semibold text-[#202A32]">Add-ons & Preparation</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {customItem.addons.map((a) => {
                      const active = customAddonIds.includes(a.id);
                      return (
                        <label
                          key={a.id}
                          className="flex cursor-pointer items-center justify-between rounded-md border px-3 py-2 hover:bg-[#F2F3F1]"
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
                  <div className="flex h-9 items-center justify-between rounded border border-[#202A32]/20 px-2">
                    <button
                      type="button"
                      onClick={() => setCustomQty((q) => Math.max(1, q - 1))}
                      className="p-1"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="font-semibold">{customQty}</span>
                    <button
                      type="button"
                      onClick={() => setCustomQty((q) => Math.min(50, q + 1))}
                      className="p-1"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block font-medium">Special Instructions</label>
                  <input
                    value={customNotes}
                    onChange={(e) => setCustomNotes(e.target.value)}
                    placeholder="Spice level, allergy, no coriander..."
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
                    addCartLine(customItem, variant, addons, customQty, customNotes);
                    setCustomItem(null);
                  }}
                >
                  Add to Cart
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function OrderStatusList({
  orders,
  onRefresh,
  onBrowseMenu,
}: {
  orders: TrackedOrderReceipt[];
  onRefresh: () => void;
  onBrowseMenu?: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#202A32]">
            <ChefHat className="h-5 w-5 text-[#501744]" />
            Your Table Order Status
          </h2>
          <p className="text-xs text-[#202A32]/65">
            Live kitchen preparation status for orders submitted from this device.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onRefresh}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Status
          </Button>
          {onBrowseMenu && (
            <Button size="sm" variant="forest" onClick={onBrowseMenu}>
              Order More Dishes
            </Button>
          )}
        </div>
      </div>

      {orders.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-xs text-[#202A32]/65">
            No active orders have been submitted from this device yet.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {orders.map((ord) => {
            const meta = ORDER_STATUS_META[ord.status] ?? {
              label: ord.status,
              step: 1,
              badge: 'neutral' as const,
            };
            return (
              <Card key={ord.orderNumber} className="border-[#501744]/20 bg-white">
                <CardContent className="space-y-3 p-4 text-xs">
                  <div className="flex items-start justify-between gap-2 border-b pb-2.5">
                    <div>
                      <p className="font-mono text-sm font-bold text-[#202A32]">
                        {ord.orderNumber}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#202A32]/65">
                        <Clock className="h-3 w-3" />
                        Table {ord.tableNumber}
                        {ord.guestLabel ? ` · ${ord.guestLabel}` : ''}
                      </p>
                    </div>
                    <Badge variant={meta.badge}>{meta.label}</Badge>
                  </div>

                  {ord.status !== 'CANCELLED' && (
                    <div className="grid grid-cols-5 gap-1 pt-0.5 text-center text-[10px]">
                      {['Sent', 'Accepted', 'Cooking', 'Ready', 'Served'].map((lbl, idx) => (
                        <div key={lbl} className="space-y-1">
                          <div
                            className={cn(
                              'h-1.5 rounded-full',
                              meta.step >= idx + 1 ? 'bg-[#28563C]' : 'bg-[#202A32]/15'
                            )}
                          />
                          <span
                            className={
                              meta.step >= idx + 1
                                ? 'font-semibold text-[#28563C]'
                                : 'text-[#202A32]/45'
                            }
                          >
                            {lbl}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <ul className="divide-y divide-[#202A32]/10 rounded-md border border-[#202A32]/10">
                    {ord.items.map((it, i) => (
                      <li key={i} className="flex items-start justify-between gap-2 px-3 py-2">
                        <div>
                          <p className="font-medium text-[#202A32]">
                            {it.quantity > 0 ? `${it.quantity}×` : '0×'} {it.name}
                            {it.variant ? ` (${it.variant})` : ''}
                          </p>
                          {it.modifiers.length > 0 && (
                            <p className="text-[11px] text-[#28563C]">
                              + {it.modifiers.map((m) => m.name).join(', ')}
                            </p>
                          )}
                          {it.notes && (
                            <p className="text-[11px] italic text-[#501744]">{it.notes}</p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="font-semibold">{formatCurrency(it.lineTotal)}</p>
                          <span className="text-[10px] text-[#202A32]/60">{it.status}</span>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <div className="space-y-1 rounded bg-[#F2F3F1] p-2.5">
                    <div className="flex justify-between text-[#202A32]/75">
                      <span>Subtotal + Taxes</span>
                      <span>
                        {formatCurrency(ord.subtotal)} + {formatCurrency(ord.taxAmount)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-[#501744]">
                      <span>Order Total</span>
                      <span>{formatCurrency(ord.totalAmount)}</span>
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
