import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';

describe('Phase-0 shell smoke', () => {
  it('typechecks the whole workspace', () => {
    const out = execSync('pnpm typecheck', { encoding: 'utf8', stdio: 'pipe' });
    expect(out).not.toMatch(/error TS\d+/);
  });

  it('next build compiles the shell', () => {
    const out = execSync('pnpm build', {
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 300_000,
      env: { ...process.env, UNLOCK_HASH: 'smoke', DATABASE_URL: 'postgres://test@localhost/test' },
    });
    expect(out).toMatch(/Compiled successfully|✓ Compiled|Generating static pages/);
  });
}, { timeout: 300_000 });
