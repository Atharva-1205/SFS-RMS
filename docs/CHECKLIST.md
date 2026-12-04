# SEA.FIRE.SALT. RMS – Phased Engineering Checklist

## Phase 1 – Foundation
- [x] Repository audit & reusable brand/menu asset inventory
- [x] Modular monolith architecture, folder structure, DB schema & workflow specification (`docs/`)
- [x] Monorepo workspaces (`packages/shared`, `server`, `desktop`)
- [x] Normalized PostgreSQL Prisma schema (46 models across all RMS domains) + partial unique session index migration (`202612020001_initial_schema`) applied on PostgreSQL 18 (`localhost:5432`)
- [x] Idempotent master seeder script (`server/prisma/seed.ts` + 132 authentic SEA.FIRE.SALT. dishes in `sfsMenuCatalog.ts`) executed and verified against PostgreSQL 18
- [x] Fastify + TypeScript + WebSocket backend (`auth`, `employees`/RBAC, `settings`/LAN health, `audit`, `backup`, `operations`)
- [x] Electron secure desktop shell (`contextIsolation`, `sandbox`, preload IPC bridge, Mode A server supervisor & Mode B LAN client)
- [x] React + TypeScript + Vite + Tailwind CSS + Radix/shadcn UI shell & Phase 1 screens (`LoginPage`, `DashboardPage`, `EmployeesPage` + Dynamic RBAC Matrix + Audit Logs, `SettingsPage` + Taxes + LAN Terminals + Backup/Restore, honest Phase 2–5 module shells)
- [x] Workspace TypeScript checks & production bundles (`shared`, `server`, `desktop` React + Electron) passing
- [x] Unit & PostgreSQL integration tests (`shared.contracts.test.ts`, `password.unit.test.ts`, `phase1.integration.test.ts` — 8/8 tests passing against PostgreSQL 18)

## Phase 2 – Core Restaurant Operations
- [x] Interactive Floor Plan & Table Management (create/edit, transfer, merge, split, status transitions, QR tokens)
- [x] Table Session Management (multi-order session lifecycle, reopen, DB-enforced concurrency lock, consolidated session billing & idempotent settlement)
- [x] POS Interface & Order Management (menu search, variants, add-ons, notes, draft/confirm, incremental KOTs & cancellations, Takeaway/Delivery support)
- [x] QR Self-Ordering for Table Guests (`/qr/:qrToken`, concurrent guest orders into one shared session, instant auto-KOT & live POS/KDS WebSocket sync)
- [x] Real-time Kitchen Display System (`MAIN_KITCHEN`, `TANDOOR`, `BAR`, `DESSERTS` station routing, incremental KOTs, live timers, priority/rush controls, audio chimes)
- [x] Automated integration tests (`phase2.integration.test.ts` — concurrent session locking, merge/transfer/split, full multi-station Table 8 lifecycle, concurrent QR ordering; 12/12 suite tests passing)

## Phase 3 – Financial Operations (Remaining Advanced Scope)
- [x] Baseline GST Invoice Generation (`INV`), Sequential Gap-free Numbering (`invoice_sequences`), & Idempotent Settlement
- [ ] Split Bills (equal / by item allocation) & Void / Credit Note Workflows
- [ ] Manager/Admin Approval PIN Flow for Overrides & Refunds (`POST /refunds`)
- [ ] A4 Invoice, 80mm Thermal Receipt & KOT Printing Pipeline
- [ ] Automated split-bill rollback & refund tests (Scenarios 8–12, 15)

## Phase 4 – Management
- [ ] Menu Administration (categories, images, dietary flags, variants, add-ons, scheduling)
- [ ] Ingredient Inventory, Recipe Mapping & Idempotent Stock Deduction
- [ ] Suppliers, Purchase Orders & Partial Goods Receipt (GRN)
- [ ] Staff Shifts, Attendance & Cash Drawer Closing Reconciliation
- [ ] Automated duplicate-inventory prevention tests (Scenario 16)

## Phase 5 – Analytics & Production Deployment
- [ ] Real-time Dashboard KPIs & Recharts visualizations from PostgreSQL
- [ ] Sales, Product Profitability, Operational & Financial Reports
- [ ] LAN Multi-terminal End-to-End Sync & Recovery Testing (Scenarios 17–18)
- [ ] Windows Installer (`electron-builder`) & User Operations Guide
