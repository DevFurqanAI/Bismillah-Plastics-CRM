import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export type RequestWithContext = IncomingMessage & { requestId?: string };
export function requestContext(req: RequestWithContext, res: ServerResponse, next: () => void): void {
  // Do not trust an arbitrary ID supplied by a client.
  const requestId = randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  const start = process.hrtime.bigint();
  res.once('finish', () => {
    // No URL/query, body, headers, cookies, credentials or exception messages.
    console.log(JSON.stringify({ event: 'http.completed', requestId,
      method: req.method, status: res.statusCode,
      durationMs: Number(process.hrtime.bigint() - start) / 1e6 }));
  });
  next();
}
