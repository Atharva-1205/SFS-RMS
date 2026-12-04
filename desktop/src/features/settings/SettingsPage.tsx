import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy,
  Database,
  Download,
  Monitor,
  Plus,
  Receipt,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { DeploymentMode, TerminalType } from '@sfs-rms/shared';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { formatBytes, formatDateTime } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { LoadingState } from '@/components/ui/StatePanels';
import { useToast } from '@/components/ui/ToastProvider';

interface TaxConfigRecord {
  id: string;
  code: string;
  name: string;
  cgstRate: number;
  sgstRate: number;
  otherTaxRate: number;
  isInclusive: boolean;
  isDefault: boolean;
  isActive: boolean;
}

interface RestaurantSettingsRecord {
  id: string;
  restaurantName: string;
  subtitle: string;
  address: string;
  phone: string;
  gstin: string | null;
  invoicePrefix: string;
  receiptFooter: string;
  deploymentMode: DeploymentMode;
  allowLanTerminals: boolean;
  defaultTaxConfigId: string | null;
}

interface TerminalRecord {
  id: string;
  terminalCode: string;
  name: string;
  terminalType: TerminalType;
  mode: DeploymentMode;
  ipAddress: string | null;
  lastSeenAt: string | null;
  isActive: boolean;
  isOnline: boolean;
}

interface BackupResponse {
  backupDir: string;
  files: { fileName: string; sizeBytes: number; modifiedAt: string }[];
  logs: {
    id: string;
    fileName: string;
    actionType: string;
    status: string;
    sizeBytes: number;
    notes: string | null;
    createdAt: string;
    triggeredByEmployee: { fullName: string; employeeCode: string } | null;
  }[];
}

