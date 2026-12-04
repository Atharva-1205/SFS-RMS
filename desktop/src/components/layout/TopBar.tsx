import { useEffect, useState } from 'react';
import { Menu, Wifi, WifiOff, RefreshCw, MonitorSmartphone } from 'lucide-react';
import { useRmsStore } from '@/stores/useRmsStore';
import { Badge } from '@/components/ui/Badge';

export function TopBar({ onOpenNav }: { onOpenNav?: () => void }) {
  const { wsStatus, wsConnectedCount, deploymentMode, serverUrl, terminalCode, employee } =
    useRmsStore();

  const [clock, setClock] = useState(() =>
    new Intl.DateTimeFormat('en-IN', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    }).format(new Date())
  );

  useEffect(() => {
    const id = setInterval(() => {
      setClock(
        new Intl.DateTimeFormat('en-IN', {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Asia/Kolkata',
        }).format(new Date())
      );
    }, 15000);
    return () => clearInterval(id);
  }, []);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#202A32]/10 bg-white px-3 sm:px-5 lg:px-6">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3 text-xs text-[#202A32]/75">
        {onOpenNav && (
          <button
            type="button"
            onClick={onOpenNav}
            aria-label="Open navigation menu"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#202A32]/15 bg-white text-[#202A32] hover:bg-[#F2F3F1] lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
        )}
        <span className="inline-flex items-center gap-1.5 font-medium text-[#202A32] truncate">
          <MonitorSmartphone className="h-4 w-4 shrink-0 text-[#501744]" />
          <span className="hidden sm:inline">
            {deploymentMode === 'MODE_A' ? 'Mode A · Primary Host' : 'Mode B · LAN Terminal'}
          </span>
          <span className="sm:hidden">SFS RMS</span>
        </span>
        <span className="hidden text-[#202A32]/30 sm:inline">|</span>
        <span className="hidden font-mono text-[11px] sm:inline">{terminalCode}</span>
        <span className="hidden text-[#202A32]/55 xl:inline">({serverUrl})</span>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <span className="hidden text-xs text-[#202A32]/70 lg:inline">{clock} IST</span>

        {wsStatus === 'connected' ? (
          <Badge variant="forest">
            <Wifi className="h-3 w-3" />
            <span className="hidden sm:inline">
              Live Sync ({wsConnectedCount} terminal{wsConnectedCount === 1 ? '' : 's'})
            </span>
            <span className="sm:hidden">Live</span>
          </Badge>
        ) : wsStatus === 'reconnecting' || wsStatus === 'connecting' ? (
          <Badge variant="warning">
            <RefreshCw className="h-3 w-3 animate-spin" />
            <span className="hidden sm:inline">Reconnecting...</span>
            <span className="sm:hidden">Syncing</span>
          </Badge>
        ) : (
          <Badge variant="danger">
            <WifiOff className="h-3 w-3" />
            Offline
          </Badge>
        )}

        <Badge variant="plum" className="hidden sm:inline-flex">
          {employee?.role.name ?? 'Staff'}
        </Badge>
      </div>
    </header>
  );
}

