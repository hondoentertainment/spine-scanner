import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('share function on the Vercel Node runtime', () => {
  it('loads the compiled handler and serves found and not-found HTML', () => {
    const result = spawnSync(process.execPath, ['scripts/check-share-function.mjs'], {
      cwd: root,
      encoding: 'utf8',
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    expect(result.error, output).toBeUndefined();
    expect(result.status, output).toBe(0);
    expect(result.stdout).toContain('served found and not-found HTML');
    expect(result.stdout).toContain('compiled modules');
  });
});
