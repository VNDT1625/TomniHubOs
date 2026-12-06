/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */
import type { FileViewerDocument, FileViewerRef, HubFileErrorCode } from '@/common/integrations/library/libraryContracts';
import { explorerSize } from '@/renderer/pages/guid/HubHome/explorer/path';
import { Button, Dropdown, Menu, Modal } from '@arco-design/web-react';
import { AppWindow } from 'lucide-react';
import { FilePenLine, ChevronDown } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { FileAssociationSettings, FileEditorCandidate } from './fileAssociations';
import {
  fileExtension, findFileEditors, loadFileAssociations, openerFor, saveFileAssociations,
} from './fileAssociations';
import { PackageAppHost } from '@/renderer/pages/hub/PackageAppHost';
import { FileViewerBody } from './FileViewerBody';
import { LIBRARY_ROUTE, parseFileViewerSearch } from './fileViewerRoute';

type ViewState =
  | { status: 'loading' }
  | { status: 'ready'; document: FileViewerDocument }
  | { status: 'error'; code: HubFileErrorCode };

const errorKey = (code: HubFileErrorCode): string =>
  code === 'NOT_FOUND'
    ? 'guid.hubHome.fileViewer.errors.notFound'
    : code === 'DENIED'
      ? 'guid.hubHome.fileViewer.errors.denied'
      : 'guid.hubHome.fileViewer.errors.generic';

