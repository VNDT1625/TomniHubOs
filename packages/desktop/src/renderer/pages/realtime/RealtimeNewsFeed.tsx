import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, Radio, Rss, RefreshCw, Search, Newspaper, Clock3, Layers3, Globe2 } from 'lucide-react';
import type { NewsArticle } from './services/types';
import { RealtimeTranslationToolbar, TranslatedNewsText } from './RealtimeTranslation';
import { RealtimeSourceBoard } from './RealtimeSourceBoard';
import type { FollowedNewsSource } from './services/newsSourceSettings';

type Props = {
  onSelectArticle: (article: NewsArticle) => void;
  scrollRef?: React.Ref<HTMLDivElement>;
  articles: readonly NewsArticle[];
  status?: 'idle' | 'loading' | 'ready' | 'error';
  updatedAt?: string;
  error?: string;
  onRefresh?: () => void;
  sourceManager?: React.ReactNode;
    noSourcesEnabled?: boolean;
  followedSources?: readonly FollowedNewsSource[];
  layout?: 'latest' | 'sources';
  onLayoutChange?: (layout:'latest'|'sources')=>void;
  onSourceMove?: (fromId:string,toId:string)=>void;
};

const formatTime = (value: string | undefined, language: string) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(language, {dateStyle:'medium',timeStyle:'short'}) : '';
};
const sourceTone = (label: string): string => {
  const name = label.toLowerCase();
  if (/tech|hacker|github|verge|ai |openai|developer/.test(name)) return 'technology';
  if (/bbc|reuters|world|guardian|news/.test(name)) return 'world';
  return 'general';
};
export const RealtimeNewsFeed: React.FC<Props> = ({
    onSelectArticle, scrollRef, articles, status, updatedAt, error, onRefresh, sourceManager, noSourcesEnabled = false,
  followedSources, layout='latest', onLayoutChange, onSourceMove,
}) => {
  const { t, i18n } = useTranslation();
  const language = i18n.language || 'en';
  const vi = language.startsWith('vi');
  const [query,setQuery] = useState('');
  const [source,setSource] = useState('');
  const sources = useMemo(()=>[...new Set(articles.map(a=>a.category))], [articles]);
  const selectedSource = sources.includes(source) ? source : '';
  const filtered = useMemo(()=>articles.filter(a=>(!selectedSource||a.category===selectedSource) &&
    (a.title+' '+a.excerpt+' '+a.category).toLowerCase().includes(query.trim().toLowerCase())),[articles,selectedSource,query]);
  const featured = filtered[0];
  const rest = filtered.slice(1);
  const state = status==='loading'?'loading':error||status==='error'?'error':status==='ready'&&!noSourcesEnabled?'ready':'idle';
  const stateLabel = state==='loading'?t('news.refreshing'):state==='error'?t('news.hub.custom.failed'):state==='ready'?(vi?'Đã đồng bộ':'Synced'):(vi?'Chưa cập nhật':'Not updated');
  const meta = (article:NewsArticle) => <div className='realtime-story-meta'>
    <span className='realtime-story-source' data-tone={sourceTone(article.category)}><Rss size={12} aria-hidden='true' />{article.category}</span>
    {formatTime(article.publishedAt,language)&&<time dateTime={article.publishedAt}>{formatTime(article.publishedAt,language)}</time>}
  </div>;
  return (
    <main className='realtime-page realtime-editorial' data-testid='realtime-page'>
      <div className='realtime-layout realtime-layout--feed-only'>
        <section className='realtime-feed-scroll' ref={scrollRef} aria-label={t('news.hub.feedTitle')}>
          <header className='realtime-editorial-header'>
            <div className='realtime-editorial-topline'>
              <span className='realtime-eyebrow'><Radio size={16} aria-hidden='true' />{t('news.navTitle')}</span>
              <span className='realtime-sync-state' data-state={state}><i aria-hidden='true'/>{stateLabel}</span>
            </div>
            <div className='realtime-editorial-heading'>
              <div><h1>{t('news.hub.discover')}</h1><p>{t('news.hub.custom.newsDescription')}</p></div>
              <button type='button' className='realtime-primary-button realtime-refresh-button' onClick={onRefresh} disabled={!onRefresh||status==='loading'}>
                <RefreshCw size={16} aria-hidden='true' className={status==='loading'?'realtime-spin':undefined}/>{t('news.refresh')}
              </button>
            </div>
            <div className='realtime-overview'>
              <div><Newspaper size={18} aria-hidden='true'/><span><strong>{articles.length}</strong><small>{vi?'Bài viết đã tải':'Loaded articles'}</small></span></div>
              <div><Layers3 size={18} aria-hidden='true'/><span><strong>{sources.length}</strong><small>{vi?'Nguồn có bài viết':'Sources with articles'}</small></span></div>
              <div><Clock3 size={18} aria-hidden='true'/><span><strong>{updatedAt&&formatTime(updatedAt,language)?new Date(updatedAt).toLocaleTimeString(language,{hour:'2-digit',minute:'2-digit'}):'—'}</strong><small>{vi?'Lần cập nhật cuối':'Last update'}</small></span></div>
            </div>
          </header>
          <div className='realtime-feed-tools'>
            {sourceManager}
            <RealtimeTranslationToolbar />
          </div>
          {error&&<div className='realtime-warning' role='status'>{t('news.hub.custom.failed')} ({error})</div>}
          <div className='realtime-feed-heading'>
            <h2 className='realtime-section-title'>{t('news.hub.feedTitle')}</h2>
            <label className='realtime-feed-search'><Search size={16} aria-hidden='true'/><input type='search' aria-label={t('news.hub.custom.searchItems')} placeholder={t('news.hub.custom.searchItems')} value={query} onChange={e=>setQuery(e.target.value)}/></label>
          </div>
                    {onLayoutChange&&<div className='realtime-source-layout-switch' role='group' aria-label={vi?'Bố cục tin tức':'News layout'}>
            <button type='button' aria-pressed={layout==='latest'} onClick={()=>onLayoutChange('latest')}>{t('news.latestNews')}</button>
            <button type='button' aria-pressed={layout==='sources'} onClick={()=>onLayoutChange('sources')}>{vi?'Theo website':'By website'}</button>
          </div>}
          {layout==='sources'&&followedSources&&onSourceMove?<RealtimeSourceBoard sources={followedSources} articles={articles} query={query} loading={status==='loading'} onMove={onSourceMove} onSelectArticle={onSelectArticle}/>:<>
          {sources.length>1&&<div className='realtime-source-filters' role='group' aria-label={t('news.allSources')}>
            <button type='button' aria-pressed={!selectedSource} onClick={()=>setSource('')}>{t('news.category.all')}</button>
            {sources.map(name=><button type='button' key={name} aria-pressed={selectedSource===name} onClick={()=>setSource(name)}>{name}</button>)}
          </div>}
          {status==='loading'&&<p className='realtime-loading-note' role='status'>{t('news.refreshing')}</p>}
          {!featured&&status!=='loading'&&<div className='realtime-empty realtime-feed-empty'><Newspaper size={32} aria-hidden='true'/><span>{t(articles.length?'news.emptyCategory':noSourcesEnabled?'news.hub.custom.noSourcesEnabled':'news.hub.custom.noLiveNews')}</span>{articles.length>0&&<button className='realtime-action' type='button' onClick={()=>{setQuery('');setSource('')}}>{t('news.category.all')}</button>}</div>}
          {!featured&&status==='loading'&&<div className='realtime-loading-skeleton' aria-hidden='true'><div/><div/><div/></div>}
          {featured&&<>
            <article className='realtime-featured' data-tone={sourceTone(featured.category)}>
              <div className='realtime-featured-copy'>
                <span className='realtime-feature-label'><i aria-hidden='true'/>{t('news.heroLabel')}</span>
                {meta(featured)}
                <h3><button type='button' className='realtime-title-button' onClick={()=>onSelectArticle(featured)}><TranslatedNewsText original={featured.title}/></button></h3>
                <TranslatedNewsText tag='p' original={featured.excerpt}/>
                <div className='realtime-featured-footer'><span>{t('news.sourceCount',{count:featured.sources.length})}</span><button type='button' className='realtime-feature-open' onClick={()=>onSelectArticle(featured)}>{t('news.hub.readArticle')}<ArrowUpRight size={15} aria-hidden='true'/></button></div>
              </div>
              <div className='realtime-featured-art' aria-hidden='true'><div className='realtime-orbit realtime-orbit--outer'/><div className='realtime-orbit realtime-orbit--inner'/><Globe2 size={92} strokeWidth={.7}/><Radio size={22} className='realtime-art-signal'/></div>
            </article>
            {rest.length>0&&<div className='realtime-latest-heading'><h2>{t('news.latestNews')}</h2><span>{rest.length}</span></div>}
            <div className='realtime-story-grid'>
              {rest.map(article=><article key={article.id} className='realtime-story' data-tone={sourceTone(article.category)}>
                {meta(article)}
                <h3><button type='button' className='realtime-title-button' onClick={()=>onSelectArticle(article)}><TranslatedNewsText original={article.title}/></button></h3>
                <TranslatedNewsText tag='p' original={article.excerpt}/>
                <div className='realtime-story-footer'><span>{t('news.sourceCount',{count:article.sources.length})}</span><button type='button' aria-label={article.title} className='realtime-story-open' onClick={()=>onSelectArticle(article)}><ArrowUpRight size={16} aria-hidden='true'/></button></div>
              </article>)}
            </div>
                    </>}
          </>}
        </section>
      </div>
    </main>
  );
};
