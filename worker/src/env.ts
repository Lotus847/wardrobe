/** Refuse to run unless the worker's required secrets are present. */
export function assertSecrets(): void {
  if (!process.env.DATABASE_URL_UNPOOLED) {
    throw new Error('Missing required secret: DATABASE_URL_UNPOOLED');
  }
}
