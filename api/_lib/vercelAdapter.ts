import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildApiErrorBody,
  extractStatusCode,
  type MinimalRequest,
  type MinimalResponse,
} from './serverAuth.js';

export interface VercelRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

export interface VercelResponse extends ServerResponse {
  status?: (code: number) => VercelResponse;
  json?: (data: unknown) => void;
}

export function wrapMinimalResponse(res: VercelResponse): MinimalResponse {
  let currentStatus = 200;

  const ensureJsonHeaders = () => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, max-age=0');
    }
  };

  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const wrappedExpressStyle: MinimalResponse = {
      setHeader(name: string, value: string) {
        res.setHeader(name, value);
      },
      status(code: number) {
        currentStatus = code;
        res.status!(code);
        return wrappedExpressStyle;
      },
      json(payload: unknown) {
        ensureJsonHeaders();
        res.status!(currentStatus);
        res.json!(payload);
      },
    };
    return wrappedExpressStyle;
  }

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
        ensureJsonHeaders();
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
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH' && req.method !== 'DELETE') {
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
        url: req.url,
        query: req.query,
        headers: req.headers,
        body,
      },
      minimalRes
    );
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    if (!res.headersSent) {
      minimalRes
        .status(statusCode)
        .json(
          buildApiErrorBody(err, {
            code: statusCode === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR',
            fallback: `Unexpected server error in ${routeLabel}.`,
          })
        );
    }
  }
}
