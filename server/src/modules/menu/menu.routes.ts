import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  CreateMenuAddonSchema,
  CreateMenuCategorySchema,
  CreateMenuItemSchema,
  ReorderMenuCategoriesSchema,
  ReorderMenuItemsSchema,
  SetMenuItemAvailabilitySchema,
  UpdateMenuAddonSchema,
  UpdateMenuCategorySchema,
  UpdateMenuItemSchema,
  UploadMenuImageSchema,
} from '@sfs-rms/shared';
import { authenticate, requireAnyPermission } from '../../middleware/auth.js';
import { BadRequestError, ForbiddenError } from '../../utils/AppError.js';
import {
  archiveMenuItem,
  createMenuAddon,
  createMenuCategory,
  createMenuItem,
  getMenuCatalog,
  getPublicMenu,
  getPublicMenuCategories,
  getPublicMenuItemById,
  readMenuMediaFile,
  reorderMenuCategories,
  reorderMenuItems,
  toggleMenuItemAvailability,
  updateMenuAddon,
  updateMenuCategory,
  updateMenuItem,
  uploadMenuImage,
} from './menu.service.js';

function isPermissionDenied(err: unknown): boolean {
  return (
    err instanceof BadRequestError &&
    err.message.startsWith('Missing permission (')
  );
}

