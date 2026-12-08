import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FoodTypeDto, MenuAvailabilityStatusDto } from '@sfs-rms/shared';
import { DietaryType, MenuAvailabilityStatus, Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { wsHub } from '../../realtime/wsHub.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/AppError.js';
import { recordAuditLog } from '../audit/audit.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BUNDLED_UPLOAD_DIR = path.resolve(__dirname, '../../../uploads/menu');
const MENU_UPLOAD_DIR = process.env.SFS_UPLOAD_DIR
  ? path.resolve(process.env.SFS_UPLOAD_DIR)
  : BUNDLED_UPLOAD_DIR;
const SAFE_MEDIA_FILENAME = /^[a-zA-Z0-9._-]+$/;

const MIME_EXT_MAP: Record<'image/jpeg' | 'image/png' | 'image/webp', { ext: string; mime: string }> = {
  'image/jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/png': { ext: 'png', mime: 'image/png' },
  'image/webp': { ext: 'webp', mime: 'image/webp' },
};

function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `cat-${Date.now()}`
  );
}

function generateAutoSku(name: string): string {
  const prefix = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 6)
    .padEnd(3, 'X');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SFS-${prefix}-${suffix}`;
}

function verifyImageMagicBytes(buf: Buffer, mimeType: 'image/jpeg' | 'image/png' | 'image/webp'): boolean {
  if (buf.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

async function computeMenuVersion(
  categories: { updatedAt: Date; items: { updatedAt: Date; variants?: { updatedAt: Date }[] }[] }[]
): Promise<string> {
  let latestMs = 0;
  let count = 0;
  for (const cat of categories) {
    latestMs = Math.max(latestMs, cat.updatedAt.getTime());
    count += 1;
    for (const item of cat.items) {
      latestMs = Math.max(latestMs, item.updatedAt.getTime());
      count += 1;
      for (const v of item.variants ?? []) {
        latestMs = Math.max(latestMs, v.updatedAt.getTime());
      }
    }
  }
  return `v-${latestMs}-${count}`;
}

function broadcastMenuChange(reason: string, extra?: Record<string, unknown>) {
  wsHub.broadcast('menu:updated', {
    reason,
    changedAt: new Date().toISOString(),
    ...extra,
  });
}

export async function uploadMenuImage(params: {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataBase64: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const cleanB64 = params.dataBase64.includes('base64,')
    ? params.dataBase64.split('base64,')[1]
    : params.dataBase64;
  const buf = Buffer.from(cleanB64, 'base64');

  if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
    throw new BadRequestError('Image size must be between 1 byte and 5 MB');
  }
  if (!verifyImageMagicBytes(buf, params.mimeType)) {
    throw new BadRequestError('Uploaded file content does not match declared image type');
  }

  await fs.mkdir(MENU_UPLOAD_DIR, { recursive: true });
  const extInfo = MIME_EXT_MAP[params.mimeType];
  const storedName = `${crypto.randomUUID()}.${extInfo.ext}`;
  const fullPath = path.join(MENU_UPLOAD_DIR, storedName);
  await fs.writeFile(fullPath, buf);

  const imageUrl = `/api/public/media/menu/${storedName}`;
  await prisma.$transaction((tx) =>
    recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_IMAGE_UPLOADED',
      entityType: 'MenuImage',
      entityId: storedName,
      afterJson: { originalName: params.fileName, mimeType: params.mimeType, imageUrl },
      ipAddress: params.ipAddress,
    })
  );

  return { imageUrl, fileName: storedName };
}

export async function readMenuMediaFile(fileName: string) {
  if (!SAFE_MEDIA_FILENAME.test(fileName)) {
    throw new NotFoundError('Media file not found');
  }

  let data: Buffer | null = null;
  for (const dir of [MENU_UPLOAD_DIR, BUNDLED_UPLOAD_DIR]) {
    const resolved = path.resolve(path.join(dir, fileName));
    if (!resolved.startsWith(dir + path.sep) && resolved !== dir) {
      continue;
    }
    try {
      data = await fs.readFile(resolved);
      break;
    } catch {
      // Try next media root
    }
  }

  if (!data) {
    throw new NotFoundError('Media file not found');
  }

  const ext = path.extname(fileName).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
      ? 'image/webp'
      : 'image/jpeg';

  return { data, mime };
}

export async function getMenuCatalog(options?: {
  onlyAvailable?: boolean;
  includeArchived?: boolean;
  includeInactiveCategories?: boolean;
  search?: string;
  categoryId?: string;
  availabilityStatus?: MenuAvailabilityStatusDto;
}) {
  const onlyAvailable = Boolean(options?.onlyAvailable);
  const includeArchived = Boolean(options?.includeArchived);
  const includeInactiveCategories = Boolean(options?.includeInactiveCategories);
  const search = options?.search?.trim();

  const itemWhere: Prisma.MenuItemWhereInput = {
    ...(options?.categoryId ? { categoryId: options.categoryId } : {}),
    ...(includeArchived
      ? {}
      : { deletedAt: null, isActive: true, availabilityStatus: { not: 'ARCHIVED' } }),
    ...(onlyAvailable
      ? { isAvailable: true, availabilityStatus: 'AVAILABLE' }
      : options?.availabilityStatus
      ? { availabilityStatus: options.availabilityStatus as MenuAvailabilityStatus }
      : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { description: { contains: search, mode: 'insensitive' } },
            { sku: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [categories, stations, settings, taxConfigs, allAddons] = await Promise.all([
    prisma.menuCategory.findMany({
      where: {
        deletedAt: null,
        ...(includeInactiveCategories ? {} : { isActive: true }),
        ...(options?.categoryId ? { id: options.categoryId } : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: {
        items: {
          where: itemWhere,
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            variants: {
              where: includeArchived ? {} : { isActive: true },
              orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
            },
            itemAddons: {
              include: { addon: true },
            },
            station: { select: { id: true, code: true, name: true } },
            taxConfig: {
              select: {
                id: true,
                code: true,
                name: true,
                cgstRate: true,
                sgstRate: true,
                otherTaxRate: true,
                isInclusive: true,
              },
            },
          },
        },
      },
    }),
    prisma.preparationStation.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.restaurantSetting.findUnique({
      where: { singletonKey: 'DEFAULT' },
      include: { defaultTaxConfig: true },
    }),
    prisma.taxConfiguration.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
    }),
    prisma.menuAddon.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    }),
  ]);

  const menuVersion = await computeMenuVersion(categories);

  const defaultTax = settings?.defaultTaxConfig
    ? {
        id: settings.defaultTaxConfig.id,
        code: settings.defaultTaxConfig.code,
        name: settings.defaultTaxConfig.name,
        cgstRate: Number(settings.defaultTaxConfig.cgstRate),
        sgstRate: Number(settings.defaultTaxConfig.sgstRate),
        otherTaxRate: Number(settings.defaultTaxConfig.otherTaxRate),
        isInclusive: settings.defaultTaxConfig.isInclusive,
      }
    : null;

  return {
    menuVersion,
    categories: categories.map((cat) => ({
      id: cat.id,
      slug: cat.slug,
      name: cat.name,
      originalTitle: cat.originalTitle,
      description: cat.description,
      imageUrl: cat.imageUrl,
      image: cat.imageUrl,
      sortOrder: cat.sortOrder,
      displayOrder: cat.sortOrder,
      isActive: cat.isActive,
      createdAt: cat.createdAt.toISOString(),
      updatedAt: cat.updatedAt.toISOString(),
      items: cat.items.map((item) => {
        const tax = item.taxConfig ?? settings?.defaultTaxConfig ?? null;
        return {
          id: item.id,
          categoryId: item.categoryId,
          sku: item.sku,
          name: item.name,
          description: item.description,
          price: Number(item.basePrice),
          basePrice: Number(item.basePrice),
          isApc: item.isApc,
          foodType: item.dietType,
          dietType: item.dietType,
          allergens: item.allergens,
          isChefSpecial: item.isChefSpecial,
          imageUrl: item.imageUrl,
          isAvailable: item.isAvailable && item.availabilityStatus === 'AVAILABLE',
          availabilityStatus: item.availabilityStatus,
          displayOnPublicMenu: item.displayOnPublicMenu,
          displayOnQrMenu: item.displayOnQrMenu,
          displayOrder: item.sortOrder,
          sortOrder: item.sortOrder,
          archivedAt: item.archivedAt ? item.archivedAt.toISOString() : null,
          isActive: item.isActive,
          stationId: item.stationId,
          station: item.station,
          taxConfigId: item.taxConfigId,
          taxRatePercent: tax
            ? Number(tax.cgstRate) + Number(tax.sgstRate) + Number(tax.otherTaxRate)
            : 0,
          createdAt: item.createdAt.toISOString(),
          updatedAt: item.updatedAt.toISOString(),
          variants: item.variants.map((v) => ({
            id: v.id,
            menuItemId: v.menuItemId,
            name: v.name,
            price: Number(v.price),
            isDefault: v.isDefault,
            sortOrder: v.sortOrder,
            isActive: v.isActive,
          })),
          addons: item.itemAddons
            .filter((ia) => ia.addon.isActive)
            .map((ia) => ({
              id: ia.addon.id,
              name: ia.addon.name,
              price: Number(ia.addon.price),
              dietType: ia.addon.dietType,
            })),
        };
      }),
    })),
    stations,
    defaultTax,
    taxConfigs: taxConfigs.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      cgstRate: Number(t.cgstRate),
      sgstRate: Number(t.sgstRate),
      otherTaxRate: Number(t.otherTaxRate),
      isInclusive: t.isInclusive,
      isDefault: t.isDefault,
    })),
    allAddons: allAddons.map((a) => ({
      id: a.id,
      name: a.name,
      price: Number(a.price),
      dietType: a.dietType,
      isActive: a.isActive,
    })),
  };
}

function serializePublicItem(
  item: Awaited<ReturnType<typeof getMenuCatalog>>['categories'][number]['items'][number]
) {
  return {
    id: item.id,
    categoryId: item.categoryId,
    name: item.name,
    description: item.description,
    price: item.price,
    basePrice: item.basePrice,
    isApc: item.isApc,
    foodType: item.foodType,
    dietType: item.dietType,
    allergens: item.allergens,
    isChefSpecial: item.isChefSpecial,
    availabilityStatus: item.availabilityStatus,
    isAvailable: item.isAvailable,
    imageUrl: item.imageUrl,
    displayOnPublicMenu: item.displayOnPublicMenu,
    displayOnQrMenu: item.displayOnQrMenu,
    displayOrder: item.displayOrder,
    taxRatePercent: item.taxRatePercent,
    variants: item.variants
      .filter((v) => v.isActive)
      .map((v) => ({
        id: v.id,
        name: v.name,
        price: v.price,
        isDefault: v.isDefault,
      })),
    addons: item.addons,
    updatedAt: item.updatedAt,
  };
}

export async function getPublicMenu(options?: {
  channel?: 'public' | 'qr';
  includeUnavailable?: boolean;
  categoryId?: string;
  search?: string;
  foodType?: string;
}) {
  const channel = options?.channel === 'qr' ? 'qr' : 'public';
  const includeUnavailable = options?.includeUnavailable !== false;

  const catalog = await getMenuCatalog({
    includeArchived: false,
    onlyAvailable: !includeUnavailable,
    includeInactiveCategories: false,
    search: options?.search,
    categoryId: options?.categoryId,
  });

  const filteredCategories = catalog.categories
    .map((cat) => {
      const items = cat.items
        .filter((item) => {
          if (item.availabilityStatus === 'ARCHIVED') return false;
          if (channel === 'public' && !item.displayOnPublicMenu) return false;
          if (channel === 'qr' && !item.displayOnQrMenu) return false;
          if (options?.foodType && options.foodType !== 'ALL' && item.foodType !== options.foodType) {
            return false;
          }
          return true;
        })
        .map(serializePublicItem);

      return {
        id: cat.id,
        slug: cat.slug,
        name: cat.name,
        description: cat.description,
        imageUrl: cat.imageUrl,
        image: cat.imageUrl,
        displayOrder: cat.displayOrder,
        sortOrder: cat.sortOrder,
        items,
      };
    })
    .filter((cat) => cat.items.length > 0);

  return {
    channel,
    menuVersion: catalog.menuVersion,
    categories: filteredCategories,
  };
}

export async function getPublicMenuCategories(channel: 'public' | 'qr' = 'public') {
  const menu = await getPublicMenu({ channel, includeUnavailable: true });
  return {
    menuVersion: menu.menuVersion,
    categories: menu.categories.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      imageUrl: c.imageUrl,
      image: c.imageUrl,
      displayOrder: c.displayOrder,
      itemCount: c.items.length,
    })),
  };
}

export async function getPublicMenuItemById(id: string, channel: 'public' | 'qr' = 'public') {
  const settings = await prisma.restaurantSetting.findUnique({
    where: { singletonKey: 'DEFAULT' },
    include: { defaultTaxConfig: true },
  });

  const item = await prisma.menuItem.findFirst({
    where: {
      id,
      deletedAt: null,
      isActive: true,
      availabilityStatus: { not: 'ARCHIVED' },
      ...(channel === 'qr' ? { displayOnQrMenu: true } : { displayOnPublicMenu: true }),
      category: { isActive: true, deletedAt: null },
    },
    include: {
      category: { select: { id: true, name: true, slug: true } },
      variants: {
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
      },
      itemAddons: {
        include: { addon: true },
      },
      taxConfig: true,
    },
  });

  if (!item) {
    throw new NotFoundError('Menu item not found or is not available');
  }

  const tax = item.taxConfig ?? settings?.defaultTaxConfig ?? null;
  const taxRatePercent = tax
    ? Number(tax.cgstRate) + Number(tax.sgstRate) + Number(tax.otherTaxRate)
    : 0;

  return {
    item: {
      id: item.id,
      categoryId: item.categoryId,
      categoryName: item.category.name,
      name: item.name,
      description: item.description,
      price: Number(item.basePrice),
      basePrice: Number(item.basePrice),
      isApc: item.isApc,
      foodType: item.dietType,
      dietType: item.dietType,
      allergens: item.allergens,
      isChefSpecial: item.isChefSpecial,
      availabilityStatus: item.availabilityStatus,
      isAvailable: item.isAvailable && item.availabilityStatus === 'AVAILABLE',
      imageUrl: item.imageUrl,
      displayOnPublicMenu: item.displayOnPublicMenu,
      displayOnQrMenu: item.displayOnQrMenu,
      displayOrder: item.sortOrder,
      taxRatePercent,
      variants: item.variants.map((v) => ({
        id: v.id,
        name: v.name,
        price: Number(v.price),
        isDefault: v.isDefault,
      })),
      addons: item.itemAddons
        .filter((ia) => ia.addon.isActive)
        .map((ia) => ({
          id: ia.addon.id,
          name: ia.addon.name,
          price: Number(ia.addon.price),
          dietType: ia.addon.dietType,
        })),
      updatedAt: item.updatedAt.toISOString(),
    },
  };
}

export async function createMenuCategory(params: {
  name: string;
  slug?: string;
  originalTitle?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  displayOrder?: number;
  isActive: boolean;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const baseSlug = params.slug?.trim() || slugifyName(params.name);

  const created = await prisma.$transaction(async (tx) => {
    const dup = await tx.menuCategory.findFirst({
      where: { slug: baseSlug, deletedAt: null },
    });
    const finalSlug = dup ? `${baseSlug}-${crypto.randomBytes(2).toString('hex')}` : baseSlug;

    let sortOrder = params.displayOrder;
    if (sortOrder === undefined) {
      const agg = await tx.menuCategory.aggregate({
        where: { deletedAt: null },
        _max: { sortOrder: true },
      });
      sortOrder = (agg._max.sortOrder ?? 0) + 1;
    }

    const row = await tx.menuCategory.create({
      data: {
        name: params.name.trim(),
        slug: finalSlug,
        originalTitle: params.originalTitle?.trim() || params.name.trim(),
        description: params.description?.trim() || null,
        imageUrl: params.imageUrl?.trim() || null,
        sortOrder,
        isActive: params.isActive,
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: row.id,
      afterJson: {
        name: row.name,
        slug: row.slug,
        displayOrder: row.sortOrder,
        isActive: row.isActive,
      },
      ipAddress: params.ipAddress,
    });

    return row;
  });

  broadcastMenuChange('category:created', { categoryId: created.id });
  return created;
}

export async function updateMenuCategory(params: {
  categoryId: string;
  name?: string;
  slug?: string;
  originalTitle?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  displayOrder?: number;
  isActive?: boolean;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const existing = await prisma.menuCategory.findFirst({
    where: { id: params.categoryId, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Menu category not found');

  const updated = await prisma.$transaction(async (tx) => {
    if (params.slug && params.slug !== existing.slug) {
      const conflict = await tx.menuCategory.findFirst({
        where: { slug: params.slug, id: { not: existing.id } },
      });
      if (conflict) {
        throw new ConflictError(`Category slug "${params.slug}" is already in use`);
      }
    }

    const row = await tx.menuCategory.update({
      where: { id: existing.id },
      data: {
        ...(params.name !== undefined ? { name: params.name.trim() } : {}),
        ...(params.slug !== undefined ? { slug: params.slug.trim() } : {}),
        ...(params.originalTitle !== undefined ? { originalTitle: params.originalTitle?.trim() || null } : {}),
        ...(params.description !== undefined ? { description: params.description?.trim() || null } : {}),
        ...(params.imageUrl !== undefined ? { imageUrl: params.imageUrl?.trim() || null } : {}),
        ...(params.displayOrder !== undefined ? { sortOrder: params.displayOrder } : {}),
        ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_CATEGORY_UPDATED',
      entityType: 'MenuCategory',
      entityId: row.id,
      beforeJson: {
        name: existing.name,
        description: existing.description,
        imageUrl: existing.imageUrl,
        displayOrder: existing.sortOrder,
        isActive: existing.isActive,
      },
      afterJson: {
        name: row.name,
        description: row.description,
        imageUrl: row.imageUrl,
        displayOrder: row.sortOrder,
        isActive: row.isActive,
      },
      ipAddress: params.ipAddress,
    });

    return row;
  });

  broadcastMenuChange('category:updated', { categoryId: updated.id });
  return updated;
}

export async function reorderMenuCategories(params: {
  categoryIds: string[];
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.menuCategory.findMany({
      where: { deletedAt: null },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, name: true, sortOrder: true },
    });

    for (let idx = 0; idx < params.categoryIds.length; idx++) {
      await tx.menuCategory.updateMany({
        where: { id: params.categoryIds[idx], deletedAt: null },
        data: { sortOrder: idx + 1 },
      });
    }

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_CATEGORIES_REORDERED',
      entityType: 'MenuCategory',
      entityId: params.categoryIds[0],
      beforeJson: { order: existing.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder })) },
      afterJson: { order: params.categoryIds },
      ipAddress: params.ipAddress,
    });
  });

  broadcastMenuChange('categories:reordered');
  return { ok: true };
}

export async function createMenuItem(params: {
  categoryId: string;
  stationId?: string;
  taxConfigId?: string | null;
  sku?: string;
  name: string;
  description?: string | null;
  price: number;
  imageUrl?: string | null;
  foodType: FoodTypeDto;
  allergens: string[];
  isChefSpecial: boolean;
  isApc: boolean;
  availabilityStatus: MenuAvailabilityStatusDto;
  displayOnPublicMenu: boolean;
  displayOnQrMenu: boolean;
  displayOrder?: number;
  variants: {
    name: string;
    price: number;
    isDefault: boolean;
    sortOrder?: number;
    isActive?: boolean;
  }[];
  addonIds: string[];
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const created = await prisma.$transaction(async (tx) => {
    const category = await tx.menuCategory.findFirst({
      where: { id: params.categoryId, deletedAt: null },
    });
    if (!category) throw new NotFoundError('Target menu category not found');

    let resolvedStationId = params.stationId;
    if (!resolvedStationId) {
      const defStation = await tx.preparationStation.findFirst({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      });
      if (!defStation) throw new BadRequestError('No active kitchen preparation station configured');
      resolvedStationId = defStation.id;
    }

    let sku = params.sku?.trim();
    if (!sku) {
      sku = generateAutoSku(params.name);
    } else {
      const dup = await tx.menuItem.findUnique({ where: { sku } });
      if (dup) throw new ConflictError(`Menu item SKU "${sku}" already exists`);
    }

    let sortOrder = params.displayOrder;
    if (sortOrder === undefined) {
      const maxSort = await tx.menuItem.aggregate({
        where: { categoryId: category.id, deletedAt: null },
        _max: { sortOrder: true },
      });
      sortOrder = (maxSort._max.sortOrder ?? 0) + 1;
    }

    const isArchived = params.availabilityStatus === 'ARCHIVED';
    const isAvailable = params.availabilityStatus === 'AVAILABLE';

    const item = await tx.menuItem.create({
      data: {
        categoryId: category.id,
        stationId: resolvedStationId,
        taxConfigId: params.taxConfigId ?? null,
        sku,
        name: params.name.trim(),
        description: params.description?.trim() || null,
        basePrice: new Prisma.Decimal(params.price.toFixed(2)),
        isApc: params.isApc,
        dietType: params.foodType as DietaryType,
        allergens: params.allergens,
        isChefSpecial: params.isChefSpecial,
        imageUrl: params.imageUrl?.trim() || null,
        availabilityStatus: params.availabilityStatus as MenuAvailabilityStatus,
        isAvailable,
        isActive: !isArchived,
        archivedAt: isArchived ? new Date() : null,
        displayOnPublicMenu: params.displayOnPublicMenu,
        displayOnQrMenu: params.displayOnQrMenu,
        sortOrder,
        variants:
          params.variants.length > 0
            ? {
                create: params.variants.map((v, idx) => ({
                  name: v.name.trim(),
                  price: new Prisma.Decimal(v.price.toFixed(2)),
                  isDefault: v.isDefault,
                  sortOrder: v.sortOrder ?? idx,
                  isActive: v.isActive ?? true,
                })),
              }
            : undefined,
        itemAddons:
          params.addonIds.length > 0
            ? {
                createMany: {
                  data: Array.from(new Set(params.addonIds)).map((addonId) => ({ addonId })),
                  skipDuplicates: true,
                },
              }
            : undefined,
      },
      include: {
        variants: true,
        itemAddons: { include: { addon: true } },
        category: { select: { id: true, name: true, slug: true } },
        station: { select: { id: true, name: true } },
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_ITEM_CREATED',
      entityType: 'MenuItem',
      entityId: item.id,
      afterJson: {
        sku: item.sku,
        name: item.name,
        categoryId: item.categoryId,
        price: Number(item.basePrice),
        availabilityStatus: item.availabilityStatus,
        displayOnPublicMenu: item.displayOnPublicMenu,
        displayOnQrMenu: item.displayOnQrMenu,
      },
      ipAddress: params.ipAddress,
    });

    return item;
  });

  broadcastMenuChange('item:created', { itemId: created.id, categoryId: created.categoryId });
  return created;
}

export async function updateMenuItem(params: {
  menuItemId: string;
  categoryId?: string;
  stationId?: string;
  taxConfigId?: string | null;
  name?: string;
  description?: string | null;
  price?: number;
  imageUrl?: string | null;
  foodType?: FoodTypeDto;
  allergens?: string[];
  isChefSpecial?: boolean;
  isApc?: boolean;
  availabilityStatus?: MenuAvailabilityStatusDto;
  displayOnPublicMenu?: boolean;
  displayOnQrMenu?: boolean;
  displayOrder?: number;
  variants?: {
    id?: string;
    name: string;
    price: number;
    isDefault: boolean;
    sortOrder?: number;
    isActive?: boolean;
  }[];
  addonIds?: string[];
  canEditDetails: boolean;
  canUpdatePrice: boolean;
  canArchive: boolean;
  canToggleAvailability: boolean;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const existing = await prisma.menuItem.findFirst({
    where: { id: params.menuItemId, deletedAt: null },
    include: {
      variants: { orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }] },
      itemAddons: true,
    },
  });
  if (!existing) throw new NotFoundError('Menu item not found');

  // Verify granular RBAC constraints on price, availability, and archiving
  const priceChanged =
    params.price !== undefined && Math.abs(params.price - Number(existing.basePrice)) > 0.001;

  let variantPriceChanged = false;
  if (params.variants !== undefined) {
    const existingVarMap = new Map(existing.variants.map((v) => [v.id, Number(v.price)]));
    for (const v of params.variants) {
      if (v.id && existingVarMap.has(v.id)) {
        if (Math.abs(v.price - existingVarMap.get(v.id)!) > 0.001) {
          variantPriceChanged = true;
        }
      } else if (v.price > 0) {
        variantPriceChanged = true;
      }
    }
  }

  if ((priceChanged || variantPriceChanged) && !params.canUpdatePrice) {
    throw new BadRequestError('Missing permission (menu:update_price) to modify item prices');
  }

  const detailsTouched =
    (params.name !== undefined && params.name.trim() !== existing.name) ||
    (params.categoryId !== undefined && params.categoryId !== existing.categoryId) ||
    (params.description !== undefined && (params.description?.trim() || null) !== existing.description) ||
    (params.imageUrl !== undefined && (params.imageUrl?.trim() || null) !== existing.imageUrl) ||
    (params.foodType !== undefined && params.foodType !== existing.dietType) ||
    params.displayOnPublicMenu !== undefined ||
    params.displayOnQrMenu !== undefined ||
    params.displayOrder !== undefined ||
    params.addonIds !== undefined ||
    params.stationId !== undefined;

  if (detailsTouched && !params.canEditDetails) {
    throw new BadRequestError('Missing permission (menu:edit) to modify menu item details');
  }

  if (
    params.availabilityStatus !== undefined &&
    params.availabilityStatus !== existing.availabilityStatus
  ) {
    if (params.availabilityStatus === 'ARCHIVED' && !params.canArchive) {
      throw new BadRequestError('Missing permission (menu:archive) to archive items');
    }
    if (params.availabilityStatus !== 'ARCHIVED' && !params.canToggleAvailability) {
      throw new BadRequestError('Missing permission (menu:toggle_availability) to change availability');
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (params.categoryId) {
      const cat = await tx.menuCategory.findFirst({
        where: { id: params.categoryId, deletedAt: null },
      });
      if (!cat) throw new NotFoundError('Target category not found');
    }

    const nextStatus = params.availabilityStatus ?? existing.availabilityStatus;
    const isArchived = nextStatus === 'ARCHIVED';
    const isAvailable = nextStatus === 'AVAILABLE';

    if (params.variants !== undefined) {
      const incomingIds = new Set(params.variants.map((v) => v.id).filter(Boolean) as string[]);
      // Deactivate removed variants rather than hard deleting if referenced by historical OrderItems
      for (const oldVar of existing.variants) {
        if (!incomingIds.has(oldVar.id)) {
          await tx.menuVariant.update({
            where: { id: oldVar.id },
            data: { isActive: false },
          });
        }
      }
      for (let idx = 0; idx < params.variants.length; idx++) {
        const v = params.variants[idx];
        if (v.id && existing.variants.some((ev) => ev.id === v.id)) {
          await tx.menuVariant.update({
            where: { id: v.id },
            data: {
              name: v.name.trim(),
              price: new Prisma.Decimal(v.price.toFixed(2)),
              isDefault: v.isDefault,
              sortOrder: v.sortOrder ?? idx,
              isActive: v.isActive ?? true,
            },
          });
        } else {
          await tx.menuVariant.create({
            data: {
              menuItemId: existing.id,
              name: v.name.trim(),
              price: new Prisma.Decimal(v.price.toFixed(2)),
              isDefault: v.isDefault,
              sortOrder: v.sortOrder ?? idx,
              isActive: v.isActive ?? true,
            },
          });
        }
      }
    }

    if (params.addonIds !== undefined) {
      await tx.menuItemAddon.deleteMany({ where: { menuItemId: existing.id } });
      const uniqueAddonIds = Array.from(new Set(params.addonIds));
      if (uniqueAddonIds.length > 0) {
        await tx.menuItemAddon.createMany({
          data: uniqueAddonIds.map((addonId) => ({ menuItemId: existing.id, addonId })),
          skipDuplicates: true,
        });
      }
    }

    const row = await tx.menuItem.update({
      where: { id: existing.id },
      data: {
        ...(params.categoryId !== undefined ? { categoryId: params.categoryId } : {}),
        ...(params.stationId !== undefined ? { stationId: params.stationId } : {}),
        ...(params.taxConfigId !== undefined ? { taxConfigId: params.taxConfigId } : {}),
        ...(params.name !== undefined ? { name: params.name.trim() } : {}),
        ...(params.description !== undefined ? { description: params.description?.trim() || null } : {}),
        ...(params.price !== undefined ? { basePrice: new Prisma.Decimal(params.price.toFixed(2)) } : {}),
        ...(params.imageUrl !== undefined ? { imageUrl: params.imageUrl?.trim() || null } : {}),
        ...(params.foodType !== undefined ? { dietType: params.foodType as DietaryType } : {}),
        ...(params.allergens !== undefined ? { allergens: params.allergens } : {}),
        ...(params.isChefSpecial !== undefined ? { isChefSpecial: params.isChefSpecial } : {}),
        ...(params.isApc !== undefined ? { isApc: params.isApc } : {}),
        ...(params.displayOnPublicMenu !== undefined
          ? { displayOnPublicMenu: params.displayOnPublicMenu }
          : {}),
        ...(params.displayOnQrMenu !== undefined ? { displayOnQrMenu: params.displayOnQrMenu } : {}),
        ...(params.displayOrder !== undefined ? { sortOrder: params.displayOrder } : {}),
        ...(params.availabilityStatus !== undefined
          ? {
              availabilityStatus: nextStatus as MenuAvailabilityStatus,
              isAvailable,
              isActive: !isArchived,
              archivedAt: isArchived ? existing.archivedAt ?? new Date() : null,
            }
          : {}),
      },
      include: {
        variants: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }] },
        itemAddons: { include: { addon: true } },
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: priceChanged || variantPriceChanged ? 'MENU_ITEM_PRICE_UPDATED' : 'MENU_ITEM_UPDATED',
      entityType: 'MenuItem',
      entityId: row.id,
      beforeJson: {
        name: existing.name,
        categoryId: existing.categoryId,
        price: Number(existing.basePrice),
        description: existing.description,
        imageUrl: existing.imageUrl,
        availabilityStatus: existing.availabilityStatus,
        displayOnPublicMenu: existing.displayOnPublicMenu,
        displayOnQrMenu: existing.displayOnQrMenu,
      },
      afterJson: {
        name: row.name,
        categoryId: row.categoryId,
        price: Number(row.basePrice),
        description: row.description,
        imageUrl: row.imageUrl,
        availabilityStatus: row.availabilityStatus,
        displayOnPublicMenu: row.displayOnPublicMenu,
        displayOnQrMenu: row.displayOnQrMenu,
      },
      ipAddress: params.ipAddress,
    });

    return row;
  });

  broadcastMenuChange('item:updated', { itemId: updated.id, categoryId: updated.categoryId });
  return updated;
}

export async function toggleMenuItemAvailability(params: {
  menuItemId: string;
  isAvailable?: boolean;
  availabilityStatus?: 'AVAILABLE' | 'UNAVAILABLE';
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const existing = await prisma.menuItem.findFirst({
    where: { id: params.menuItemId, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Menu item not found');
  if (existing.availabilityStatus === 'ARCHIVED') {
    throw new ConflictError('Restore archived menu item before toggling availability');
  }

  const nextStatus: MenuAvailabilityStatus =
    params.availabilityStatus ??
    (params.isAvailable !== undefined
      ? params.isAvailable
        ? 'AVAILABLE'
        : 'UNAVAILABLE'
      : existing.isAvailable
      ? 'UNAVAILABLE'
      : 'AVAILABLE');
  const nextBool = nextStatus === 'AVAILABLE';

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.menuItem.update({
      where: { id: params.menuItemId },
      data: {
        isAvailable: nextBool,
        availabilityStatus: nextStatus,
      },
    });
    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_ITEM_AVAILABILITY_UPDATED',
      entityType: 'MenuItem',
      entityId: row.id,
      beforeJson: {
        name: existing.name,
        isAvailable: existing.isAvailable,
        availabilityStatus: existing.availabilityStatus,
      },
      afterJson: {
        name: row.name,
        isAvailable: row.isAvailable,
        availabilityStatus: row.availabilityStatus,
      },
      ipAddress: params.ipAddress,
    });
    return row;
  });

  broadcastMenuChange('item:availability', {
    itemId: updated.id,
    isAvailable: updated.isAvailable,
    availabilityStatus: updated.availabilityStatus,
  });
  wsHub.broadcast('settings:updated', { menuItemId: updated.id, isAvailable: updated.isAvailable });
  return updated;
}

export async function archiveMenuItem(params: {
  menuItemId: string;
  restore?: boolean;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const existing = await prisma.menuItem.findFirst({
    where: { id: params.menuItemId },
  });
  if (!existing) throw new NotFoundError('Menu item not found');

  const restore = Boolean(params.restore);
  const nextStatus: MenuAvailabilityStatus = restore ? 'AVAILABLE' : 'ARCHIVED';

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.menuItem.update({
      where: { id: existing.id },
      data: {
        availabilityStatus: nextStatus,
        isAvailable: restore,
        isActive: restore,
        archivedAt: restore ? null : new Date(),
        deletedAt: null, // Never delete historical FK targets
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: restore ? 'MENU_ITEM_RESTORED' : 'MENU_ITEM_ARCHIVED',
      entityType: 'MenuItem',
      entityId: row.id,
      beforeJson: {
        name: existing.name,
        availabilityStatus: existing.availabilityStatus,
        isActive: existing.isActive,
      },
      afterJson: {
        name: row.name,
        availabilityStatus: row.availabilityStatus,
        isActive: row.isActive,
      },
      ipAddress: params.ipAddress,
    });

    return row;
  });

  broadcastMenuChange(restore ? 'item:restored' : 'item:archived', { itemId: updated.id });
  return updated;
}

export async function reorderMenuItems(params: {
  itemIds: string[];
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  await prisma.$transaction(async (tx) => {
    for (let idx = 0; idx < params.itemIds.length; idx++) {
      await tx.menuItem.updateMany({
        where: { id: params.itemIds[idx], deletedAt: null },
        data: { sortOrder: idx + 1 },
      });
    }

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_ITEMS_REORDERED',
      entityType: 'MenuItem',
      entityId: params.itemIds[0],
      afterJson: { itemIds: params.itemIds },
      ipAddress: params.ipAddress,
    });
  });

  broadcastMenuChange('items:reordered');
  return { ok: true };
}

export async function createMenuAddon(params: {
  name: string;
  price: number;
  dietType: FoodTypeDto;
  isActive: boolean;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.menuAddon.create({
      data: {
        name: params.name.trim(),
        price: new Prisma.Decimal(params.price.toFixed(2)),
        dietType: params.dietType as DietaryType,
        isActive: params.isActive,
      },
    });
    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_ADDON_CREATED',
      entityType: 'MenuAddon',
      entityId: row.id,
      afterJson: { name: row.name, price: Number(row.price), dietType: row.dietType },
      ipAddress: params.ipAddress,
    });
    return row;
  });

  broadcastMenuChange('addon:created', { addonId: created.id });
  return created;
}

export async function updateMenuAddon(params: {
  addonId: string;
  name?: string;
  price?: number;
  dietType?: FoodTypeDto;
  isActive?: boolean;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const existing = await prisma.menuAddon.findUnique({ where: { id: params.addonId } });
  if (!existing) throw new NotFoundError('Menu add-on not found');

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.menuAddon.update({
      where: { id: existing.id },
      data: {
        ...(params.name !== undefined ? { name: params.name.trim() } : {}),
        ...(params.price !== undefined ? { price: new Prisma.Decimal(params.price.toFixed(2)) } : {}),
        ...(params.dietType !== undefined ? { dietType: params.dietType as DietaryType } : {}),
        ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      },
    });
    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'MENU_ADDON_UPDATED',
      entityType: 'MenuAddon',
      entityId: row.id,
      beforeJson: {
        name: existing.name,
        price: Number(existing.price),
        isActive: existing.isActive,
      },
      afterJson: {
        name: row.name,
        price: Number(row.price),
        isActive: row.isActive,
      },
      ipAddress: params.ipAddress,
    });
    return row;
  });

  broadcastMenuChange('addon:updated', { addonId: updated.id });
  return updated;
}