/** Core Quick View is independent of optional Package Apps; only Main can issue an editor launch token. */
const FileViewerPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const ref: FileViewerRef | null = useMemo(() => parseFileViewerSearch(params), [params]);
  const refKey = ref ? `${ref.kind}:${ref.id}` : '';
    const fromDefaultOpen = params.get('open') === 'default';
  const fromChooseOpen = params.get('open') === 'ask';
  const [state, setState] = useState<ViewState>({ status: 'loading' });
  const [added, setAdded] = useState(false);
  const [actionError, setActionError] = useState<HubFileErrorCode | null>(null);
  const [preferences, setPreferences] = useState<FileAssociationSettings | null>(null);
  const [editors, setEditors] = useState<FileEditorCandidate[]>([]);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [pendingEditor, setPendingEditor] = useState<FileEditorCandidate | null>(null);
    const [openingEditor, setOpeningEditor] = useState(false);
  const [inlineEditor, setInlineEditor] = useState<{ editor: FileEditorCandidate; launchId: string } | null>(null);
  const autoOpenAttempted = useRef('');

  useEffect(() => {
    let current = true;
    setAdded(false);
    setActionError(null);
    setPreferences(null);
        setEditors([]);
    setInlineEditor(null);
    autoOpenAttempted.current = '';
    const api = window.electronAPI?.fileViewer;
    if (!ref || !api) {
      setState({ status: 'error', code: ref ? 'IO_ERROR' : 'INVALID_REQUEST' });
      return undefined;
    }
    setState({ status: 'loading' });
    void api.read({ ref }).then((result) => {
      if (!current) return;
      setState(result.ok === false ? { status: 'error', code: result.code } : { status: 'ready', document: result.data });
    }).catch(() => {
      if (current) setState({ status: 'error', code: 'IO_ERROR' });
    });
    return () => { current = false; };
    // The value of ref, rather than its object identity, drives this effect.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [refKey]);

  const viewed = state.status === 'ready' ? state.document : undefined;
  const ext = viewed?.extension ? fileExtension('file.' + viewed.extension.replace(/^\./, '')) : (viewed ? fileExtension(viewed.name) : '');

  useEffect(() => {
    if (!viewed) return;
    let active = true;
    void Promise.all([loadFileAssociations(), findFileEditors(ext)])
      .then(([settings, candidates]) => {
        if (!active) return;
        setPreferences(settings);
                setEditors(candidates.filter((candidate) => viewed.sizeBytes <= 32 * 1024 * 1024 &&
          (candidate.maxBytes === undefined || viewed.sizeBytes <= candidate.maxBytes)));
      })
      .catch(() => {
        if (!active) return;
        setPreferences({ defaults: {}, editors: {}, declined: {} });
        setEditors([]);
      });
    return () => { active = false; };
  }, [refKey, ext, viewed?.name]);

  const goBack = useCallback(() => {
    if (ref?.kind === 'library') navigate(LIBRARY_ROUTE);
    else navigate(-1);
  }, [navigate, ref]);

  const openExternal = useCallback(() => {
    if (!ref) return;
    setActionError(null);
    void window.electronAPI?.fileViewer?.openExternal({ ref }).then((result) => {
      if (result.ok === false) setActionError(result.code);
    }).catch(() => setActionError('IO_ERROR'));
  }, [ref]);

  const addToLibrary = useCallback(() => {
    if (ref?.kind !== 'view') return;
    setActionError(null);
    void window.electronAPI?.library?.addFromView({ viewId: ref.id }).then((result) => {
      if (result.ok === false) setActionError(result.code);
      else setAdded(true);
    }).catch(() => setActionError('IO_ERROR'));
  }, [ref]);

      const launchEditor = useCallback(async (editor: FileEditorCandidate): Promise<void> => {
    if (!ref || openingEditor) return;
    const api = window.electronAPI?.fileViewer;
    if (!api?.prepareEditor) {
      setActionError('IO_ERROR');
      return;
    }
    setActionError(null);
    setOpeningEditor(true);
    try {
      const result = await api.prepareEditor({ ref, packageId: editor.packageId, moduleId: editor.moduleId });
      if (result.ok === false) {
        setActionError(result.code);
        return;
      }
                  // Mount the package in the current Hub centre; never switch to an external window or /apps page.
      setInlineEditor({ editor, launchId: result.data.launchId });
    } catch {
      setActionError('IO_ERROR');
    } finally {
      setOpeningEditor(false);
    }
    }, [ref, openingEditor]);

  useEffect(() => {
            const requestKey = `${refKey}:${fromChooseOpen ? 'ask' : 'default'}`;
    if ((!fromDefaultOpen && !fromChooseOpen) || !viewed || !preferences || autoOpenAttempted.current === requestKey) return;
    autoOpenAttempted.current = requestKey;
    if (fromChooseOpen) { setChooserOpen(true); return; }
    const choice = openerFor(preferences, ext);
    const candidate = editors.find((item) => item.opener === choice);
            if (candidate) void launchEditor(candidate);
    else if (choice === 'ask') setChooserOpen(true);
    // A removed/disabled default never causes an uncontrolled app launch.
    // The user keeps a read-only Quick View and can select another editor.
    }, [fromDefaultOpen, fromChooseOpen, viewed, preferences, editors, refKey, ext, launchEditor]);

  const preferred = editors.find((item) => item.opener === preferences?.editors[ext]) ??
    (editors.length === 1 ? editors[0] : undefined);

  const requestEditor = (candidate: FileEditorCandidate): void => {
    setChooserOpen(false);
    if (!preferences || preferences.declined[ext] === candidate.opener ||
      openerFor(preferences, ext) === candidate.opener) {
      void launchEditor(candidate);
      return;
    }
        setPendingEditor(candidate);
  };

  const confirmDefault = (setDefault: boolean): void => {
    if (!pendingEditor || !preferences) return;
    const editor = pendingEditor;
    const next: FileAssociationSettings = {
      defaults: { ...preferences.defaults },
      editors: { ...preferences.editors, [ext]: editor.opener },
      declined: { ...preferences.declined },
    };
    if (setDefault) {
      next.defaults[ext] = editor.opener;
      delete next.declined[ext];
    } else {
      next.declined[ext] = editor.opener;
    }
    setPendingEditor(null);
    setPreferences(next);
    void saveFileAssociations(next).catch(() => setActionError('IO_ERROR'));
    void launchEditor(editor);
  };

  const menu = (
    <Menu onClickMenuItem={(value) => {
      const chosen = editors.find((item) => item.opener === value);
      if (chosen) requestEditor(chosen);
    }}>
            {editors.map((editor) => <Menu.Item key={editor.opener}><AppWindow size={14} /> {editor.name}{editor.fidelity === 'partial' ? ' (may lose formatting)' : ''}</Menu.Item>)}
    </Menu>
  );

  return (
    <div className='hub-page hub-fv' data-testid='hub-file-viewer'>
      <header className='hub-fv-bar'>
        <Button type='secondary' size='small' onClick={goBack} data-testid='file-viewer-back'>
          {t(ref?.kind === 'library' ? 'guid.hubHome.fileViewer.backToLibrary' : 'guid.hubHome.fileViewer.back')}
        </Button>
        <div className='hub-fv-title'>
          <h1>{viewed?.name ?? ''}</h1>
          {viewed && <p>{explorerSize(viewed.sizeBytes)}</p>}
        </div>
        <div className='hub-fv-actions'>
          {viewed && editors.length > 0 && (
            <div style={{ display: 'flex', gap: 2 }} data-testid='file-viewer-editor-actions'>
              <Button size='small' type='primary' loading={openingEditor}
                onClick={() => preferred ? requestEditor(preferred) : setChooserOpen(true)}
                data-testid='file-viewer-edit'>
                                <FilePenLine size={14} aria-hidden='true' />                  Edit {preferred && <AppWindow size={14} aria-hidden='true' />} {preferred?.name ?? ''}
              </Button>
              <Dropdown trigger='click' droplist={menu}>
                <Button type='secondary' size='small' aria-label='Choose editor' data-testid='file-viewer-editor-menu'><ChevronDown size={14} aria-hidden='true' /></Button>
              </Dropdown>
            </div>
          )}
          {ref?.kind === 'view' && viewed && (
            <Button type='secondary' size='small' disabled={added} onClick={addToLibrary}>
              {t(added ? 'guid.hubHome.fileViewer.addedToLibrary' : 'guid.hubHome.fileViewer.addToLibrary')}
            </Button>
          )}
          {viewed?.canOpenExternal && (
            <Button type='secondary' size='small' onClick={openExternal}>
              {t('guid.hubHome.fileViewer.openExternal')}
            </Button>
          )}
        </div>
      </header>
      {actionError && <p className='hub-fv-notice hub-fv-notice--bad' role='alert'>{t(errorKey(actionError))}</p>}
      {state.status === 'loading' && <p className='hub-fv-notice' role='status'>{t('guid.hubHome.fileViewer.loading')}</p>}
      {state.status === 'error' && <p className='hub-fv-notice hub-fv-notice--bad' role='alert'>{t(errorKey(state.code))}</p>}
            {inlineEditor ? (
        <div className='hub-fv-inline-editor' data-testid='hub-inline-file-editor'>
          <Button type='secondary' size='small' onClick={() => setInlineEditor(null)}>
            Back to Quick View
          </Button>
          <PackageAppHost key={`${inlineEditor.editor.opener}:${inlineEditor.launchId}`}
            packageId={inlineEditor.editor.packageId} moduleId={inlineEditor.editor.moduleId}
            fileLaunchId={inlineEditor.launchId} allowSandboxedWeb onBack={() => setInlineEditor(null)} />
        </div>
      ) : viewed && <FileViewerBody name={viewed.name} content={viewed.content} />}
      <Modal visible={chooserOpen} title='Open with' footer={null} onCancel={() => setChooserOpen(false)}>
        {editors.length === 0 ? <p>No compatible editor is installed. Quick View is still available.</p> :
          editors.map((editor) => <Button key={editor.opener} long style={{ marginBottom: 8 }}
            onClick={() => requestEditor(editor)}>{editor.name}{editor.fidelity === 'partial' ? ' (may lose formatting)' : ''}</Button>)}
        {viewed?.canOpenExternal && <Button long type='secondary' onClick={() => { setChooserOpen(false); openExternal(); }}>System application</Button>}
      </Modal>
      <Modal visible={pendingEditor !== null} title='Set default app for this file type?' footer={null}
        onCancel={() => confirmDefault(false)}>
        <p>Open {ext} files with {pendingEditor?.name} on double-click instead of Quick View?</p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <Button onClick={() => confirmDefault(false)}>Keep Quick View</Button>
          <Button type='primary' onClick={() => confirmDefault(true)}>Set as default</Button>
        </div>
      </Modal>
    </div>
  );
};

export default FileViewerPage;
