/**
 * Clubhouse MCP server (Model Context Protocol, Streamable HTTP, JSON responses).
 *
 * Exposes the same role- and location-scoped tools that power Ask or jump, so
 * approved AI clients can use them. Authenticate with a Supabase access token:
 *   Authorization: Bearer <access token of an owner, admin, coach or HQ login>
 * Action tools only return proposals here; changes are confirmed in the portal.
 */
import { NextResponse } from 'next/server';
import { AssistantAccessError, assistantContextFromBearer, assistantContextFromCookies, type AssistantContext } from '@/lib/assistant/context';
import { featuresFor } from '@/lib/assistant/catalogue';
import { approvedKnowledge } from '@/lib/assistant/knowledge';
import { callTool, toolsFor } from '@/lib/assistant/tools';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER = { name: 'clubhouse-portal', title: 'Clubhouse by Infinite Hitting', version: '1.0.0' };

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const ok = (id: RpcRequest['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const err = (id: RpcRequest['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handle(ctx: AssistantContext, rpc: RpcRequest) {
  const { id, method, params = {} } = rpc;
  switch (method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : SUPPORTED[0];
      return ok(id, {
        protocolVersion: SUPPORTED.includes(requested) ? requested : SUPPORTED[0],
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: SERVER,
        instructions: 'Tools are limited to the signed-in account’s role and location. Tools named propose_* never change anything; they return a proposal that a person must confirm in the Clubhouse portal.',
      });
    }
    case 'ping': return ok(id, {});
    case 'tools/list':
      return ok(id, {
        tools: toolsFor(ctx).map(tool => ({
          name: tool.name, title: tool.title, description: tool.description, inputSchema: tool.inputSchema,
          annotations: { title: tool.title, readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      const result = await callTool(ctx, name, params.arguments);
      if (!result.ok) return ok(id, { content: [{ type: 'text', text: result.error }], isError: true });
      const data = result.proposal
        ? { ...(result.data as object), confirmIn: 'Clubhouse portal (Ask or jump). Nothing has been changed.' }
        : result.data;
      return ok(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }], structuredContent: data, isError: false });
    }
    case 'resources/list':
      return ok(id, { resources: [
        { uri: 'clubhouse://features', name: 'features', title: 'Portal features', description: 'Pages and features this account can use, with what each does.', mimeType: 'application/json' },
        { uri: 'clubhouse://approved-answers', name: 'approved-answers', title: 'Approved team answers', description: 'Answers approved by the owner or HQ.', mimeType: 'application/json' },
      ] });
    case 'resources/read': {
      const uri = params.uri;
      const content = uri === 'clubhouse://features' ? featuresFor(ctx)
        : uri === 'clubhouse://approved-answers' ? (await approvedKnowledge(ctx)).map(({ question, answer, scope }) => ({ question, answer, scope }))
        : null;
      if (!content) return err(id, -32602, 'Unknown resource.');
      return ok(id, { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(content) }] });
    }
    default:
      return err(id, -32601, `Method not found: ${method}`);
  }
}

export async function POST(request: Request) {
  let ctx: AssistantContext;
  try {
    const auth = request.headers.get('authorization') ?? '';
    const token = auth.match(/^Bearer\s+(.+)$/i)?.[1];
    ctx = token ? await assistantContextFromBearer(token) : await assistantContextFromCookies();
  } catch (error) {
    const status = error instanceof AssistantAccessError ? error.status : 401;
    return NextResponse.json(err(null, -32001, error instanceof Error ? error.message : 'Unauthorized'), {
      status, headers: status === 401 ? { 'WWW-Authenticate': 'Bearer realm="clubhouse"' } : undefined,
    });
  }
  const limit = checkRateLimit(`mcp:${ctx.userId}`, 120, 60_000);
  if (!limit.allowed) return NextResponse.json(err(null, -32002, 'Rate limited.'), { status: 429 });

  const payload = await request.json().catch(() => null) as RpcRequest | RpcRequest[] | null;
  if (!payload) return NextResponse.json(err(null, -32700, 'Parse error'), { status: 400 });
  const batch = Array.isArray(payload) ? payload : [payload];
  const responses = [];
  for (const rpc of batch.slice(0, 20)) {
    if (rpc.id === undefined || rpc.id === null) continue; // notifications need no reply
    responses.push(await handle(ctx, rpc).catch(() => err(rpc.id, -32603, 'Internal error')));
  }
  if (!responses.length) return new NextResponse(null, { status: 202 });
  return NextResponse.json(Array.isArray(payload) ? responses : responses[0], { headers: { 'Cache-Control': 'no-store' } });
}

export async function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}
