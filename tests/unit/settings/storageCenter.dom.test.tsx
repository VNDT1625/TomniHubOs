import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  getSummary: vi.fn(),
  getPolicy: vi.fn(),
  previewCleanup: vi.fn(),
    updatePolicy: vi.fn(),
  analyzeFolder: vi.fn(),
    openNativePage: vi.fn(),
  analyzeDisk: vi.fn(),
  measureApp: vi.fn(),
  uninstallApp: vi.fn(),
  emptyRecycleBin: vi.fn(),
  cleanTemp: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    storageCenter: {
      getSummary: { invoke: mocks.getSummary },
      getPolicy: { invoke: mocks.getPolicy },
      previewCleanup: { invoke: mocks.previewCleanup },
            updatePolicy: { invoke: mocks.updatePolicy },
      analyzeFolder: { invoke: mocks.analyzeFolder },
            openNativePage: { invoke: mocks.openNativePage },
      analyzeDisk: { invoke: mocks.analyzeDisk },
      measureApp: { invoke: mocks.measureApp },
      uninstallApp: { invoke: mocks.uninstallApp },
      emptyRecycleBin: { invoke: mocks.emptyRecycleBin },
      cleanTemp: { invoke: mocks.cleanTemp },
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => `${key}${options?.bytes ? `:${options.bytes}` : ''}`,
  }),
}));

