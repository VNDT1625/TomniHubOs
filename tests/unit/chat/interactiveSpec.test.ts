import { describe, expect, it } from 'vitest';
import { parseInteractiveSpec, evaluateNumeric } from '../../../packages/desktop/src/renderer/components/Markdown/richUi/interactiveSpec';
import { parseRichUiSpec } from '../../../packages/desktop/src/renderer/components/Markdown/richUi/richUiSpec';
const spec = {
  controls: [{id:'ram',label:'RAM',kind:'select',initial:16,options:[{label:'8 GB',value:8},{label:'16 GB',value:16}]},{id:'agents',label:'Agents',kind:'slider',initial:3,min:1,max:8,step:1}],
  outputs: [{label:'Remaining',unit:'GB',expr:{op:'sub',args:[{ref:'ram'},{op:'add',args:[4,{op:'mul',args:[{ref:'agents'},1.5]}]}]}}],
  bar:true
};
describe('native interactive spec',()=>{
  it('evaluates live values without model execution',()=>{
    const parsed = parseInteractiveSpec(spec)!;
    expect(parsed).toBeTruthy();
    expect(evaluateNumeric(parsed.outputs[0].expr,{ram:16,agents:3})).toBe(7.5);
    expect(evaluateNumeric(parsed.outputs[0].expr,{ram:8,agents:4})).toBe(-2);
  });
  it('integrates into existing rich UI parser',()=>{
    const parsed = parseRichUiSpec(JSON.stringify({version:1,title:'RAM',fallbackText:'RAM calculation',blocks:[{type:'interactive',...spec}]}));
    expect(parsed.ok && parsed.spec.blocks[0].type).toBe('interactive');
  });
  it('rejects unknown refs, invalid ranges, and executable expression shapes',()=>{
    expect(parseInteractiveSpec({...spec,outputs:[{label:'X',expr:{ref:'unknown'}}]})).toBeNull();
    expect(parseInteractiveSpec({...spec,controls:[{id:'x',label:'X',kind:'slider',min:8,max:1,initial:3,step:1}]})).toBeNull();
    expect(parseInteractiveSpec({...spec,outputs:[{label:'X',expr:{op:'eval',args:[1,2]}}]})).toBeNull();
  });
  it('rejects invalid select and duplicate IDs',()=>{
    expect(parseInteractiveSpec({...spec,controls:[{...spec.controls[0],initial:99}]})).toBeNull();
    expect(parseInteractiveSpec({...spec,controls:[spec.controls[0],spec.controls[0]]})).toBeNull();
  });
  it('handles division by zero and overflow without misleading numeric values',()=>{
    expect(evaluateNumeric({op:'div',args:[1,0]},{})).toBeNull();
    expect(evaluateNumeric({op:'mul',args:[1e12,1e12]},{})).toBeNull();
  });
});
