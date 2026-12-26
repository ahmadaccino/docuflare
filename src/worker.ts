import { Hono } from 'hono';
import { authRoutes } from './routes/auth';
import { templateRoutes } from './routes/templates';
import { submissionRoutes, submitterRoutes } from './routes/submissions';
import { signRoutes } from './routes/sign';
import { mcpRoutes } from './routes/mcp';
import { oauthRoutes } from './routes/oauth';
import { packetRoutes } from './routes/packets';
import { pageRoutes } from './routes/pages';
import { notFoundPage } from './views/layout';
import { securityMiddleware, serveStaticAsset } from './security';
import type { AppBindings } from './http';

const app = new Hono<AppBindings>();

// Security headers, CSRF token issuance/validation and hidden CSRF inputs on every server-rendered form.
app.use('*', securityMiddleware);

app.route('/api/auth', authRoutes);
app.route('/api/templates', templateRoutes);
app.route('/api/submissions', submissionRoutes);
app.route('/api/submitters', submitterRoutes);
app.route('/api/sign', signRoutes);
app.route('/mcp', mcpRoutes);
// MCP OAuth 2.1 authorization server (well-known metadata, DCR, authorize, token, revoke).
app.route('/', oauthRoutes);
app.route('/', packetRoutes);
app.route('/', pageRoutes);

// Vite-built JS/CSS chunks (served from the assets binding).
app.get('/assets/*', (c) => c.env.ASSETS.fetch(c.req.raw));

// Vendored fonts / static assets with explicit content types and long cache.
app.get('/fonts/:file', (c) =>
  serveStaticAsset(
    c,
    `/fonts/${c.req.param('file')}`,
    c.req.param('file').endsWith('.otf')
      ? 'font/otf'
      : c.req.param('file').endsWith('.txt')
        ? 'text/plain; charset=utf-8'
        : null,
    'public, max-age=31536000, immutable',
  ),
);
app.get('/robots.txt', (c) => serveStaticAsset(c, '/robots.txt', 'text/plain; charset=utf-8', 'public, max-age=3600'));
app.get('/logo.svg', (c) => serveStaticAsset(c, '/logo.svg', 'image/svg+xml', 'public, max-age=86400'));

app.notFound(async (c) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith('/api/')) {
    return c.json({ error: 'not_found', message: 'Not found' }, 404);
  }
  if (c.req.method === 'GET' || c.req.method === 'HEAD') {
    try {
      const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
      if (assetResponse.status !== 404) return assetResponse;
    } catch (error) {
      console.error('Asset lookup failed', error instanceof Error ? error.message : 'unknown error');
    }
    return c.html(notFoundPage(), 404);
  }
  return c.text('Not found', 404);
});

app.onError((error, c) => {
  console.error('Unhandled request error', error instanceof Error ? error.stack ?? error.message : String(error));
  return c.json({ error: 'internal_error', message: 'Unexpected server error' }, 500);
});

export default app;
