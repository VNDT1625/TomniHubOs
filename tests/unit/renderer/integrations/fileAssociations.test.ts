import { describe, expect, it } from 'vitest';
import type { PackageListing } from '@/common/packages';
import {
  editorsFromListings, fileExtension, normalizeFileAssociations, openerFor, openerIdentity,
} from '@/renderer/pages/integrations/fileViewer/fileAssociations';

const documentListing = (overrides: Partial<PackageListing> = {}): PackageListing => ({
  manifest: { id: 'com.tomni.document-studio' } as PackageListing['manifest'],
  installedManifest: {
    id: 'com.tomni.document-studio',
    modules: [{ id: 'document', runtime: 'trusted-react' }],
  } as PackageListing['manifest'],
  installedTrust: 'signed-first-party',
  state: 'installed',
  enabled: true,
  compatible: true,
  delivery: 'downloaded-package',
  trust: 'signed-first-party',
  updateAvailable: false,
  ...overrides,
});

describe('file opening associations', () => {
  it('defaults every extension to Quick View and accepts multiple explicit mappings', () => {
    const settings = normalizeFileAssociations({
      defaults: { '.docx': 'package:com.tomni.document-studio:document', '.pdf': 'system', '.txt': 'ask' },
      editors: { '.docx': 'package:com.tomni.document-studio:document' },
      declined: {},
    });
    expect(openerFor(settings, '.md')).toBe('quick-view');
    expect(openerFor(settings, '.pdf')).toBe('system');
    expect(openerFor(settings, '.txt')).toBe('ask');
    expect(openerIdentity(openerFor(settings, '.docx'))).toEqual({
      packageId: 'com.tomni.document-studio', moduleId: 'document',
    });
  });

  it('ignores forged extensions and invalid preference shapes', () => {
    const settings = normalizeFileAssociations({
      defaults: { '../secrets': 'system', '.docx': 'javascript:alert(1)', '.pdf': 'quick-view' },
      editors: { '.pdf': 'package:;bad:unsafe' },
      declined: null,
    });
    expect(settings.defaults).toEqual({ '.pdf': 'quick-view' });
    expect(settings.editors).toEqual({});
    expect(fileExtension('notes.MD')).toBe('.md');
    expect(fileExtension('.env')).toBe('');
    expect(fileExtension('report.exe/../../bad')).toBe('');
  });

    it('recognizes signed installed declared file handlers, including more than one eligible app', () => {
    const a = documentListing({ installedManifest: {
      id: 'com.example.editor-one', name: 'Editor One', permissions: ['workspace.read', 'workspace.write'],
      modules: [{ id: 'editor', runtime: 'trusted-react' }],
      contributions: { version: 1, fileHandlers: [{ id: 'doc', moduleId: 'editor', apiVersion: 1,
        types: [{ extensions: ['.docx'], actions: ['view', 'edit'], fidelity: 'full', maxBytes: 2000000 }] }] },
    } as PackageListing['manifest'] });
    const b = documentListing({ installedManifest: {
      ...(a.installedManifest as PackageListing['manifest']), id: 'com.example.editor-two', name: 'Editor Two',
    } });
    expect(editorsFromListings([a, b], '.docx').map((item) => item.name)).toEqual(['Editor One', 'Editor Two']);
    expect(editorsFromListings([a, b], '.pdf')).toEqual([]);
    expect(editorsFromListings([a, b], '.exe')).toEqual([]);
  });

  it('only exposes the enabled, compatible signed first-party document editor', () => {
    const present = editorsFromListings([documentListing()], '.docx');
    expect(present).toHaveLength(1);
    expect(present[0]?.name).toBe('Tomny Editor');
    expect(editorsFromListings([documentListing({ enabled: false })], '.docx')).toEqual([]);
    expect(editorsFromListings([documentListing({ revoked: true })], '.docx')).toEqual([]);
    expect(editorsFromListings([documentListing({ installedTrust: 'unsigned-revoked' })], '.docx')).toEqual([]);
        expect(editorsFromListings([documentListing()], '.exe')).toEqual([]);
    expect(editorsFromListings([documentListing()], '.pdf')).toEqual([]);
  });
});
