import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import '../src/config/env.js';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { hashSecret } from '../src/utils/password.js';

const dbConfigured =
  Boolean(process.env.DATABASE_URL) &&
  !String(process.env.DATABASE_URL).includes('YOUR_POSTGRES_PASSWORD');

// Minimal valid 1x1 PNG binary
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function connectPublicWs(url: string): Promise<{
  ws: WebSocket;
  events: { event: string; payload: any }[];
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${url}/ws/public`);
    const events: { event: string; payload: any }[] = [];
    ws.on('open', () => resolve({ ws, events }));
    ws.on('message', (raw) => {
      try {
        events.push(JSON.parse(raw.toString()));
      } catch {
        // ignore
      }
    });
    ws.on('error', reject);
  });
}

function connectQrWs(url: string, participantToken: string): Promise<{
  ws: WebSocket;
  events: { event: string; payload: any }[];
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${url}/ws/qr?participantToken=${encodeURIComponent(participantToken)}`
    );
    const events: { event: string; payload: any }[] = [];
    let resolved = false;
    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as { event: string; payload: any };
      events.push(parsed);
      if (parsed.event === 'session:sync' && !resolved) {
        resolved = true;
        resolve({ ws, events });
      }
    });
    ws.on('error', (err) => {
      if (!resolved) reject(err);
    });
  });
}

async function waitForEvent(
  events: { event: string; payload: any }[],
  predicate: (e: { event: string; payload: any }) => boolean,
  timeoutMs = 3500
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = events.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(
    `Timed out waiting for WS event (seen: ${events.map((e) => e.event).join(', ')})`
  );
}

