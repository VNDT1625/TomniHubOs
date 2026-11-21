import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NativeFileGateway } from '@process/resources/nativeFileGateway';
import { rm } from 'node:fs/promises';

const roots: string[] = [];
const tempRoot = async (): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-file-gateway-test-'));
  roots.push(root);
  return root;
};

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('native file gateway', () => {
  it('writes and reads text without a backend process', async () => {
    const root = await tempRoot();
    const target = path.join(root, 'nested', 'hello.txt');
    const gateway = new NativeFileGateway();

    await expect(gateway.writeText(target, 'xin ch?o')).resolves.toBe(true);
    await expect(gateway.readText(target)).resolves.toBe('xin ch?o');
    await expect(readFile(target, 'utf8')).resolves.toBe('xin ch?o');
  });

  it('returns null for a missing file but propagates non-file failures', async () => {
    const root = await tempRoot();
    const gateway = new NativeFileGateway();

    await expect(gateway.readText(path.join(root, 'missing.txt'))).resolves.toBeNull();
    await expect(gateway.readText(root)).rejects.toBeDefined();
  });

  it('returns a bounded plain-text quick view without executing the file', async () => {
    const root = await tempRoot();
    const target = path.join(root, 'notes.txt');
    await writeFile(target, 'a'.repeat(20_000));

    const gateway = new NativeFileGateway();
    const selection = gateway.registerAttachmentQuickView(target);

    await expect(gateway.attachmentQuickView(selection.id)).resolves.toEqual({
      kind: 'text',
            content: 'a'.repeat(16_000),
      truncated: true,
      nextOffset: 16_000,
    });
  });

  it('returns a bounded image data representation for supported image quick views', async () => {
    const root = await tempRoot();
    const target = path.join(root, 'pixel.png');
    await writeFile(target, Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex'));
    const gateway = new NativeFileGateway();
    const selection = gateway.registerAttachmentQuickView(target);

    await expect(gateway.attachmentQuickView(selection.id)).resolves.toMatchObject({
      kind: 'image',
      dataUrl: expect.stringMatching(/^data:image\/png;base64,/),
    });
  });

  it('returns metadata only for unsupported or binary quick-view files', async () => {
    // The opaque capability must be registered by Main before any preview read.
    const root = await tempRoot();
    const target = path.join(root, 'data.db');
    await writeFile(target, Buffer.from([0, 1, 2, 3]));

    const gateway = new NativeFileGateway();
    const selection = gateway.registerAttachmentQuickView(target);

    await expect(gateway.attachmentQuickView(selection.id)).resolves.toMatchObject({
      kind: 'metadata',
      reason: 'unsupported',
      name: 'data.db',
    });
  });

  it('does not accept a raw renderer path as an attachment quick-view capability', async () => {
    const root = await tempRoot();
    const target = path.join(root, 'notes.txt');
    await writeFile(target, 'private');

    await expect(new NativeFileGateway().attachmentQuickView(target)).rejects.toThrow(
      'Unknown attachment quick-view capability.'
    );
  });

  it('does not accept a symlink as an attachment quick-view text file', async () => {
    const root = await tempRoot();
    const target = path.join(root, 'target.txt');
    const link = path.join(root, 'link.txt');
    await writeFile(target, 'private text');
    await (await import('node:fs/promises')).symlink(target, link);
    const gateway = new NativeFileGateway();
    const selection = gateway.registerAttachmentQuickView(link);

    await expect(gateway.attachmentQuickView(selection.id)).resolves.toMatchObject({
      kind: 'metadata',
      reason: 'unsupported',
      name: 'link.txt',
    });
  });

  it('lists workspace files while excluding git, node_modules and symlink loops', async () => {
    const root = await tempRoot();
    const gateway = new NativeFileGateway();
    await gateway.writeText(path.join(root, 'src', 'a.ts'), 'a');
    await gateway.writeText(path.join(root, '.git', 'secret'), 'x');
    await gateway.writeText(path.join(root, 'node_modules', 'dep.js'), 'x');

    await expect(gateway.listWorkspaceFiles(root)).resolves.toEqual([
      { name: 'a.ts', fullPath: path.join(root, 'src', 'a.ts'), relativePath: 'src/a.ts' },
    ]);
  });

  it('prevents source_root traversal when copying into a workspace', async () => {
    const root = await tempRoot();
    const sourceRoot = path.join(root, 'source');
    const workspace = path.join(root, 'workspace');
    const outside = path.join(root, 'outside.txt');
    await gatewayWrite(sourceRoot, 'inside.txt', 'inside');
    await writeFile(outside, 'outside');
    const gateway = new NativeFileGateway();

    const result = await gateway.copyToWorkspace({
      file_paths: [path.join(sourceRoot, 'inside.txt'), outside],
      workspace,
      source_root: sourceRoot,
    });

    expect(result.copied_files).toEqual([path.join(workspace, 'inside.txt')]);
    expect(result.failed_files?.[0]?.error).toContain('outside source_root');
  });

  it('rejects path separators in rename targets', async () => {
    const root = await tempRoot();
    const gateway = new NativeFileGateway();
    const source = path.join(root, 'a.txt');
    await writeFile(source, 'a');

    await expect(gateway.rename(source, `nested${path.sep}b.txt`)).rejects.toThrow('single file name');
  });

  it('denies remote-image fetching by default before URL parsing or fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(new NativeFileGateway().fetchRemoteImage('not a URL')).rejects.toThrow('Remote image fetch denied.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects URL credentials and invalid authority admissions without exposing the input URL', async () => {
    const fetchMock = vi.fn();
    const authority = {
      admitRemoteImageFetch: vi.fn().mockResolvedValue({ canonicalUrl: 'https://other.example/image.png' }),
    };
    vi.stubGlobal('fetch', fetchMock);
    const gateway = new NativeFileGateway(authority);

    await expect(gateway.fetchRemoteImage('https://user:token@images.example/a.png')).rejects.toThrow(
      'Remote image fetch denied.'
    );
    await expect(gateway.fetchRemoteImage('https://images.example/a.png')).rejects.toThrow(
      'Remote image fetch denied.'
    );
    expect(authority.admitRemoteImageFetch).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('redacts authority failures and does not fetch an untrusted destination', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      new NativeFileGateway({
        admitRemoteImageFetch: vi.fn().mockRejectedValue(new Error('token=super-secret')),
      }).fetchRemoteImage('https://images.example/a.png?token=private')
    ).rejects.toThrow('Remote image fetch denied.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('redacts remote transport failures after an authority admission', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('request failed for ?token=super-secret'));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = new NativeFileGateway({
      admitRemoteImageFetch: async (destination) => ({ canonicalUrl: destination.canonicalUrl }),
    });

    await expect(gateway.fetchRemoteImage('https://images.example/a.png?token=private')).rejects.toThrow(
      'Remote image fetch failed.'
    );
  });

  it('fetches only the exact canonical destination admitted by Main authority', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(Uint8Array.from([1, 2, 3]), { headers: { 'content-type': 'image/png; charset=binary' } })
      );
    vi.stubGlobal('fetch', fetchMock);
    const gateway = new NativeFileGateway({
      admitRemoteImageFetch: async (destination) => ({ canonicalUrl: destination.canonicalUrl }),
    });

    await expect(gateway.fetchRemoteImage('https://images.example/a.png')).resolves.toBe('data:image/png;base64,AQID');
    expect(fetchMock).toHaveBeenCalledWith('https://images.example/a.png', { redirect: 'error' });
  });
});

const gatewayWrite = async (root: string, relative: string, content: string): Promise<void> => {
  const gateway = new NativeFileGateway();
  await gateway.writeText(path.join(root, relative), content);
};
