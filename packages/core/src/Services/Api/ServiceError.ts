/**
 * Expected failure raised by a core service. Hosts map the code to their own
 * transport error (web: HTTP status, desktop: IpcKnownError, phone: rpc error).
 */
export type ServiceErrorCode = 'invalid_input' | 'not_found' | 'module_not_found' | 'unavailable';

export const SERVICE_ERROR_CODES: readonly ServiceErrorCode[] = [
  'invalid_input',
  'not_found',
  'module_not_found',
  'unavailable',
];

export class ServiceError extends Error {
  constructor(
    readonly code: ServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ServiceError';
    // Keep instanceof working if the target ever downlevels classes.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Throw a ServiceError (typed `never`, handy in `?? fail(...)`). */
export function fail(code: ServiceErrorCode, message: string): never {
  throw new ServiceError(code, message);
}

export function isServiceErrorCode(value: unknown): value is ServiceErrorCode {
  return typeof value === 'string' && (SERVICE_ERROR_CODES as readonly string[]).includes(value);
}
