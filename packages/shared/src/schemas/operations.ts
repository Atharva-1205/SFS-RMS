import { z } from 'zod';

export const TableStatusSchema = z.enum([
  'AVAILABLE',
  'OCCUPIED',
  'RESERVED',
  'BILL_REQUESTED',
  'CLEANING',
  'OUT_OF_SERVICE',
]);
export type TableStatusDto = z.infer<typeof TableStatusSchema>;

export const TableSessionStatusSchema = z.enum([
  'OPEN',
  'ORDERING',
  'BILLING',
  'BILL_REQUESTED',
  'PAID',
  'CLOSED',
  'REOPENED',
]);
export type TableSessionStatusDto = z.infer<typeof TableSessionStatusSchema>;

export const ACTIVE_SESSION_STATUSES_LIST = [
  'OPEN',
  'ORDERING',
  'BILLING',
  'BILL_REQUESTED',
  'PAID',
  'REOPENED',
] as const;

export const ORDERABLE_SESSION_STATUSES_LIST = [
  'OPEN',
  'ORDERING',
  'REOPENED',
] as const;

export const OrderTypeSchema = z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY']);
export type OrderTypeDto = z.infer<typeof OrderTypeSchema>;

export const OrderSourceSchema = z.enum(['STAFF_POS', 'CUSTOMER_QR']);
export type OrderSourceDto = z.infer<typeof OrderSourceSchema>;

export const CustomerContactSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required (at least 2 characters)').max(120),
  email: z.string().trim().toLowerCase().email('Please enter a valid email address').max(120),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s\-().]/g, ''))
    .refine(
      (v) => /^\+?\d{10,15}$/.test(v),
      'Please enter a valid 10 to 15 digit mobile number'
    ),
});
export type CustomerContactInput = z.infer<typeof CustomerContactSchema>;

export const PaymentMethodSchema = z.enum([
  'CASH',
  'UPI',
  'CREDIT_CARD',
  'DEBIT_CARD',
  'OTHER',
]);
export type PaymentMethodDto = z.infer<typeof PaymentMethodSchema>;

