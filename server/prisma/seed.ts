import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '@prisma/client';
import { DEFAULT_ROLES, PERMISSIONS, RESTAURANT_IDENTITY } from '@sfs-rms/shared';
import { hashSecret } from '../src/utils/password.js';

dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL ?? '',
});
const prisma = new PrismaClient({ adapter });

const PREP_MODIFIERS = [
  { name: 'Less Spicy', price: 0, dietType: 'VEG' as const },
  { name: 'Medium Spicy', price: 0, dietType: 'VEG' as const },
  { name: 'Extra Spicy', price: 0, dietType: 'VEG' as const },
  { name: 'Jain Preparation', price: 0, dietType: 'VEG' as const },
  { name: 'No Onion / No Garlic', price: 0, dietType: 'VEG' as const },
];

async function main() {
  console.log('Seeding SEA.FIRE.SALT. RMS database...');

  // 1. Permissions
  for (const perm of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      create: {
        code: perm.code,
        module: perm.module,
        action: perm.action,
        description: perm.description,
      },
      update: {
        module: perm.module,
        action: perm.action,
        description: perm.description,
      },
    });
  }

  const allPermissions = await prisma.permission.findMany();
  const permByCode = new Map(allPermissions.map((p) => [p.code, p.id]));

  // 2. Roles & RolePermissions
  const roleByCode = new Map<string, string>();
  for (const roleDef of DEFAULT_ROLES) {
    const role = await prisma.role.upsert({
      where: { code: roleDef.code },
      create: {
        code: roleDef.code,
        name: roleDef.name,
        description: roleDef.description,
        maxDiscountPercent: new Prisma.Decimal(roleDef.maxDiscountPercent),
        isSystem: roleDef.isSystem,
      },
      update: {
        name: roleDef.name,
        description: roleDef.description,
      },
    });
    roleByCode.set(role.code, role.id);

    const existingCount = await prisma.rolePermission.count({ where: { roleId: role.id } });
    if (existingCount === 0) {
      const linkRows = roleDef.permissions
        .map((code) => permByCode.get(code))
        .filter((id): id is string => Boolean(id))
        .map((permissionId) => ({ roleId: role.id, permissionId }));
      if (linkRows.length > 0) {
        await prisma.rolePermission.createMany({ data: linkRows, skipDuplicates: true });
      }
    } else if (role.code === 'ADMIN' || role.code === 'MANAGER') {
      const linkRows = roleDef.permissions
        .map((code) => permByCode.get(code))
        .filter((id): id is string => Boolean(id))
        .map((permissionId) => ({ roleId: role.id, permissionId }));
      if (linkRows.length > 0) {
        await prisma.rolePermission.createMany({ data: linkRows, skipDuplicates: true });
      }
    }
  }

  // 3. Tax Configurations
  const gstFood = await prisma.taxConfiguration.upsert({
    where: { code: 'GST_FOOD_5' },
    create: {
      code: 'GST_FOOD_5',
      name: 'Restaurant GST 5% (CGST 2.5% + SGST 2.5%)',
      cgstRate: new Prisma.Decimal('2.500'),
      sgstRate: new Prisma.Decimal('2.500'),
      otherTaxRate: new Prisma.Decimal('0.000'),
      isInclusive: false,
      isDefault: true,
      isActive: true,
    },
    update: {},
  });

  await prisma.taxConfiguration.upsert({
    where: { code: 'GST_BEV_18' },
    create: {
      code: 'GST_BEV_18',
      name: 'GST 18% (CGST 9% + SGST 9%)',
      cgstRate: new Prisma.Decimal('9.000'),
      sgstRate: new Prisma.Decimal('9.000'),
      otherTaxRate: new Prisma.Decimal('0.000'),
      isInclusive: false,
      isDefault: false,
      isActive: true,
    },
    update: {},
  });

  // 4. Restaurant Settings
  await prisma.restaurantSetting.upsert({
    where: { singletonKey: 'DEFAULT' },
    create: {
      singletonKey: 'DEFAULT',
      restaurantName: RESTAURANT_IDENTITY.brand,
      subtitle: RESTAURANT_IDENTITY.subtitle,
      address: RESTAURANT_IDENTITY.fullAddress,
      phone: RESTAURANT_IDENTITY.phone,
      gstin: null,
      invoicePrefix: 'SFS',
      receiptFooter: RESTAURANT_IDENTITY.serviceNote,
      deploymentMode: 'MODE_A',
      allowLanTerminals: false,
      defaultTaxConfigId: gstFood.id,
    },
    update: {},
  });

  // 5. Preparation Stations
  const stationDefs = [
    { code: 'MAIN_KITCHEN', name: 'Main Kitchen', sortOrder: 1 },
    { code: 'TANDOOR', name: 'Tandoor & Charcoal', sortOrder: 2 },
    { code: 'BAR', name: 'Live Bar', sortOrder: 3 },
    { code: 'DESSERTS', name: 'Desserts & Cold Prep', sortOrder: 4 },
  ];
  const stationByCode = new Map<string, string>();
  for (const st of stationDefs) {
    const row = await prisma.preparationStation.upsert({
      where: { code: st.code },
      create: st,
      update: { name: st.name, sortOrder: st.sortOrder },
    });
    stationByCode.set(row.code, row.id);
  }

  // 6. Floors & Initial Dining Tables
  const mainHall = await prisma.floor.upsert({
    where: { name: 'Main Dining Hall' },
    create: { name: 'Main Dining Hall', sortOrder: 1 },
    update: {},
  });
  const barLounge = await prisma.floor.upsert({
    where: { name: 'Bar Lounge & Alfresco' },
    create: { name: 'Bar Lounge & Alfresco', sortOrder: 2 },
    update: {},
  });

  const tableSeeds = [
    { floorId: mainHall.id, tableNumber: 'T1', label: 'Table 1', capacity: 2, posX: 0, posY: 0 },
    { floorId: mainHall.id, tableNumber: 'T2', label: 'Table 2', capacity: 2, posX: 1, posY: 0 },
    { floorId: mainHall.id, tableNumber: 'T3', label: 'Table 3', capacity: 4, posX: 2, posY: 0 },
    { floorId: mainHall.id, tableNumber: 'T4', label: 'Table 4', capacity: 4, posX: 3, posY: 0 },
    { floorId: mainHall.id, tableNumber: 'T5', label: 'Table 5', capacity: 4, posX: 0, posY: 1 },
    { floorId: mainHall.id, tableNumber: 'T6', label: 'Table 6', capacity: 4, posX: 1, posY: 1 },
    { floorId: mainHall.id, tableNumber: 'T7', label: 'Table 7', capacity: 6, posX: 2, posY: 1 },
    { floorId: mainHall.id, tableNumber: 'T8', label: 'Table 8', capacity: 6, posX: 3, posY: 1 },
    { floorId: mainHall.id, tableNumber: 'T9', label: 'Table 9', capacity: 8, posX: 0, posY: 2 },
    { floorId: mainHall.id, tableNumber: 'T10', label: 'Table 10', capacity: 8, posX: 1, posY: 2 },
    { floorId: barLounge.id, tableNumber: 'B1', label: 'Bar 1', capacity: 2, posX: 0, posY: 0 },
    { floorId: barLounge.id, tableNumber: 'B2', label: 'Bar 2', capacity: 2, posX: 1, posY: 0 },
    { floorId: barLounge.id, tableNumber: 'B3', label: 'Lounge 3', capacity: 4, posX: 2, posY: 0 },
    { floorId: barLounge.id, tableNumber: 'B4', label: 'Lounge 4', capacity: 4, posX: 3, posY: 0 },
  ];

  for (const t of tableSeeds) {
    const existingTable = await prisma.diningTable.findUnique({
      where: { tableNumber: t.tableNumber },
      select: { id: true, qrToken: true },
    });
    const needsOpaqueToken =
      !existingTable?.qrToken || /^sfs-qr-[a-z0-9]+$/i.test(existingTable.qrToken);
    const qrToken = needsOpaqueToken
      ? `sfs_${crypto.randomBytes(14).toString('base64url')}`
      : existingTable.qrToken!;

    await prisma.diningTable.upsert({
      where: { tableNumber: t.tableNumber },
      create: { ...t, qrToken },
      update: needsOpaqueToken ? { qrToken } : {},
    });
  }

  // 6b. Preparation Add-on Modifiers (zero-price kitchen customization options)
  const addonIds: string[] = [];
  for (const mod of PREP_MODIFIERS) {
    const existing = await prisma.menuAddon.findFirst({ where: { name: mod.name } });
    const row =
      existing ??
      (await prisma.menuAddon.create({
        data: {
          name: mod.name,
          price: new Prisma.Decimal(mod.price.toFixed(2)),
          dietType: mod.dietType,
          isActive: true,
        },
      }));
    addonIds.push(row.id);
  }

  // 7. Database Menu Summary (menu items, categories & media live directly in PostgreSQL / RMS Menu Management)
  const [catCount, itemCount] = await Promise.all([
    prisma.menuCategory.count({ where: { deletedAt: null } }),
    prisma.menuItem.count({ where: { deletedAt: null } }),
  ]);
  console.log(`Centralized DB menu ready (${catCount} categories, ${itemCount} items).`);

  // Ensure all non-bar dishes retain access to seeded prep add-ons only when newly initialized
  void addonIds;
  void gstFood;
  void stationByCode;

  // 8. Development / Initial Role Staff Accounts (separated via SEED_DEV_ACCOUNTS flag)
  if (process.env.SEED_DEV_ACCOUNTS !== 'false') {
    const devStaff = [
      {
        username: 'admin',
        password: 'Admin@Sfs2026',
        pin: '1111',
        employeeCode: 'SFS-EMP-001',
        fullName: 'System Administrator',
        roleCode: 'ADMIN',
      },
      {
        username: 'manager',
        password: 'Manager@Sfs2026',
        pin: '2222',
        employeeCode: 'SFS-EMP-002',
        fullName: 'Floor Manager',
        roleCode: 'MANAGER',
      },
      {
        username: 'cashier',
        password: 'Cashier@Sfs2026',
        pin: '3333',
        employeeCode: 'SFS-EMP-003',
        fullName: 'Front Desk Cashier',
        roleCode: 'CASHIER',
      },
      {
        username: 'waiter1',
        password: 'Waiter@Sfs2026',
        pin: '4444',
        employeeCode: 'SFS-EMP-004',
        fullName: 'Dining Steward 1',
        roleCode: 'WAITER',
      },
      {
        username: 'chef1',
        password: 'Kitchen@Sfs2026',
        pin: '5555',
        employeeCode: 'SFS-EMP-005',
        fullName: 'Kitchen Station Chef',
        roleCode: 'KITCHEN_STAFF',
      },
    ];

    for (const s of devStaff) {
      const existingUser = await prisma.user.findUnique({ where: { username: s.username } });
      if (!existingUser) {
        const passwordHash = await hashSecret(s.password);
        const pinHash = await hashSecret(s.pin);
        await prisma.user.create({
          data: {
            username: s.username,
            passwordHash,
            pinHash,
            isActive: true,
            employee: {
              create: {
                employeeCode: s.employeeCode,
                fullName: s.fullName,
                roleId: roleByCode.get(s.roleCode)!,
              },
            },
          },
        });
      }
    }
  }

  console.log('Seed completed cleanly.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

