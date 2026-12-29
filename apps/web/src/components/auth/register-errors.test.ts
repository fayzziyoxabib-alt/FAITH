import { registerBody } from '@faith/validators';
import { describe, expect, it } from 'vitest';
import { registerFieldErrors } from './register-errors';

const good = { email: 'new.person@example.com', password: 'correct-horse', displayName: 'Dilnoza', locale: 'uz' };

/** The issues in the shape the API sends them back (see core/errors.ts). */
function details(change: Partial<typeof good>) {
  const r = registerBody.safeParse({ ...good, ...change });
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

describe('registerFieldErrors', () => {
  it('points a one-letter name at the first name field', () => {
    expect(registerFieldErrors(details({ displayName: 'S' }))).toEqual({ firstName: 'auth.nameInvalid' });
  });
  it('points an address the browser lets through at the email field', () => {
    expect(registerFieldErrors(details({ email: 'person@gmail' }))).toEqual({ email: 'auth.emailInvalid' });
  });
  it('says how long a short password must be, and nothing untrue about another password problem', () => {
    expect(registerFieldErrors(details({ password: 'short' }))).toEqual({ password: 'auth.passwordHint' });
    expect(registerFieldErrors(details({ password: 'x'.repeat(129) }))).toEqual({ password: 'errors.VALIDATION' });
  });
  it('marks every wrong field at once', () => {
    expect(registerFieldErrors(details({ displayName: 'S', email: 'person@gmail' }))).toEqual({ firstName: 'auth.nameInvalid', email: 'auth.emailInvalid' });
  });
  it('finds nothing to mark in anything else', () => {
    expect(registerFieldErrors(undefined)).toEqual({});
    expect(registerFieldErrors([{ path: 'locale', message: 'Invalid option' }, null, 'x'])).toEqual({});
  });
});
