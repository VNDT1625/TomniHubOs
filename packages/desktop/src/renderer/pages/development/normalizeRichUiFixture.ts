// Developer preview adapter only. Production parsing remains versioned and strict.
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;

export function normalizeRichUiFixture(source: string): string {
  if (source.length > 256 * 1024) return source;
  let raw: RecordValue | undefined;
  try { raw = record(JSON.parse(source)); } catch { return source; }
  if (!raw || raw.version === 1) return source;
  const blocks: RecordValue[] = [];
  const addText = (text: string) => {
    const chars = Array.from(text);
    for (let i = 0; i < chars.length && blocks.length < 8; i += 800) {
      const chunk = chars.slice(i, i + 800).join('');
      blocks.push({type:'text', text:chunk + (blocks.length === 7 && i + 800 < chars.length ? '\n[Preview truncated]' : '')});
    }
  };
  if (raw.type === 'message' && Array.isArray(raw.blocks)) {
    for (const item of raw.blocks.slice(0, 8)) {
      if (blocks.length >= 8) break;
      const b = record(item);
      if (!b) continue;
      if (b.type === 'markdown' && typeof b.text === 'string') addText(b.text);
      else if (b.type === 'table') blocks.push({type:'table', columns:b.columns, rows:b.rows});
      else if ((b.type === 'code' || b.type === 'diff') && typeof b[b.type] === 'string') {
        const code = String(b[b.type]);
        const fence = '`'.repeat(Math.max(3, ...Array.from(code.matchAll(/`+/g), m => m[0].length + 1)));
        const lang = b.type === 'diff' ? 'diff' : typeof b.language === 'string' && /^[a-z0-9-]{1,20}$/i.test(b.language) ? b.language : '';
        addText(fence + lang + '\n' + code + '\n' + fence);
      } else if (b.type === 'chart' && Array.isArray(b.series)) {
        const first = record(b.series[0]);
        if (Array.isArray(first?.data) && first.data.length <= 48) blocks.push({type:'chart',chart:{type:b.chartType,title:b.title,labels:first.data.map((_,i)=>String(i+1)),series:b.series}});
      } else if (b.type === 'actions' && Array.isArray(b.items)) {
        addText('Preview only — actions are not executable.\n' + b.items.slice(0,8).map(x=>record(x)?.label).filter(x=>typeof x==='string').join(' · '));
      } else if (b.type === 'image' || b.type === 'video') {
        addText((b.type === 'image' ? 'Image' : 'Video') + ' placeholder — remote media is not loaded in fixture preview.');
      }
    }
  } else if (raw.type === 'scene3d' && raw.engine === 'rapier' && Array.isArray(raw.constraints)) {
    const rod = record(raw.constraints[0]);
    if (rod?.type === 'rod' && rod.a === 'pivot' && rod.b === 'bob' && typeof rod.length === 'number' && rod.length >= 1 && rod.length <= 4) {
      blocks.push({type:'scene3d',engine:'assets',pattern:'pendulum',bindings:{length:rod.length,amplitudeDeg:45},fallbackText:'Pendulum preview using the reviewed asset pattern.'});
    }
  }
  if (!blocks.length) return source;
  return JSON.stringify({version:1,title:'Fixture preview',fallbackText:'Developer fixture preview; unsupported content is not executed.',blocks});
}
