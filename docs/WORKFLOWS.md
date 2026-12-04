# SEA.FIRE.SALT. RMS – Core Domain Workflows & Business Invariants

This document specifies the state transitions and transactional boundaries enforced across the backend services and PostgreSQL.

## 1. Authentication, Terminal Registration & RBAC Workflow
1. **Terminal Pairing (Mode A / Mode B)**:
   - On first launch in Mode B (`terminal`), operator enters host server LAN URL (`http://<host-ip>:4000`) and tests `/api/v1/settings/health`.
   - Admin/Manager authorizes terminal registration (`/api/v1/auth/terminals/register`), receiving a signed/hashed `terminalId` + `terminalSecret`.
2. **User Login & Session Verification**:
   - Staff authenticates with username/password (or quick POS 4-6 digit PIN when permitted) via `/api/v1/auth/login`.
   - Backend verifies salted `scrypt` hash, confirms `user.isActive && !employee.deletedAt`, generates a 256-bit token, persists its SHA-256 digest in `user_sessions`, records an `AUTH_LOGIN` entry in `audit_logs`, and opens an authenticated WebSocket stream.
3. **Permission Enforcement**:
   - Admin modifies role capabilities via `PUT /api/v1/roles/:id/permissions` (written inside a transaction + audited).
   - Connected clients receive a `role:updated` WebSocket broadcast to refresh their UI capabilities immediately; every backend endpoint evaluates live DB role permissions per request.

## 2. Table Session Lifecycle (Phase 2)
```text
Table: AVAILABLE
  │  Open Session (employee_id, guest_count)
  ▼
Table: OCCUPIED  ◀───▶  Session: OPEN
  │                       ├── Order #1 added ─▶ KOT rev 1 (Main Kitchen / Tandoor / Bar)
  │                       ├── Order #2 added ─▶ Incremental KOT rev 2 (new items only)
  │                       └── Transfer / Merge tables ─▶ session_tables updated
  │  Request Bill
  ▼
Table: BILL_REQUESTED  ◀──▶  Session: BILL_REQUESTED
  │  Generate Session / Split Invoice(s) + Record Partial/Full Payments (idempotency_key)
  ▼
Session: PAID  ──▶  Close Session (reconciles balance === 0.00) ──▶ Session: CLOSED
  │
  ▼
Table: CLEANING ──▶ Mark Clean ──▶ Table: AVAILABLE
```
- **Reopen Safeguard**: Reopening a `CLOSED` session requires `sessions:reopen` permission, records `reopened_by_employee_id`, logs reason in `audit_logs`, and rejects if table already holds another active session (`uq_active_table_session_per_table`).

## 3. POS Order, QR Multi-Guest Ordering & Incremental Station KOT Routing (Phase 2)
- **Incremental KOT Routing**: Sending KOT within a transaction locks `order_items` where `quantity > kotted_quantity`, groups delta quantities by `menuItem.stationId`, creates one `kot_ticket` per active station tagged with `(order_id, order_revision)`, updates `kotted_quantity`, increments `order.revision`, records `order_status_history`, and emits `kot:created` WebSocket notifications to subscribed KDS terminals.
- **QR Multi-Guest Table Ordering (`/api/v1/qr/tables/:qrToken`)**: Multiple guests scanning the same table's QR code attach concurrent orders (with `source = 'QR'` and optional `guestLabel`) into the table's single active session (creating an `OPEN` session cleanly if the table was `AVAILABLE`), auto-routing station KOTs immediately and broadcasting `session:updated`, `table:updated`, `order:created`, and `kot:created` to live POS and KDS screens. QR ordering is rejected once a session enters `BILL_REQUESTED` / `CLOSED` or if the table is `CLEANING` / `OUT_OF_SERVICE`.
- **Audited Cancellations**: Item cancellation (`status -> CANCELLED`) preserves the historical `order_items` row (`cancelled_quantity`, `cancel_reason`, `cancelled_by_employee_id`), recalculates authoritative order totals, logs to `audit_logs`, notifies KDS (`kot:updated` / `order:updated`), and never erases history.

## 4. Sequential Billing & Idempotent Payments (Phase 2 Consolidated + Phase 3 Extended)
- Sequence generation (`SES`, `ORD`, `KOT`, `INV`) atomically upserts `invoice_sequences` (`INSERT ... ON CONFLICT DO UPDATE RETURNING`), guaranteeing sequential gap-free numbering (`SFS/2026-27/0001`).
- **Consolidated Session & Standalone Order Billing (`POST /sessions/:id/bill`, `POST /orders/:id/bill`)** + **Idempotent Payments (`POST /invoices/:id/payments`)**: Every payment requires an explicit client `idempotency_key`; duplicate retries return the existing committed payment without double-charging. Remaining Phase 3 scope covers split-bill allocation (`split_index` / `split_total`), manager-approved refunds, and A4/80mm thermal/KOT printing.

## 5. Inventory Recipe Deduction & Partial GRN Receiving (Phase 4)
- Recipe ingredient deduction uses idempotency key `ORDER_CONS:{orderId}:{itemId}:{kottedDelta}` inside a single PostgreSQL transaction when an order enters preparation, preventing double deduction across edits, reprints, or cancellations.
- Purchase Orders never increment stock; stock rises exclusively when `goods_receipts` commits with batch expiry metadata and updates `ingredients.current_stock` + `avg_unit_cost` atomically.

