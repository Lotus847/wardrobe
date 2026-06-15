import { describe, it, expect } from 'vitest';
import { GATE_COOKIE, verifyPassphrase, gateCookieValue } from '@/lib/auth';

describe('passphrase gate helpers', () => {
  it('exports the canonical cookie name', () => {
    expect(GATE_COOKIE).toBe('wardrobe_unlock');
  });
  it('verifyPassphrase accepts the configured passphrase and rejects others', () => {
    expect(verifyPassphrase('hunter2', 'hunter2')).toBe(true);
    expect(verifyPassphrase('wrong', 'hunter2')).toBe(false);
    expect(verifyPassphrase('hunter2', undefined)).toBe(false);
  });
  it('a request bearing the gate cookie value is recognized as authed', () => {
    expect(gateCookieValue('hunter2')).toBe('ok');
  });
});