export async function menuRoutes(app: FastifyInstance) {
  // =========================================================================
  // PUBLIC READ-ONLY MENU & MEDIA ENDPOINTS (Website + Digital Menu + QR)
  // =========================================================================

  const handlePublicMenu = async (request: FastifyRequest, reply: FastifyReply) => {
    const q = request.query as {
      channel?: string;
      includeUnavailable?: string;
      categoryId?: string;
      search?: string;
      foodType?: string;
    };
    const channel = q.channel === 'qr' ? 'qr' : 'public';
    const data = await getPublicMenu({
      channel,
      includeUnavailable: q.includeUnavailable !== 'false',
      categoryId: q.categoryId,
      search: q.search,
      foodType: q.foodType,
    });

    const etag = `"${channel}-${data.menuVersion}"`;
    reply.header('Cache-Control', 'no-cache, must-revalidate');
    reply.header('ETag', etag);
    if (request.headers['if-none-match'] === etag) {
      return reply.status(304).send();
    }
    return reply.send(data);
  };

  app.get('/api/public/menu', { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } }, handlePublicMenu);
  app.get('/api/v1/public/menu', { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } }, handlePublicMenu);

  const handlePublicCategories = async (request: FastifyRequest, reply: FastifyReply) => {
    const q = request.query as { channel?: string };
    const channel = q.channel === 'qr' ? 'qr' : 'public';
    const data = await getPublicMenuCategories(channel);
    reply.header('Cache-Control', 'no-cache, must-revalidate');
    return reply.send(data);
  };

  app.get('/api/public/menu/categories', { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } }, handlePublicCategories);
  app.get('/api/v1/public/menu/categories', { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } }, handlePublicCategories);

  const handlePublicItem = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const q = request.query as { channel?: string };
    const channel = q.channel === 'qr' ? 'qr' : 'public';
    const data = await getPublicMenuItemById(id, channel);
    reply.header('Cache-Control', 'no-cache, must-revalidate');
    return reply.send(data);
  };

  app.get('/api/public/menu/items/:id', { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } }, handlePublicItem);
  app.get('/api/v1/public/menu/items/:id', { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } }, handlePublicItem);

  const handleMediaRead = async (request: FastifyRequest, reply: FastifyReply) => {
    const { fileName } = request.params as { fileName: string };
    const { data, mime } = await readMenuMediaFile(fileName);
    reply.header('Content-Type', mime);
    reply.header('Cache-Control', 'public, max-age=86400');
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
    return reply.send(data);
  };

  app.get('/api/public/media/menu/:fileName', handleMediaRead);
  app.get('/uploads/menu/:fileName', handleMediaRead);

  // =========================================================================
  // AUTHENTICATED RMS MENU ADMINISTRATION ENDPOINTS
  // =========================================================================

  const handleAdminCatalog = async (request: FastifyRequest, reply: FastifyReply) => {
    const q = request.query as {
      onlyAvailable?: string;
      includeArchived?: string;
      includeInactiveCategories?: string;
      search?: string;
      categoryId?: string;
      availabilityStatus?: 'AVAILABLE' | 'UNAVAILABLE' | 'ARCHIVED';
    };
    const data = await getMenuCatalog({
      onlyAvailable: q.onlyAvailable === 'true',
      includeArchived: q.includeArchived === 'true',
      includeInactiveCategories: q.includeInactiveCategories === 'true',
      search: q.search,
      categoryId: q.categoryId,
      availabilityStatus: q.availabilityStatus,
    });
    return reply.send(data);
  };

  app.get(
    '/api/v1/menu/catalog',
    { preHandler: [authenticate, requireAnyPermission('menu:view', 'menu:manage', 'pos:access', 'orders:view', 'kitchen:view')] },
    handleAdminCatalog
  );
  app.get(
    '/api/menu/catalog',
    { preHandler: [authenticate, requireAnyPermission('menu:view', 'menu:manage', 'pos:access', 'orders:view', 'kitchen:view')] },
    handleAdminCatalog
  );

  // Image Upload
  const handleImageUpload = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = UploadMenuImageSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new BadRequestError('Invalid menu image payload', parsed.error.flatten());
    }
    const result = await uploadMenuImage({
      ...parsed.data,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.status(201).send(result);
  };

  for (const path of ['/api/v1/menu/images', '/api/menu/images']) {
    app.post(
      path,
      {
        bodyLimit: 8 * 1024 * 1024,
        preHandler: [
          authenticate,
          requireAnyPermission('menu:create', 'menu:edit', 'menu:manage_categories', 'menu:manage'),
        ],
      },
      handleImageUpload
    );
  }

  // Categories CRUD & Reorder
  const handleCreateCategory = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = CreateMenuCategorySchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestError('Invalid category payload', parsed.error.flatten());
    const category = await createMenuCategory({
      ...parsed.data,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.status(201).send({ category });
  };

  const handleUpdateCategory = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = UpdateMenuCategorySchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestError('Invalid category update payload', parsed.error.flatten());
    const category = await updateMenuCategory({
      categoryId: id,
      ...parsed.data,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.send({ category });
  };

  const handleReorderCategories = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = ReorderMenuCategoriesSchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestError('Invalid category order payload', parsed.error.flatten());
    const out = await reorderMenuCategories({
      categoryIds: parsed.data.categoryIds,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.send(out);
  };

  for (const prefix of ['/api/v1/menu', '/api/menu']) {
    app.post(
      `${prefix}/categories`,
      { preHandler: [authenticate, requireAnyPermission('menu:manage_categories', 'menu:manage')] },
      handleCreateCategory
    );
    app.patch(
      `${prefix}/categories/:id`,
      { preHandler: [authenticate, requireAnyPermission('menu:manage_categories', 'menu:manage')] },
      handleUpdateCategory
    );
    app.post(
      `${prefix}/categories/reorder`,
      { preHandler: [authenticate, requireAnyPermission('menu:manage_categories', 'menu:manage')] },
      handleReorderCategories
    );
  }

  // Menu Items CRUD, Availability, Archive & Reorder
  const handleCreateItem = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = CreateMenuItemSchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestError('Invalid menu item payload', parsed.error.flatten());
    const item = await createMenuItem({
      ...parsed.data,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.status(201).send({ item });
  };

  const handleUpdateItem = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = UpdateMenuItemSchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestError('Invalid menu item update', parsed.error.flatten());
    const perms = request.auth!.permissions;
    try {
      const item = await updateMenuItem({
        menuItemId: id,
        ...parsed.data,
        canEditDetails: perms.has('menu:edit') || perms.has('menu:manage'),
        canUpdatePrice: perms.has('menu:update_price') || perms.has('menu:manage'),
        canArchive: perms.has('menu:archive') || perms.has('menu:manage'),
        canToggleAvailability: perms.has('menu:toggle_availability') || perms.has('menu:manage'),
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ item });
    } catch (err) {
      if (isPermissionDenied(err)) {
        throw new ForbiddenError((err as Error).message);
      }
      throw err;
    }
  };

  const handleToggleAvailability = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = SetMenuItemAvailabilitySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      throw new BadRequestError('Invalid availability payload', parsed.error.flatten());
    }
    const item = await toggleMenuItemAvailability({
      menuItemId: id,
      isAvailable: parsed.data.isAvailable,
      availabilityStatus: parsed.data.availabilityStatus,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.send({ item });
  };

  const handleArchiveItem = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const item = await archiveMenuItem({
      menuItemId: id,
      restore: false,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.send({ item });
  };

  const handleRestoreItem = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const item = await archiveMenuItem({
      menuItemId: id,
      restore: true,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.send({ item });
  };

  const handleReorderItems = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = ReorderMenuItemsSchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestError('Invalid item order payload', parsed.error.flatten());
    const out = await reorderMenuItems({
      itemIds: parsed.data.itemIds,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.send(out);
  };

  for (const prefix of ['/api/v1/menu', '/api/menu']) {
    app.post(
      `${prefix}/items`,
      { preHandler: [authenticate, requireAnyPermission('menu:create', 'menu:manage')] },
      handleCreateItem
    );
    app.patch(
      `${prefix}/items/:id`,
      {
        preHandler: [
          authenticate,
          requireAnyPermission('menu:edit', 'menu:update_price', 'menu:manage'),
        ],
      },
      handleUpdateItem
    );
    app.patch(
      `${prefix}/items/:id/availability`,
      {
        preHandler: [
          authenticate,
          requireAnyPermission('menu:toggle_availability', 'menu:manage'),
        ],
      },
      handleToggleAvailability
    );
    app.post(
      `${prefix}/items/:id/archive`,
      { preHandler: [authenticate, requireAnyPermission('menu:archive', 'menu:manage')] },
      handleArchiveItem
    );
    app.post(
      `${prefix}/items/:id/restore`,
      { preHandler: [authenticate, requireAnyPermission('menu:archive', 'menu:manage')] },
      handleRestoreItem
    );
    app.post(
      `${prefix}/items/reorder`,
      { preHandler: [authenticate, requireAnyPermission('menu:edit', 'menu:manage')] },
      handleReorderItems
    );
  }

  // Add-ons Management
  const handleCreateAddon = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = CreateMenuAddonSchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestError('Invalid add-on payload', parsed.error.flatten());
    const addon = await createMenuAddon({
      ...parsed.data,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.status(201).send({ addon });
  };

  const handleUpdateAddon = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = UpdateMenuAddonSchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestError('Invalid add-on update', parsed.error.flatten());
    const addon = await updateMenuAddon({
      addonId: id,
      ...parsed.data,
      actorEmployeeId: request.auth!.employeeId,
      terminalId: request.auth!.terminalId,
      ipAddress: request.ip,
    });
    return reply.send({ addon });
  };

  for (const prefix of ['/api/v1/menu', '/api/menu']) {
    app.post(
      `${prefix}/addons`,
      { preHandler: [authenticate, requireAnyPermission('menu:edit', 'menu:manage')] },
      handleCreateAddon
    );
    app.patch(
      `${prefix}/addons/:id`,
      { preHandler: [authenticate, requireAnyPermission('menu:edit', 'menu:manage')] },
      handleUpdateAddon
    );
  }
}
