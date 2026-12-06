import {describe,expect,it} from 'vitest';
import {parseFormSpec,buildFormDraft,appendReviewedDraft} from '@/renderer/components/Markdown/richUi/formSpec';
import {parseRichUiSpec} from '@/renderer/components/Markdown/richUi/richUiSpec';
import {projectToolResult} from '@/renderer/components/Markdown/richUi/toolResultPresentation';
import {resolveChatWidget,bindChatWidgetPanels} from '@/renderer/components/Markdown/richUi/packageChatWidgets';
import type {PackageListing} from '@/common/packages';
const wrap=(block:unknown)=>parseRichUiSpec(JSON.stringify({version:1,title:'Demo',fallbackText:'Fallback',blocks:[block]}));
const widget={id:'inventory',title:'Inventory',apiVersion:1,mode:'table'};
const manifest={id:'com.example.demo',version:'1.0.0',artifact:{},contributions:{version:1,chatWidgets:[widget]}};
const listing={state:'installed',enabled:true,compatible:true,revoked:false,installedManifest:manifest,manifest,installedPublicationReview:{},installedVersion:'1.0.0',installedTrust:'signed-store'} as unknown as PackageListing;
describe('forms and nested charts',()=>{
  it('rejects arbitrary tool actions and requires valid user answers',()=>{
    const form={type:'form',action:'draft',prompt:'/danger',fields:[{id:'choice',label:'Choice',kind:'select',required:true,options:['A','B']}]};
    expect(wrap(form).ok).toBe(true);
    expect(wrap({...form,action:'execute'}).ok).toBe(false);
    const spec=parseFormSpec(form)!;
    expect(buildFormDraft(spec,{choice:'C'})).toBeNull();
    expect(buildFormDraft(spec,{choice:''})).toBeNull();
    expect(buildFormDraft(spec,{choice:'A'})).toMatch(/^Form request/);
  });
    it('keeps drafts scoped, preserves input and rejects slash or unavailable composers',()=>{
    const draft='Form request (review before sending): Example';
    expect(appendReviewedDraft('a','a','Existing',draft,false)).toBe('Existing\n\n'+draft);
    expect(appendReviewedDraft('a','b','Existing',draft,false)).toBeNull();
    expect(appendReviewedDraft('a','a','/command',draft,false)).toBeNull();
    expect(appendReviewedDraft('a','a','Existing',draft,true)).toBeNull();
    expect(appendReviewedDraft('a','a','x'.repeat(40000),draft,false)).toBeNull();
  });
  it('validates bounded charts and preserves data for tool chart projections',()=>{
    const chart={type:'bar',labels:['A','B'],series:[{name:'Count',data:[2,5]}]};
    expect(wrap({type:'chart',chart}).ok).toBe(true);
    expect(wrap({type:'chart',chart:{...chart,series:[{name:'Count',data:[2]}]}}).ok).toBe(false);
    expect(wrap({type:'chart',chart:{...chart,series:[{name:'Count',data:[2,1e100]}]}}).ok).toBe(false);
    expect(projectToolResult('[{"name":"A","count":2},{"name":"B","count":5}]','line')).toMatchObject({type:'chart',spec:{type:'line',labels:['A','B'],series:[{name:'count',data:[2,5]}]}});
    expect(projectToolResult('[{"name":"A","count":"2"}]','bar')).toBeNull();
  });
});
describe('composable presentation',()=>{
  it('combines prose and native widgets',()=>{
    const result=wrap({type:'layout',direction:'row',children:[{type:'text',text:'Description'},{type:'metrics',items:[{label:'Count',value:'42'}]}]});
    expect(result.ok && result.spec.blocks[0]).toMatchObject({type:'layout',children:[{type:'text',text:'Description'},{type:'metrics'}]});
  });
  it('rejects excessive depth, unknown children and invalid layout',()=>{
    let deep:unknown={type:'text',text:'a'};
    for(let i=0;i<5;i++)deep={type:'layout',direction:'row',children:[deep]};
    expect(wrap(deep).ok).toBe(false);
    expect(wrap({type:'layout',direction:'row',children:[{type:'script',code:'alert(1)'}]}).ok).toBe(false);
    expect(wrap({type:'layout',direction:'fixed',children:[{type:'text',text:'a'}]}).ok).toBe(false);
  });
  it('validates namespaced package widget and fallback',()=>{
    expect(wrap({type:'package-widget',key:'com.example.demo/inventory',data:{count:2,total:4},fallbackText:'Count 2, total 4'}).ok).toBe(true);
    expect(wrap({type:'package-widget',key:'../inventory',data:{count:2},fallbackText:'x'}).ok).toBe(false);
    expect(wrap({type:'package-widget',key:'com.example.demo/inventory',data:{count:2}}).ok).toBe(false);
  });
});
describe('tool output projection',()=>{
  it('projects literal scalar data without interpreting markup',()=>{
    expect(projectToolResult('{"count":2,"name":"<script>bad</script>"}')).toEqual({type:'metrics',items:[{label:'count',value:'2'},{label:'name',value:'<script>bad</script>'}]});
  });
  it('preserves table columns and every row including zero and null',()=>{
    expect(projectToolResult('[{"item":"a","count":0},{"count":null,"item":"b"}]')).toEqual({type:'table',columns:['item','count'],rows:[['a','0'],['b','null']]});
  });
  it('does not flatten nested data, errors or mismatched rows',()=>{
    expect(projectToolResult('{"error":"failed","count":4}')).toBeNull();
    expect(projectToolResult('{"a":{"b":2},"c":3}')).toBeNull();
    expect(projectToolResult('[{"a":1,"b":2},{"a":3,"c":4}]')).toBeNull();
    expect(projectToolResult('log output')).toBeNull();
    expect(projectToolResult('{"a":1,"b":2}','table')).toMatchObject({type:'table'});
  });
});
describe('installed package chat widget',()=>{
  it('binds declared custom panels to literal data without evaluating expressions or inherited keys',()=>{
    const custom={key:'com.example.demo/inventory',title:'Inventory',mode:'custom' as const,panels:[{title:'Stock',fields:[{key:'count',label:'Count',unit:'items'},{key:'name',label:'Name'}]}]};
    expect(bindChatWidgetPanels(custom,'{"count":0,"name":"<script>"}')).toEqual([{title:'Stock',fields:[{label:'Count',value:'0 items'},{label:'Name',value:'<script>'}]}]);
    expect(bindChatWidgetPanels(custom,'{"count":{"nested":1},"name":"A"}')).toBeNull();
    expect(bindChatWidgetPanels(custom,'{"count":2}')).toBeNull();
    expect(bindChatWidgetPanels({...custom,panels:[{title:'Test',fields:[{key:'constructor',label:'Hidden'}]}]},'{}')).toBeNull();
  });
  it('accepts only a parameterless snapshot request',()=>{
    expect(wrap({type:'system-snapshot'}).ok).toBe(true);
    expect(wrap({type:'system-snapshot',command:'anything'}).ok).toBe(false);
  });
  it('resolves only reviewed installed artifact',()=>{
    expect(resolveChatWidget([listing],'com.example.demo/inventory')).toEqual({key:'com.example.demo/inventory',title:'Inventory',mode:'table'});
    for(const changed of [{enabled:false},{revoked:true},{compatible:false},{installedManifest:undefined},{installedPublicationReview:undefined},{installedVersion:'0.0.1'},{installedTrust:'unsigned-local'},{state:'available'}]){
      expect(resolveChatWidget([{...listing,...changed} as PackageListing],'com.example.demo/inventory')).toBeNull();
    }
    expect(resolveChatWidget([listing,listing],'com.example.demo/inventory')).toBeNull();
  });
});
