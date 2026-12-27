export const GOOGLE_HEALTH_RECONNECT_REQUIRED = 'GOOGLE_HEALTH_RECONNECT_REQUIRED';

export const GOOGLE_HEALTH_RECONNECT_MESSAGE =
  'Google Health authorization expired or was revoked. Connect again.';

/** Refresh token is expired, revoked, or otherwise unusable. Safe to show the signed-in user. */
export class GoogleHealthReconnectError extends Error {
  readonly code = GOOGLE_HEALTH_RECONNECT_REQUIRED;
  readonly needsReconnect = true;
  readonly httpStatus = 401;

  constructor(message = GOOGLE_HEALTH_RECONNECT_MESSAGE) {
    super(message);
    this.name = 'GoogleHealthReconnectError';
  }
}

export function isGoogleHealthReconnectError(err: unknown): boolean {
  if (err instanceof GoogleHealthReconnectError) return true;
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (code === GOOGLE_HEALTH_RECONNECT_REQUIRED) return true;
  const message = err instanceof Error
    ? err.message
    : typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : '';
  const lower = message.toLowerCase();
  return lower.includes('invalid_grant')
    || lower.includes(GOOGLE_HEALTH_RECONNECT_REQUIRED.toLowerCase())
    || lower.includes('google health authorization expired');
}
