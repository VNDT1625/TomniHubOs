/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import type { RichUiKnowledge } from './richUiSpec';
import { emitter } from '@/renderer/utils/emitter';
import { openExternalUrl } from '@/renderer/utils/platform';

/** All external locations are constructed/validated by the host.
 * Model-authored embed HTML, player code, autoplay and arbitrary iframe URLs
 * are never admitted. A provider may still block embedding at runtime.
 */
export const videoEmbedUrl = (provider: 'youtube' | 'vimeo', id: string): string =>
  provider === 'youtube'
    ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=0&rel=0`
    : `https://player.vimeo.com/video/${id}?autoplay=0`;
export const videoWatchUrl = (provider: 'youtube' | 'vimeo', id: string): string =>
  provider === 'youtube' ? `https://www.youtube.com/watch?v=${id}` : `https://vimeo.com/${id}`;

const openKnowledgeLink = (event: React.MouseEvent<HTMLAnchorElement>, url: string): void => {
  event.preventDefault();
  void openExternalUrl(url).catch((): void => {});
};

const KnowledgeExperience: React.FC<{ knowledge: RichUiKnowledge }> = ({ knowledge }) => {
  const [video, setVideo] = React.useState<number | null>(null);
  const [concept, setConcept] = React.useState<number | null>(null);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const videoRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (video === null) return;
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setVideo(null); };
    document.addEventListener('keydown', esc);
    dialogRef.current?.focus();
    return () => { document.removeEventListener('keydown', esc); videoRef.current?.focus(); };
  }, [video]);

    const renderIntro = () => {
    const value = knowledge.intro ?? '';
    // [[Concept]] becomes a clickable native explanation only when the same
    // term exists in the validated concept list. No Markdown HTML or JS.
    return value.split(/(\[\[[^\]]{1,65}\]\])/gu).map((part, index) => {
      const match = /^\[\[([^\]]{1,65})\]\]$/u.exec(part);
      const found = match ? knowledge.concepts.findIndex((item) => item.term === match[1]) : -1;
      return found < 0 ? <React.Fragment key={index}>{part}</React.Fragment> :
        <button type='button' key={index} className='tomni-knowledge-inline-concept'
          aria-expanded={concept === found} onClick={() => setConcept(concept === found ? null : found)}>
          {match![1]}
        </button>;
    });
  };
  const chosenVideo = video === null ? undefined : knowledge.videos[video];
  return <section className='tomni-knowledge' data-testid='tomni-knowledge'>
    {knowledge.intro && <p className='tomni-knowledge-intro'>{renderIntro()}</p>}
    {!!knowledge.concepts.length && <div className='tomni-knowledge-concepts'>
      <strong>Khái niệm liên quan</strong>
      <div className='tomni-knowledge-concept-links'>
        {knowledge.concepts.map((item, i) => <button type='button' key={i}
          aria-expanded={concept === i} onClick={() => setConcept(concept === i ? null : i)}>
          {item.term}
        </button>)}
      </div>
      {concept !== null && <article className='tomni-knowledge-concept-detail' data-testid='knowledge-concept'>
        <strong>{knowledge.concepts[concept].term}</strong>
        <p>{knowledge.concepts[concept].definition}</p>
        {knowledge.concepts[concept].body && <div className='tomni-knowledge-concept-body'>
          {knowledge.concepts[concept].body.split(/\n\n+/u).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        </div>}
        {knowledge.concepts[concept].sourceUrl &&
          <a href={knowledge.concepts[concept].sourceUrl} target='_blank' rel='noreferrer noopener'
            onClick={(event) => openKnowledgeLink(event, knowledge.concepts[concept].sourceUrl!)}>Nguồn giải thích</a>}
      </article>}
    </div>}
    {!!knowledge.videos.length && <div className='tomni-knowledge-videos'>
      <strong>Video minh họa</strong>
      <div className='tomni-knowledge-video-list'>
        {knowledge.videos.map((item, i) => <article key={i} className='tomni-knowledge-video'>
          <div className='tomni-knowledge-video-meta'>
            <strong>{item.title}</strong>
            <small>{item.provider === 'youtube' ? 'YouTube' : 'Vimeo'} · Liên kết ngoài</small>
            {item.note && <p>{item.note}</p>}
          </div>
          <button type='button' ref={i === video ? videoRef : undefined}
            onClick={() => setVideo(i)} aria-label={`Xem nhanh: ${item.title}`}>▶ Xem nhanh</button>
          <a href={videoWatchUrl(item.provider, item.id)} target='_blank' rel='noreferrer noopener'
            onClick={(event) => openKnowledgeLink(event, videoWatchUrl(item.provider, item.id))}>Mở video gốc</a>
        </article>)}
      </div>
    </div>}
    {!!knowledge.sources.length && <details className='tomni-knowledge-sources' data-testid='knowledge-sources'>
      <summary>Nguồn tham khảo ({knowledge.sources.length})</summary>
      <ol>{knowledge.sources.map((item, i) => <li key={i}>
        <a href={item.url} target='_blank' rel='noreferrer noopener' onClick={(event) => openKnowledgeLink(event, item.url)}>{item.title}</a>
        {item.supports && <p>{item.supports}</p>}
      </li>)}</ol>
      <small>Liên kết do agent cung cấp; chỉ coi là bằng chứng khi đã đối chiếu nội dung nguồn.</small>
    </details>}
    {!!knowledge.followUps.length && <div className='tomni-knowledge-followups'>
      <strong>Câu hỏi tìm hiểu tiếp</strong>
      <div>{knowledge.followUps.map((question, index) => <button type='button' key={index}
        onClick={() => emitter.emit('sendbox.fill', question)}
        title='Đưa câu hỏi vào ô chat để xem lại và gửi'>{question} <span aria-hidden='true'>⧉</span>
      </button>)}</div>
      <small>Nhấn để điền câu hỏi vào ô chat. Bạn kiểm tra lại rồi nhấn Gửi.</small>
    </div>}
    {chosenVideo && <div className='tomni-knowledge-modal' role='presentation'
      onMouseDown={(event) => { if (event.target === event.currentTarget) setVideo(null); }}>
      <div role='dialog' aria-modal='true' aria-label={chosenVideo.title} tabIndex={-1} ref={dialogRef}
        className='tomni-knowledge-dialog' data-testid='knowledge-video-dialog'>
        <header><strong>{chosenVideo.title}</strong><button type='button' onClick={() => setVideo(null)} aria-label='Đóng video'>×</button></header>
        <div className='tomni-knowledge-frame'>
          <iframe title={chosenVideo.title} src={videoEmbedUrl(chosenVideo.provider, chosenVideo.id)}
            sandbox='allow-scripts allow-same-origin allow-presentation allow-popups'
            allow='encrypted-media; picture-in-picture; fullscreen' allowFullScreen
            loading='lazy' referrerPolicy='strict-origin-when-cross-origin' />
        </div>
        <p>Video do nền tảng bên ngoài phát. Nếu không thể nhúng, hãy <a
          href={videoWatchUrl(chosenVideo.provider, chosenVideo.id)} target='_blank' rel='noreferrer noopener'
          onClick={(event) => openKnowledgeLink(event, videoWatchUrl(chosenVideo.provider, chosenVideo.id))}>xem tại nguồn</a>.</p>
      </div>
    </div>}
  </section>;
};

export default KnowledgeExperience;