vi.mock('@/renderer/pages/settings/ResourceSettings/components/SectionCard', () => ({
  default: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));

import StorageCenter from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent/StorageCenter';

describe('StorageCenter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSummary.mockResolvedValue({
      totalBytes: 1536,
      categories: [{ category: 'technicalCache', bytes: 1024, files: 2, state: 'ready' }],
    });
    mocks.getPolicy.mockResolvedValue({
      version: 1,
      automaticCleanup: true,
      lowDiskWatermarkBytes: 2_000_000_000,
      categories: {
        technicalCache: { management: 'ttl-managed', retentionDays: 14 },
        models: { management: 'lru-managed', quotaBytes: 20_000_000_000 },
        adapters: { management: 'lru-managed', quotaBytes: 5_000_000_000 },
        packageDownloads: { management: 'lru-managed', quotaBytes: 5_000_000_000 },
        logs: { management: 'ttl-managed', retentionDays: 30 },
        worktrees: { management: 'inspect-only' },
        userData: { management: 'protected' },
      },
    });
    mocks.previewCleanup.mockResolvedValue({ candidates: [], reclaimableBytes: 0 });
    mocks.updatePolicy.mockResolvedValue(undefined);
  });

  it('renders managed usage and an explicit protected-data guarantee', async () => {
    render(<StorageCenter isDesktop />);

    await waitFor(() => expect(screen.getByText('storage.title')).toBeInTheDocument());
    expect(screen.getByText('2 KB')).toBeInTheDocument();
    expect(screen.getByText('storage.category.technicalCache')).toBeInTheDocument();
    expect(screen.getByText('storage.protectionNotice')).toBeInTheDocument();
    expect(mocks.previewCleanup).toHaveBeenCalled();
  });

    it('shows fixed-drive capacity and searchable installed apps without inventing unknown sizes', async () => {
    mocks.getSummary.mockResolvedValue({
      totalBytes: 1536, categories: [],
      host: { sampledAt: 1, source: 'windows-registry-cim', appsPartial: false,
        disks: [{ mount: 'C:', totalBytes: 4096, freeBytes: 1024 }],
        apps: [{ name: 'Example editor', publisher: 'Test', version: '1', estimatedBytes: 2048 },
          { name: 'Unknown app', publisher: '', version: '', estimatedBytes: null }],
      },
    });
    render(<StorageCenter isDesktop />);
    expect(await screen.findByRole('progressbar', { name: 'C:' })).toHaveAttribute('aria-valuenow', '75');
    fireEvent.click(screen.getByRole('button', { name: 'storage.hostExpand' }));
    expect(screen.getByText('Example editor')).toBeInTheDocument();
    expect(screen.getByText('Unknown app')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'storage.hostSearch' }), { target: { value: 'Unknown' } });
    expect(screen.queryByText('Example editor')).toBeNull();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

    it('renders selected-folder analysis and opens the fixed Windows apps page', async () => {
    mocks.getSummary.mockResolvedValue({ totalBytes: 1536, categories: [],
      host: { sampledAt: 1, source: 'windows-registry-cim', appsPartial: false,
        disks: [{ mount: 'C:', totalBytes: 4096, freeBytes: 1024 }], apps: [] },
      history: [{ sampledAt: 1, disks: [{ mount: 'C:', totalBytes: 4096, freeBytes: 1024 }] }],
    });
    mocks.analyzeFolder.mockResolvedValue({
      sampledAt: 1, files: 2, bytes: 4096, partial: true, skipped: 1,
      categories: [{ category: 'documents', files: 2, bytes: 4096 }],
      folders: [{ name: 'docs', bytes: 4096 }],
      largeFiles: [{ name: 'docs/example.pdf', bytes: 2048 }],
      duplicateGroups: [{ bytesEach: 2048, files: ['docs/example.pdf','copy.pdf'] }],
      duplicatePotentialBytes: 2048, duplicatePartial: false,
    });
    mocks.openNativePage.mockResolvedValue(true);
    render(<StorageCenter isDesktop />);
    fireEvent.click(await screen.findByRole('button', { name: 'storage.chooseFolder' }));
    expect(await screen.findByText('Documents')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'storage.analysisLarge' }));
    expect(screen.getByText('docs/example.pdf')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'storage.analysisDuplicates' }));
    expect(screen.getByText('copy.pdf')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'storage.manageApps' }));
    expect(mocks.openNativePage).toHaveBeenCalledWith({ page: 'apps' });
    expect(screen.getByText('storage.storageHistory')).toBeInTheDocument();
  });

    it('routes disk scan, app measurement and recycle requests through the native providers', async () => {
    const id='a'.repeat(64);
    mocks.getSummary.mockResolvedValue({totalBytes:1536,categories:[],host:{sampledAt:1,source:'windows-registry-cim',appsPartial:false,
      disks:[{mount:'C:',totalBytes:4096,freeBytes:1024}],
      apps:[{id,name:'Example editor',publisher:'Vendor',version:'1',estimatedBytes:512,canMeasure:true,canUninstall:true}]}});
    mocks.analyzeDisk.mockResolvedValue({mount:'C:',totalBytes:4096,freeBytes:1024,scannedBytes:2048,unclassifiedBytes:1024,partial:true,categories:[],folders:[]});
    mocks.measureApp.mockResolvedValue({appId:id,name:'Example editor',measuredBytes:2048,files:2,partial:false,sampledAt:1,userDataBytes:1024,userDataPartial:false});
    mocks.uninstallApp.mockResolvedValue({state:'cancelled'});
    mocks.emptyRecycleBin.mockResolvedValue({state:'cancelled'});
    mocks.cleanTemp.mockResolvedValue({state:'cancelled'});
    render(<StorageCenter isDesktop/>);
    fireEvent.click(await screen.findByRole('button',{name:'storage.scanDisk'}));
    expect(await screen.findByText(/storage.scannedBytes/)).toBeInTheDocument();
    expect(mocks.analyzeDisk).toHaveBeenCalledWith({mount:'C:'});
    fireEvent.click(screen.getByRole('button',{name:'storage.hostExpand'}));
    fireEvent.click(screen.getByRole('button',{name:'storage.measureApp'}));
    expect(await screen.findByText(/storage.measuredInstall/)).toBeInTheDocument();
    expect(screen.getByText(/storage.measuredData/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'storage.uninstallApp'}));
    await waitFor(()=>expect(mocks.uninstallApp).toHaveBeenCalledWith({id}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'storage.emptyRecycle'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'storage.emptyRecycle'}));
    await waitFor(()=>expect(mocks.emptyRecycleBin).toHaveBeenCalledWith({mount:'C:'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'storage.cleanUserTemp'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'storage.cleanUserTemp'}));
    expect(mocks.cleanTemp).toHaveBeenCalled();
  });
  it('does not query Storage Center from a non-desktop surface', () => {
    render(<StorageCenter isDesktop={false} />);
    expect(mocks.getSummary).not.toHaveBeenCalled();
    expect(screen.queryByText('storage.title')).not.toBeInTheDocument();
  });
});
