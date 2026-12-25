import { describe, it, expect } from 'vitest';
import { ServiceError, fail, isServiceErrorCode } from '../ServiceError';
import { WEB_LIMITS } from '../ServiceContext';

describe('ServiceError', () => {
  it('carries code and message and is an Error', () => {
    const e = new ServiceError('not_found', 'gone');
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(ServiceError);
    expect(e.code).toBe('not_found');
    expect(e.message).toBe('gone');
    expect(e.name).toBe('ServiceError');
  });
  it('fail throws', () => {
    expect(() => fail('invalid_input', 'bad')).toThrow(ServiceError);
  });
  it('isServiceErrorCode', () => {
    expect(isServiceErrorCode('unavailable')).toBe(true);
    expect(isServiceErrorCode('internal')).toBe(false);
    expect(isServiceErrorCode(3)).toBe(false);
  });
  it('WEB_LIMITS matches the design', () => {
    expect(WEB_LIMITS).toEqual({ maxCommentaryModules: 10, maxTopicalModules: 5, maxPage: 200, maxVerseBatch: 500 });
  });
});
