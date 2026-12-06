import { describe, expect, it } from 'vitest';
import { checkVolumeCapacity, DISK_RESERVE_BYTES } from '@process/resource/diskCapacity';

describe('shared volume admission', () => {
  it('rejects an estimate that would consume the safety reserve', async () => {
    await expect(checkVolumeCapacity('/output', 1024, async () => DISK_RESERVE_BYTES + 1023))
      .rejects.toMatchObject({ code: 'DISK_SPACE_LOW', requiredBytes: DISK_RESERVE_BYTES + 1024 });
  });

  it('accepts the exact boundary', async () => {
    await expect(checkVolumeCapacity('/output', 1024, async () => DISK_RESERVE_BYTES + 1024))
      .resolves.toBe('available');
  });

  it.each([NaN, Infinity, -1])('reports invalid telemetry (%s) as unknown', async (free) => {
    await expect(checkVolumeCapacity('/output', 0, async () => free)).resolves.toBe('unknown');
  });

  it('reports a failed volume probe as unknown instead of claiming space exists', async () => {
    await expect(checkVolumeCapacity('/output', 0, async () => { throw new Error('denied'); })).resolves.toBe('unknown');
  });

  it('rejects invalid estimates before probing', async () => {
    await expect(checkVolumeCapacity('/output', -1)).rejects.toThrow('Invalid disk estimate');
  });
});
