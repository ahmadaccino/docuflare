import { Hono } from 'hono';
import { authRoutes } from './routes/auth';
import { templateRoutes } from './routes/templates';
import { submissionRoutes } from './routes/submissions';
import { signRoutes } from './routes/sign';
import { pageRoutes } from './routes/pages';
import { notFoundPage } from './views/layout';
import type { AppBindings } from './http';

const app = new Hono<AppBindings>();

app.route('/api/auth', authRoutes);
app.route('/api/templates', templateRoutes);
app.route('/api/submissions', submissionRoutes);
app.route('/api/sign', signRoutes);
app.route('/', pageRoutes);

// Vite-built JS/CSS chunks (served from the assets binding).
app.get('/assets/*', (c) => c.env.ASSETS.fetch(c.req.raw));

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
