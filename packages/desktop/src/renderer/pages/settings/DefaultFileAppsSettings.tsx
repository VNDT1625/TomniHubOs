import { Alert, Button, Input, Select, Spin } from '@arco-design/web-react';
import React, { useEffect, useMemo, useState } from 'react';
import type {
  FileEditorCandidate,
  FileAssociationSettings,
  FileOpener,
} from '@/renderer/pages/integrations/fileViewer/fileAssociations';
import {
  editorsFromListings,
  fileExtension,
  loadFileAssociations,
  openerFor,
  saveFileAssociations,
} from '@/renderer/pages/integrations/fileViewer/fileAssociations';
import { packageClient } from '@/renderer/pages/hub/packageClient';
import type { PackageListing } from '@/common/packages';

const SUGGESTED_EXTENSIONS = ['.docx', '.xlsx', '.pptx', '.pdf', '.md', '.txt', '.png', '.jpg', '.csv'];
const LABELS: Record<string, string> = {
  '.docx': 'Document',
  '.xlsx': 'Spreadsheet',
  '.pptx': 'Presentation',
  '.pdf': 'PDF',
  '.md': 'Markdown',
  '.txt': 'Text',
  '.png': 'Image',
  '.jpg': 'Image',
  '.csv': 'CSV',
};

const optionsFor = (editors: FileEditorCandidate[], forEdit: boolean) => [
  { value: 'quick-view', label: forEdit ? 'None (Quick View only)' : 'Quick View' },
  ...(!forEdit
    ? [
        { value: 'system', label: 'System default app' },
        { value: 'ask', label: 'Ask every time' },
      ]
    : []),
  ...editors.map((editor) => ({ value: editor.opener, label: editor.name })),
];

/** Settings → Application → File defaults, driven by *installed and enabled* packages. */
const DefaultFileAppsSettings: React.FC = () => {
  const [settings, setSettings] = useState<FileAssociationSettings | null>(null);
  const [installed, setInstalled] = useState<PackageListing[]>([]);
  const [customExtension, setCustomExtension] = useState('');
  const [extraExtensions, setExtraExtensions] = useState<string[]>([]);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      loadFileAssociations(),
      packageClient.list({ type: 'app', installedOnly: true }).catch((): PackageListing[] => []),
    ])
      .then(([saved, listings]) => {
        if (!active) return;
        setSettings(saved);
        setInstalled(listings);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const extensions = useMemo(
    () =>
      [
        ...new Set([
          ...SUGGESTED_EXTENSIONS,
          ...Object.keys(settings?.defaults ?? {}),
          ...Object.keys(settings?.editors ?? {}),
          ...extraExtensions,
        ]),
      ].toSorted(),
    [settings, extraExtensions]
  );

  const update = (extension: string, field: 'defaults' | 'editors', value: FileOpener): void => {
    if (!settings) return;
    const next: FileAssociationSettings = {
      defaults: { ...settings.defaults },
      editors: { ...settings.editors },
      declined: { ...settings.declined },
    };
    if (value === 'quick-view') delete next[field][extension];
    else next[field][extension] = value;
    setSettings(next);
    setError(false);
    void saveFileAssociations(next).catch(() => setError(true));
  };

  const addExtension = (): void => {
    const value = customExtension.trim().toLowerCase();
    if (fileExtension('test' + value) !== value) {
      setError(true);
      return;
    }
    setExtraExtensions((current) => [...new Set([...current, value])]);
    setCustomExtension('');
    setError(false);
  };

  return (
    <section aria-label='Default file applications' data-testid='default-file-apps' data-tomny-guide='settings.display.defaultApps' className='settings-panel'>
      <h2 className='settings-panel__heading'>Default apps for files</h2>
      <p style={{ opacity: 0.7, marginBottom: 14 }}>
        Double-click opens Quick View until you choose otherwise. Installing an app never changes your default.
      </p>
      {error && <Alert type='error' content='Unable to load or save file preferences. Please retry.' />}
      {!settings ? (
        <Spin />
      ) : (
        <>
          <div
            className='settings-file-apps-grid settings-list-scroll'
            role='region'
            tabIndex={0}
            aria-label='Default file applications'
          >
            <strong>File type</strong>
            <strong>Open on double-click</strong>
            <strong>Preferred editor</strong>
            {extensions.map((extension) => {
              const editors = editorsFromListings(installed, extension);
              const options = optionsFor(editors, false);
              const editorOptions = optionsFor(editors, true);
              const savedOpener = openerFor(settings, extension);
              const savedEditor = settings.editors[extension] ?? 'quick-view';
              // Preserve missing associations in the UI without treating uninstalled apps as installed.
              if (!options.some((item) => item.value === savedOpener))
                options.push({ value: savedOpener, label: 'Unavailable (opens Quick View)' });
              if (!editorOptions.some((item) => item.value === savedEditor))
                editorOptions.push({ value: savedEditor, label: 'Unavailable' });
              return (
                <div className='settings-file-apps-row' key={extension}>
                  <span title={LABELS[extension] ?? 'File'}>
                    <strong>{extension}</strong> <small>{LABELS[extension]}</small>
                  </span>
                  <Select
                    size='small'
                    value={savedOpener}
                    options={options}
                    onChange={(v) => update(extension, 'defaults', v as FileOpener)}
                  />
                  <Select
                    size='small'
                    value={savedEditor}
                    options={editorOptions}
                    onChange={(v) => update(extension, 'editors', v as FileOpener)}
                  />
                </div>
              );
            })}
          </div>
          <div className='settings-action-strip mt-16px'>
            <Input
              style={{ maxWidth: 170 }}
              value={customExtension}
              placeholder='.custom'
              aria-label='Add file extension'
              onChange={setCustomExtension}
              onPressEnter={addExtension}
            />
            <Button onClick={addExtension}>Add file type</Button>
          </div>
          <p style={{ opacity: 0.7, marginTop: 12 }}>
            “Open with” is always available in Quick View. Only compatible, installed Package Apps are selectable.
          </p>
        </>
      )}
    </section>
  );
};
export default DefaultFileAppsSettings;