describe.skipIf(!dbConfigured)(
  'Centralized RMS Menu Management & Public/QR Synchronization',
  () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let baseWsUrl = '';
    let adminToken = '';
    let waiterToken = '';
    let editorOnlyToken = '';

    const cleanupItemIds: string[] = [];
    const cleanupCategoryIds: string[] = [];
    const cleanupAddonIds: string[] = [];
    const cleanupSessionIds: string[] = [];
    const cleanupTableIds: string[] = [];
    const cleanupPhones: string[] = [];
    const cleanupUploadedFiles: string[] = [];
    let tempRoleId = '';
    let tempUserId = '';
    let tempEmployeeId = '';
    let restoreCategoryOrderIds: string[] = [];

    beforeAll(async () => {
      app = await buildApp();
      await app.listen({ host: '127.0.0.1', port: 0 });
      const addr = app.server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind ephemeral server port');
      }
      baseWsUrl = `ws://127.0.0.1:${addr.port}`;

      const adminLogin = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'admin', password: 'Admin@Sfs2026' },
      });
      expect(adminLogin.statusCode).toBe(200);
      adminToken = adminLogin.json().token as string;

      const waiterLogin = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'waiter1', password: 'Waiter@Sfs2026' },
      });
      expect(waiterLogin.statusCode).toBe(200);
      waiterToken = waiterLogin.json().token as string;

      // Capture baseline category order so tests restore DB order cleanly
      const baseCats = await prisma.menuCategory.findMany({
        where: { deletedAt: null },
        orderBy: { sortOrder: 'asc' },
        select: { id: true },
      });
      restoreCategoryOrderIds = baseCats.map((c) => c.id);

      // Provision a temporary staff account holding ONLY `menu:edit` (no `menu:update_price`)
      const editPerm = await prisma.permission.findUnique({ where: { code: 'menu:edit' } });
      expect(editPerm).toBeTruthy();

      const tempRole = await prisma.role.create({
        data: {
          code: `TEMP_MENU_ED_${Date.now()}`,
          name: 'Temp Menu Content Editor',
          isSystem: false,
          rolePermissions: {
            create: [{ permissionId: editPerm!.id }],
          },
        },
      });
      tempRoleId = tempRole.id;

      const tempUser = `menu_ed_${Date.now()}`;
      const tempPass = 'TempMenuEd@2026';
      const usr = await prisma.user.create({
        data: {
          username: tempUser,
          passwordHash: await hashSecret(tempPass),
          isActive: true,
        },
      });
      tempUserId = usr.id;

      const emp = await prisma.employee.create({
        data: {
          userId: usr.id,
          roleId: tempRole.id,
          employeeCode: `TMP-${Date.now().toString().slice(-6)}`,
          fullName: 'Temp Menu Editor',
          isActive: true,
        },
      });
      tempEmployeeId = emp.id;

      const editorLogin = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: tempUser, password: tempPass },
      });
      expect(editorLogin.statusCode).toBe(200);
      editorOnlyToken = editorLogin.json().token as string;
    });

    afterAll(async () => {
      try {
        if (cleanupSessionIds.length > 0) {
          await prisma.auditLog.deleteMany({
            where: { entityType: 'TableSession', entityId: { in: cleanupSessionIds } },
          });
          await prisma.payment.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.invoice.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.kotTicket.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.order.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.sharedCartItem.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.tableSessionParticipant.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.tableSession.deleteMany({
            where: { id: { in: cleanupSessionIds } },
          });
        }
        if (cleanupTableIds.length > 0) {
          await prisma.diningTable.updateMany({
            where: { id: { in: cleanupTableIds } },
            data: { status: 'AVAILABLE', mergedIntoTableId: null },
          });
        }
        if (cleanupPhones.length > 0) {
          await prisma.guest.deleteMany({ where: { phone: { in: cleanupPhones } } });
        }
        if (cleanupItemIds.length > 0) {
          await prisma.auditLog.deleteMany({
            where: { entityType: 'MenuItem', entityId: { in: cleanupItemIds } },
          });
          await prisma.orderItem.deleteMany({
            where: { menuItemId: { in: cleanupItemIds } },
          });
          await prisma.sharedCartItem.deleteMany({
            where: { menuItemId: { in: cleanupItemIds } },
          });
          await prisma.menuItemAddon.deleteMany({
            where: { menuItemId: { in: cleanupItemIds } },
          });
          await prisma.menuVariant.deleteMany({
            where: { menuItemId: { in: cleanupItemIds } },
          });
          await prisma.menuItem.deleteMany({
            where: { id: { in: cleanupItemIds } },
          });
        }
        if (cleanupAddonIds.length > 0) {
          await prisma.menuItemAddon.deleteMany({
            where: { addonId: { in: cleanupAddonIds } },
          });
          await prisma.menuAddon.deleteMany({
            where: { id: { in: cleanupAddonIds } },
          });
        }
        if (cleanupCategoryIds.length > 0) {
          await prisma.auditLog.deleteMany({
            where: { entityType: 'MenuCategory', entityId: { in: cleanupCategoryIds } },
          });
          await prisma.menuCategory.deleteMany({
            where: { id: { in: cleanupCategoryIds } },
          });
        }
        for (let idx = 0; idx < restoreCategoryOrderIds.length; idx++) {
          await prisma.menuCategory
            .update({
              where: { id: restoreCategoryOrderIds[idx] },
              data: { sortOrder: idx, isActive: true },
            })
            .catch(() => undefined);
        }
        for (const fileName of cleanupUploadedFiles) {
          const filePath = path.resolve(process.cwd(), 'uploads/menu', fileName);
          await fs.unlink(filePath).catch(() => undefined);
          await prisma.auditLog
            .deleteMany({ where: { entityType: 'MenuImage', entityId: fileName } })
            .catch(() => undefined);
        }
        if (tempEmployeeId) {
          await prisma.auditLog.deleteMany({ where: { actorEmployeeId: tempEmployeeId } });
          await prisma.employee.delete({ where: { id: tempEmployeeId } }).catch(() => undefined);
        }
        if (tempUserId) {
          await prisma.userSession.deleteMany({ where: { userId: tempUserId } });
          await prisma.user.delete({ where: { id: tempUserId } }).catch(() => undefined);
        }
        if (tempRoleId) {
          await prisma.rolePermission.deleteMany({ where: { roleId: tempRoleId } });
          await prisma.role.delete({ where: { id: tempRoleId } }).catch(() => undefined);
        }
        await prisma.role.deleteMany({
          where: { code: { startsWith: 'TEMP_MENU_ED_' }, employees: { none: {} } },
        });
      } finally {
        await app.close();
      }
    });

    it('enforces RBAC permissions cleanly across admin, limited editor, waiter, and anonymous callers', async () => {
      const cat = await prisma.menuCategory.findFirst({ where: { deletedAt: null } });
      expect(cat).toBeTruthy();

      // Unauthenticated cannot access admin endpoints
      const unauthRes = await app.inject({
        method: 'POST',
        url: '/api/menu/items',
        payload: {
          categoryId: cat!.id,
          name: 'Unauth Dish',
          price: 250,
          foodType: 'VEG',
        },
      });
      expect(unauthRes.statusCode).toBe(401);

      // Waiter lacks menu write permissions
      const waiterRes = await app.inject({
        method: 'POST',
        url: '/api/menu/categories',
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: { name: 'Waiter Category' },
      });
      expect(waiterRes.statusCode).toBe(403);

      // Admin creates an item & addon so we can test granular `menu:edit` vs `menu:update_price`
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/menu/items',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          categoryId: cat!.id,
          name: `RBAC Test Dish ${Date.now()}`,
          description: 'Initial chef recipe',
          price: 450,
          foodType: 'VEG',
        },
      });
      expect(createRes.statusCode).toBe(201);
      const itemId = createRes.json().item.id as string;
      cleanupItemIds.push(itemId);

      // Limited editor (only `menu:edit`) can update description
      const editDescRes = await app.inject({
        method: 'PATCH',
        url: `/api/menu/items/${itemId}`,
        headers: { authorization: `Bearer ${editorOnlyToken}` },
        payload: { description: 'Edited safely without price permission' },
      });
      expect(editDescRes.statusCode).toBe(200);
      expect(editDescRes.json().item.description).toBe('Edited safely without price permission');

      // Same limited editor MUST receive 403 when attempting to change price
      const forbiddenPriceRes = await app.inject({
        method: 'PATCH',
        url: `/api/menu/items/${itemId}`,
        headers: { authorization: `Bearer ${editorOnlyToken}` },
        payload: { price: 999 },
      });
      expect(forbiddenPriceRes.statusCode).toBe(403);
    });

    it('synchronizes category CRUD/reorder, item CRUD/price/desc/variants/addons, image upload, availability, archive, ETag & WebSockets across Public + QR menus', async () => {
      const publicSocket = await connectPublicWs(baseWsUrl);

      // Create two categories to verify creation & dynamic reordering
      const catARes = await app.inject({
        method: 'POST',
        url: '/api/menu/categories',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          name: `Coastal Sync Cat A ${Date.now()}`,
          description: 'Freshly created coastal specials',
          displayOrder: 500,
          isActive: true,
        },
      });
      expect(catARes.statusCode).toBe(201);
      const catA = catARes.json().category as { id: string; slug: string; name: string };
      cleanupCategoryIds.push(catA.id);

      const catBRes = await app.inject({
        method: 'POST',
        url: '/api/menu/categories',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          name: `Coastal Sync Cat B ${Date.now()}`,
          displayOrder: 501,
          isActive: true,
        },
      });
      expect(catBRes.statusCode).toBe(201);
      const catB = catBRes.json().category as { id: string; slug: string; name: string };
      cleanupCategoryIds.push(catB.id);

      // Create custom add-on
      const addonRes = await app.inject({
        method: 'POST',
        url: '/api/menu/addons',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          name: `Truffle Malwani Butter ${Date.now()}`,
          price: 95,
          dietType: 'VEG',
        },
      });
      expect(addonRes.statusCode).toBe(201);
      const addon = addonRes.json().addon as { id: string; name: string; price: number };
      cleanupAddonIds.push(addon.id);

      // Spoofed/invalid magic bytes MUST be rejected on image upload
      const invalidImgRes = await app.inject({
        method: 'POST',
        url: '/api/menu/images',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          fileName: 'fake.png',
          mimeType: 'image/png',
          dataBase64: Buffer.from('not-a-valid-png-binary').toString('base64'),
        },
      });
      expect(invalidImgRes.statusCode).toBe(400);

      // Upload valid PNG menu image
      const imgUploadRes = await app.inject({
        method: 'POST',
        url: '/api/menu/images',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          fileName: 'coastal-dish.png',
          mimeType: 'image/png',
          dataBase64: `data:image/png;base64,${TINY_PNG_BASE64}`,
        },
      });
      expect(imgUploadRes.statusCode).toBe(201);
      const uploadedImageUrl = imgUploadRes.json().imageUrl as string;
      const uploadedFileName = imgUploadRes.json().fileName as string;
      cleanupUploadedFiles.push(uploadedFileName);

      // Public media endpoint serves image cross-origin with image/png mime
      const mediaGet = await app.inject({ method: 'GET', url: uploadedImageUrl });
      expect(mediaGet.statusCode).toBe(200);
      expect(mediaGet.headers['content-type']).toBe('image/png');
      expect(mediaGet.headers['cross-origin-resource-policy']).toBe('cross-origin');

      // Acceptance Test #1: Create new menu item in RMS with variants + addon + image
      const dishName = `Live Pomfret Curry ${Date.now()}`;
      const createItemRes = await app.inject({
        method: 'POST',
        url: '/api/menu/items',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          categoryId: catA.id,
          name: dishName,
          description: 'Kokum infused coastal curry',
          price: 540,
          imageUrl: uploadedImageUrl,
          foodType: 'NON_VEG',
          displayOnPublicMenu: true,
          displayOnQrMenu: true,
          variants: [
            { name: 'Half', price: 540, isDefault: true, sortOrder: 0 },
            { name: 'Full', price: 890, isDefault: false, sortOrder: 1 },
          ],
          addonIds: [addon.id],
        },
      });
      expect(createItemRes.statusCode).toBe(201);
      const createdItem = createItemRes.json().item;
      cleanupItemIds.push(createdItem.id);

      // Also create a second item in catB so both categories are non-empty on public menu
      const itemBRes = await app.inject({
        method: 'POST',
        url: '/api/menu/items',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          categoryId: catB.id,
          name: `CatB Sampler ${Date.now()}`,
          price: 220,
          foodType: 'VEG',
        },
      });
      expect(itemBRes.statusCode).toBe(201);
      cleanupItemIds.push(itemBRes.json().item.id);

      // Public WS broadcast received
      await waitForEvent(publicSocket.events, (e) => e.event === 'menu:updated');

      // Verify item appears in GET /api/public/menu, GET /api/public/menu?channel=qr, and /items/:id
      const pubRes1 = await app.inject({ method: 'GET', url: '/api/public/menu?channel=public' });
      expect(pubRes1.statusCode).toBe(200);
      const pubEtag1 = pubRes1.headers.etag as string;
      expect(pubEtag1).toBeTruthy();

      const pubCatA = (pubRes1.json().categories as any[]).find((c) => c.id === catA.id);
      expect(pubCatA).toBeTruthy();
      const pubDish1 = (pubCatA.items as any[]).find((i) => i.id === createdItem.id);
      expect(pubDish1).toMatchObject({
        name: dishName,
        description: 'Kokum infused coastal curry',
        price: 540,
        imageUrl: uploadedImageUrl,
        availabilityStatus: 'AVAILABLE',
        isAvailable: true,
      });
      expect(pubDish1.variants.length).toBe(2);
      expect(pubDish1.addons[0].id).toBe(addon.id);

      // Single public item endpoint works cleanly
      const singlePub = await app.inject({
        method: 'GET',
        url: `/api/public/menu/items/${createdItem.id}`,
      });
      expect(singlePub.statusCode).toBe(200);
      expect(singlePub.json().item.name).toBe(dishName);

      // Conditional ETag returns 304 when unchanged
      const notModRes = await app.inject({
        method: 'GET',
        url: '/api/public/menu?channel=public',
        headers: { 'if-none-match': pubEtag1 },
      });
      expect(notModRes.statusCode).toBe(304);

      // Acceptance Tests #2 & #3: Update price & description -> audit log + updated public/QR + ETag changes
      const updateRes = await app.inject({
        method: 'PATCH',
        url: `/api/menu/items/${createdItem.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          price: 620,
          description: 'Updated coconut & roasted tirphal gravy',
          variants: [
            { id: pubDish1.variants[0].id, name: 'Half', price: 620, isDefault: true, sortOrder: 0 },
            { id: pubDish1.variants[1].id, name: 'Full', price: 990, isDefault: false, sortOrder: 1 },
          ],
        },
      });
      expect(updateRes.statusCode).toBe(200);

      const pubRes2 = await app.inject({
        method: 'GET',
        url: '/api/public/menu?channel=public',
        headers: { 'if-none-match': pubEtag1 },
      });
      expect(pubRes2.statusCode).toBe(200);
      const updatedPubDish = (pubRes2.json().categories as any[])
        .find((c) => c.id === catA.id)
        .items.find((i: any) => i.id === createdItem.id);
      expect(updatedPubDish.price).toBe(620);
      expect(updatedPubDish.description).toBe('Updated coconut & roasted tirphal gravy');
      expect(updatedPubDish.variants.find((v: any) => v.name === 'Full').price).toBe(990);

      const auditEntry = await prisma.auditLog.findFirst({
        where: {
          entityType: 'MenuItem',
          entityId: createdItem.id,
          action: 'MENU_ITEM_PRICE_UPDATED',
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(auditEntry).toBeTruthy();
      expect((auditEntry!.beforeJson as any).price).toBe(540);
      expect((auditEntry!.afterJson as any).price).toBe(620);

      // Acceptance Test #6: Reorder categories -> Cat B before Cat A
      const allCats = await prisma.menuCategory.findMany({
        where: { deletedAt: null },
        orderBy: { sortOrder: 'asc' },
        select: { id: true },
      });
      const reorderedIds = [
        catB.id,
        catA.id,
        ...allCats.map((c) => c.id).filter((id) => id !== catA.id && id !== catB.id),
      ];
      const reorderRes = await app.inject({
        method: 'POST',
        url: '/api/menu/categories/reorder',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { categoryIds: reorderedIds },
      });
      expect(reorderRes.statusCode).toBe(200);

      const pubCatsRes = await app.inject({
        method: 'GET',
        url: '/api/public/menu/categories?channel=public',
      });
      expect(pubCatsRes.statusCode).toBe(200);
      const returnedCatIds = (pubCatsRes.json().categories as any[]).map((c) => c.id);
      expect(returnedCatIds.indexOf(catB.id)).toBeLessThan(returnedCatIds.indexOf(catA.id));

      // Acceptance Test #8: QR ordering lobby uses updated live prices, rejects unavailable/archived/hidden items
      const tablesRes = await app.inject({
        method: 'GET',
        url: '/api/v1/tables',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const t4 = (tablesRes.json().floors as any[])
        .flatMap((f) => f.tables)
        .find((t) => t.tableNumber === 'T4')!;
      cleanupTableIds.push(t4.id);

      const creatorPhone = '9820088111';
      cleanupPhones.push(creatorPhone);
      const sessRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/sessions',
        payload: {
          tableNumber: 'T4',
          guestCount: 2,
          customer: { name: 'Menu Sync Diner', email: 'menusync@example.com', phone: creatorPhone },
        },
      });
      expect(sessRes.statusCode).toBe(201);
      const sessionBody = sessRes.json();
      cleanupSessionIds.push(sessionBody.state.session.id);
      const partToken = sessionBody.participantToken as string;
      const qrSocket = await connectQrWs(baseWsUrl, partToken);

      // Update variant price AGAIN while QR session is open -> QR WS receives `menu:updated`!
      await app.inject({
        method: 'PATCH',
        url: `/api/menu/items/${createdItem.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          price: 650,
          variants: [
            { id: pubDish1.variants[0].id, name: 'Half', price: 650, isDefault: true, sortOrder: 0 },
            { id: pubDish1.variants[1].id, name: 'Full', price: 1050, isDefault: false, sortOrder: 1 },
          ],
        },
      });
      await waitForEvent(qrSocket.events, (e) => e.event === 'menu:updated');

      // Add item Full variant + Add-on to QR cart -> computes 1050 + 95 = 1145 from DB
      const addCartRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/session/cart/items',
        headers: { 'x-participant-token': partToken },
        payload: {
          menuItemId: createdItem.id,
          variantId: pubDish1.variants[1].id,
          addonIds: [addon.id],
          quantity: 1,
        },
      });
      expect(addCartRes.statusCode).toBe(200);
      expect(addCartRes.json().state.cart.items[0].unitPrice).toBe(1145);

      // Acceptance Test #4: Toggle item UNAVAILABLE -> QR menu marks unavailable, submit blocked, re-enabling works
      const unavailRes = await app.inject({
        method: 'PATCH',
        url: `/api/menu/items/${createdItem.id}/availability`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { availabilityStatus: 'UNAVAILABLE' },
      });
      expect(unavailRes.statusCode).toBe(200);

      const qrMenuUnavail = await app.inject({
        method: 'GET',
        url: '/api/public/menu?channel=qr',
      });
      const qrItemUnavail = (qrMenuUnavail.json().categories as any[])
        .find((c) => c.id === catA.id)
        .items.find((i: any) => i.id === createdItem.id);
      expect(qrItemUnavail.availabilityStatus).toBe('UNAVAILABLE');
      expect(qrItemUnavail.isAvailable).toBe(false);

      // Adding another unavailable item to QR cart MUST be blocked (409 Conflict)
      const addUnavailableRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/session/cart/items',
        headers: { 'x-participant-token': partToken },
        payload: { menuItemId: createdItem.id, quantity: 1 },
      });
      expect(addUnavailableRes.statusCode).toBe(409);

      // Submitting shared cart while containing unavailable item MUST be blocked (409 Conflict)
      const submitUnavailableRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/session/submit',
        headers: { 'x-participant-token': partToken },
        payload: {},
      });
      expect(submitUnavailableRes.statusCode).toBe(409);

      // Re-enable availability -> submit succeeds using updated price
      await app.inject({
        method: 'PATCH',
        url: `/api/menu/items/${createdItem.id}/availability`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { availabilityStatus: 'AVAILABLE' },
      });

      const submitValidRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/session/submit',
        headers: { 'x-participant-token': partToken },
        payload: {},
      });
      expect(submitValidRes.statusCode).toBe(201);
      expect(submitValidRes.json().order.subtotal).toBe(1145);

      // Acceptance Test #9: Channel visibility (`displayOnPublicMenu` vs `displayOnQrMenu`)
      const visItemRes = await app.inject({
        method: 'POST',
        url: '/api/menu/items',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          categoryId: catA.id,
          name: `Public Only Tasting ${Date.now()}`,
          price: 750,
          foodType: 'VEGAN',
          displayOnPublicMenu: true,
          displayOnQrMenu: false,
        },
      });
      expect(visItemRes.statusCode).toBe(201);
      const visItemId = visItemRes.json().item.id as string;
      cleanupItemIds.push(visItemId);

      const checkPubChannel = await app.inject({
        method: 'GET',
        url: '/api/public/menu?channel=public',
      });
      const checkQrChannel = await app.inject({
        method: 'GET',
        url: '/api/public/menu?channel=qr',
      });
      const pubIds = (checkPubChannel.json().categories as any[]).flatMap((c) =>
        c.items.map((i: any) => i.id)
      );
      const qrIds = (checkQrChannel.json().categories as any[]).flatMap((c) =>
        c.items.map((i: any) => i.id)
      );
      expect(pubIds).toContain(visItemId);
      expect(qrIds).not.toContain(visItemId);

      // QR cart MUST reject item hidden from QR menu (`displayOnQrMenu: false`) (409 Conflict)
      const qrHiddenCartRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/session/cart/items',
        headers: { 'x-participant-token': partToken },
        payload: { menuItemId: visItemId, quantity: 1 },
      });
      expect(qrHiddenCartRes.statusCode).toBe(409);

      // Acceptance Test #5: Archive & Restore -> archived item hidden from BOTH Public & QR
      const archiveRes = await app.inject({
        method: 'POST',
        url: `/api/menu/items/${createdItem.id}/archive`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(archiveRes.statusCode).toBe(200);
      expect(archiveRes.json().item.availabilityStatus).toBe('ARCHIVED');

      const afterArchivePub = await app.inject({
        method: 'GET',
        url: '/api/public/menu?channel=public',
      });
      const afterArchiveQr = await app.inject({
        method: 'GET',
        url: '/api/public/menu?channel=qr',
      });
      expect(
        (afterArchivePub.json().categories as any[]).flatMap((c) => c.items.map((i: any) => i.id))
      ).not.toContain(createdItem.id);
      expect(
        (afterArchiveQr.json().categories as any[]).flatMap((c) => c.items.map((i: any) => i.id))
      ).not.toContain(createdItem.id);

      // Restore brings it back
      const restoreRes = await app.inject({
        method: 'POST',
        url: `/api/menu/items/${createdItem.id}/restore`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(restoreRes.statusCode).toBe(200);
      expect(restoreRes.json().item.availabilityStatus).toBe('AVAILABLE');

      publicSocket.ws.close();
      qrSocket.ws.close();
    });
  }
);
