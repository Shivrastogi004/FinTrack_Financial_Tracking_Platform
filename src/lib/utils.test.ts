import { expect, it } from 'vitest';
import { sanitizeObject } from './utils';

it('drops undefined, which Firestore rejects, and keeps null, zero and empty text', () => {
  expect(sanitizeObject({ a: undefined, b: null, c: 0, d: '' })).toEqual({ b: null, c: 0, d: '' });
});
