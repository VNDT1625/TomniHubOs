import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRichUiSpec } from '@/renderer/components/Markdown/richUi/richUiSpec';
import { normalizeRichUiFixture } from '@/renderer/pages/development/normalizeRichUiFixture';
const dir = resolve('tools/rich-ui-testbench/fixtures');
const rejects = new Set(['07-scene3d-missing-asset.json','08-malformed.json','09-unknown-block.json','missing-fields.json']);
const files = readdirSync(dir).filter(f=>f.endsWith('.json')).sort();
describe('developer fixture previews using the production schema',()=>{
  it('covers the complete fixture inventory',()=>expect(files).toHaveLength(15));
  it.each(files)('%s',file=>{
    const raw=readFileSync(resolve(dir,file),'utf8');
    const adapted=normalizeRichUiFixture(raw);
    const result=parseRichUiSpec(adapted);
    expect(result.ok).toBe(!rejects.has(file));
    if(file==='04-actions.json') expect(JSON.parse(adapted).blocks.every((b:{type:string})=>b.type==='text')).toBe(true);
    if(file==='11-media.json') expect(adapted).not.toContain('https://example.com');
    if(file==='06-scene3d-pendulum.json') expect(JSON.parse(adapted).blocks[0]).toMatchObject({engine:'assets',pattern:'pendulum'});
    if(file==='mixed-invalid.json' && result.ok) expect(result.spec.blocks).toHaveLength(1);
  });
  it('keeps valid siblings of malformed nested layout blocks',()=>{
    const result=parseRichUiSpec(JSON.stringify({version:1,title:'Layout',fallbackText:'Fallback',blocks:[{type:'layout',direction:'row',children:[{type:'unknown'},{type:'text',text:'Survives'}]}]}));
    expect(result.ok).toBe(true);
    if(result.ok) expect(result.spec.blocks[0]).toMatchObject({type:'layout',children:[{type:'text',text:'Survives'}]});
  });
  it('does not change production-format payloads or accept raw actions in production',()=>{
    const raw=readFileSync(resolve(dir,'04-actions.json'),'utf8');
    expect(parseRichUiSpec(raw).ok).toBe(false);
    const v1=readFileSync(resolve(dir,'scene-projectile.json'),'utf8');
    expect(normalizeRichUiFixture(v1)).toBe(v1);
  });
});