export const CreateFloorSchema = z.object({
  name: z.string().trim().min(2).max(80),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

export const CreateTableSchema = z.object({
  floorId: z.string().uuid(),
  tableNumber: z.string().trim().min(1).max(24).regex(/^[A-Za-z0-9_-]+$/),
  label: z.string().trim().min(1).max(80),
  capacity: z.number().int().min(1).max(40).default(4),
  posX: z.number().int().min(0).max(50).default(0),
  posY: z.number().int().min(0).max(50).default(0),
});

export const UpdateTableSchema = z.object({
  floorId: z.string().uuid().optional(),
  label: z.string().trim().min(1).max(80).optional(),
  capacity: z.number().int().min(1).max(40).optional(),
  posX: z.number().int().min(0).max(50).optional(),
  posY: z.number().int().min(0).max(50).optional(),
  isActive: z.boolean().optional(),
});

export const UpdateTableStatusSchema = z.object({
  status: TableStatusSchema,
  reason: z.string().trim().max(300).optional(),
});

export const OpenTableSessionSchema = z.object({
  tableId: z.string().uuid(),
  guestCount: z.number().int().min(1).max(60).default(2),
  guestName: z.string().trim().max(120).optional(),
  guestPhone: z.string().trim().max(24).optional(),
  guestEmail: z.string().trim().email().max(120).optional(),
  notes: z.string().trim().max(400).optional(),
});

export const UpdateSessionGuestsSchema = z.object({
  guestCount: z.number().int().min(1).max(60),
  guestName: z.string().trim().max(120).optional(),
  guestPhone: z.string().trim().max(24).optional(),
  notes: z.string().trim().max(400).optional(),
});

export const TransferSessionSchema = z.object({
  targetTableId: z.string().uuid(),
  reason: z.string().trim().max(300).optional(),
});

export const MergeTablesSchema = z.object({
  secondaryTableIds: z.array(z.string().uuid()).min(1).max(12),
});

export const SplitTableSchema = z.object({
  tableId: z.string().uuid(),
});

export const ReopenSessionSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const OrderLineInputSchema = z.object({
  menuItemId: z.string().uuid(),
  variantId: z.string().uuid().optional().nullable(),
  addonIds: z.array(z.string().uuid()).default([]),
  quantity: z.number().int().min(1).max(100),
  notes: z.string().trim().max(300).optional().nullable(),
});

export const CreateOrderSchema = z.object({
  orderType: OrderTypeSchema.default('DINE_IN'),
  tableId: z.string().uuid().optional().nullable(),
  sessionId: z.string().uuid().optional().nullable(),
  guestName: z.string().trim().max(120).optional().nullable(),
  guestPhone: z.string().trim().max(24).optional().nullable(),
  guestCount: z.number().int().min(1).max(60).optional(),
  notes: z.string().trim().max(400).optional().nullable(),
  priority: z.enum(['NORMAL', 'RUSH']).default('NORMAL'),
  submitToKitchen: z.boolean().default(true),
  items: z.array(OrderLineInputSchema).min(1),
});

export const AddOrderItemsSchema = z.object({
  items: z.array(OrderLineInputSchema).min(1),
  priority: z.enum(['NORMAL', 'RUSH']).default('NORMAL'),
  submitToKitchen: z.boolean().default(true),
});

export const UpdateOrderItemQtySchema = z.object({
  quantity: z.number().int().min(1).max(100),
  notes: z.string().trim().max(300).optional().nullable(),
});

export const CancelOrderItemSchema = z.object({
  cancelQuantity: z.number().int().min(1).max(100).optional(),
  reason: z.string().trim().min(3).max(300),
});

export const CancelOrderSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const ApplyDiscountSchema = z.object({
  type: z.enum(['PERCENT', 'FLAT']),
  value: z.number().positive().max(100000),
  reason: z.string().trim().min(3).max(300),
});

export const KotStatusActionSchema = z.object({
  status: z.enum(['ACCEPTED', 'PREPARING', 'READY', 'SERVED']),
});

export const KotItemStatusActionSchema = z.object({
  status: z.enum(['PREPARING', 'READY', 'SERVED']),
});

export const QrRegisterContactSchema = z.object({
  customer: CustomerContactSchema,
  guestCount: z.number().int().min(1).max(60).optional(),
});

export const QrSubmitOrderSchema = z.object({
  customer: CustomerContactSchema.optional(),
  guestLabel: z.string().trim().min(1).max(80).optional(),
  guestCount: z.number().int().min(1).max(60).optional(),
  notes: z.string().trim().max(300).optional(),
  items: z.array(OrderLineInputSchema).min(1),
});

export const QrTableNumberSchema = z
  .string()
  .trim()
  .min(1, 'Table number is required')
  .max(24, 'Table number is too long')
  .regex(/^[A-Za-z0-9_-]+$/, 'Use letters or numbers only (e.g. T1, T5)');

export const QrCreateSessionSchema = z.object({
  tableNumber: QrTableNumberSchema,
  guestCount: z.coerce.number().int().min(1, 'At least 1 guest required').max(60, 'Max 60 guests per session'),
  customer: CustomerContactSchema,
});

export const QrJoinSessionSchema = z.object({
  tableNumber: QrTableNumberSchema,
  displayName: z.string().trim().min(1).max(80).optional(),
});

export const QrCartAddItemSchema = z.object({
  menuItemId: z.string().uuid(),
  variantId: z.string().uuid().optional().nullable(),
  addonIds: z.array(z.string().uuid()).default([]),
  quantity: z.number().int().min(1).max(50).default(1),
  notes: z.string().trim().max(300).optional().nullable(),
  expectedCartVersion: z.number().int().min(1).optional(),
});

export const QrCartUpdateItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
  expectedVersion: z.number().int().min(1).optional(),
  expectedCartVersion: z.number().int().min(1).optional(),
});

export const QrCartClearSchema = z.object({
  expectedCartVersion: z.number().int().min(1).optional(),
});

export const QrSubmitCartSchema = z.object({
  notes: z.string().trim().max(300).optional().nullable(),
  expectedCartVersion: z.number().int().min(1).optional(),
});

export const GenerateSessionBillSchema = z.object({
  customerName: z.string().trim().max(120).optional().nullable(),
  customerPhone: z.string().trim().max(24).optional().nullable(),
  customerGstin: z.string().trim().max(20).optional().nullable(),
});

export const SettleInvoiceSchema = z.object({
  idempotencyKey: z.string().trim().min(6).max(120),
  method: PaymentMethodSchema,
  amount: z.number().positive(),
  referenceNo: z.string().trim().max(100).optional().nullable(),
});

