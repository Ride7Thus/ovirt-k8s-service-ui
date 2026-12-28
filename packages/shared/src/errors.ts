// Errors of the service: {"detail": "<message>"}, a 422 also has
// "errors": [{field, message}, ...]. The BFF answers its own errors in the
// same shape.
import type { FieldError } from './types';

export const HTTP_TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Content Too Large',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly operation?: string;
  /** what is wrong with which field of the request (422) */
  readonly fields: FieldError[];

  constructor(status: number, message: string, operation?: string, fields: FieldError[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.title = HTTP_TITLES[status] ?? '';
    this.operation = operation;
    this.fields = fields;
  }

  /** Builds an ApiError from an error body of the service or the BFF. */
  static fromBody(status: number, body: unknown, operation?: string): ApiError {
    const { detail, errors } = (body && typeof body === 'object' ? body : {}) as { detail?: unknown; errors?: unknown };
    const fields = Array.isArray(errors) ? (errors as FieldError[]).filter((e) => typeof e?.field === 'string' && typeof e?.message === 'string') : [];
    if (typeof detail === 'string' && detail) return new ApiError(status, detail, operation, fields);
    const text = typeof body === 'string' && body ? body : `HTTP ${status}`;
    return new ApiError(status, text, operation, fields);
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
