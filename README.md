# SEA.FIRE.SALT. – Restaurant Management System (RMS)

Desktop-first, offline-capable Restaurant Management System for **SEA.FIRE.SALT. – Live Kitchen & Bar** (Oracle Business Hub, Road No. 16/Z, Wagle Estate, Thane West, Maharashtra 400604, India).

## Architecture Overview
- **Mode A (Single Computer / Primary Host)**: Electron desktop client launches/connects to the local Fastify + WebSocket API (`0.0.0.0:4000`) backed by PostgreSQL 18 on `localhost:5432`. Works offline without internet.
- **Mode B (LAN Multi-Terminal)**: Secondary Cashier, Manager, Kitchen (KDS), and Waiter terminals connect over local Wi-Fi/Ethernet (`http://<HOST-LAN-IP>:4000`) to the single authoritative server and PostgreSQL database, receiving live WebSocket updates.

## Initial Database Setup (PostgreSQL 18 on localhost:5432)
1. Edit `HMS/.env` and set your PostgreSQL 18 credentials and database name (e.g., `HMS` or `seafiresalt_rms`) in `DATABASE_URL` (plus a strong 32+ char `SESSION_PEPPER`):
   ```env
   DATABASE_URL="postgresql://postgres:<YOUR_PASSWORD>@localhost:5432/HMS?schema=public"
   ```
2. Create the database if not already created, apply migrations, and run the master seeder:
   ```powershell
   psql -h 127.0.0.1 -p 5432 -U postgres -c "CREATE DATABASE \"HMS\";"
   cd HMS
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```

## Seeded Development Accounts (`SEED_DEV_ACCOUNTS=true`)
| Role | Username | Password | Quick PIN |
|---|---|---|---|
| Administrator | `admin` | `Admin@Sfs2026` | `1111` |
| Manager | `manager` | `Manager@Sfs2026` | `2222` |
| Cashier | `cashier` | `Cashier@Sfs2026` | `3333` |
| Waiter | `waiter1` | `Waiter@Sfs2026` | `4444` |
| Kitchen Staff | `chef1` | `Kitchen@Sfs2026` | `5555` |

> Disable `SEED_DEV_ACCOUNTS=false` and rotate credentials before production deployment.

## Development & Verification Scripts (`RMS/`)
- `npm run dev:server` — Start Fastify API + WebSocket server (`:4000`)
- `npm run dev:desktop` — Start Vite renderer dev server (`:5173`)
- `npm run build` — Build Fastify backend + React frontend + Electron main/preload bundles
- `npm run typecheck` — Run strict TypeScript checks across `shared`, `server`, and `desktop`
- `npm test` — Run unit and PostgreSQL integration test suites

## Phase 2 Operational Views & QR Table Ordering
- **Staff Desktop / LAN App**: `#/tables` (Floor Plan & Sessions), `#/pos` (POS & Cart), `#/orders` (Live Orders & Consolidated Billing/Settlement), `#/kitchen` (Multi-Station KDS).
- **Customer QR Ordering URL** (no login required, binds atomically to the table's active session):
  - Open `http://127.0.0.1:<UI_PORT>/#/qr/<qrToken>` on the host machine (e.g., `http://127.0.0.1:5173/#/qr/sfs-qr-t8` during `npm run dev:desktop`), which calls the configured `serverUrl` (`http://127.0.0.1:4000` by default; secondary Mode B terminals configure the Host LAN API URL in Login / Settings).
  - Seeded QR tokens: `sfs-qr-t1`..`sfs-qr-t10` (`Main Dining Hall`) and `sfs-qr-b1`..`sfs-qr-b4` (`Bar Lounge & Alfresco`).

