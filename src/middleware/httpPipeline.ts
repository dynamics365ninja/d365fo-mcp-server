import compression from 'compression';
import express, { type Express } from 'express';
import { apiKeyAuth } from './apiKeyAuth.js';

/**
 * The middleware every HTTP request passes before a route sees it.
 *
 * The order is the contract. The API key is checked on headers alone, so it goes
 * first: no byte of a request body is read for a caller who is not accepted.
 *
 * Request bodies are not decompressed (`inflate: false`, answered with 415).
 * MCP requests are small JSON, and with no API_KEY, or with authentication
 * delegated upstream, the check above lets everyone through, so a decompressor
 * on the request path would be open to them.
 */
export function installHttpMiddleware(app: Express): void {
  // Compress responses — JSON search results can be 50–200 KB;
  // gzip typically gives 70–80 % reduction and Azure egress billing benefits.
  app.use(compression());

  // Enforced when API_KEY is set; /health stays open for Azure health probes.
  app.use(apiKeyAuth);

  app.use(express.json({ inflate: false }));
}
