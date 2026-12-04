export interface PermissionDefinition {
  code: string;
  module: string;
  action: string;
  description: string;
}

export const PERMISSIONS: readonly PermissionDefinition[] = [
  { code: 'dashboard:view', module: 'Dashboard', action: 'View', description: 'View operational dashboard and KPIs' },

  { code: 'tables:view', module: 'Tables', action: 'View', description: 'View floor plan and table statuses' },
  { code: 'tables:manage', module: 'Tables', action: 'Manage', description: 'Create and edit floors and tables' },

  { code: 'sessions:view', module: 'Sessions', action: 'View', description: 'View active and closed table sessions' },
  { code: 'sessions:open', module: 'Sessions', action: 'Open', description: 'Open a new table dining session' },
  { code: 'sessions:modify', module: 'Sessions', action: 'Modify', description: 'Transfer, merge, or split table sessions' },
  { code: 'sessions:close', module: 'Sessions', action: 'Close', description: 'Close paid table sessions' },
  { code: 'sessions:reopen', module: 'Sessions', action: 'Reopen', description: 'Reopen a previously closed table session' },

  { code: 'pos:access', module: 'POS', action: 'Access', description: 'Access the point-of-sale ordering workspace' },

  { code: 'orders:view', module: 'Orders', action: 'View', description: 'View order details and order history' },
  { code: 'orders:create', module: 'Orders', action: 'Create', description: 'Create orders and send KOTs' },
  { code: 'orders:modify', module: 'Orders', action: 'Modify', description: 'Add items and update pending orders' },
  { code: 'orders:cancel_item', module: 'Orders', action: 'Cancel Item', description: 'Cancel ordered items with reason tracking' },
  { code: 'orders:cancel_order', module: 'Orders', action: 'Cancel Order', description: 'Cancel an entire order with reason' },
  { code: 'orders:apply_discount', module: 'Orders', action: 'Apply Discount', description: 'Apply discounts within role limits' },

  { code: 'kitchen:view', module: 'Kitchen', action: 'View KDS', description: 'View real-time Kitchen Display System queues' },
  { code: 'kitchen:update_status', module: 'Kitchen', action: 'Update Prep', description: 'Accept KOTs and mark preparation progress' },
  { code: 'kitchen:mark_ready', module: 'Kitchen', action: 'Mark Ready', description: 'Mark dishes and KOTs ready for pickup' },
  { code: 'kitchen:serve', module: 'Kitchen', action: 'Serve', description: 'Mark ready dishes as served to guests' },

  { code: 'menu:view', module: 'Menu', action: 'View', description: 'Browse restaurant menu items, variants, and pricing' },
  { code: 'menu:create', module: 'Menu', action: 'Create', description: 'Create new menu items and assign variants or add-ons' },
  { code: 'menu:edit', module: 'Menu', action: 'Edit', description: 'Edit menu item details, categories, images, variants, and add-ons' },
  { code: 'menu:update_price', module: 'Menu', action: 'Update Price', description: 'Modify menu item and variant prices' },
  { code: 'menu:toggle_availability', module: 'Menu', action: 'Availability', description: 'Enable or disable dish availability' },
  { code: 'menu:archive', module: 'Menu', action: 'Archive', description: 'Archive or restore menu items while preserving historical orders' },
  { code: 'menu:manage_categories', module: 'Menu', action: 'Manage Categories', description: 'Create, edit, reorder, and deactivate menu categories' },
  { code: 'menu:manage', module: 'Menu', action: 'Manage', description: 'Full administrative control over menu catalog' },

  { code: 'billing:view', module: 'Billing', action: 'View', description: 'View invoices, bills, and transaction history' },
  { code: 'billing:generate_bill', module: 'Billing', action: 'Generate Bill', description: 'Generate GST bills for sessions and orders' },
  { code: 'billing:split_bill', module: 'Billing', action: 'Split Bill', description: 'Split bills by item or equal share' },
  { code: 'billing:accept_payment', module: 'Billing', action: 'Accept Payment', description: 'Record Cash, UPI, and Card payments' },
  { code: 'billing:print', module: 'Billing', action: 'Print', description: 'Print thermal receipts, KOTs, and A4 invoices' },
  { code: 'billing:refund', module: 'Billing', action: 'Refund', description: 'Issue tracked refunds for completed payments' },

  { code: 'inventory:view', module: 'Inventory', action: 'View', description: 'View ingredient stock levels and ledger' },
  { code: 'inventory:manage', module: 'Inventory', action: 'Manage', description: 'Create ingredients and configure recipes' },
  { code: 'inventory:adjust_stock', module: 'Inventory', action: 'Adjust Stock', description: 'Record manual stock adjustments with reason' },
  { code: 'inventory:record_wastage', module: 'Inventory', action: 'Record Wastage', description: 'Log kitchen wastage and expiry write-offs' },

  { code: 'purchasing:view', module: 'Purchases', action: 'View', description: 'View suppliers and purchase orders' },
  { code: 'purchasing:manage', module: 'Purchases', action: 'Manage POs', description: 'Create and manage suppliers and purchase orders' },
  { code: 'purchasing:receive_goods', module: 'Purchases', action: 'Receive Goods', description: 'Process goods receipt notes and discrepancies' },
  { code: 'purchasing:record_payment', module: 'Purchases', action: 'Supplier Payment', description: 'Record payments made to suppliers' },

  { code: 'employees:view', module: 'Employees', action: 'View', description: 'View staff roster, attendance, and employee sales' },
  { code: 'employees:manage', module: 'Employees', action: 'Manage Staff', description: 'Create, edit, and deactivate employee accounts' },
  { code: 'employees:manage_roles', module: 'Employees', action: 'Manage Roles', description: 'Configure role permissions and discount caps' },
  { code: 'employees:manage_shifts', module: 'Employees', action: 'Manage Shifts', description: 'Manage staff shifts and cashier closing' },

  { code: 'reports:operational', module: 'Reports', action: 'Operational', description: 'Access sales, product, and operational reports' },
  { code: 'reports:financial', module: 'Reports', action: 'Financial', description: 'Access financial, tax, valuation, and closing reports' },

  { code: 'audit:view', module: 'Audit', action: 'View Logs', description: 'Inspect immutable system audit logs' },

  { code: 'settings:view', module: 'Settings', action: 'View', description: 'View restaurant settings, terminals, and LAN status' },
  { code: 'settings:manage', module: 'Settings', action: 'Manage', description: 'Update restaurant profile and deployment configuration' },
  { code: 'settings:manage_taxes', module: 'Settings', action: 'Manage Taxes', description: 'Configure CGST, SGST, and applicable tax rules' },
  { code: 'settings:manage_terminals', module: 'Settings', action: 'Manage Terminals', description: 'Register and manage connected LAN terminals' },

  { code: 'backup:view', module: 'Backup', action: 'View', description: 'View available database backups' },
  { code: 'backup:create', module: 'Backup', action: 'Create', description: 'Create on-demand PostgreSQL database backups' },
  { code: 'backup:restore', module: 'Backup', action: 'Restore', description: 'Restore PostgreSQL database from backup' },
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];

