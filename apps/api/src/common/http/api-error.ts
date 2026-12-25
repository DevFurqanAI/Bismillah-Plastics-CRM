import { HttpException } from '@nestjs/common';
export class ApiError extends HttpException {
  constructor(public readonly code: string, public readonly safeMessage: string, status: number,
    public readonly fieldErrors?: Record<string, string[]>) {
    super(safeMessage, status);
  }
}
export function databaseError(code: string): ApiError | undefined {
  switch (code) {
    case 'P2002': return new ApiError('CONFLICT', 'A record with these details already exists.', 409);
    case 'P2003': return new ApiError('REFERENCE_CONFLICT', 'A related record prevents this operation.', 409);
    case 'P2025': return new ApiError('NOT_FOUND', 'Record not found.', 404);
    case 'P2034': return new ApiError('TRANSACTION_CONFLICT', 'The operation conflicted with another transaction. Retry safely.', 409);
    case 'P2024': case 'P1001': case 'P1002': case 'P1017':
      return new ApiError('DATABASE_UNAVAILABLE', 'Database temporarily unavailable.', 503);
    default: return undefined;
  }
}
