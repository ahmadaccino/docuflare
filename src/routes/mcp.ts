import { Hono } from 'hono';
import type { AuthUser } from '@shared/types';
import { verifyApiToken } from '../api-tokens';
import { MAX_UPLOAD_BYTES } from '../documents';
import { clientMeta, waitUntilOf, type AppBindings, type AppContext } from '../http';
import { callTool, isKnownTool, listTools, type ToolContext } from '../mcp/tools';

/** Newest first: the first entry is offered when a client requests an unsupported version. */
export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
const SERVER_INFO = { name: 'docuflare', version: '1.0.0' };
const MAX_BATCH = 20;
/** A base64 PDF at the upload limit, plus room for the surrounding JSON. */
const MAX_BODY_BYTES = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 1024 * 1024;

const RPC = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603 };

type RpcId = string | number | null;
type RpcResponse = { jsonrpc: '2.0'; id: RpcId } & (
  | { result: unknown }
  | { error: { code: number; message: string } }
);

function rpcError(id: RpcId, code: number, message: string): RpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const mcpRoutes = new Hono<AppBindings>();

mcpRoutes.use('*', async (c, next) => {
  await next();
  c.res.headers.set('Access-Control-Allow-Origin', '*');
  c.res.headers.set('Access-Control-Expose-Headers', 'Mcp-Session-Id, WWW-Authenticate');
});

mcpRoutes.options('/', (c) =>
  c.body(null, 204, {
    'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Auth-Token, Mcp-Session-Id, MCP-Protocol-Version',
    'Access-Control-Max-Age': '86400',
  }),
);

// Stateless server: there is no session to end, so DELETE always succeeds.
mcpRoutes.delete('/', (c) => c.body(null, 204));

mcpRoutes.post('/', async (c) => {
  const user = await authenticate(c);
  if (!user) {
    return c.json(
      rpcError(null, RPC.invalidRequest, 'Unauthorized: send an API token as "Authorization: Bearer <token>" or "X-Auth-Token"'),
      401,
      { 'WWW-Authenticate': 'Bearer realm="docuflare"' },
    );
  }

  const tooLarge = () => c.json(rpcError(null, RPC.invalidRequest, 'Request body is too large'), 413);
  if (Number(c.req.header('content-length') ?? 0) > MAX_BODY_BYTES) return tooLarge();
  const raw = await c.req.text();
  if (raw.length > MAX_BODY_BYTES) return tooLarge();

  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return c.json(rpcError(null, RPC.parse, 'Parse error: body is not valid JSON'), 400);
  }

  const version = c.req.header('mcp-protocol-version');
  const isInitialize = isObject(message) && message.method === 'initialize';
  if (version && !isInitialize && !isSupportedVersion(version)) {
    return c.json(rpcError(null, RPC.invalidRequest, `Unsupported MCP-Protocol-Version: ${version.slice(0, 40)}`), 400);
  }

  const context: ToolContext = {
    env: c.env,
    userId: user.id,
    origin: new URL(c.req.url).origin,
    ...clientMeta(c),
    waitUntil: waitUntilOf(c),
  };

  if (Array.isArray(message)) {
    if (message.length === 0 || message.length > MAX_BATCH) {
      return c.json(rpcError(null, RPC.invalidRequest, `A batch must contain 1 to ${MAX_BATCH} messages`), 400);
    }
    const responses: RpcResponse[] = [];
    for (const item of message) {
      const response = await handleMessage(context, item);
      if (response) responses.push(response);
    }
    return responses.length > 0 ? c.json(responses) : c.body(null, 202);
  }

  const response = await handleMessage(context, message);
  if (!response) return c.body(null, 202);
  const malformed = 'error' in response && response.error.code === RPC.invalidRequest;
  return c.json(response, malformed ? 400 : 200);
});

// GET would open a server-initiated SSE stream, which this stateless server does not offer.
mcpRoutes.all('/', (c) =>
  c.json(rpcError(null, RPC.invalidRequest, 'Method not allowed: use POST'), 405, { Allow: 'POST, DELETE' }),
);

function isSupportedVersion(version: unknown): boolean {
  return (MCP_PROTOCOL_VERSIONS as readonly unknown[]).includes(version);
}

async function authenticate(c: AppContext): Promise<AuthUser | null> {
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(c.req.header('authorization') ?? '')?.[1];
  for (const token of [bearer, c.req.header('x-auth-token')?.trim()]) {
    const user = token ? await verifyApiToken(c.env, token) : null;
    if (user) return user;
  }
  return null;
}

/** Handles one JSON-RPC message; returns null for notifications and client responses. */
async function handleMessage(context: ToolContext, message: unknown): Promise<RpcResponse | null> {
  if (!isObject(message) || message.jsonrpc !== '2.0') {
    return rpcError(null, RPC.invalidRequest, 'Invalid Request: expected a JSON-RPC 2.0 message');
  }
  const { id, method } = message;
  if (typeof method !== 'string') {
    if ('result' in message || 'error' in message) return null;
    return rpcError(null, RPC.invalidRequest, 'Invalid Request: method is required');
  }
  if (id === undefined) return null;
  if (typeof id !== 'string' && typeof id !== 'number') {
    return rpcError(null, RPC.invalidRequest, 'Invalid Request: id must be a string or number');
  }

  const params = isObject(message.params) ? message.params : {};
  switch (method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: isSupportedVersion(params.protocolVersion) ? params.protocolVersion : MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
          instructions:
            'Send PDFs for signature and track them. Use send_pdf_for_signature for a one-off document ' +
            'and send_packet_for_signature to send several documents with one email and one link. ' +
            'Use create_webhook to be told when a document is signed or declined instead of polling get_submission.',
        },
      };
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: listTools() } };
    case 'tools/call': {
      const { name } = params;
      if (typeof name !== 'string' || !isKnownTool(name)) {
        return rpcError(id, RPC.invalidParams, `Unknown tool: ${String(name).slice(0, 80)}`);
      }
      try {
        return { jsonrpc: '2.0', id, result: await callTool(context, name, params.arguments ?? {}) };
      } catch (error) {
        console.error('MCP tool failed', name, error instanceof Error ? error.stack ?? error.message : 'unknown');
        return rpcError(id, RPC.internal, 'Internal error while running the tool');
      }
    }
    default:
      return rpcError(id, RPC.methodNotFound, `Method not found: ${method.slice(0, 80)}`);
  }
}
