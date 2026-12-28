import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createFileKv } from '../server/services/fileKv';

it('restores a stopped FileKV store from a verified backup and preserves the corrupt original', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'drive-restore-'));
  const file = join(dir, 'ortinga-kv.json');
  const backup = join(dir, 'backup.json');
  const bad = join(dir, 'damaged.json');
  const stage = join(dir, 'restore.tmp');
  try {
    const kv = createFileKv(dir);
    await kv.put('profile', 'original');
    await kv.put('route', 'A');
    await fs.copyFile(file, backup);
    expect(await fs.readFile(backup)).toEqual(await fs.readFile(file));
    const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('disk failure'));
    try {
      await expect(kv.put('profile', 'uncommitted')).rejects.toThrow('disk failure');
    } finally {
      rename.mockRestore();
    }
    expect(await fs.readFile(file)).toEqual(await fs.readFile(backup));
    await fs.writeFile(file, '{"profile":');
    await expect(createFileKv(dir).get('profile')).rejects.toThrow();
    await fs.copyFile(file, bad);
    await fs.copyFile(backup, stage);
    expect(JSON.parse(await fs.readFile(stage, 'utf8'))).toMatchObject({
      profile: { value: 'original' },
    });
    await fs.rename(stage, file);
    const restarted = createFileKv(dir);
    expect(await restarted.get('profile')).toBe('original');
    expect(await restarted.get('route')).toBe('A');
    expect(await fs.readFile(bad, 'utf8')).toBe('{"profile":');
    await restarted.put('route', 'B');
    expect(await createFileKv(dir).get('route')).toBe('B');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
