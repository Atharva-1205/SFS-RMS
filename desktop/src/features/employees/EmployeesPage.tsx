import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Edit3,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StatePanels';
import { useToast } from '@/components/ui/ToastProvider';

interface RoleRecord {
  id: string;
  code: string;
  name: string;
  description: string | null;
  maxDiscountPercent: number;
  isSystem: boolean;
  employeeCount: number;
  permissions: string[];
}

interface PermissionRecord {
  id: string;
  code: string;
  module: string;
  action: string;
  description: string;
}

interface EmployeeRecord {
  id: string;
  employeeCode: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  joinedAt: string;
  username: string;
  lastLoginAt: string | null;
  role: { id: string; code: string; name: string; maxDiscountPercent: number };
}

interface AuditLogRecord {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  reason: string | null;
  ipAddress: string | null;
  createdAt: string;
  actorEmployee: { id: string; employeeCode: string; fullName: string } | null;
  terminal: { id: string; terminalCode: string; name: string } | null;
}

export function EmployeesPage() {
  const { hasPermission, employee: currentEmp } = useRmsStore();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const canManageStaff = hasPermission('employees:manage');
  const canManageRoles = hasPermission('employees:manage_roles');
  const canViewAudit = hasPermission('audit:view');

  const [activeTab, setActiveTab] = useState<'staff' | 'roles' | 'audit'>(
    hasPermission('employees:view') ? 'staff' : 'roles'
  );

  // Staff filters & dialogs
  const [search, setSearch] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editEmp, setEditEmp] = useState<EmployeeRecord | null>(null);
  const [deleteEmp, setDeleteEmp] = useState<EmployeeRecord | null>(null);

  // Create form state
  const [newForm, setNewForm] = useState({
    employeeCode: '',
    fullName: '',
    username: '',
    password: '',
    pin: '',
    roleId: '',
    phone: '',
    email: '',
  });

  // Edit form state
  const [editForm, setEditForm] = useState({
    fullName: '',
    roleId: '',
    phone: '',
    email: '',
    isActive: true,
    newPassword: '',
    newPin: '',
  });

  // Role editor state
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [draftPerms, setDraftPerms] = useState<Set<string>>(new Set());
  const [draftDiscount, setDraftDiscount] = useState<number>(0);

  // Audit filters
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditPage, setAuditPage] = useState(1);

  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: () => apiRequest<{ roles: RoleRecord[] }>('/api/v1/roles'),
  });

  const permissionsQuery = useQuery({
    queryKey: ['permissions'],
    queryFn: () => apiRequest<{ permissions: PermissionRecord[] }>('/api/v1/permissions'),
    enabled: canManageRoles || hasPermission('employees:view'),
  });

  const employeesQuery = useQuery({
    queryKey: ['employees', search, includeInactive],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (includeInactive) qs.set('includeInactive', 'true');
      return apiRequest<{ employees: EmployeeRecord[] }>(`/api/v1/employees?${qs.toString()}`);
    },
    enabled: hasPermission('employees:view'),
  });

  const auditQuery = useQuery({
    queryKey: ['audit-logs', auditActionFilter, auditPage],
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(auditPage), limit: '20' });
      if (auditActionFilter.trim()) qs.set('action', auditActionFilter.trim());
      return apiRequest<{
        total: number;
        totalPages: number;
        logs: AuditLogRecord[];
      }>(`/api/v1/audit-logs?${qs.toString()}`);
    },
    enabled: canViewAudit && activeTab === 'audit',
  });

  const groupedPermissions = useMemo(() => {
    const groups = new Map<string, PermissionRecord[]>();
    for (const p of permissionsQuery.data?.permissions ?? []) {
      const list = groups.get(p.module) ?? [];
      list.push(p);
      groups.set(p.module, list);
    }
    return Array.from(groups.entries());
  }, [permissionsQuery.data]);

  const selectRoleForEdit = (role: RoleRecord) => {
    setSelectedRoleId(role.id);
    setDraftPerms(new Set(role.permissions));
    setDraftDiscount(role.maxDiscountPercent);
  };

  const activeRole = useMemo(() => {
    const roles = rolesQuery.data?.roles ?? [];
    if (!roles.length) return null;
    const found = roles.find((r) => r.id === selectedRoleId) ?? roles[0];
    if (!selectedRoleId && found) {
      setSelectedRoleId(found.id);
      setDraftPerms(new Set(found.permissions));
      setDraftDiscount(found.maxDiscountPercent);
    }
    return found;
  }, [rolesQuery.data, selectedRoleId]);

  const createEmployeeMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/employees', {
        method: 'POST',
        body: JSON.stringify(newForm),
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setNewForm({
        employeeCode: '',
        fullName: '',
        username: '',
        password: '',
        pin: '',
        roleId: '',
        phone: '',
        email: '',
      });
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['roles'] });
      pushToast({ tone: 'success', title: 'Employee account created' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Unable to create employee',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const updateEmployeeMutation = useMutation({
    mutationFn: () => {
      if (!editEmp) throw new Error('No employee selected');
      return apiRequest(`/api/v1/employees/${editEmp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editForm.fullName,
          roleId: editForm.roleId,
          phone: editForm.phone || null,
          email: editForm.email || null,
          isActive: editForm.isActive,
          ...(editForm.newPassword ? { newPassword: editForm.newPassword } : {}),
          ...(editForm.newPin !== '' ? { newPin: editForm.newPin } : {}),
        }),
      });
    },
    onSuccess: () => {
      setEditEmp(null);
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['roles'] });
      pushToast({ tone: 'success', title: 'Employee updated' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Update failed',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const deleteEmployeeMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/employees/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleteEmp(null);
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['roles'] });
      pushToast({ tone: 'success', title: 'Employee deactivated & sessions revoked' });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Unable to deactivate employee',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const saveRolePermsMutation = useMutation({
    mutationFn: () => {
      if (!activeRole) throw new Error('No role selected');
      return apiRequest(`/api/v1/roles/${activeRole.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({
          permissionCodes: Array.from(draftPerms),
          maxDiscountPercent: draftDiscount,
        }),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
      pushToast({
        tone: 'success',
        title: 'Role permissions saved',
        description: 'Connected terminals have been synchronized automatically.',
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'error',
        title: 'Failed to save role permissions',
        description: err instanceof ApiRequestError ? err.message : 'Unexpected error',
      });
    },
  });

  const togglePerm = (code: string) => {
    setDraftPerms((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#202A32]">
            Employees, Roles & RBAC Security
          </h1>
          <p className="mt-1 text-xs text-[#202A32]/70">
            Manage staff credentials, configurable role-based permissions, and immutable audit trails.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('staff')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium ${
              activeTab === 'staff'
                ? 'bg-[#501744] text-[#FFF9E8]'
                : 'bg-white text-[#202A32] border border-[#202A32]/15'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Staff Directory
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('roles')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium ${
              activeTab === 'roles'
                ? 'bg-[#501744] text-[#FFF9E8]'
                : 'bg-white text-[#202A32] border border-[#202A32]/15'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Roles & Permissions
          </button>
          {canViewAudit && (
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium ${
                activeTab === 'audit'
                  ? 'bg-[#501744] text-[#FFF9E8]'
                  : 'bg-white text-[#202A32] border border-[#202A32]/15'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Audit Logs
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: STAFF DIRECTORY */}
      {activeTab === 'staff' && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-1 items-center gap-3">
                <div className="relative w-72">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#202A32]/45" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, code, or username..."
                    className="h-9 w-full rounded-md border border-[#202A32]/20 pl-9 pr-3 text-xs focus:border-[#501744] focus:outline-none"
                  />
                </div>
                <label className="flex items-center gap-1.5 text-xs text-[#202A32]/80">
                  <input
                    type="checkbox"
                    checked={includeInactive}
                    onChange={(e) => setIncludeInactive(e.target.checked)}
                    className="rounded border-[#202A32]/30"
                  />
                  Show inactive
                </label>
              </div>
              {canManageStaff && (
                <Button
                  size="sm"
                  onClick={() => {
                    setNewForm((f) => ({
                      ...f,
                      roleId: f.roleId || rolesQuery.data?.roles[0]?.id || '',
                    }));
                    setCreateOpen(true);
                  }}
                >
                  <Plus className="h-4 w-4" />
                  Add Employee
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {employeesQuery.isLoading ? (
              <div className="p-6">
                <LoadingState message="Loading staff accounts..." />
              </div>
            ) : employeesQuery.error ? (
              <div className="p-6">
                <ErrorState
                  message={employeesQuery.error.message}
                  onRetry={() => void employeesQuery.refetch()}
                />
              </div>
            ) : (employeesQuery.data?.employees ?? []).length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No matching employees"
                  description="Adjust your search filter or add a new employee account."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#202A32]/10 bg-[#F2F3F1] text-[#202A32]/75">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Code</th>
                      <th className="px-4 py-3 font-semibold">Full Name</th>
                      <th className="px-4 py-3 font-semibold">Username</th>
                      <th className="px-4 py-3 font-semibold">Role</th>
                      <th className="px-4 py-3 font-semibold">Last Login</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      {canManageStaff && <th className="px-4 py-3 text-right font-semibold">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#202A32]/10">
                    {employeesQuery.data!.employees.map((emp) => (
                      <tr key={emp.id} className="hover:bg-[#FFF9E8]/50">
                        <td className="px-4 py-3 font-mono font-medium">{emp.employeeCode}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#202A32]">{emp.fullName}</p>
                          {(emp.phone || emp.email) && (
                            <p className="text-[11px] text-[#202A32]/60">
                              {[emp.phone, emp.email].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[#202A32]/80">{emp.username}</td>
                        <td className="px-4 py-3">
                          <Badge variant="plum">{emp.role.name}</Badge>
                        </td>
                        <td className="px-4 py-3 text-[#202A32]/70">
                          {formatDateTime(emp.lastLoginAt)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={emp.isActive ? 'forest' : 'danger'}>
                            {emp.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                        </td>
                        {canManageStaff && (
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditEmp(emp);
                                  setEditForm({
                                    fullName: emp.fullName,
                                    roleId: emp.role.id,
                                    phone: emp.phone || '',
                                    email: emp.email || '',
                                    isActive: emp.isActive,
                                    newPassword: '',
                                    newPin: '',
                                  });
                                }}
                                className="rounded p-1.5 text-[#202A32]/70 hover:bg-[#F2F3F1] hover:text-[#202A32]"
                                title="Edit employee"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              {emp.id !== currentEmp?.id && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteEmp(emp)}
                                  className="rounded p-1.5 text-red-700/75 hover:bg-red-50 hover:text-red-800"
                                  title="Deactivate & remove employee"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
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

      {/* TAB 2: DYNAMIC ROLES & PERMISSIONS */}
      {activeTab === 'roles' && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-4">
            {(rolesQuery.data?.roles ?? []).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => selectRoleForEdit(r)}
                className={`w-full rounded-lg border p-4 text-left transition-colors ${
                  activeRole?.id === r.id
                    ? 'border-[#501744] bg-white shadow-sm'
                    : 'border-[#202A32]/10 bg-white/75 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#202A32]">{r.name}</span>
                  <Badge variant={activeRole?.id === r.id ? 'plum' : 'neutral'}>
                    {r.employeeCount} staff
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-[#202A32]/65">{r.description}</p>
                <p className="mt-2 text-[11px] font-medium text-[#28563C]">
                  {r.permissions.length} permissions · Max Discount {r.maxDiscountPercent}%
                </p>
              </button>
            ))}
          </div>

          <div className="lg:col-span-8">
            {activeRole && (
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <CardTitle>{activeRole.name} Permission Matrix</CardTitle>
                      <p className="mt-0.5 text-xs text-[#202A32]/65">
                        Permissions configured here are enforced live by backend routes and
                        broadcasted over LAN WebSockets.
                      </p>
                    </div>
                    {canManageRoles && (
                      <Button
                        size="sm"
                        variant="forest"
                        onClick={() => saveRolePermsMutation.mutate()}
                        disabled={saveRolePermsMutation.isPending}
                      >
                        {saveRolePermsMutation.isPending ? 'Saving...' : 'Save Permissions'}
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="flex items-center justify-between rounded-md bg-[#F2F3F1] px-4 py-3">
                    <div>
                      <p className="text-xs font-semibold text-[#202A32]">
                        Role Maximum Discount Ceiling (%)
                      </p>
                      <p className="text-[11px] text-[#202A32]/65">
                        Enforced server-side during order and bill discount authorization.
                      </p>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      disabled={!canManageRoles}
                      value={draftDiscount}
                      onChange={(e) => setDraftDiscount(Number(e.target.value))}
                      className="h-9 w-24 rounded-md border border-[#202A32]/20 bg-white px-2.5 text-right text-sm font-semibold focus:border-[#501744] focus:outline-none disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-4">
                    {groupedPermissions.map(([moduleName, perms]) => (
                      <div
                        key={moduleName}
                        className="rounded-md border border-[#202A32]/10 p-3.5"
                      >
                        <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[#501744]">
                          {moduleName}
                        </h4>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {perms.map((p) => {
                            const checked = draftPerms.has(p.code);
                            const lockAdminCore =
                              activeRole.code === 'ADMIN' && p.code === 'employees:manage_roles';
                            return (
                              <label
                                key={p.id}
                                className="flex cursor-pointer items-start gap-2.5 rounded p-1.5 hover:bg-[#F2F3F1]"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!canManageRoles || lockAdminCore}
                                  onChange={() => togglePerm(p.code)}
                                  className="mt-0.5 rounded border-[#202A32]/30 text-[#501744]"
                                />
                                <div className="text-xs">
                                  <p className="font-medium text-[#202A32]">{p.action}</p>
                                  <p className="text-[11px] text-[#202A32]/60">{p.description}</p>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: AUDIT LOGS */}
      {activeTab === 'audit' && canViewAudit && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>Immutable Audit Trail</CardTitle>
              <input
                type="text"
                value={auditActionFilter}
                onChange={(e) => {
                  setAuditActionFilter(e.target.value);
                  setAuditPage(1);
                }}
                placeholder="Filter by action (e.g. AUTH_LOGIN, ROLE...)"
                className="h-9 w-72 rounded-md border border-[#202A32]/20 px-3 text-xs focus:border-[#501744] focus:outline-none"
              />
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {auditQuery.isLoading ? (
              <div className="p-6">
                <LoadingState message="Loading audit history..." />
              </div>
            ) : auditQuery.error ? (
              <div className="p-6">
                <ErrorState message={auditQuery.error.message} />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#202A32]/10 bg-[#F2F3F1] text-[#202A32]/75">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Timestamp (IST)</th>
                        <th className="px-4 py-3 font-semibold">Action</th>
                        <th className="px-4 py-3 font-semibold">Entity</th>
                        <th className="px-4 py-3 font-semibold">Actor</th>
                        <th className="px-4 py-3 font-semibold">Terminal / IP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#202A32]/10">
                      {(auditQuery.data?.logs ?? []).map((log) => (
                        <tr key={log.id} className="hover:bg-[#FFF9E8]/40">
                          <td className="px-4 py-2.5 text-[#202A32]/75">
                            {formatDateTime(log.createdAt)}
                          </td>
                          <td className="px-4 py-2.5 font-mono font-medium text-[#501744]">
                            {log.action}
                          </td>
                          <td className="px-4 py-2.5">{log.entityType}</td>
                          <td className="px-4 py-2.5">
                            {log.actorEmployee
                              ? `${log.actorEmployee.fullName} (${log.actorEmployee.employeeCode})`
                              : 'System / Anonymous'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-[#202A32]/70">
                            {log.terminal?.terminalCode || 'Direct'} · {log.ipAddress || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between border-t border-[#202A32]/10 px-4 py-3 text-xs">
                  <span className="text-[#202A32]/65">
                    Page {auditPage} of {Math.max(1, auditQuery.data?.totalPages ?? 1)} (
                    {auditQuery.data?.total ?? 0} records)
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={auditPage <= 1}
                      onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={auditPage >= (auditQuery.data?.totalPages ?? 1)}
                      onClick={() => setAuditPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* CREATE EMPLOYEE MODAL */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          title="Add New Staff Account"
          description="Creates a user login and linked employee profile with server-hashed credentials."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createEmployeeMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Employee Code</label>
                <input
                  required
                  value={newForm.employeeCode}
                  onChange={(e) => setNewForm((f) => ({ ...f, employeeCode: e.target.value }))}
                  placeholder="SFS-EMP-006"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Assigned Role</label>
                <select
                  required
                  value={newForm.roleId}
                  onChange={(e) => setNewForm((f) => ({ ...f, roleId: e.target.value }))}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 bg-white px-2.5"
                >
                  {(rolesQuery.data?.roles ?? []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block font-medium">Full Name</label>
              <input
                required
                value={newForm.fullName}
                onChange={(e) => setNewForm((f) => ({ ...f, fullName: e.target.value }))}
                className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Username</label>
                <input
                  required
                  value={newForm.username}
                  onChange={(e) => setNewForm((f) => ({ ...f, username: e.target.value }))}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Quick PIN (4-6 digits)</label>
                <input
                  value={newForm.pin}
                  onChange={(e) => setNewForm((f) => ({ ...f, pin: e.target.value }))}
                  placeholder="Optional"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block font-medium">Initial Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={newForm.password}
                onChange={(e) => setNewForm((f) => ({ ...f, password: e.target.value }))}
                className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Phone</label>
                <input
                  value={newForm.phone}
                  onChange={(e) => setNewForm((f) => ({ ...f, phone: e.target.value }))}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Email</label>
                <input
                  type="email"
                  value={newForm.email}
                  onChange={(e) => setNewForm((f) => ({ ...f, email: e.target.value }))}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createEmployeeMutation.isPending}>
                {createEmployeeMutation.isPending ? 'Creating...' : 'Create Account'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* EDIT EMPLOYEE MODAL */}
      <Dialog open={Boolean(editEmp)} onOpenChange={(o) => !o && setEditEmp(null)}>
        <DialogContent
          title={`Edit ${editEmp?.fullName ?? 'Employee'}`}
          description="Update employee role assignment, active access status, or credentials."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateEmployeeMutation.mutate();
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="mb-1 block font-medium">Full Name</label>
              <input
                required
                value={editForm.fullName}
                onChange={(e) => setEditForm((f) => ({ ...f, fullName: e.target.value }))}
                className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Role</label>
                <select
                  value={editForm.roleId}
                  onChange={(e) => setEditForm((f) => ({ ...f, roleId: e.target.value }))}
                  className="h-9 w-full rounded-md border border-[#202A32]/20 bg-white px-2.5"
                >
                  {(rolesQuery.data?.roles ?? []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={editForm.isActive}
                    disabled={editEmp?.id === currentEmp?.id}
                    onChange={(e) => setEditForm((f) => ({ ...f, isActive: e.target.checked }))}
                  />
                  Account Active
                </label>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Reset Password (optional)</label>
                <input
                  type="password"
                  value={editForm.newPassword}
                  onChange={(e) => setEditForm((f) => ({ ...f, newPassword: e.target.value }))}
                  placeholder="Leave blank to keep"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Reset Quick PIN</label>
                <input
                  value={editForm.newPin}
                  onChange={(e) => setEditForm((f) => ({ ...f, newPin: e.target.value }))}
                  placeholder="4-6 digits or blank"
                  className="h-9 w-full rounded-md border border-[#202A32]/20 px-2.5"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3">
              <Button type="button" variant="outline" onClick={() => setEditEmp(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateEmployeeMutation.isPending}>
                {updateEmployeeMutation.isPending ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* SOFT DELETE CONFIRMATION */}
      <ConfirmDialog
        open={Boolean(deleteEmp)}
        onOpenChange={(o) => !o && setDeleteEmp(null)}
        title={`Deactivate ${deleteEmp?.fullName ?? 'Employee'}?`}
        description="This soft-deletes the staff profile, revokes all active terminal sessions immediately, and preserves historical orders and audit records."
        confirmLabel="Deactivate Account"
        isLoading={deleteEmployeeMutation.isPending}
        onConfirm={() => deleteEmp && deleteEmployeeMutation.mutate(deleteEmp.id)}
      />
    </div>
  );
}

