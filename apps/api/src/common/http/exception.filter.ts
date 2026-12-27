import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import { ApiError, databaseError } from './api-error.js';
import type { RequestWithContext } from './request-context.js';

const messages: Record<number, [string, string]> = {
  400: ['BAD_REQUEST', 'Invalid request.'], 401: ['UNAUTHORIZED', 'Authentication required.'],
  403: ['FORBIDDEN', 'Access denied.'], 404: ['NOT_FOUND', 'Resource not found.'],
  405: ['METHOD_NOT_ALLOWED', 'Method not allowed.'], 409: ['CONFLICT', 'Request conflicts with existing data.'],
  413: ['PAYLOAD_TOO_LARGE', 'Request is too large.'], 415: ['UNSUPPORTED_MEDIA_TYPE', 'Unsupported media type.'],
  422: ['UNPROCESSABLE_ENTITY', 'Request could not be processed.'], 429: ['RATE_LIMITED', 'Too many requests.'],
  503: ['SERVICE_UNAVAILABLE', 'Service temporarily unavailable.'],
};
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  constructor(private readonly adapterHost: HttpAdapterHost) {}
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<RequestWithContext>();
    const res = ctx.getResponse();
    const adapter = this.adapterHost.httpAdapter;
    const requestId = req.requestId ?? randomUUID();
    let mapped = exception instanceof ApiError ? exception : undefined;
    if (exception instanceof Prisma.PrismaClientKnownRequestError) mapped = databaseError(exception.code);
    if (exception instanceof Prisma.PrismaClientInitializationError && exception.errorCode) mapped = databaseError(exception.errorCode);
    const candidate = mapped?.getStatus() ?? (exception instanceof HttpException ? exception.getStatus() : 500);
    const status = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : 500;
    const [code, message] = messages[status] ?? (status < 500 ? ['REQUEST_ERROR', 'Request could not be processed.'] : ['INTERNAL_ERROR', 'An unexpected error occurred.']);
    // Enough to alert on a failed posting and find its cause: the route as
    // written in the code and the kind of error, never a value or a message.
    if (status >= 500) console.error(JSON.stringify({ event: 'http.error', requestId, status, code: mapped?.code ?? code, method: req.method,
      route: (req as { route?: { path?: string } }).route?.path, error: exception instanceof Error ? exception.name : typeof exception,
      cause: exception instanceof Prisma.PrismaClientKnownRequestError ? exception.code : undefined }));
    if (adapter.isHeadersSent(res)) { adapter.end(res); return; }
    adapter.setHeader(res, 'X-Request-Id', requestId);
    adapter.setHeader(res, 'Cache-Control', 'no-store');
    adapter.reply(res, { error: { code: mapped?.code ?? code, message: mapped?.safeMessage ?? message,
      ...(mapped?.fieldErrors ? { fieldErrors: mapped.fieldErrors } : {}), requestId } }, status);
  }
}