export interface RoleSeedDefinition {
  code: 'ADMIN' | 'MANAGER' | 'CASHIER' | 'WAITER' | 'KITCHEN_STAFF';
  name: string;
  description: string;
  maxDiscountPercent: number;
  isSystem: boolean;
  permissions: PermissionCode[];
}

const ALL_PERMISSION_CODES = PERMISSIONS.map((p) => p.code);

export const DEFAULT_ROLES: RoleSeedDefinition[] = [
  {
    code: 'ADMIN',
    name: 'Administrator',
    description: 'Full control over operations, staff permissions, taxes, financial reports, and database backups.',
    maxDiscountPercent: 100,
    isSystem: true,
    permissions: ALL_PERMISSION_CODES,
  },
  {
    code: 'MANAGER',
    name: 'Manager',
    description: 'Oversees floor, orders, menu, inventory, purchasing, shifts, discounts, refunds, and reports.',
    maxDiscountPercent: 30,
    isSystem: true,
    permissions: [
      'dashboard:view',
      'tables:view',
      'tables:manage',
      'sessions:view',
      'sessions:open',
      'sessions:modify',
      'sessions:close',
      'sessions:reopen',
      'pos:access',
      'orders:view',
      'orders:create',
      'orders:modify',
      'orders:cancel_item',
      'orders:cancel_order',
      'orders:apply_discount',
      'kitchen:view',
      'kitchen:update_status',
      'kitchen:mark_ready',
      'kitchen:serve',
      'menu:view',
      'menu:create',
      'menu:edit',
      'menu:update_price',
      'menu:toggle_availability',
      'menu:archive',
      'menu:manage_categories',
      'menu:manage',
      'billing:view',
      'billing:generate_bill',
      'billing:split_bill',
      'billing:accept_payment',
      'billing:print',
      'billing:refund',
      'inventory:view',
      'inventory:manage',
      'inventory:adjust_stock',
      'inventory:record_wastage',
      'purchasing:view',
      'purchasing:manage',
      'purchasing:receive_goods',
      'purchasing:record_payment',
      'employees:view',
      'employees:manage_shifts',
      'reports:operational',
      'reports:financial',
      'audit:view',
      'settings:view',
      'settings:manage_terminals',
      'backup:view',
    ],
  },
  {
    code: 'CASHIER',
    name: 'Cashier',
    description: 'Manages POS billing, table session checkouts, payments, receipt printing, and shift cash closing.',
    maxDiscountPercent: 10,
    isSystem: true,
    permissions: [
      'dashboard:view',
      'tables:view',
      'sessions:view',
      'sessions:open',
      'sessions:close',
      'pos:access',
      'orders:view',
      'orders:create',
      'orders:modify',
      'orders:apply_discount',
      'kitchen:view',
      'kitchen:serve',
      'menu:view',
      'billing:view',
      'billing:generate_bill',
      'billing:split_bill',
      'billing:accept_payment',
      'billing:print',
      'employees:view',
    ],
  },
  {
    code: 'WAITER',
    name: 'Waiter',
    description: 'Views tables, opens sessions, creates orders, adds items, dispatches KOTs, and serves ready food.',
    maxDiscountPercent: 0,
    isSystem: true,
    permissions: [
      'tables:view',
      'sessions:view',
      'sessions:open',
      'pos:access',
      'orders:view',
      'orders:create',
      'orders:modify',
      'kitchen:view',
      'kitchen:serve',
      'menu:view',
      'billing:view',
    ],
  },
  {
    code: 'KITCHEN_STAFF',
    name: 'Kitchen Staff',
    description: 'Operates Kitchen Display System (KDS), prepares incoming KOTs, and marks dishes ready.',
    maxDiscountPercent: 0,
    isSystem: true,
    permissions: [
      'kitchen:view',
      'kitchen:update_status',
      'kitchen:mark_ready',
      'orders:view',
      'menu:view',
    ],
  },
];

