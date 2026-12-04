import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ClipboardList,
  Flame,
  Grid2x2,
  IndianRupee,
  UtensilsCrossed,
  Wifi,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiRequest } from '@/lib/api';
import { formatCurrency, formatDateTime, formatTimeOnly } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ErrorState, LoadingState } from '@/components/ui/StatePanels';

interface OperationsSummary {
  counts: {
    floorsCount: number;
    tablesTotal: number;
    tablesAvailable: number;
    tablesOccupied: number;
    activeSessionsCount: number;
    menuCategoriesCount: number;
    menuItemsCount: number;
    stationsCount: number;
    employeesCount: number;
    rolesCount: number;
    terminalsCount: number;
    openOrdersCount: number;
    pendingKotsCount: number;
    connectedWsClients: number;
    todayOrderCount: number;
    todayOrderTotal: number;
    todayCollectedTotal: number;
  };
  recentOrders: {
    id: string;
    orderNumber: string;
    orderType: string;
    status: string;
    totalAmount: number;
    createdAt: string;
    table: { tableNumber: string } | null;
  }[];
  pendingKots: {
    id: string;
    kotNumber: string;
    status: string;
    priority: string;
    createdAt: string;
    station: { name: string };
    order: { orderNumber: string; table: { tableNumber: string } | null };
  }[];
  recentAudit: {
    id: string;
    action: string;
    entityType: string;
    createdAt: string;
    ipAddress: string | null;
    actorEmployee: { fullName: string; employeeCode: string } | null;
  }[];
  connectedTerminals: {
    connectionId: string;
    fullName: string;
    roleCode: string;
    terminalCode: string | null;
    ipAddress: string;
    connectedAt: string;
  }[];
}

