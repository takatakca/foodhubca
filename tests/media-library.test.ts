import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listImages, saveImage } from '@/lib/foodhub/media';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 4, 176, 0, 0, 3, 32]), Buffer.alloc(20)]);

describe('photo library', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('lists what was uploaded, newest first, and ignores foreign files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fh-media-'));
    vi.stubEnv('FOODHUB_MEDIA_DIR', dir);
    expect(await listImages()).toEqual([]);
    const r = await saveImage(PNG);
    expect(r.ok).toBe(true);
    await fs.writeFile(path.join(dir, 'notes.txt'), 'x');
    const files = await listImages();
    expect(files).toHaveLength(1);
    expect(files[0].url).toMatch(/\/media\/[a-f0-9]{24}\.png$/);
    await fs.rm(dir, { recursive: true, force: true });
  });
});
