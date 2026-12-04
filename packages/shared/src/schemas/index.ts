import { z } from 'zod';

export const DeploymentModeSchema = z.enum(['MODE_A', 'MODE_B']);
export type DeploymentMode = z.infer<typeof DeploymentModeSchema>;

export const TerminalTypeSchema = z.enum(['CASHIER', 'MANAGER', 'KITCHEN', 'WAITER', 'ALL_IN_ONE']);
export type TerminalType = z.infer<typeof TerminalTypeSchema>;

export const LoginRequestSchema = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(4).max(128),
  terminalCode: z.string().trim().min(2).max(64).optional(),
});

export const PinLoginRequestSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/, 'PIN must be 4 to 6 digits'),
  terminalCode: z.string().trim().min(2).max(64).optional(),
});

export const RegisterTerminalSchema = z.object({
  terminalCode: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(100),
  terminalType: TerminalTypeSchema,
  mode: DeploymentModeSchema,
});

export const CreateEmployeeSchema = z.object({
  employeeCode: z.string().trim().min(2).max(32),
  fullName: z.string().trim().min(2).max(120),
  username: z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(6).max(128),
  pin: z.string().regex(/^\d{4,6}$/).optional().or(z.literal('')),
  roleId: z.string().uuid(),
  phone: z.string().trim().max(24).optional().or(z.literal('')),
  email: z.string().trim().email().optional().or(z.literal('')),
});

export const UpdateEmployeeSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  roleId: z.string().uuid().optional(),
  phone: z.string().trim().max(24).optional().nullable(),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  isActive: z.boolean().optional(),
  newPassword: z.string().min(6).max(128).optional(),
  newPin: z.string().regex(/^\d{4,6}$/).optional().nullable().or(z.literal('')),
});

export const UpdateRolePermissionsSchema = z.object({
  permissionCodes: z.array(z.string().min(1)).min(1),
  maxDiscountPercent: z.number().min(0).max(100).optional(),
});

export const UpdateRestaurantSettingsSchema = z.object({
  restaurantName: z.string().trim().min(2).max(160),
  subtitle: z.string().trim().max(120),
  address: z.string().trim().min(5).max(300),
  phone: z.string().trim().min(6).max(32),
  gstin: z.string().trim().max(20).optional().nullable().or(z.literal('')),
  invoicePrefix: z.string().trim().min(1).max(16),
  receiptFooter: z.string().trim().max(300),
  deploymentMode: DeploymentModeSchema,
  allowLanTerminals: z.boolean(),
  defaultTaxConfigId: z.string().uuid().optional().nullable(),
});

export const CreateTaxConfigSchema = z.object({
  code: z.string().trim().min(2).max(32).regex(/^[A-Z0-9_]+$/),
  name: z.string().trim().min(2).max(100),
  cgstRate: z.number().min(0).max(50),
  sgstRate: z.number().min(0).max(50),
  otherTaxRate: z.number().min(0).max(50).default(0),
  isInclusive: z.boolean().default(false),
  isDefault: z.boolean().default(false),
});

export const UpdateTaxConfigSchema = CreateTaxConfigSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export interface WsEventEnvelope<T = unknown> {
  event:
    | 'connected'
    | 'pong'
    | 'terminal:presence'
    | 'role:updated'
    | 'employee:updated'
    | 'settings:updated'
    | 'menu:updated'
    | 'backup:completed'
    | 'table:updated'
    | 'session:updated'
    | 'session:sync'
    | 'session:closed'
    | 'cart:updated'
    | 'qr:participant_joined'
    | 'order:created'
    | 'order:updated'
    | 'kot:created'
    | 'kot:updated'
    | 'bill:updated';
  timestamp: string;
  payload: T;
}

