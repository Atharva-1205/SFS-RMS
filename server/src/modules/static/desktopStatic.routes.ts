import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_DIST_DIR = process.env.SFS_FRONTEND_DIST_DIR
  ? path.resolve(process.env.SFS_FRONTEND_DIST_DIR)
  : path.resolve(__dirname, '../../../../desktop/dist');

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(targetPath);
    return stat.isFile();
  } catch {
    return false;
  }
}

async function sendStaticFile(reply: FastifyReply, filePath: string, isImmutableAsset: boolean) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
  const content = await fs.readFile(filePath);
  reply.header('Content-Type', mime);
  reply.header(
    'Cache-Control',
    isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache, must-revalidate'
  );
  return reply.send(content);
}

/**
 * Serves the built RMS frontend bundle (`HMS/desktop/dist`) directly from Fastify
 * so both host PC browsers and LAN terminals work from `http://<host>:4000/` with a single process.
 */
export async function registerDesktopStaticRoutes(app: FastifyInstance) {
  if (env.NODE_ENV === 'test') return;
  const indexHtmlPath = path.join(DESKTOP_DIST_DIR, 'index.html');
  if (!(await fileExists(indexHtmlPath))) {
    return;
  }

  app.get('/', { config: { rateLimit: false } }, async (_req, reply) => {
    return sendStaticFile(reply, indexHtmlPath, false);
  });

  app.get(
    '/*',
    { config: { rateLimit: false } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const rawUrl = (request.url || '/').split('?')[0];
      if (
        rawUrl.startsWith('/api/') ||
        rawUrl.startsWith('/uploads/') ||
        rawUrl.startsWith('/ws')
      ) {
        return reply.status(404).send({
          error: { code: 'NOT_FOUND', message: 'Endpoint not found' },
        });
      }

      const relPath = decodeURIComponent(rawUrl).replace(/^\/+/, '');
      const candidate = path.resolve(DESKTOP_DIST_DIR, relPath);
      if (
        relPath &&
        candidate.startsWith(DESKTOP_DIST_DIR + path.sep) &&
        (await fileExists(candidate))
      ) {
        return sendStaticFile(reply, candidate, relPath.startsWith('assets/'));
      }

      // Fallback for SPA navigation
      return sendStaticFile(reply, indexHtmlPath, false);
    }
  );
}

