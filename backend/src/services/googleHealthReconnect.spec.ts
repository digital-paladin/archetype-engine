import {
  GOOGLE_HEALTH_RECONNECT_REQUIRED,
  GoogleHealthReconnectError,
  isGoogleHealthReconnectError,
} from './googleHealthReconnect';

describe('Google Health reconnect detection', () => {
  it('recognizes the typed reconnect error and invalid_grant messages', () => {
    expect(isGoogleHealthReconnectError(new GoogleHealthReconnectError())).toBe(true);
    expect(isGoogleHealthReconnectError(new Error('Google Health token refresh failed: invalid_grant'))).toBe(true);
    expect(isGoogleHealthReconnectError({ code: GOOGLE_HEALTH_RECONNECT_REQUIRED })).toBe(true);
    expect(isGoogleHealthReconnectError(new Error('Google Health API error: 500'))).toBe(false);
  });
});
