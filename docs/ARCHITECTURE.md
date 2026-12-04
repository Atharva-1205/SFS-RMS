# SEA.FIRE.SALT. – Restaurant Management System (RMS) Architecture

## 1. Repository Audit & Existing Assets
Inspected workspace at `c:\Users\hp\OneDrive\Documents\Personal\Sea Fire Salt`:

| Item | Status | Purpose & Reuse Strategy |
|---|---|---|
| `website/` | Preserved untouched | Marketing site (`React 19`, `Vite 6.3`, `react-router-dom 7.6`, `lucide-react`) |
| `website/src/data/restaurant.js` | Reused as reference | Authoritative restaurant metadata: `SEA.FIRE.SALT. – Live Kitchen & Bar`, `Oracle Business Hub, Road No. 16/Z, Wagle Estate, Thane West, Maharashtra 400604, India.`, `+91 90762 59999` |
| `website/src/data/menuData.js` | Reused for seed data | 10 kitchen categories (`142` real dishes, prices, variants such as `199 / 229 / 249`, chef specials, dietary metadata) |
| `website/src/styles/tokens.css` | Extended for RMS | Core palette (`#28563C` Forest Green, `#501744` Deep Plum, `#FFF9E8` Warm Ivory) paired with operational `#202A32` Deep Charcoal & `#F2F3F1` Neutral Grey |
| `website/public/menu-pages/bar-*.webp` | Reference for Phase 4 | Physical bar menu reference pages |
| `HMS/` | RMS root | Clean workspace dedicated exclusively to the desktop RMS |

## 2. Missing Dependencies Required in `HMS/`
- **Desktop Shell**: `electron`, `electron-builder` (Phase 5 packaging), `typescript`, `vite`, `@vitejs/plugin-react`
- **Frontend UI**: `react`, `react-dom`, `react-router-dom`, `tailwindcss`, `class-variance-authority`, `clsx`, `tailwind-merge`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-tabs`, `@radix-ui/react-switch`, `@radix-ui/react-select`, `lucide-react`, `recharts`, `zustand`, `@tanstack/react-query`, `zod`
- **Backend Modular Monolith**: `fastify`, `@fastify/cors`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/websocket`, `ws`, `prisma`, `@prisma/client`, `zod`, `dotenv`, `pino`
- **Testing & Tooling**: `vitest`, `tsx`, `concurrently`

## 3. Clean Workspace Folder Structure

```text
HMS/
├── package.json                  # npm workspaces root + coordinated dev/build/test scripts
├── .env.example                  # Authoritative environment template
├── docs/
│   ├── ARCHITECTURE.md           # System architecture, LAN sync, security
│   ├── DATABASE_SCHEMA.md        # Normalized PostgreSQL schema design
│   ├── WORKFLOWS.md              # Mandatory domain workflows & invariants
│   └── CHECKLIST.md              # Phase 1–5 engineering tracker
├── packages/
│   └── shared/                   # Shared Zod contracts, RBAC permissions catalog, WS event envelopes
├── server/
│   ├── prisma/
│   │   ├── schema.prisma         # Full normalized PostgreSQL schema
│   │   ├── migrations/           # SQL migrations + custom partial unique indexes
│   │   └── seed.ts               # Idempotent master data & dev seed script
│   ├── src/
│   │   ├── config/               # Validated env, LAN network IP discovery, PG tool paths
│   │   ├── db/                   # Prisma singleton & repeatable transaction helpers
│   │   ├── middleware/           # Bearer token authentication & dynamic DB RBAC authorization
│   │   ├── realtime/             # WebSocket hub with terminal presence & broadcast events
│   │   ├── modules/              # Cohesive domain modules (router -> service -> repository)
│   │   │   ├── auth/
│   │   │   ├── employees/
│   │   │   ├── settings/
│   │   │   ├── audit/
│   │   │   ├── backup/
│   │   │   └── operations/       # Read-only Phase 1 DB telemetry (extended in Phases 2–5)
│   │   ├── app.ts                # Fastify modular app factory
│   │   └── index.ts              # HTTP/WS bootstrap + graceful SIGINT/SIGTERM shutdown
│   └── tests/                    # Automated unit + PostgreSQL integration test suite
└── desktop/
    ├── electron/                 # Secure Electron main process, preload bridge, server supervisor
    └── src/                      # React + TypeScript + Tailwind + shadcn/ui RMS interface
```

## 4. Offline-First Mode A / Mode B Architecture

```text
                    +-------------------------------------------+
                    |   Authoritative PostgreSQL 18 (5432)      |
                    |   Single Source of Truth + Transactions   |
                    +---------------------+---------------------+
                                          ^
                                          | Prisma ORM (Localhost)
                                          |
+-----------------------------------------+-----------------------------------------+
| Mode A: Primary Host Computer (Electron + Local Fastify Server :4000 + WS)        |
| - Renderer UI (React) <──REST + WS──> Local Fastify API (0.0.0.0:4000)           |
| - Electron Main Process starts backend locally via child process & supervises it  |
+-----------------------------------------+-----------------------------------------+
                                          ^
                                          | Local Wi-Fi / Ethernet LAN (No Internet Needed)
       +----------------------------------+----------------------------------+
       |                                  |                                  |
+------v-------+                   +------v-------+                   +------v-------+
| Mode B       |                   | Mode B       |                   | Mode B       |
| Kitchen KDS  |                   | Waiter POS   |                   | Manager Desk |
| (Terminal)   |                   | (Terminal)   |                   | (Terminal)   |
+--------------+                   +--------------+                   +--------------+
```

### Offline & LAN Guarantees
1. **Single Authoritative Database**: Every terminal reads and mutates the exact same PostgreSQL 18 instance through the Fastify server. No terminal runs a split SQLite/local replica.
2. **Mode A (Single Computer / Host)**: The desktop app works completely offline (`127.0.0.1:4000`). Toggling LAN hosting binds Fastify on `0.0.0.0:4000` and surfaces the machine's private LAN IPv4 addresses + terminal pairing setup.
3. **Mode B (LAN Terminal)**: Secondary Electron terminals store `{ mode: 'terminal', serverUrl, terminalId, terminalSecret }` in Electron `userData`, pair against the host server (`/api/v1/auth/terminals/register`), verify connectivity with health polling, and automatically reconnect WebSockets with exponential backoff.

## 5. Security Boundaries
- **Electron Renderer Isolation**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. Renderer never receives database URLs, signing secrets, or filesystem access.
- **IPC Bridge**: `desktop/electron/preload.ts` exposes only explicitly typed methods (`config:get`, `config:save`, `server:status`, `server:testUrl`, `network:listLanIps`, `window:print`).
- **Password & Token Security**: Passwords and quick staff PINs use `crypto.scrypt` with per-record 16-byte random salts (`N=16384`). Session tokens are 256-bit cryptographically random secrets whose SHA-256 hashes are persisted in `user_sessions` with strict expiration and instant revocation.
- **Server-Enforced RBAC**: Every route checks `authenticate` and `requirePermission(...)` by loading the live role permissions from PostgreSQL on authenticated sessions—never relying on frontend UI visibility.

