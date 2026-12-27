import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';

type Schema = Record<string, unknown>;

// Request schemas are derived from the same Zod schemas the SchemaPipe validates with,
// so the published contract cannot drift from what the server actually accepts.
export function jsonSchema(schema: z.ZodType): Schema {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Schema;
  return rest;
}

export const ApiZodBody = (schema: z.ZodType, description?: string) =>
  ApiBody({ schema: jsonSchema(schema) as never, ...(description ? { description } : {}) });

// Query strings are validated by the same Zod schemas, so each top-level property
// becomes one documented query parameter. Values arrive as strings.
export function ApiZodQuery(schema: z.ZodType) {
  const converted = jsonSchema(schema);
  const properties = (converted.properties ?? {}) as Record<string, Record<string, unknown>>;
  const required = new Set((converted.required ?? []) as string[]);
  return applyDecorators(...Object.entries(properties).map(([name, property]) => {
    const { description, ...rest } = property;
    return ApiQuery({
      name, required: required.has(name), schema: rest as never,
      ...(typeof description === 'string' ? { description } : {}),
    });
  }));
}

const errorEnvelope = (code: string, description: string) => ({
  description,
  schema: {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message', 'requestId'],
        properties: {
          code: { type: 'string', examples: [code] },
          message: { type: 'string' },
          requestId: { type: 'string', format: 'uuid' },
          // Present on VALIDATION_ERROR only. Keyed by dotted field path, or "_form"
          // for whole-body issues. Messages are deliberately generic.
          fieldErrors: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } } },
        },
      },
    },
  } as never,
});

// Every protected endpoint can return these. Applied per controller to keep the
// generated spec explicit for client generators rather than implied by convention.
export const ApiStandardErrors = () => applyDecorators(
  ApiResponse({ status: 400, ...errorEnvelope('VALIDATION_ERROR', 'Request failed schema validation. See error.fieldErrors.') }),
  ApiResponse({ status: 401, ...errorEnvelope('UNAUTHORIZED', 'Missing, expired or revoked session credential.') }),
  ApiResponse({ status: 403, ...errorEnvelope('FORBIDDEN', 'Permission denied, or an untrusted write from a browser client.') }),
  ApiResponse({ status: 404, ...errorEnvelope('NOT_FOUND', 'Record not found.') }),
  ApiResponse({ status: 409, ...errorEnvelope('INSUFFICIENT_STOCK', 'Business rule conflict. Safe to show the message and stop.') }),
  ApiResponse({ status: 426, ...errorEnvelope('APP_UPDATE_REQUIRED', 'Clients that do not send `X-BP-Features: settlement`, once the books hold records they would misstate.') }),
  ApiResponse({ status: 429, ...errorEnvelope('RATE_LIMITED', 'Too many attempts. Retry after a short delay.') }),
  ApiResponse({ status: 500, ...errorEnvelope('INTERNAL_ERROR', 'Unexpected fault. Whether a posting was recorded is not certain: send it again with the same `requestId`.') }),
  ApiResponse({ status: 503, ...errorEnvelope('DATABASE_UNAVAILABLE', 'Database temporarily unavailable. Retry is safe.') }),
);

const paginationMeta = z.object({
  page: z.number().int().min(1), pageSize: z.number().int().min(1).max(100), total: z.number().int().min(0), totalPages: z.number().int().min(0),
});

function resultSchema(schema: z.ZodType): Schema {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io: 'output' }) as Schema;
  // Published open: clients must tolerate new fields, or adding one would break them.
  return JSON.parse(JSON.stringify(rest), (_key, value) => {
    if (value && typeof value === 'object' && value.additionalProperties === false) delete value.additionalProperties;
    return value;
  });
}
/// A success response documented exactly as sent, with no envelope added.
export const ApiResult = (status: number, description: string, schema: z.ZodType) =>
  ApiResponse({ status, description, schema: resultSchema(schema) as never });

// Responses are wrapped: { data } for a record, { data, meta } for a page.
export const ApiRecord = (description: string, data: z.ZodType) => ApiResult(200, description, z.object({ data }));
export const ApiCreatedRecord = (description: string, data: z.ZodType) => ApiResult(201, description, z.object({ data }));
export const ApiPage = (description: string, row: z.ZodType, extras: z.ZodRawShape = {}) =>
  ApiResult(200, description, z.object({ data: z.array(row), meta: paginationMeta, ...extras }));
export const ApiNoContent = (description: string) => ApiResponse({ status: 204, description });
