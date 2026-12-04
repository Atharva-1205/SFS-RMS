import { useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  ShoppingBag,
  Grid2x2,
  ClipboardList,
  Flame,
  UtensilsCrossed,
  Boxes,
  Truck,
  Users,
  BarChart3,
  Settings,
  LogOut,
  X,
} from 'lucide-react';
import { RESTAURANT_IDENTITY } from '@sfs-rms/shared';
import { cn } from '@/lib/utils';
import { useRmsStore } from '@/stores/useRmsStore';
import { apiRequest } from '@/lib/api';
import { realtimeClient } from '@/lib/realtimeClient';

interface NavEntry {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  anyPermissions: string[];
}

const NAV_ITEMS: NavEntry[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, anyPermissions: ['dashboard:view', 'kitchen:view', 'tables:view'] },
  { to: '/pos', label: 'POS', icon: ShoppingBag, anyPermissions: ['pos:access', 'orders:create'] },
  { to: '/tables', label: 'Tables', icon: Grid2x2, anyPermissions: ['tables:view', 'sessions:view'] },
  { to: '/orders', label: 'Orders', icon: ClipboardList, anyPermissions: ['orders:view'] },
  { to: '/kitchen', label: 'Kitchen', icon: Flame, anyPermissions: ['kitchen:view'] },
  { to: '/menu', label: 'Menu', icon: UtensilsCrossed, anyPermissions: ['menu:view', 'menu:manage'] },
  { to: '/inventory', label: 'Inventory', icon: Boxes, anyPermissions: ['inventory:view'] },
  { to: '/purchases', label: 'Purchases', icon: Truck, anyPermissions: ['purchasing:view'] },
  { to: '/employees', label: 'Employees', icon: Users, anyPermissions: ['employees:view', 'employees:manage_roles'] },
  { to: '/reports', label: 'Reports', icon: BarChart3, anyPermissions: ['reports:operational', 'reports:financial'] },
  { to: '/settings', label: 'Settings', icon: Settings, anyPermissions: ['settings:view', 'backup:view'] },
];

export function Sidebar({
  mobileOpen = false,
  onMobileClose,
}: {
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}) {
  const { permissions, employee, terminalCode, clearSession } = useRmsStore();
  const permSet = new Set(permissions);

  const visibleItems = NAV_ITEMS.filter((item) =>
    item.anyPermissions.some((code) => permSet.has(code))
  );

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onMobileClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, onMobileClose]);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session even if server unreachable
    } finally {
      onMobileClose?.();
      realtimeClient.stop();
      clearSession();
    }
  };

  const sidebarContent = (isDrawer = false) => (
    <aside
      className={cn(
        'flex h-full flex-col bg-[#202A32] text-[#FFF9E8] select-none',
        isDrawer ? 'w-64 shadow-2xl' : 'w-60 xl:w-64 shrink-0'
      )}
    >
      {/* Subtle Brand Wordmark */}
      <div className="border-b border-white/10 px-5 py-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-serif text-xl font-semibold tracking-[0.14em] text-[#FFF9E8]">
              {RESTAURANT_IDENTITY.brand}
            </p>
            <p className="mt-0.5 text-[10px] uppercase tracking-[0.22em] text-[#FFF9E8]/60">
              {RESTAURANT_IDENTITY.subtitle} · RMS
            </p>
          </div>
          {isDrawer && (
            <button
              type="button"
              onClick={onMobileClose}
              aria-label="Close navigation menu"
              className="rounded-md p-1 text-[#FFF9E8]/70 hover:bg-white/10 hover:text-[#FFF9E8]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="mt-3 rounded bg-white/5 px-2.5 py-1.5 text-[11px] text-[#FFF9E8]/75">
          Wagle Estate, Thane West
        </div>
      </div>

      {/* Navigation Modules */}
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => onMobileClose?.()}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-[#28563C] text-[#FFF9E8] shadow-sm'
                    : 'text-[#FFF9E8]/75 hover:bg-white/10 hover:text-[#FFF9E8]'
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Active Staff + Logout */}
      <div className="border-t border-white/10 p-4">
        <div className="mb-3 rounded-md bg-white/5 p-3">
          <p className="truncate text-sm font-medium text-[#FFF9E8]">
            {employee?.fullName ?? 'Staff Member'}
          </p>
          <div className="mt-1 flex items-center justify-between text-[11px] text-[#FFF9E8]/65">
            <span>{employee?.role.name}</span>
            <span className="font-mono">{terminalCode}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-white/15 px-3 py-2 text-xs font-medium text-[#FFF9E8]/85 transition-colors hover:bg-[#501744] hover:border-[#501744]"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </aside>
  );

  return (
    <>
      {/* Persistent Desktop Navigation Sidebar */}
      <div className="hidden h-screen lg:flex lg:shrink-0">{sidebarContent(false)}</div>

      {/* Mobile & Tablet Slide-Over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="RMS navigation">
          <div
            className="fixed inset-0 bg-[#202A32]/55 backdrop-blur-[1px]"
            onClick={() => onMobileClose?.()}
          />
          <div className="relative z-10 h-full">{sidebarContent(true)}</div>
        </div>
      )}
    </>
  );
}

