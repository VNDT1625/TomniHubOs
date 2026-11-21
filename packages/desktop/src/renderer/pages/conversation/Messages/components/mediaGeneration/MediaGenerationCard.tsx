import { ipcBridge } from '@/common';
import type { GeneratedMediaKind, GeneratedMediaReference } from '@/common/chat/mediaGeneration';

import RemoteImageView from '@/renderer/components/Markdown/RemoteImageView';
import { openExternalUrl } from '@/renderer/utils/platform';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const MAX_INLINE_MEDIA_BYTES = 25 * 1024 * 1024;
const MIME: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
};

const MEDIA_LABELS: Record<GeneratedMediaKind, { key: string; fallback: string }> = {
  image: { key: 'messages.mediaGeneration.image', fallback: 'Creating image' },
  video: { key: 'messages.mediaGeneration.video', fallback: 'Creating video' },
  audio: { key: 'messages.mediaGeneration.audio', fallback: 'Creating audio' },
};

/** A visual projection of a real active agent turn, never a fake completed artifact. */
export const MediaGenerationPending: React.FC<{ kind: GeneratedMediaKind }> = ({ kind }) => {
  const { t } = useTranslation();
  return (
    <div
      className={'tomni-media-generation tomni-media-generation--' + kind}
      role='status'
      aria-live='polite'
      data-testid={'media-generation-' + kind}
    >
      <div className='tomni-media-generation__canvas' aria-hidden='true'>
        <span className='tomni-media-generation__glyph'>{kind === 'image' ? '✦' : kind === 'video' ? '▶' : '♫'}</span>
      </div>
      <div className='tomni-media-generation__caption'>
        <span className='tomni-media-generation__pulse' aria-hidden='true' />
        {t(MEDIA_LABELS[kind].key, { defaultValue: MEDIA_LABELS[kind].fallback })}
      </div>
    </div>
  );
};

const useLocalMediaObjectUrl = (path: string, workspace?: string): { url: string; unavailable: boolean } => {
  const [url, setUrl] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    setUrl('');
    setUnavailable(false);
    const extension = path.split('.').pop()?.toLowerCase() || '';
    const mimeType = MIME[extension];
    if (!mimeType || !isWithinWorkspace(path, workspace)) {
      setUnavailable(true);
      return;
    }
    void (async () => {
      try {
        // Main enforces the workspace boundary; reject large media before requesting bytes.
        const metadata = await ipcBridge.fs.getFileMetadata.invoke({ path, workspace });
        if (!metadata || metadata.size <= 0 || metadata.size > MAX_INLINE_MEDIA_BYTES)
          throw new Error('MEDIA_UNAVAILABLE');
        const base64 = await ipcBridge.fs.readFileBuffer.invoke({ path, workspace });
        if (!base64 || base64.length > MAX_INLINE_MEDIA_BYTES * 1.4) throw new Error('MEDIA_UNAVAILABLE');
        if (cancelled) return;
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
        if (!cancelled) setUrl(objectUrl);
      } catch {
        if (!cancelled) setUnavailable(true);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, workspace]);
  return { url, unavailable };
};

const MediaAudioVideo: React.FC<{ item: GeneratedMediaReference; workspace?: string }> = ({ item, workspace }) => {
  const { t } = useTranslation();
  const { url, unavailable } = useLocalMediaObjectUrl(item.remote ? '' : item.source, workspace);
  const label =
    item.kind === 'video'
      ? t('messages.mediaGeneration.videoReady', { defaultValue: 'Generated video' })
      : t('messages.mediaGeneration.audioReady', { defaultValue: 'Generated audio' });
  const sourceName = item.source.split(/[\\/]/).pop()?.split('?')[0] || label;
  return (
    <div className='tomni-media-result' data-testid={'media-result-' + item.kind}>
      <div className='tomni-media-result__header'>
        <span>{label}</span>
        <small>{sourceName}</small>
      </div>
      {url ? (
        item.kind === 'video' ? (
          <video src={url} controls preload='metadata' playsInline className='tomni-media-result__player' />
        ) : (
          <audio src={url} controls preload='metadata' className='tomni-media-result__audio' />
        )
      ) : (
        <span className='tomni-media-result__note'>
          {item.remote ? (
            <button type='button' onClick={() => void openExternalUrl(item.source)}>
              {t('messages.mediaGeneration.openMedia', { defaultValue: 'Open media' })}
            </button>
          ) : unavailable ? (
            t('messages.mediaGeneration.unavailable', {
              defaultValue: 'Preview unavailable — open the saved file from your workspace',
            })
          ) : (
            t('messages.mediaGeneration.loading', { defaultValue: 'Loading preview…' })
          )}
        </span>
      )}
    </div>
  );
};

const normalizeMediaPath = (value: string): string => value.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');

/** Gate untrusted CLI file paths to the current workspace before passing to Main. */
const isWithinWorkspace = (filePath: string, workspace?: string): boolean => {
  if (!workspace) return false;
  const path = normalizeMediaPath(filePath);
  const root = normalizeMediaPath(workspace);
  if (path.split('/').includes('..')) return false;
  return path.toLowerCase().startsWith(root.toLowerCase() + '/');
};

const LocalGeneratedImage: React.FC<{ path: string; workspace?: string; alt: string }> = ({ path, workspace, alt }) => {
  const { t } = useTranslation();
  const [dataUrl, setDataUrl] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setDataUrl('');
    setUnavailable(false);
    if (!isWithinWorkspace(path, workspace)) {
      setUnavailable(true);
      return;
    }
    void (async () => {
      try {
        const metadata = await ipcBridge.fs.getFileMetadata.invoke({ path, workspace });
        if (!metadata || metadata.size <= 0 || metadata.size > 12 * 1024 * 1024) throw new Error('IMAGE_UNAVAILABLE');
        const result = await ipcBridge.fs.getImageBase64.invoke({ path, workspace });
        if (!result || !/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(result) || result.length > 18_000_000)
          throw new Error('IMAGE_UNAVAILABLE');
        if (!cancelled) setDataUrl(result);
      } catch {
        if (!cancelled) setUnavailable(true);
      }
    })();
    return () => { cancelled = true; };
  }, [path, workspace]);
  if (unavailable) return <span className='tomni-media-result__note'>{t('messages.mediaGeneration.unavailable')}</span>;
  if (!dataUrl) return <span className='tomni-media-result__note'>{t('messages.mediaGeneration.loading')}</span>;
  return <img src={dataUrl} alt={alt} loading='lazy' />;
};

/** Media links are evidence, not permission to fetch or execute arbitrary renderer URLs. */
export const GeneratedMediaResult: React.FC<{ item: GeneratedMediaReference; workspace?: string }> = ({
  item,
  workspace,
}) => {
  const { t } = useTranslation();
  if (item.kind === 'image') {
    return (
      <div className='tomni-media-result tomni-media-result--image' data-testid='media-result-image'>
        {item.remote ? (
          <RemoteImageView src={item.source} alt={t('messages.liveImage.alt')} />
        ) : (
          <LocalGeneratedImage path={item.source} workspace={workspace} alt={t('messages.liveImage.alt')} />
        )}
      </div>
    );
  }
  return <MediaAudioVideo item={item} workspace={workspace} />;
};