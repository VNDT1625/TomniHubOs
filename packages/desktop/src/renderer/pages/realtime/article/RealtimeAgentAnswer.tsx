import React from 'react';
import { browserPathForExternalUrl } from '../services/navigation';

type Props = { content: string; onOpenSource: (url: string) => void; allowedSources: readonly string[] };

/**
 * Lightweight, injection-safe answer formatting: source text remains React
 * text nodes, not HTML. Only HTTPS URLs explicitly present in the publisher
 * references can become Browser links. A matching link does not fact-check its claims.
 */
export const RealtimeAgentAnswer: React.FC<Props> = ({ content, onOpenSource, allowedSources }) => {
  const allowed = new Set(
    allowedSources.flatMap((source) => {
      const path = browserPathForExternalUrl(source);
      return path ? [new URL(source).href] : [];
    })
  );
  const lines = content.slice(0, 48_000).split('\n');
  const renderCitations = (line: string, index: number): React.ReactNode[] => {
    const elements: React.ReactNode[] = [];
    const pattern = /\[([^\]\n]{1,80})\]\((https:\/\/[^\s)]+)\)/gu;
    let cursor = 0;
    for (const match of line.matchAll(pattern)) {
      const offset = match.index;
      if (offset > cursor) elements.push(line.slice(cursor, offset));
      const label = match[1] ?? '';
      const url = match[2] ?? '';
      elements.push(
        browserPathForExternalUrl(url) && allowed.has(new URL(url).href) ? (
          <button
            key={`ref-${index}-${offset}`}
            type='button'
            className='realtime-agent-citation'
            onClick={() => onOpenSource(url)}
            title={url}
          >
            {label} ↗
          </button>
        ) : (
          match[0]
        )
      );
      cursor = offset + match[0].length;
    }
    if (cursor < line.length) elements.push(line.slice(cursor));
    return elements;
  };
  return (
    <div className='realtime-agent-markdown'>
      {lines.map((line, index) => {
        const heading = /^(#{1,3})\s+(.+)$/u.exec(line);
        if (heading) return <h3 key={index}>{renderCitations(heading[2]!, index)}</h3>;
        if (!line.trim()) return <div key={index} className='realtime-agent-spacer' aria-hidden='true' />;
        return <p key={index}>{renderCitations(line, index)}</p>;
      })}
    </div>
  );
};