export function SettingsPage() {
  const { hasPermission } = useRmsStore();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const canManageSettings = hasPermission('settings:manage');
  const canManageTaxes = hasPermission('settings:manage_taxes');
  const canManageTerminals = hasPermission('settings:manage_terminals');
  const canViewBackups = hasPermission('backup:view');
  const canCreateBackup = hasPermission('backup:create');
  const canRestoreBackup = hasPermission('backup:restore');

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () =>
      apiRequest<{
        settings: RestaurantSettingsRecord;
        lanEndpoints: { interfaceName: string; ip: string; url: string }[];
        serverPort: number;
      }>('/api/v1/settings'),
    enabled: hasPermission('settings:view'),
  });

  const taxesQuery = useQuery({
    queryKey: ['taxes'],
    queryFn: () => apiRequest<{ taxes: TaxConfigRecord[] }>('/api/v1/settings/taxes'),
    enabled: hasPermission('settings:view') || canManageTaxes,
  });

  const terminalsQuery = useQuery({
    queryKey: ['terminals'],
    queryFn: () => apiRequest<{ terminals: TerminalRecord[] }>('/api/v1/auth/terminals'),
    enabled: hasPermission('settings:view') || canManageTerminals,
  });

  const backupsQuery = useQuery({
    queryKey: ['backups'],
    queryFn: () => apiRequest<BackupResponse>('/api/v1/backups'),
    enabled: canViewBackups,
  });

  const [form, setForm] = useState<RestaurantSettingsRecord | null>(null);
  useEffect(() => {
    if (settingsQuery.data?.settings) {
      setForm(settingsQuery.data.settings);
    }
  }, [settingsQuery.data]);

  const [taxOpen, setTaxOpen] = useState(false);
  const [taxForm, setTaxForm] = useState({
    code: '',
    name: '',
    cgstRate: '2.5',
    sgstRate: '2.5',
    otherTaxRate: '0',
    isInclusive: false,
    isDefault: false,
  });

  const [termOpen, setTermOpen] = useState(false);
  const [termForm, setTermForm] = useState<{
    terminalCode: string;
    name: string;
    terminalType: TerminalType;
    mode: DeploymentMode;
  }>({
    terminalCode: '',
    name: '',
    terminalType: 'KITCHEN',
    mode: 'MODE_B',
  });
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);
  const [deactivateTerm, setDeactivateTerm] = useState<TerminalRecord | null>(null);

  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [restorePhrase, setRestorePhrase] = useState('');

  const saveSettingsMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/settings', {
        method: 'PUT',
        body: JSON.stringify({
          restaurantName: form!.restaurantName,
          subtitle: form!.subtitle,
          address: form!.address,
          phone: form!.phone,
          gstin: form!.gstin || '',
          invoicePrefix: form!.invoicePrefix,
          receiptFooter: form!.receiptFooter,
          deploymentMode: form!.deploymentMode,
          allowLanTerminals: form!.allowLanTerminals,
          defaultTaxConfigId: form!.defaultTaxConfigId || null,
        }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['settings'] });
      pushToast({ tone: 'success', title: 'Restaurant settings saved' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Save failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const createTaxMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/settings/taxes', {
        method: 'POST',
        body: JSON.stringify({
          code: taxForm.code.toUpperCase(),
          name: taxForm.name,
          cgstRate: Number(taxForm.cgstRate),
          sgstRate: Number(taxForm.sgstRate),
          otherTaxRate: Number(taxForm.otherTaxRate || 0),
          isInclusive: taxForm.isInclusive,
          isDefault: taxForm.isDefault,
        }),
      }),
    onSuccess: () => {
      setTaxOpen(false);
      setTaxForm({
        code: '',
        name: '',
        cgstRate: '2.5',
        sgstRate: '2.5',
        otherTaxRate: '0',
        isInclusive: false,
        isDefault: false,
      });
      void qc.invalidateQueries({ queryKey: ['taxes'] });
      pushToast({ tone: 'success', title: 'Tax rule created' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Tax creation failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const registerTerminalMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ terminalSecret: string }>('/api/v1/auth/terminals/register', {
        method: 'POST',
        body: JSON.stringify(termForm),
      }),
    onSuccess: (res) => {
      setIssuedSecret(res.terminalSecret);
      void qc.invalidateQueries({ queryKey: ['terminals'] });
      pushToast({ tone: 'success', title: 'LAN terminal registered' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Terminal registration failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const deactivateTerminalMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/auth/terminals/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeactivateTerm(null);
      void qc.invalidateQueries({ queryKey: ['terminals'] });
      pushToast({ tone: 'success', title: 'Terminal deactivated' });
    },
  });

  const createBackupMutation = useMutation({
    mutationFn: () => apiRequest('/api/v1/backups', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['backups'] });
      pushToast({ tone: 'success', title: 'PostgreSQL backup completed' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Backup failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const restoreBackupMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ fileName: restoreTarget, confirmPhrase: restorePhrase }),
      }),
    onSuccess: () => {
      setRestoreTarget(null);
      setRestorePhrase('');
      void qc.invalidateQueries();
      pushToast({ tone: 'success', title: 'Database restored cleanly' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Restore failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  if (settingsQuery.isLoading) return <LoadingState message="Loading system configuration..." />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-[#202A32]">
          System Settings, LAN Multi-Terminal & Backups
        </h1>
        <p className="mt-1 text-xs text-[#202A32]/70">
          Configure restaurant profile, GST rules, Mode A/B local network terminals, and database recovery.
        </p>
      </div>

      {/* 1. RESTAURANT PROFILE & LAN DEPLOYMENT */}
      {form && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Restaurant Profile & Local Server Networking</CardTitle>
              <Badge variant={form.allowLanTerminals ? 'forest' : 'neutral'}>
                {form.deploymentMode === 'MODE_A' ? 'Mode A Host' : 'Mode B Terminal'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block font-medium">Restaurant Brand Name</label>
                <input
                  disabled={!canManageSettings}
                  value={form.restaurantName}
                  onChange={(e) => setForm({ ...form, restaurantName: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-3"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Subtitle</label>
                <input
                  disabled={!canManageSettings}
                  value={form.subtitle}
                  onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-3"
                />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block font-medium">Branch Address (Invoices & Receipts)</label>
                <input
                  disabled={!canManageSettings}
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-3"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Phone Number</label>
                <input
                  disabled={!canManageSettings}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-3"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">GSTIN</label>
                <input
                  disabled={!canManageSettings}
                  value={form.gstin ?? ''}
                  placeholder="Optional until GST billing enabled"
                  onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-3 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Invoice Number Prefix</label>
                <input
                  disabled={!canManageSettings}
                  value={form.invoicePrefix}
                  onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-3 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Default Tax Configuration</label>
                <select
                  disabled={!canManageSettings}
                  value={form.defaultTaxConfigId ?? ''}
                  onChange={(e) => setForm({ ...form, defaultTaxConfigId: e.target.value || null })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 bg-white px-3"
                >
                  {(taxesQuery.data?.taxes ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Detected LAN Addresses */}
            <div className="rounded-md border border-[#28563C]/20 bg-[#F2F3F1] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#28563C]">Local Network (LAN) Addresses for Mode B Terminals</p>
                  <p className="text-[11px] text-[#202A32]/70">
                    Point Kitchen, Waiter, or Secondary Cashier computers to any URL below on your local Wi-Fi/Ethernet.
                  </p>
                </div>
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    disabled={!canManageSettings}
                    checked={form.allowLanTerminals}
                    onChange={(e) => setForm({ ...form, allowLanTerminals: e.target.checked })}
                  />
                  Allow LAN Terminals
                </label>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {(settingsQuery.data?.lanEndpoints ?? []).map((ep) => (
                  <button
                    key={ep.url}
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(ep.url);
                      pushToast({ tone: 'info', title: `Copied ${ep.url}` });
                    }}
                    className="inline-flex items-center gap-1.5 rounded border border-[#202A32]/15 bg-white px-2.5 py-1 font-mono text-[11px] hover:bg-[#FFF9E8]"
                  >
                    <Copy className="h-3 w-3 text-[#501744]" />
                    {ep.interfaceName}: {ep.url}
                  </button>
                ))}
              </div>
            </div>

            {canManageSettings && (
              <div className="flex justify-end">
                <Button
                  size="sm"
                  onClick={() => saveSettingsMutation.mutate()}
                  disabled={saveSettingsMutation.isPending}
                >
                  {saveSettingsMutation.isPending ? 'Saving...' : 'Save Settings'}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* 2. TAX CONFIGURATIONS */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[#501744]" />
                Configurable Tax Rules
              </CardTitle>
              {canManageTaxes && (
                <Button size="sm" variant="outline" onClick={() => setTaxOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  New Tax Rule
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-[#202A32]/10 p-0">
            {(taxesQuery.data?.taxes ?? []).map((t) => (
              <div key={t.id} className="flex items-center justify-between px-5 py-3 text-xs">
                <div>
                  <p className="font-semibold text-[#202A32]">
                    {t.name}{' '}
                    {t.isDefault && (
                      <Badge variant="forest" className="ml-1">
                        Default
                      </Badge>
                    )}
                  </p>
                  <p className="font-mono text-[11px] text-[#202A32]/65">
                    {t.code} · CGST {t.cgstRate}% + SGST {t.sgstRate}%
                    {t.otherTaxRate > 0 ? ` + Other ${t.otherTaxRate}%` : ''} ·{' '}
                    {t.isInclusive ? 'Tax Inclusive' : 'Tax Exclusive'}
                  </p>
                </div>
                <Badge variant={t.isActive ? 'neutral' : 'danger'}>
                  {t.isActive ? 'Active' : 'Disabled'}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* 3. CONNECTED TERMINALS */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Monitor className="h-4 w-4 text-[#28563C]" />
                Registered LAN Terminals
              </CardTitle>
              {canManageTerminals && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setIssuedSecret(null);
                    setTermOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Register Terminal
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-[#202A32]/10 p-0">
            {(terminalsQuery.data?.terminals ?? []).length === 0 ? (
              <p className="p-5 text-xs text-[#202A32]/65">
                No secondary terminals registered yet. Single-computer Mode A works without registering extra terminals.
              </p>
            ) : (
              terminalsQuery.data!.terminals.map((term) => (
                <div key={term.id} className="flex items-center justify-between px-5 py-3 text-xs">
                  <div>
                    <p className="font-semibold text-[#202A32]">
                      {term.name}{' '}
                      <span className="font-mono text-[#501744]">({term.terminalCode})</span>
                    </p>
                    <p className="text-[11px] text-[#202A32]/65">
                      {term.terminalType} · {term.mode} · IP: {term.ipAddress || 'Pending'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={term.isOnline ? 'forest' : term.isActive ? 'neutral' : 'danger'}>
                      {term.isOnline ? 'Online' : term.isActive ? 'Offline' : 'Revoked'}
                    </Badge>
                    {canManageTerminals && term.isActive && (
                      <button
                        type="button"
                        onClick={() => setDeactivateTerm(term)}
                        className="rounded p-1 text-red-700 hover:bg-red-50"
                        title="Deactivate terminal"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* 4. POSTGRESQL BACKUP & RESTORE */}
      {canViewBackups && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-[#501744]" />
                  PostgreSQL Backup & Restore
                </CardTitle>
                <p className="mt-0.5 font-mono text-[11px] text-[#202A32]/60">
                  Storage path: {backupsQuery.data?.backupDir ?? './backups'}
                </p>
              </div>
              {canCreateBackup && (
                <Button
                  size="sm"
                  variant="forest"
                  onClick={() => createBackupMutation.mutate()}
                  disabled={createBackupMutation.isPending}
                >
                  <Download className="h-3.5 w-3.5" />
                  {createBackupMutation.isPending ? 'Creating Dump...' : 'Create Backup Now'}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {(backupsQuery.data?.files ?? []).length === 0 ? (
              <p className="p-5 text-xs text-[#202A32]/65">
                No backup archives recorded yet. Click "Create Backup Now" to generate a full PostgreSQL custom dump.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#202A32]/10 bg-[#F2F3F1]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Archive File</th>
                      <th className="px-4 py-2.5 font-semibold">Size</th>
                      <th className="px-4 py-2.5 font-semibold">Created At (IST)</th>
                      {canRestoreBackup && <th className="px-4 py-2.5 text-right font-semibold">Recovery</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#202A32]/10">
                    {backupsQuery.data!.files.map((f) => (
                      <tr key={f.fileName}>
                        <td className="px-4 py-2.5 font-mono font-medium">{f.fileName}</td>
                        <td className="px-4 py-2.5">{formatBytes(f.sizeBytes)}</td>
                        <td className="px-4 py-2.5">{formatDateTime(f.modifiedAt)}</td>
                        {canRestoreBackup && (
                          <td className="px-4 py-2.5 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setRestoreTarget(f.fileName);
                                setRestorePhrase('');
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Restore
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* NEW TAX DIALOG */}
      <Dialog open={taxOpen} onOpenChange={setTaxOpen}>
        <DialogContent title="Create GST / Tax Rule">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createTaxMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Code</label>
                <input
                  required
                  value={taxForm.code}
                  onChange={(e) => setTaxForm({ ...taxForm, code: e.target.value })}
                  placeholder="GST_12"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Display Name</label>
                <input
                  required
                  value={taxForm.name}
                  onChange={(e) => setTaxForm({ ...taxForm, name: e.target.value })}
                  placeholder="GST 12% (6% + 6%)"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block font-medium">CGST %</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={taxForm.cgstRate}
                  onChange={(e) => setTaxForm({ ...taxForm, cgstRate: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">SGST %</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={taxForm.sgstRate}
                  onChange={(e) => setTaxForm({ ...taxForm, sgstRate: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Other %</label>
                <input
                  type="number"
                  step="0.01"
                  value={taxForm.otherTaxRate}
                  onChange={(e) => setTaxForm({ ...taxForm, otherTaxRate: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
            </div>
            <div className="flex gap-4 pt-1">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={taxForm.isInclusive}
                  onChange={(e) => setTaxForm({ ...taxForm, isInclusive: e.target.checked })}
                />
                Inclusive in item price
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={taxForm.isDefault}
                  onChange={(e) => setTaxForm({ ...taxForm, isDefault: e.target.checked })}
                />
                Set as default
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setTaxOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createTaxMutation.isPending}>
                Create Tax Rule
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* REGISTER TERMINAL DIALOG */}
      <Dialog open={termOpen} onOpenChange={setTermOpen}>
        <DialogContent
          title="Register LAN Terminal"
          description="Provision a physical Cashier, Waiter, Kitchen, or Manager station."
        >
          {issuedSecret ? (
            <div className="space-y-3 text-xs">
              <div className="rounded-md border border-[#28563C]/30 bg-[#FFF9E8] p-3.5">
                <p className="font-semibold text-[#28563C]">Terminal Secret Issued (Shown Once)</p>
                <p className="mt-2 break-all rounded bg-white p-2 font-mono text-[11px] border">
                  {issuedSecret}
                </p>
              </div>
              <div className="flex justify-end">
                <Button onClick={() => setTermOpen(false)}>Done</Button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                registerTerminalMutation.mutate();
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="mb-1 block font-medium">Terminal Code</label>
                <input
                  required
                  value={termForm.terminalCode}
                  onChange={(e) => setTermForm({ ...termForm, terminalCode: e.target.value })}
                  placeholder="KDS-MAIN-01"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Display Name</label>
                <input
                  required
                  value={termForm.name}
                  onChange={(e) => setTermForm({ ...termForm, name: e.target.value })}
                  placeholder="Main Kitchen Display"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium">Terminal Role</label>
                  <select
                    value={termForm.terminalType}
                    onChange={(e) =>
                      setTermForm({ ...termForm, terminalType: e.target.value as TerminalType })
                    }
                    className="h-9 w-full rounded-md border border-[#202A32]/20 bg-white px-2.5"
                  >
                    <option value="KITCHEN">Kitchen</option>
                    <option value="CASHIER">Cashier</option>
                    <option value="WAITER">Waiter</option>
                    <option value="MANAGER">Manager</option>
                    <option value="ALL_IN_ONE">All-in-One</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium">Mode</label>
                  <select
                    value={termForm.mode}
                    onChange={(e) =>
                      setTermForm({ ...termForm, mode: e.target.value as DeploymentMode })
                    }
                    className="h-9 w-full rounded-md border border-[#202A32]/20 bg-white px-2.5"
                  >
                    <option value="MODE_B">Mode B (LAN Client)</option>
                    <option value="MODE_A">Mode A (Host)</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setTermOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={registerTerminalMutation.isPending}>
                  Register Terminal
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deactivateTerm)}
        onOpenChange={(o) => !o && setDeactivateTerm(null)}
        title={`Revoke terminal ${deactivateTerm?.terminalCode ?? ''}?`}
        description="Connected sessions using this terminal will be terminated immediately."
        confirmLabel="Revoke Terminal"
        isLoading={deactivateTerminalMutation.isPending}
        onConfirm={() => deactivateTerm && deactivateTerminalMutation.mutate(deactivateTerm.id)}
      />

      {/* RESTORE DATABASE CONFIRMATION MODAL */}
      <Dialog open={Boolean(restoreTarget)} onOpenChange={(o) => !o && setRestoreTarget(null)}>
        <DialogContent
          title="Restore PostgreSQL Database"
          description={`Restoring ${restoreTarget ?? ''} overwrites current operational records with the snapshot archive.`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              restoreBackupMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <p className="text-[#202A32]/80">
              Type <code className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-red-800">RESTORE DATABASE</code> to confirm:
            </p>
            <input
              required
              value={restorePhrase}
              onChange={(e) => setRestorePhrase(e.target.value)}
              placeholder="RESTORE DATABASE"
              className="h-9 w-full rounded-md border border-red-300 px-3 font-mono"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setRestoreTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                disabled={restorePhrase !== 'RESTORE DATABASE' || restoreBackupMutation.isPending}
              >
                {restoreBackupMutation.isPending ? 'Restoring...' : 'Confirm Restore'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

