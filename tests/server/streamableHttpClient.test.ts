/**
 * The HTTP transport as a streamable HTTP client meets it: the registry's remote entry
 * points such a client at /mcp.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import express from 'express';
import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStreamableHttpTransport } from '../../src/server/transport';
import type { XppServerContext } from '../../src/types/context';

let http: HttpServer;
let url: string;

beforeAll(async () => {
  const server = new Server({ name: 'test', version: '0.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: 'search', inputSchema: { type: 'object' as const } }],
  }));
  const app = express();
  app.use(express.json());
  const context = { symbolIndex: { getCachedSymbolCounts: () => ({ total: 0 }) } } as unknown as XppServerContext;
  createStreamableHttpTransport(server as any, app, context as any);
  http = await new Promise<HttpServer>(done => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp/`;
});

afterAll(async () => {
  http.closeAllConnections();
  await new Promise(done => http.close(done));
});

describe('streamable HTTP', () => {
  it('answers GET /mcp with 405, as a server without a stream', async () => {
    const res = await fetch(url, { headers: { accept: 'text/event-stream' } });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('POST');
  });

  it('connects an SDK client without the client reporting an error', async () => {
    const errors: string[] = [];
    const client = new Client({ name: 'probe', version: '1' });
    client.onerror = e => errors.push(e.message);

    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    const { tools } = await client.listTools();
    // The client opens its GET after initialize without awaiting it.
    await new Promise(done => setTimeout(done, 300));
    await client.close();

    expect(tools.map(t => t.name)).toEqual(['search']);
    expect(errors).toEqual([]);
  });
});
