import { readdirSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import { migrations } from './index.js';

describe('migrations', () => {
  it('registers every migration file, in timestamp order', () => {
    const fromFiles = readdirSync(new URL('.', import.meta.url))
      .map((file) => /^(\d+)-(\w+)\.ts$/.exec(file))
      .filter((match) => match !== null)
      .map(([, timestamp, name]) => `${name}${timestamp}`)
      .sort((a, b) => a.slice(-13).localeCompare(b.slice(-13)));

    expect(fromFiles.length).toBeGreaterThan(0);
    expect(migrations.map((migration) => migration.name)).toEqual(fromFiles);
  });
});
