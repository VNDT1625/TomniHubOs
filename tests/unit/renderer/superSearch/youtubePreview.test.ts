import {describe,it,expect,vi} from 'vitest';
import {parseYoutubeSearch,createYoutubeVideoSearch} from '@process/browser/research/youtubeVideoSearch';
import {systemEgressAuthority} from '@process/services/security/systemEgressAuthority';
import {sanitizeHits} from '@/renderer/components/layout/SuperSearch/engine/searchEngine';
const id='abcdefghijk';
const fixture='var ytInitialData = '+JSON.stringify({contents:{items:[{videoRenderer:{videoId:id,title:{runs:[{text:'React tutorial {2026}'}]},ownerText:{runs:[{text:'Fixture channel'}]},lengthText:{simpleText:'12:34'}}},{videoRenderer:{videoId:'bad/path',title:{simpleText:'Invalid'}}}]}})+';</script>';
describe('YouTube preview',()=>{
  it.skipIf(process.env.TOMNY_LIVE_YOUTUBE_PREVIEW !== '1')('fetches real public video metadata and thumbnails',async()=>{
        const videos=await createYoutubeVideoSearch()('supercar');
    expect(videos.length).toBeGreaterThan(0);
    expect(videos.some(video=>video.thumbnail?.startsWith('data:image/jpeg;base64,'))).toBe(true);
  },10000);
  it('parses bounded public JSON without evaluating scripts',()=>{
    expect(parseYoutubeSearch(fixture)).toEqual([{id,title:'React tutorial {2026}',channel:'Fixture channel',duration:'12:34'}]);
    expect(parseYoutubeSearch('var ytInitialData = {bad')).toEqual([]);
  });
  it('uses fixed destinations and anonymous bounded fetch, not remote supplied URLs',async()=>{
    const fake=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(fixture)).mockResolvedValueOnce(new Response(new Uint8Array([255,216,255,217]),{headers:{'content-type':'image/jpeg'}}));
    const result=await createYoutubeVideoSearch(fake)('react tutorial');
    expect(result[0]).toMatchObject({id,thumbnail:'data:image/jpeg;base64,/9j/2Q=='});
    expect(fake).toHaveBeenCalledTimes(2);
    expect(fake.mock.calls[0]?.[0]).toBe('https://www.youtube.com/results?search_query=react+tutorial');
    expect(fake.mock.calls[1]?.[0]).toBe('https://i.ytimg.com/vi/'+id+'/mqdefault.jpg');
    expect(fake.mock.calls[0]?.[1]).toMatchObject({credentials:'omit',redirect:'error'});
    expect(await createYoutubeVideoSearch(fake)('x'.repeat(161))).toEqual([]);
  });
  it('rejects external URLs, paths and unsafe preview data',()=>{
    for(const destination of ['https://youtube.com.evil.test/results?search_query=react','https://www.youtube.com:444/results?search_query=react','https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg?x=1','https://www.youtube.com/watch?v='+id])expect(systemEgressAuthority.authorize({egressClass:'youtube-public-preview',destination}).decision).toBe('deny');
    const hit={id:'video',sourceId:'youtube',title:'Test',score:1,action:{kind:'url' as const,url:'https://www.youtube.com/watch?v='+id},video:{id,title:'Test',channel:'Channel',thumbnail:'https://untrusted.example/image.jpg'}};
    expect(sanitizeHits('youtube',[hit],6)[0]?.video?.thumbnail).toBeUndefined();
    expect(sanitizeHits('other',[hit],6)[0]?.video).toBeUndefined();
  });
});
