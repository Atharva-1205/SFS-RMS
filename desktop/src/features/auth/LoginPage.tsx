import { useEffect, useState } from 'react';
import {
  KeyRound,
  Lock,
  Monitor,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
  Delete,
} from 'lucide-react';
import { RESTAURANT_IDENTITY, type DeploymentMode, type TerminalType } from '@sfs-rms/shared';
import { apiRequest, ApiRequestError } from '@/lib/api';
import { useRmsStore, type AuthEmployeeState } from '@/stores/useRmsStore';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/ToastProvider';

interface AuthResponse {
  token: string;
  expiresAt: string;
  user: { id: string; username: string };
  employee: AuthEmployeeState;
  permissions: string[];
}

export function LoginPage() {
  const { pushToast } = useToast();
  const {
    serverUrl,
    deploymentMode,
    terminalCode,
    terminalName,
    terminalType,
    setConnectionConfig,
    setSession,
  } = useRmsStore();

  const [tab, setTab] = useState<'password' | 'pin'>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showNetworkConfig, setShowNetworkConfig] = useState(false);
  const [draftMode, setDraftMode] = useState<DeploymentMode>(deploymentMode);
  const [draftUrl, setDraftUrl] = useState(serverUrl);
  const [draftTermCode, setDraftTermCode] = useState(terminalCode);
  const [draftTermName, setDraftTermName] = useState(terminalName);
  const [draftTermType, setDraftTermType] = useState<TerminalType>(terminalType);
  const [healthStatus, setHealthStatus] = useState<{
    checked: boolean;
    ok: boolean;
    label: string;
  }>({ checked: false, ok: false, label: 'Not checked' });

  useEffect(() => {
    if (!window.rmsDesktop) return;
    window.rmsDesktop.getTerminalConfig().then((cfg) => {
      setConnectionConfig({
        serverUrl: cfg.serverUrl,
        deploymentMode: cfg.deploymentMode,
        terminalCode: cfg.terminalCode,
        terminalName: cfg.terminalName,
        terminalType: cfg.terminalType,
      });
      setDraftMode(cfg.deploymentMode);
      setDraftUrl(cfg.serverUrl);
      setDraftTermCode(cfg.terminalCode);
      setDraftTermName(cfg.terminalName);
      setDraftTermType(cfg.terminalType);
    });
  }, [setConnectionConfig]);

  const checkHealth = async (targetUrl = serverUrl) => {
    const clean = targetUrl.trim().replace(/\/$/, '');
    try {
      let ok = false;
      let label = 'Server unreachable';
      if (window.rmsDesktop) {
        const res = await window.rmsDesktop.testServerConnection(clean);
        ok = Boolean(res.ok);
        const dbState = typeof res.data?.database === 'string' ? res.data.database : 'unknown';
        label = ok ? `Connected · PostgreSQL ${dbState}` : res.error || 'Server unreachable';
      } else {
        const res = await fetch(`${clean}/api/v1/settings/health`);
        const json = (await res.json()) as { database?: string };
        ok = res.ok;
        label = ok ? `Connected · PostgreSQL ${json.database ?? 'ok'}` : 'Server degraded';
      }
      setHealthStatus({ checked: true, ok, label });
      return ok;
    } catch {
      setHealthStatus({ checked: true, ok: false, label: 'Server offline' });
      return false;
    }
  };

  useEffect(() => {
    void checkHealth(serverUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverUrl]);

  const handleSaveNetworkConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedUrl =
      draftMode === 'MODE_A' ? 'http://127.0.0.1:4000' : draftUrl.trim().replace(/\/$/, '');

    const next = {
      deploymentMode: draftMode,
      serverUrl: resolvedUrl,
      terminalCode: draftTermCode.trim() || 'HOST-MAIN-01',
      terminalName: draftTermName.trim() || 'Terminal Workstation',
      terminalType: draftTermType,
    };

    if (window.rmsDesktop) {
      await window.rmsDesktop.saveTerminalConfig({
        ...next,
        autoStartLocalServer: draftMode === 'MODE_A',
      });
    }
    setConnectionConfig(next);
    const ok = await checkHealth(resolvedUrl);
    pushToast({
      tone: ok ? 'success' : 'info',
      title: 'Terminal configuration updated',
      description: ok
        ? `Connected cleanly to ${resolvedUrl}`
        : `Saved ${resolvedUrl}, waiting for server availability`,
    });
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const payload = await apiRequest<AuthResponse>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password, terminalCode }),
      });
      setSession(payload);
      pushToast({
        tone: 'success',
        title: `Welcome, ${payload.employee.fullName}`,
        description: `Signed in as ${payload.employee.role.name}`,
      });
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length < 4) {
      setErrorMsg('Enter your 4 to 6 digit staff PIN');
      return;
    }
    setErrorMsg(null);
    setLoading(true);
    try {
      const payload = await apiRequest<AuthResponse>('/api/v1/auth/pin-login', {
        method: 'POST',
        body: JSON.stringify({ pin, terminalCode }),
      });
      setSession(payload);
      pushToast({
        tone: 'success',
        title: `Welcome, ${payload.employee.fullName}`,
        description: `Signed in as ${payload.employee.role.name}`,
      });
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? err.message : 'Invalid staff PIN');
      setPin('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full bg-[#202A32]">
      {/* Left Brand Operations Panel */}
      <div className="hidden w-5/12 flex-col justify-between bg-[#202A32] p-12 text-[#FFF9E8] lg:flex border-r border-white/10">
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border border-[#FFF9E8]/20 bg-white/5 px-3 py-1 text-xs uppercase tracking-[0.2em] text-[#FFF9E8]/80">
            <ShieldCheck className="h-3.5 w-3.5 text-[#D0EDE3]" />
            Offline-First RMS Platform
          </span>
          <h1 className="mt-8 font-serif text-5xl font-semibold tracking-[0.12em] text-[#FFF9E8]">
            {RESTAURANT_IDENTITY.brand}
          </h1>
          <p className="mt-2 text-sm uppercase tracking-[0.26em] text-[#D0EDE3]">
            {RESTAURANT_IDENTITY.subtitle}
          </p>
          <p className="mt-6 max-w-md text-sm leading-relaxed text-[#FFF9E8]/75">
            Centralized restaurant operations platform for Wagle Estate, Thane West — managing
            table sessions, multi-station KOT routing, GST billing, inventory recipes, suppliers,
            and role-governed audit controls on a single authoritative PostgreSQL server.
          </p>
        </div>

        <div className="space-y-4 border-t border-white/10 pt-6 text-xs text-[#FFF9E8]/70">
          <div className="flex items-center justify-between">
            <span>Restaurant Location</span>
            <span className="text-[#FFF9E8]">Wagle Estate, Thane West</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Terminal Mode</span>
            <span className="text-[#FFF9E8]">
              {deploymentMode === 'MODE_A' ? 'Mode A · Host Workstation' : 'Mode B · LAN Client'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Authoritative Server</span>
            <span className="font-mono text-[#FFF9E8]">{serverUrl}</span>
          </div>
        </div>
      </div>

      {/* Right Authentication Panel */}
      <div className="flex flex-1 flex-col items-center justify-center bg-[#F2F3F1] p-6">
        <div className="w-full max-w-[520px] space-y-5">
          {/* Health + Connection Pill */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#202A32]/10 bg-white px-4 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Server className="h-4 w-4 shrink-0 text-[#501744]" />
              <span className="shrink-0 whitespace-nowrap font-medium text-[#202A32]">{terminalCode}</span>
              <Badge variant={healthStatus.ok ? 'forest' : 'danger'} className="whitespace-nowrap">
                {healthStatus.ok ? <Wifi className="h-3 w-3" /> : null}
                {healthStatus.label}
              </Badge>
            </div>
            <button
              type="button"
              onClick={() => setShowNetworkConfig((prev) => !prev)}
              className="shrink-0 whitespace-nowrap font-medium text-[#501744] hover:underline"
            >
              {showNetworkConfig ? 'Hide Setup' : 'LAN / Mode Setup'}
            </button>
          </div>

          {/* LAN / Mode Setup Panel */}
          {showNetworkConfig && (
            <Card>
              <CardContent className="pt-5">
                <form onSubmit={handleSaveNetworkConfig} className="space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-[#202A32]">
                      Terminal & LAN Connection Setup
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        void checkHealth(
                          draftMode === 'MODE_A' ? 'http://127.0.0.1:4000' : draftUrl
                        )
                      }
                      className="inline-flex items-center gap-1 text-[#28563C] hover:underline"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Test Health
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftMode('MODE_A');
                        setDraftUrl('http://127.0.0.1:4000');
                      }}
                      className={`rounded-md border p-2.5 text-left ${
                        draftMode === 'MODE_A'
                          ? 'border-[#501744] bg-[#501744]/5 font-semibold text-[#501744]'
                          : 'border-[#202A32]/15 text-[#202A32]/75'
                      }`}
                    >
                      <Monitor className="mb-1 h-4 w-4" />
                      Mode A · Single Host
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftMode('MODE_B')}
                      className={`rounded-md border p-2.5 text-left ${
                        draftMode === 'MODE_B'
                          ? 'border-[#501744] bg-[#501744]/5 font-semibold text-[#501744]'
                          : 'border-[#202A32]/15 text-[#202A32]/75'
                      }`}
                    >
                      <Wifi className="mb-1 h-4 w-4" />
                      Mode B · LAN Terminal
                    </button>
                  </div>

                  {draftMode === 'MODE_B' && (
                    <div>
                      <label className="mb-1 block font-medium text-[#202A32]">
                        Host Server LAN URL
                      </label>
                      <input
                        type="url"
                        required
                        value={draftUrl}
                        onChange={(e) => setDraftUrl(e.target.value)}
                        placeholder="http://192.168.1.50:4000"
                        className="w-full rounded-md border border-[#202A32]/20 px-3 py-2 text-xs focus:border-[#501744] focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block font-medium text-[#202A32]">
                        Terminal Code
                      </label>
                      <input
                        type="text"
                        required
                        value={draftTermCode}
                        onChange={(e) => setDraftTermCode(e.target.value)}
                        className="w-full rounded-md border border-[#202A32]/20 px-3 py-2 text-xs focus:border-[#501744] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-[#202A32]">Role Station</label>
                      <select
                        value={draftTermType}
                        onChange={(e) => setDraftTermType(e.target.value as TerminalType)}
                        className="w-full rounded-md border border-[#202A32]/20 bg-white px-2.5 py-2 text-xs focus:border-[#501744] focus:outline-none"
                      >
                        <option value="ALL_IN_ONE">All-in-One Host</option>
                        <option value="CASHIER">Cashier Terminal</option>
                        <option value="MANAGER">Manager Terminal</option>
                        <option value="KITCHEN">Kitchen KDS</option>
                        <option value="WAITER">Waiter POS</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <Button type="submit" size="sm" variant="forest">
                      Save & Connect
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {/* Main Login Card */}
          <Card className="border-[#202A32]/15">
            <CardContent className="p-7">
              <div className="mb-6">
                <h2 className="text-2xl font-semibold text-[#202A32]">Staff Sign In</h2>
                <p className="mt-1 text-xs text-[#202A32]/65">
                  Authenticate with your assigned employee account or quick PIN.
                </p>
              </div>

              <div className="mb-5 grid grid-cols-2 gap-1 rounded-md bg-[#F2F3F1] p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setTab('password');
                    setErrorMsg(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded py-2 transition-colors ${
                    tab === 'password'
                      ? 'bg-white text-[#202A32] shadow-sm'
                      : 'text-[#202A32]/65 hover:text-[#202A32]'
                  }`}
                >
                  <Lock className="h-3.5 w-3.5" />
                  Username & Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('pin');
                    setErrorMsg(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded py-2 transition-colors ${
                    tab === 'pin'
                      ? 'bg-white text-[#202A32] shadow-sm'
                      : 'text-[#202A32]/65 hover:text-[#202A32]'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Quick Staff PIN
                </button>
              </div>

              {errorMsg && (
                <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {errorMsg}
                </div>
              )}

              {tab === 'password' ? (
                <form onSubmit={handlePasswordSubmit} className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#202A32]">
                      Username
                    </label>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="e.g. admin or manager"
                      className="h-10 w-full rounded-md border border-[#202A32]/20 px-3 text-sm focus:border-[#501744] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#202A32]">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="h-10 w-full rounded-md border border-[#202A32]/20 px-3 text-sm focus:border-[#501744] focus:outline-none"
                    />
                  </div>

                  <Button type="submit" className="w-full" size="lg" disabled={loading}>
                    {loading ? 'Verifying Credentials...' : 'Sign In to Terminal'}
                  </Button>
                </form>
              ) : (
                <form onSubmit={handlePinSubmit} className="space-y-4">
                  <div className="rounded-md border border-[#202A32]/15 bg-[#F2F3F1] py-3 text-center">
                    <span className="font-mono text-2xl tracking-[0.5em] text-[#202A32]">
                      {pin ? '•'.repeat(pin.length) : '••••'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                      <button
                        key={digit}
                        type="button"
                        onClick={() => setPin((p) => (p.length < 6 ? p + digit : p))}
                        className="h-12 rounded-md border border-[#202A32]/15 bg-white text-base font-semibold text-[#202A32] hover:bg-[#FFF9E8] active:bg-[#501744] active:text-white"
                      >
                        {digit}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setPin('')}
                      className="h-12 rounded-md border border-[#202A32]/15 bg-white text-xs font-medium text-[#202A32]/75 hover:bg-[#F2F3F1]"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setPin((p) => (p.length < 6 ? p + '0' : p))}
                      className="h-12 rounded-md border border-[#202A32]/15 bg-white text-base font-semibold text-[#202A32] hover:bg-[#FFF9E8]"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => setPin((p) => p.slice(0, -1))}
                      className="flex h-12 items-center justify-center rounded-md border border-[#202A32]/15 bg-white text-[#202A32]/75 hover:bg-[#F2F3F1]"
                      aria-label="Backspace"
                    >
                      <Delete className="h-4 w-4" />
                    </button>
                  </div>

                  <Button type="submit" className="w-full" size="lg" disabled={loading}>
                    {loading ? 'Checking PIN...' : 'Unlock with PIN'}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
