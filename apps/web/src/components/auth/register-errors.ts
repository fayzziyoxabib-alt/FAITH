export type RegisterField = 'firstName' | 'email' | 'password';
export type RegisterFieldErrors = Partial<Record<RegisterField, 'auth.nameInvalid' | 'auth.emailInvalid' | 'auth.passwordHint' | 'errors.VALIDATION'>>;

/**
 * Which sign-up fields the server refused, as message keys. The server checks the first and last
 * name joined together as `displayName`, so its problem is shown at the first name.
 */
export function registerFieldErrors(details: unknown): RegisterFieldErrors {
  const out: RegisterFieldErrors = {};
  if (!Array.isArray(details)) return out;
  for (const d of details as ({ path?: string; message?: string } | null)[]) {
    if (d?.path === 'displayName') out.firstName = 'auth.nameInvalid';
    else if (d?.path === 'email') out.email = 'auth.emailInvalid';
    else if (d?.path === 'password') out.password = d.message === 'password_too_short' ? 'auth.passwordHint' : 'errors.VALIDATION';
  }
  return out;
}
