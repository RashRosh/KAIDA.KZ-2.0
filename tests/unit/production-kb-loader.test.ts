import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const reads = vi.hoisted(() => [] as string[]);

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...original,
    readFile: (async (...args: Parameters<typeof original.readFile>) => {
      reads.push(String(args[0]));
      return await original.readFile(...args);
    }) as typeof original.readFile,
  };
});

const { loadProductionKbPackage } = await import('../../src/modules/catalog/kb-import/production-kb-importer');

// production-kb-v2 contract: the loader parses each CSV from the very bytes whose SHA-256 it verified — every package file
// is read exactly once, so a file swapped between the hash check and parsing cannot reach the import.
describe('Production KB package loader', () => {
  it('reads each package file exactly once', async () => {
    reads.length = 0;
    const loaded = await loadProductionKbPackage();
    expect(loaded.products).toHaveLength(985);
    const names = reads.map((file) => file.split(/[\\/]/).pop());
    expect(names.sort()).toEqual(['CONTRACT.md', 'aliases.csv', 'categories.csv', 'manifest.json', 'products.csv']);
  });

  it('reads each file of the v1 package exactly once as well', async () => {
    reads.length = 0;
    await loadProductionKbPackage(join(process.cwd(), 'src/modules/catalog/kb-package/v1'));
    expect(reads).toHaveLength(5);
  });
});
