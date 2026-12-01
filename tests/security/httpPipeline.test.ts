/**
 * The HTTP middleware order: the API key is checked before a request body is read,
 * and no request body is decompressed. Only well-formed compressed data is sent.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import express from 'express';
import { readdirSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { installHttpMiddleware } from '../../src/middleware/httpPipeline.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEY = 'test-key-0123456789';
const ENCODINGS = [
  ['gzip', gzipSync],
  ['deflate', deflateSync],
  ['br', brotliCompressSync],
] as const;

let server: Server;
let base: string;
const originalKey = process.env.API_KEY;

beforeAll(async () => {
  const app = express();
  installHttpMiddleware(app);
  app.post('/mcp', (req, res) => { res.json({ body: req.body }); });
  app.get('/health', (_req, res) => { res.json({ ok: true }); });
  server = await new Promise<Server>(done => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise(done => server.close(done));
});

afterEach(() => {
  if (originalKey === undefined) delete process.env.API_KEY;
  else process.env.API_KEY = originalKey;
});

const post = (body: string | Buffer, headers: Record<string, string> = {}) =>
  fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : new Uint8Array(body),
  });

describe('HTTP middleware with an API key', () => {
  // A 400 here would mean the body was parsed before the caller was checked.
  it('answers 401 to an unauthenticated request without parsing its body', async () => {
    process.env.API_KEY = KEY;
    expect((await post('{not json')).status).toBe(401);
  });

  it.each(ENCODINGS)('answers 401 to an unauthenticated %s body without decoding it', async (encoding, compress) => {
    process.env.API_KEY = KEY;
    expect((await post(compress('{not json'), { 'content-encoding': encoding })).status).toBe(401);
  });

  it('parses the JSON body of an authenticated request', async () => {
    process.env.API_KEY = KEY;
    const res = await post('{"id":1}', { 'x-api-key': KEY });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ body: { id: 1 } });
  });

  it.each(ENCODINGS)('refuses a %s body from an authenticated caller too', async (encoding, compress) => {
    process.env.API_KEY = KEY;
    const res = await post(compress('{"id":1}'), { 'x-api-key': KEY, 'content-encoding': encoding });
    expect(res.status).toBe(415);
  });

  it('keeps /health open', async () => {
    process.env.API_KEY = KEY;
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});

describe('HTTP middleware without an API key', () => {
  it.each(ENCODINGS)('refuses a %s body', async (encoding, compress) => {
    delete process.env.API_KEY;
    expect((await post(compress('{"id":1}'), { 'content-encoding': encoding })).status).toBe(415);
  });

  it('parses a plain JSON body', async () => {
    delete process.env.API_KEY;
    expect(await (await post('{"id":2}')).json()).toEqual({ body: { id: 2 } });
  });
});

describe('the server uses this middleware', () => {
  const sources = readdirSync(join(REPO_ROOT, 'src'), { recursive: true, encoding: 'utf8' })
    .filter(f => f.endsWith('.ts'))
    .map(f => ({ file: f.replace(/\\/g, '/'), text: readFileSync(join(REPO_ROOT, 'src', f), 'utf8') }));

  // A body parser mounted anywhere else would run outside the order tested above.
  it('mounts a body parser nowhere else', () => {
    const parsers = /\bexpress\.(json|raw|text|urlencoded)\(|from 'body-parser'/;
    expect(sources.filter(s => parsers.test(s.text)).map(s => s.file)).toEqual(['middleware/httpPipeline.ts']);
  });

  it('installs it before the first route', () => {
    const index = sources.find(s => s.file === 'index.ts')!.text;
    const installed = index.indexOf('installHttpMiddleware(app)');
    expect(installed).toBeGreaterThan(-1);
    expect(installed).toBeLessThan(index.search(/\bapp\.(get|post|use)\(/));
  });
});
