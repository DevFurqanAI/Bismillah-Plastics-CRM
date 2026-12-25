import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { ApiError } from '../http/api-error.js';

// Use explicitly on each @Body, @Query or @Param that accepts input.
// TypeScript types alone are not runtime validation.
export class SchemaPipe<S extends z.ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}
  transform(value: unknown): z.output<S> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    const fields: Record<string, string[]> = Object.create(null);
    for (const issue of result.error.issues.slice(0, 50)) {
      const key = issue.path.length ? issue.path.map(String).join('.') : '_form';
      // Avoid reflecting raw inputs or validation messages that include user values.
      const message = issue.code === 'unrecognized_keys' ? 'Unexpected fields.' : 'Invalid value.';
      (fields[key] ??= []).push(message);
    }
    throw new ApiError('VALIDATION_ERROR', 'Please correct the request fields.', 400, fields);
  }
}
