import { describe, expect, it } from 'vitest';
import {
  ACTIVE_SESSION_STATUSES_LIST,
  DEFAULT_ROLES,
  ORDERABLE_SESSION_STATUSES_LIST,
  PERMISSIONS,
  PinLoginRequestSchema,
  QrCreateSessionSchema,
  QrJoinSessionSchema,
  UpdateRolePermissionsSchema,
} from '@sfs-rms/shared';

describe('Shared RBAC Definitions & Validation Contracts', () => {
  it('contains unique permission codes and all 5 initial restaurant roles', () => {
    const codes = PERMISSIONS.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);

    const roleCodes = DEFAULT_ROLES.map((r) => r.code);
    expect(roleCodes).toEqual(['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF']);

    const admin = DEFAULT_ROLES.find((r) => r.code === 'ADMIN')!;
    expect(admin.permissions.length).toBe(codes.length);
  });

  it('enforces valid 4-6 digit staff PINs and permission arrays', () => {
    expect(PinLoginRequestSchema.safeParse({ pin: '1234' }).success).toBe(true);
    expect(PinLoginRequestSchema.safeParse({ pin: '12' }).success).toBe(false);
    expect(PinLoginRequestSchema.safeParse({ pin: 'abcd' }).success).toBe(false);

    expect(
      UpdateRolePermissionsSchema.safeParse({ permissionCodes: ['tables:view'], maxDiscountPercent: 15 })
        .success
    ).toBe(true);
    expect(
      UpdateRolePermissionsSchema.safeParse({ permissionCodes: [] }).success
    ).toBe(false);
  });

  it('validates QR lobby create and join contracts plus session lifecycle states', () => {
    expect(ACTIVE_SESSION_STATUSES_LIST).toContain('ORDERING');
    expect(ACTIVE_SESSION_STATUSES_LIST).toContain('BILLING');
    expect(ACTIVE_SESSION_STATUSES_LIST).not.toContain('CLOSED');
    expect(ORDERABLE_SESSION_STATUSES_LIST).toEqual(['OPEN', 'ORDERING', 'REOPENED']);

    expect(
      QrCreateSessionSchema.safeParse({
        tableNumber: 'T1',
        guestCount: 4,
        customer: { name: 'Aarav', email: 'aarav@example.com', phone: '9820012345' },
      }).success
    ).toBe(true);
    expect(
      QrCreateSessionSchema.safeParse({
        tableNumber: 'T1',
        guestCount: 0,
        customer: { name: 'Aarav', email: 'bad-email', phone: '123' },
      }).success
    ).toBe(false);
    expect(QrJoinSessionSchema.safeParse({ tableNumber: 'T1' }).success).toBe(true);
    expect(QrJoinSessionSchema.safeParse({ tableNumber: '' }).success).toBe(false);
  });
});

