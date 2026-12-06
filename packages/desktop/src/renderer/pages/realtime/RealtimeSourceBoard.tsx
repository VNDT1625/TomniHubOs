import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ArrowUpRight, GripVertical, Rss } from 'lucide-react';
import type { NewsArticle } from './services/types';
import type { FollowedNewsSource } from './services/newsSourceSettings';
import { TranslatedNewsText } from './RealtimeTranslation';
import { useSourceReorder } from './useSourceReorder';

type Props = {
  sources: readonly FollowedNewsSource[];
  articles: readonly NewsArticle[];
  query: string;
  loading: boolean;
  onMove: (fromId:string,toId:string)=>void;
  onSelectArticle: (article:NewsArticle)=>void;
};

export const RealtimeSourceBoard:React.FC<Props> = ({sources,articles,query,loading,onMove,onSelectArticle}) => {
  const {t,i18n} = useTranslation();
  const vi = i18n.language.startsWith('vi');
  const active = sources.filter(item=>item.enabled);
  const reorder = useSourceReorder(onMove);
  const [expanded,setExpanded] = useState<Set<string>>(()=>new Set());
  const normalized = query.trim().toLowerCase();
  const match = (article:NewsArticle) => (article.title+' '+article.excerpt+' '+article.category).toLowerCase().includes(normalized);
  const bySource = new Map<string,NewsArticle[]>();
  const unmatched:NewsArticle[] = [];
  for(const article of articles){
    if(!match(article)) continue;
    const item = article.sourceId ? active.find(s=>s.source.id===article.sourceId) : active.find(s=>s.source.title===article.category);
    if(item){
      const list=bySource.get(item.source.id)??[];
      list.push(article); bySource.set(item.source.id,list);
    } else if (!article.sourceId) unmatched.push(article);
  }
  const story = (article:NewsArticle) => (
    <article key={article.id} className='realtime-source-story'>
      <h3><button type='button' className='realtime-title-button' onClick={()=>onSelectArticle(article)}><TranslatedNewsText original={article.title}/></button></h3>
      <TranslatedNewsText tag='p' original={article.excerpt}/>
      <button type='button' className='realtime-story-open' aria-label={t('news.hub.readArticle')+' '+article.title} onClick={()=>onSelectArticle(article)}><ArrowUpRight size={16} aria-hidden='true'/></button>
    </article>
  );
  const rows = active.filter(item=>!normalized||bySource.has(item.source.id)||item.source.title.toLowerCase().includes(normalized));
  return <div className='realtime-source-board' data-testid='realtime-source-board'>
    {active.length>0&&<p className='realtime-metadata realtime-sort-hint'>{vi?'Kéo tay nắm của từng website để đổi vị trí. Thứ tự được lưu tự động.':'Drag each website handle to rearrange. Your order is saved automatically.'}</p>}
    {rows.map(item=>{
      const id=item.source.id;
      const index=active.findIndex(s=>s.source.id===id);
      const list=bySource.get(id)??[];
      const open=expanded.has(id);
      return <section className='realtime-source-block' data-source-id={id} key={id} {...reorder.dropZone(id)}>
        <header className='realtime-source-block-header'>
          <span className='realtime-drag-handle' title={vi?'Kéo để sắp xếp':'Drag to reorder'} aria-hidden='true' {...reorder.handle(id)}><GripVertical size={20}/></span>
          <span className='realtime-source-block-icon'><Rss size={18} aria-hidden='true'/></span>
          <div className='realtime-source-block-title'><h3>{item.source.title}</h3><span>{new URL(item.source.url).hostname} · {list.length} {vi?'bài':'articles'}</span></div>
          <div className='realtime-source-order-actions'>
            <button type='button' disabled={index===0} aria-label={t('news.hub.custom.up')+' '+item.source.title} onClick={()=>onMove(id,active[index-1]!.source.id)}><ArrowUp size={15}/></button>
            <button type='button' disabled={index===active.length-1} aria-label={t('news.hub.custom.down')+' '+item.source.title} onClick={()=>onMove(id,active[index+1]!.source.id)}><ArrowDown size={15}/></button>
          </div>
        </header>
        {list.length?<div className='realtime-source-stories'>{(open?list:list.slice(0,3)).map(story)}</div>:<p className='realtime-source-block-empty'>{loading?t('news.refreshing'):vi?'Chưa có bài từ nguồn này trong lần tải hiện tại.':'No articles from this source in the current response.'}</p>}
        {list.length>3&&<button className='realtime-action realtime-source-more' type='button' aria-expanded={open} onClick={()=>setExpanded(previous=>{const next=new Set(previous);if(open)next.delete(id);else next.add(id);return next;})}>{open?(vi?'Thu gọn':'Show less'):t('news.loadMore',{count:list.length-3})}</button>}
      </section>
    })}
    {unmatched.length>0&&<section className='realtime-source-block'><header className='realtime-source-block-header'><h3>{vi?'Tin khác':'Other articles'}</h3></header><div className='realtime-source-stories'>{unmatched.map(story)}</div></section>}
    {!rows.length&&!unmatched.length&&!loading&&<div className='realtime-empty'>{t(active.length?'news.emptyCategory':'news.hub.custom.noSourcesEnabled')}</div>}
  </div>;
};
