export const GATE_COOKIE = 'wardrobe_unlock' as const;
const GATE_OK = 'ok' as const;

/** Trivial single-user check. NOT real auth. */
export function verifyPassphrase(input: string, configured: string | undefined): boolean {
  if (!configured) return false;
  return input === configured;
}

/** The opaque cookie value written once a correct passphrase is supplied. */
export function gateCookieValue(_configured: string | undefined): typeof GATE_OK {
  return GATE_OK;
}

/** True when an incoming cookie value marks the session as gated-in. */
export function isGated(cookieValue: string | undefined): boolean {
  return cookieValue === GATE_OK;
}