export const ToggleMenuAvailabilitySchema = z.object({
  isAvailable: z.boolean(),
});


export const FoodTypeSchema = z.enum(['VEG', 'NON_VEG', 'VEGAN', 'EGG', 'BOTH', 'OTHER']);
export type FoodTypeDto = z.infer<typeof FoodTypeSchema>;

export const MenuAvailabilityStatusSchema = z.enum(['AVAILABLE', 'UNAVAILABLE', 'ARCHIVED']);
export type MenuAvailabilityStatusDto = z.infer<typeof MenuAvailabilityStatusSchema>;

export const CreateMenuCategorySchema = z.object({
  name: z.string().trim().min(2, 'Category name must be at least 2 characters').max(100),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase kebab-case')
    .optional(),
  originalTitle: z.string().trim().max(100).optional().nullable(),
  description: z.string().trim().max(300).optional().nullable(),
  imageUrl: z.string().trim().max(300).optional().nullable(),
  displayOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().default(true),
});

export const UpdateMenuCategorySchema = CreateMenuCategorySchema.partial();

export const ReorderMenuCategoriesSchema = z.object({
  categoryIds: z.array(z.string().uuid()).min(1),
});

export const MenuVariantInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Variant name required').max(80),
  price: z.coerce.number().min(0, 'Price must be non-negative').max(999999),
  isDefault: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(999).default(0),
  isActive: z.boolean().default(true),
});

export const CreateMenuItemSchema = z.object({
  categoryId: z.string().uuid(),
  stationId: z.string().uuid().optional(),
  taxConfigId: z.string().uuid().optional().nullable(),
  sku: z.string().trim().min(2).max(48).regex(/^[A-Za-z0-9._-]+$/).optional(),
  name: z.string().trim().min(2, 'Dish name must be at least 2 characters').max(160),
  description: z.string().trim().max(500).optional().nullable(),
  price: z.coerce.number().min(0, 'Price must be non-negative').max(999999),
  imageUrl: z.string().trim().max(300).optional().nullable(),
  foodType: FoodTypeSchema.default('VEG'),
  allergens: z.array(z.string().trim().max(40)).default([]),
  isChefSpecial: z.boolean().default(false),
  isApc: z.boolean().default(false),
  availabilityStatus: MenuAvailabilityStatusSchema.default('AVAILABLE'),
  displayOnPublicMenu: z.boolean().default(true),
  displayOnQrMenu: z.boolean().default(true),
  displayOrder: z.number().int().min(0).max(9999).optional(),
  variants: z.array(MenuVariantInputSchema).default([]),
  addonIds: z.array(z.string().uuid()).default([]),
});

export const UpdateMenuItemSchema = z.object({
  categoryId: z.string().uuid().optional(),
  stationId: z.string().uuid().optional(),
  taxConfigId: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  price: z.coerce.number().min(0).max(999999).optional(),
  imageUrl: z.string().trim().max(300).optional().nullable(),
  foodType: FoodTypeSchema.optional(),
  allergens: z.array(z.string().trim().max(40)).optional(),
  isChefSpecial: z.boolean().optional(),
  isApc: z.boolean().optional(),
  availabilityStatus: MenuAvailabilityStatusSchema.optional(),
  displayOnPublicMenu: z.boolean().optional(),
  displayOnQrMenu: z.boolean().optional(),
  displayOrder: z.number().int().min(0).max(9999).optional(),
  variants: z.array(MenuVariantInputSchema).optional(),
  addonIds: z.array(z.string().uuid()).optional(),
});

export const SetMenuItemAvailabilitySchema = z.object({
  availabilityStatus: z.enum(['AVAILABLE', 'UNAVAILABLE']).optional(),
  isAvailable: z.boolean().optional(),
});

export const ReorderMenuItemsSchema = z.object({
  categoryId: z.string().uuid().optional(),
  itemIds: z.array(z.string().uuid()).min(1),
});

export const CreateMenuAddonSchema = z.object({
  name: z.string().trim().min(2).max(100),
  price: z.coerce.number().min(0).max(99999),
  dietType: FoodTypeSchema.default('VEG'),
  isActive: z.boolean().default(true),
});

export const UpdateMenuAddonSchema = CreateMenuAddonSchema.partial();

export const UploadMenuImageSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  dataBase64: z.string().min(16).max(8_000_000),
});
