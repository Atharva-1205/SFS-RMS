# SEA.FIRE.SALT. RMS – Normalized PostgreSQL Database Schema

All primary keys use UUIDs (`@db.Uuid` / `gen_random_uuid()`), timestamps use `TIMESTAMPTZ(3)`, monetary figures use `DECIMAL(12, 2)`, stock/recipe quantities use `DECIMAL(14, 4)`, tax rates use `DECIMAL(6, 3)`, and active business entities use `deleted_at` soft-delete markers rather than cascading history deletion.

## Entity Domains (44 Normalized Tables)

### 1. Security, RBAC & Multi-Terminal Topology
- `roles` — Role definitions (`ADMIN`, `MANAGER`, `CASHIER`, `WAITER`, `KITCHEN_STAFF`), configurable `max_discount_pct Decimal(5,2)`.
- `permissions` — Normalized capability catalog (`module`, `action`, `code`).
- `role_permissions` — Dynamic M:N permission grants editable by Administrator.
- `users` — Authentication identity (`username`, `password_hash`, optional `pin_hash`, `is_active`).
- `employees` — Operational staff record linked 1:1 to `users` and M:1 to `roles` (`employee_code`, `full_name`, `phone`, `email`, `status`, `deleted_at`).
- `terminals` — Registered physical desktop/POS/KDS stations (`terminal_code`, `name`, `terminal_type`, `mode`, `token_hash`, `ip_address`, `last_seen_at`, `is_active`).
- `user_sessions` — Revocable bearer sessions tied to `user_id` and optional `terminal_id`, enforcing `expires_at` and `revoked_at`.
- `audit_logs` — Append-only forensic audit log (`actor_employee_id`, `terminal_id`, `action`, `entity_type`, `entity_id`, `reason`, `before_json`, `after_json`, `ip_address`).

### 2. Restaurant Settings & Tax Rules
- `restaurant_settings` — Restaurant identity, Wagle Estate Thane address, phone, `gstin`, receipt headers/footers, default `tax_config_id`, Mode A/LAN settings.
- `tax_configurations` — Admin-configurable tax rules (`code`, `cgst_rate`, `sgst_rate`, `other_tax_rate`, `is_inclusive`, `is_default`).

### 3. Floor Plan, Tables & Table Sessions
- `floors` — Dining zones (`Main Dining Hall`, `Bar Lounge & Alfresco`).
- `tables` — Table geometry (`table_number`, `label`, `capacity`, `status`, coordinates, `merged_into_table_id`, `qr_token`, `deleted_at`).
- `guests` — Optional guest directory attached to sessions, reservations, and invoices.
- `table_sessions` — First-class dining lifecycle (`session_code`, `table_id`, `guest_id`, `opened_by_employee_id` nullable for QR auto-open, `closed_by_employee_id`, `reopened_by_employee_id`, `source`, `guest_label`, `guest_count`, `status`, `opened_at`, `closed_at`).
- `session_tables` — Join mapping allowing merged tables to participate in a single session safely (`is_active`, `released_at`).

**PostgreSQL Structural Invariants (Migration SQL `0001` & `0002`):**
```sql
CREATE UNIQUE INDEX uq_active_table_session_per_table
  ON table_sessions (table_id)
  WHERE status IN ('OPEN', 'BILL_REQUESTED', 'REOPENED');

CREATE UNIQUE INDEX uq_active_session_table_link
  ON session_tables (table_id)
  WHERE is_active = true;
```
Only one active session and one active `session_tables` link can exist for a table even under concurrent requests.

### 4. Menu, Modifiers & Preparation Stations
- `preparation_stations` — Configurable routing kitchens (`MAIN_KITCHEN`, `TANDOOR`, `BAR`, `DESSERTS`).
- `menu_categories` — Hierarchical categories & subcategories (`parent_id`), schedule time windows, `deleted_at`.
- `menu_items` — Canonical catalog (`sku`, `name`, `description`, `base_price Decimal(12,2)`, `is_apc`, `diet_type`, `allergens`, `tax_config_id`, `station_id`, `is_available`, `schedule_json`, `deleted_at`).
- `menu_variants` — Sizes/portions (e.g., Veg / Chicken / Prawns or Small / Large) with exact `price`.
- `menu_addons` — Extra modifiers/toppings linked via `menu_item_addons` or global options.

### 5. POS Orders & Incremental KOT Workflow
- `orders` — Linked to `table_sessions` (Dine-in) or standalone (`TAKEAWAY` / `DELIVERY`), tracking `order_number`, `revision`, `status` (including `ACCEPTED` when kitchen starts preparing), `source` (`POS` / `QR`), `guest_label`, nullable `created_by_employee_id`, `inventory_deducted_at`, and snapshot totals.
- `order_items` — Line items retaining price/name snapshots, `kotted_quantity`, `cancelled_quantity`, `status`, `cancel_reason`, and `cancelled_by_employee_id`.
- `order_item_modifiers` — Chosen add-ons snapshotted at order time.
- `kot_tickets` — Immutable kitchen ticket revisions grouped by `(order_id, order_revision, station_id)` with `source`, `guest_label`, nullable `created_by_employee_id`, and timestamps (`accepted_at`, `ready_at`, `served_at`).
- `kot_ticket_items` — Exact delta quantities routed to each station so updates never emit duplicate tickets.
- `order_status_history` — Timestamped audit trail of order status transitions (`order_id`, `from_status`, `to_status`, `changed_by_employee_id`, `reason`).

### 6. Billing, Sequential GST Invoices, Split Bills & Idempotent Payments
- `invoice_sequences` — Atomic PostgreSQL counter (`series`, `fiscal_year`, `last_number`, updated via `INSERT ... ON CONFLICT DO UPDATE RETURNING`) guaranteeing sequential gap-free numbering across `SES`, `ORD`, `KOT`, and `INV` (`SFS/2026-27/0001`).
- `discounts` — Reason-tracked discounts tied to `applied_by_employee_id` and `approved_by_employee_id`.
- `invoices` — Supports full session billing, single-order billing, and `split_index` / `split_total` partial/split bills.
- `invoice_items` — Line-item GST breakdown (`cgst_rate`, `cgst_amount`, `sgst_rate`, `sgst_amount`, `taxable_amount`).
- `payments` — Unique `idempotency_key` preventing double charge on retries/network blips; supports Cash, UPI, Credit Card, Debit Card, Other.
- `payment_allocations` — Links single or partial payments cleanly across split/open invoices.
- `refunds` — Auditable refunds with unique `idempotency_key`, `approved_by_employee_id`, and `reason`.

### 7. Inventory, Recipes & Purchasing
- `ingredients` — Units, `current_stock Decimal(14,4)`, `min_stock`, `avg_unit_cost Decimal(12,4)`, expiry window.
- `recipes` & `recipe_items` — Maps menu items (and optional variants) to ingredient quantities.
- `inventory_movements` — Immutable ledger with unique `idempotency_key` (`ORDER_CONSUMPTION`, `PURCHASE_GRN`, `WASTAGE`, `ADJUSTMENT`, `EXPIRY_WRITEOFF`).
- `suppliers`, `purchase_orders`, `purchase_order_items`, `goods_receipts`, `goods_receipt_items`, `supplier_payments` — Partial receipt tracking and discrepancy logging; inventory increases solely on verified GRN completion.

### 8. Employee Operations
- `shifts` — Opening cash, declared vs. expected closing cash reconciliation, and variance tracking.
- `attendance` — Daily clock-in/clock-out status records.

