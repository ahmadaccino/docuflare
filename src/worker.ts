import { Hono } from 'hono';
import { authRoutes } from './routes/auth';
import { templateRoutes } from './routes/templates';
import { submissionRoutes } from './routes/submissions';
import { signRoutes } from './routes/sign';
import type { AppBindings } from './http';

const app = new Hono<AppBindings>();

app.route('/api/auth', authRoutes);
app.route('/api/templates', templateRoutes);
app.route('/api/submissions', submissionRoutes);
app.route('/api/sign', signRoutes);

app.notFound((c) => c.json({ error: 'not_found', message: 'Not found' }, 404));

app.onError((error, c) => {
  console.error('Unhandled request error', error instanceof Error ? error.stack ?? error.message : String(error));
  return c.json({ error: 'internal_error', message: 'Unexpected server error' }, 500);
});

export default app;