export function DashboardPage() {
  const { employee } = useRmsStore();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['operations-summary'],
    queryFn: () => apiRequest<OperationsSummary>('/api/v1/operations/summary'),
  });

  if (isLoading) return <LoadingState message="Loading live PostgreSQL telemetry..." />;
  if (error || !data) {
    return (
      <ErrorState
        message={error instanceof Error ? error.message : 'Unable to fetch telemetry'}
        onRetry={() => void refetch()}
      />
    );
  }

  const { counts, recentOrders, pendingKots, recentAudit, connectedTerminals } = data;

  const statCards = [
    {
      label: "Today's Orders & Revenue",
      value: formatCurrency(counts.todayOrderTotal),
      meta: `${counts.todayOrderCount} order(s) · Collected ${formatCurrency(counts.todayCollectedTotal)}`,
      icon: IndianRupee,
      accent: 'text-[#501744]',
    },
    {
      label: 'Tables Ready / Occupied',
      value: `${counts.tablesAvailable} / ${counts.tablesTotal}`,
      meta: `${counts.tablesOccupied} active · ${counts.activeSessionsCount} dining sessions`,
      icon: Grid2x2,
      accent: 'text-[#28563C]',
    },
    {
      label: 'Live Kitchen & Open Orders',
      value: `${counts.pendingKotsCount} pending KOTs`,
      meta: `${counts.openOrdersCount} open orders · ${counts.stationsCount} prep stations`,
      icon: Flame,
      accent: 'text-[#501744]',
    },
    {
      label: 'Active Menu Catalog',
      value: `${counts.menuItemsCount} dishes`,
      meta: `${counts.menuCategoriesCount} categories · ${counts.employeesCount} staff`,
      icon: UtensilsCrossed,
      accent: 'text-[#28563C]',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#202A32]">
            Operational Control Center
          </h1>
          <p className="mt-1 text-xs text-[#202A32]/70">
            Signed in as <span className="font-medium text-[#202A32]">{employee?.fullName}</span>{' '}
            ({employee?.role.name}) · Live metrics queried directly from PostgreSQL 18.
          </p>
        </div>
        <Badge variant="forest">Phase 2 Operations Live</Badge>
      </div>

      {/* Real Database Counts */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.label}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-medium text-[#202A32]/65">{card.label}</p>
                    <p className="mt-2 text-2xl font-semibold text-[#202A32]">{card.value}</p>
                  </div>
                  <div className="rounded-md bg-[#F2F3F1] p-2.5">
                    <Icon className={`h-5 w-5 ${card.accent}`} />
                  </div>
                </div>
                <p className="mt-3 text-xs text-[#202A32]/65">{card.meta}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Live Orders & Pending Kitchen Queues */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <ClipboardList className="h-4 w-4 text-[#501744]" />
                Recent Orders
              </CardTitle>
              <Link to="/orders" className="text-xs font-medium text-[#501744] hover:underline">
                View All Orders
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {recentOrders.length === 0 ? (
              <p className="text-xs text-[#202A32]/65">
                No orders recorded yet today. Open Tables or POS to place orders.
              </p>
            ) : (
              <div className="divide-y divide-[#202A32]/10">
                {recentOrders.map((ord) => (
                  <div
                    key={ord.id}
                    className="flex items-center justify-between py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#202A32]">
                        {ord.orderNumber}{' '}
                        <span className="font-sans font-normal text-[#202A32]/65">
                          · {ord.table ? `Table ${ord.table.tableNumber}` : ord.orderType}
                        </span>
                      </p>
                      <p className="text-[11px] text-[#202A32]/60">
                        {formatTimeOnly(ord.createdAt)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-[#501744]">
                        {formatCurrency(ord.totalAmount)}
                      </p>
                      <Badge variant="neutral" className="mt-0.5">
                        {ord.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-[#28563C]" />
                Pending Kitchen Tickets ({counts.pendingKotsCount})
              </CardTitle>
              <Link to="/kitchen" className="text-xs font-medium text-[#28563C] hover:underline">
                Open KDS
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {pendingKots.length === 0 ? (
              <p className="text-xs text-[#202A32]/65">
                No active tickets waiting in kitchen preparation queues.
              </p>
            ) : (
              <div className="divide-y divide-[#202A32]/10">
                {pendingKots.map((kot) => (
                  <div
                    key={kot.id}
                    className="flex items-center justify-between py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#202A32]">
                        {kot.kotNumber}{' '}
                        <span className="font-sans text-[#28563C]">· {kot.station.name}</span>
                      </p>
                      <p className="text-[11px] text-[#202A32]/65">
                        {kot.order.orderNumber}
                        {kot.order.table ? ` · Table ${kot.order.table.tableNumber}` : ''}
                      </p>
                    </div>
                    <Badge variant={kot.priority === 'RUSH' ? 'danger' : 'plum'}>
                      {kot.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Connected Terminals & Recent Audit Events */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Wifi className="h-4 w-4 text-[#28563C]" />
                Real-Time Connected Terminals ({counts.connectedWsClients})
              </CardTitle>
              <Badge variant="forest">WebSocket Hub Active</Badge>
            </div>
          </CardHeader>
          <CardContent>
            {connectedTerminals.length === 0 ? (
              <p className="text-xs text-[#202A32]/65">
                No active WebSocket clients currently registered.
              </p>
            ) : (
              <div className="divide-y divide-[#202A32]/10">
                {connectedTerminals.map((client) => (
                  <div
                    key={client.connectionId}
                    className="flex items-center justify-between py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-medium text-[#202A32]">
                        {client.fullName}{' '}
                        <span className="font-mono text-[#501744]">
                          ({client.terminalCode || 'DESKTOP'})
                        </span>
                      </p>
                      <p className="text-[#202A32]/60">
                        Role: {client.roleCode} · IP: {client.ipAddress}
                      </p>
                    </div>
                    <span className="text-[11px] text-[#202A32]/60">
                      {formatDateTime(client.connectedAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#501744]" />
                Recent System Audit Trail
              </CardTitle>
              <Badge variant="neutral">Immutable Log</Badge>
            </div>
          </CardHeader>
          <CardContent>
            {recentAudit.length === 0 ? (
              <p className="text-xs text-[#202A32]/65">
                Audit entries appear here as staff authenticate and update RMS operations
                (requires <code className="font-mono">audit:view</code> permission).
              </p>
            ) : (
              <div className="divide-y divide-[#202A32]/10">
                {recentAudit.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-medium text-[#202A32]">
                        {log.action}{' '}
                        <span className="text-[#202A32]/55">· {log.entityType}</span>
                      </p>
                      <p className="text-[#202A32]/65">
                        {log.actorEmployee
                          ? `${log.actorEmployee.fullName} (${log.actorEmployee.employeeCode})`
                          : 'Guest QR / System'}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] text-[#202A32]/60">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
