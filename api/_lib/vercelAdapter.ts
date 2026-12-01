import type { IncomingMessage, ServerResponse } from 'node:http';
import type { MinimalRequest, MinimalResponse } from './serverAuth.js';

export interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

export interface VercelResponse extends ServerResponse {
  status?: (code: number) => VercelResponse;
  json?: (data: unknown) => void;
}

export function wrapMinimalResponse(res: VercelResponse): MinimalResponse {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res as unknown as MinimalResponse;
  }

  let currentStatus = 200;
  const wrapped: MinimalResponse = {
    setHeader(name: string, value: string) {
      res.setHeader(name, value);
    },
    status(code: number) {
      currentStatus = code;
      res.statusCode = code;
      return wrapped;
    },
    json(payload: unknown) {
      if (!res.headersSent) {
        res.statusCode = currentStatus;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(payload));
    },
  };
  return wrapped;
}

export async function readRawRequestBody(req: VercelRequest): Promise<unknown> {
  if (req.body !== undefined) {
    return req.body;
  }
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH') {
    return undefined;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const maxBytes = 256 * 1024;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    totalBytes += buf.byteLength;
    if (totalBytes > maxBytes) {
      throw Object.assign(new Error('Request payload too large.'), { statusCode: 413 });
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return undefined;
  return Buffer.concat(chunks).toString('utf8');
}

export async function runVercelHandler(
  req: VercelRequest,
  res: VercelResponse,
  routeLabel: string,
  handler: (minimalReq: MinimalRequest, minimalRes: MinimalResponse) => Promise<void>
): Promise<void> {
  const minimalRes = wrapMinimalResponse(res);
  try {
    const body = await readRawRequestBody(req);
    await handler(
      {
        method: req.method,
        headers: req.headers,
        body,
      },
      minimalRes
    );
  } catch (err) {
    const statusCode =
      typeof (err as { statusCode?: unknown })?.statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message =
      err instanceof Error ? err.message : `Unexpected server error in ${routeLabel}.`;
    if (!res.headersSent) {
      minimalRes.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
        error: message,
      });
    }
  }
}
