import { useQuery } from '@tanstack/react-query';
import { Database, Layers } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ErrorState, LoadingState } from '@/components/ui/StatePanels';

interface ModuleWorkspaceProps {
  title: string;
  phase: string;
  summaryText: string;
  workflowItems: string[];
  metricKey: 'tables' | 'menu' | 'kitchen' | 'orders' | 'inventory' | 'reports';
}

interface SummaryPayload {
  counts: {
    floorsCount: number;
    tablesTotal: number;
    tablesAvailable: number;
    menuCategoriesCount: number;
    menuItemsCount: number;
    stationsCount: number;
    openOrdersCount: number;
    pendingKotsCount: number;
    employeesCount: number;
  };
}

export function ModuleWorkspacePage({
  title,
  phase,
  summaryText,
  workflowItems,
  metricKey,
}: ModuleWorkspaceProps) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['operations-summary'],
    queryFn: () => apiRequest<SummaryPayload>('/api/v1/operations/summary'),
  });

  if (isLoading) return <LoadingState message={`Checking ${title} schema readiness...`} />;
  if (error || !data) {
    return (
      <ErrorState
        message={error instanceof Error ? error.message : 'Server unreachable'}
        onRetry={() => void refetch()}
      />
    );
  }

  const c = data.counts;
  const dbSnapshot: Record<ModuleWorkspaceProps['metricKey'], string> = {
    tables: `${c.tablesAvailable} available of ${c.tablesTotal} dining tables across ${c.floorsCount} floors in PostgreSQL.`,
    menu: `${c.menuItemsCount} SEA.FIRE.SALT. dishes seeded across ${c.menuCategoriesCount} categories in PostgreSQL.`,
    kitchen: `${c.stationsCount} preparation stations provisioned (${c.pendingKotsCount} pending KOTs).`,
    orders: `${c.openOrdersCount} open orders currently tracked against PostgreSQL order schema.`,
    inventory: `Normalized ingredients, recipes, movements, suppliers, purchase orders & GRN tables provisioned in PostgreSQL.`,
    reports: `All transactional, GST invoice, inventory valuation & employee sales tables ready for live reporting.`,
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[#202A32]">{title}</h1>
          <p className="mt-1 text-xs text-[#202A32]/70">{summaryText}</p>
        </div>
        <Badge variant="plum">{phase}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#28563C]" />
            PostgreSQL Schema & Seed Readiness
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <p className="rounded-md bg-[#F2F3F1] px-4 py-3 font-medium text-[#202A32]">
            {dbSnapshot[metricKey]}
          </p>

          <div>
            <p className="mb-2 flex items-center gap-1.5 font-semibold text-[#501744]">
              <Layers className="h-3.5 w-3.5" />
              Scheduled Transactional Workflows ({phase})
            </p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {workflowItems.map((item) => (
                <li
                  key={item}
                  className="rounded border border-[#202A32]/10 bg-white px-3 py-2 text-[#202A32]/85"
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

