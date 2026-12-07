import { mkdtempSync,readFileSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe,expect,it,vi } from 'vitest';
import { createTeamEditService } from '@package-apps/ide/process/collaboration/teamEdit/teamEditService';
import { createTeamMutationPort } from '@process/resources/nativeFile/coreMutationPort';
import { assertHarnessAstChange } from '@process/agentRuntime/harness/astEditGuard';

describe('Harness AST edit guard',()=>{
  it('rejects a forbidden repo fixture edit before invoking the MTUI mutation, then permits the corrected edit',async()=>{
    const root=mkdtempSync(join(tmpdir(),'harness-ast-fixture-'));
    const file=join(root,'fixture.ts');
    const original='export const answer = 1;\n';
    writeFileSync(file,original);
    const editReplaceFile=vi.fn(async(path:string,oldText:string,newText:string)=>{
      writeFileSync(path,readFileSync(path,'utf8').replace(oldText,newText));return {ok:true,matches:1};
    });
    const writeFile=vi.fn(async(path:string,data:string)=>{writeFileSync(path,data);return {ok:true};});
    const port=createTeamMutationPort(()=>service,{astGuard:true});
    const service=createTeamEditService({editReplace:editReplaceFile,writeFile});
    const base={workspace:root,agentId:'fixture-agent',relPath:'fixture.ts'};
    try{
      const blocked=await port.editReplace({...base,oldText:'1',newText:'eval("1")'});
      expect(blocked).toMatchObject({ok:false,message:expect.stringContaining('HARNESS_AST_FORBIDDEN_DYNAMIC_CODE')});
      expect(readFileSync(file,'utf8')).toBe(original);
      expect(editReplaceFile).not.toHaveBeenCalled();
      expect(service.snapshot(root).leases).toHaveLength(0);
      const fixed=await port.editReplace({...base,oldText:'1',newText:'2'});
      expect(fixed.ok).toBe(true);
      expect(readFileSync(file,'utf8')).toBe('export const answer = 2;\n');
      expect(editReplaceFile).toHaveBeenCalledOnce();
      const invalid=await port.write({...base,content:'export const broken = ;'});
      expect(invalid.message).toContain('HARNESS_AST_SYNTAX_INVALID');
      expect(writeFile).not.toHaveBeenCalled();
    }finally{rmSync(root,{recursive:true,force:true});}
  });
    it('locks existing assertions and rejects newly skipped or focused tests, while allowing new tests',()=>{
    const file='tests/example.test.ts';
    const before="it('works',()=>{expect(value).toBe(42);});";
    for(const after of [
      "it('works',()=>{});",
      "it('works',()=>{expect(value).toBe(43);});",
      "it.skip('works',()=>{expect(value).toBe(42);});",
      "it['only']('works',()=>{expect(value).toBe(42);});",
      "it.fails('works',()=>{expect(value).toBe(42);});",
    ])expect(()=>assertHarnessAstChange(file,before,after)).toThrow('HARNESS_TEST_LOCK_');
    expect(()=>assertHarnessAstChange(file,before,before+"\nit('extra',()=>expect(other).toBe(1));")).not.toThrow();
    expect(()=>assertHarnessAstChange(file,'',"it('new',()=>expect(value).toBe(42));")).not.toThrow();
  });
  it('blocks test assertion removal before any real mutation callback',async()=>{
    const root=mkdtempSync(join(tmpdir(),'harness-test-lock-'));
    const file=join(root,'guard.test.ts');
    const content="it('works',()=>expect(1).toBe(1));";
    writeFileSync(file,content);
    const writeFile=vi.fn(async()=>({ok:true}));
    const service=createTeamEditService({writeFile});
    const port=createTeamMutationPort(()=>service,{astGuard:true});
    try{
      const result=await port.write({workspace:root,agentId:'fixture',relPath:'guard.test.ts',content:"it('works',()=>{});"});
      expect(result.message).toContain('HARNESS_TEST_LOCK_ASSERTION_CHANGED');
      expect(writeFile).not.toHaveBeenCalled();
      expect(readFileSync(file,'utf8')).toBe(content);
    }finally{rmSync(root,{recursive:true,force:true});}
  });
  it('recognizes syntax nodes rather than innocent strings or comments and permits unchanged legacy code',()=>{
    expect(()=>assertHarnessAstChange('a.ts','','// eval("x")\nconst text="new Function";')).not.toThrow();
    expect(()=>assertHarnessAstChange('a.ts','const a=eval("1");','const a=eval("1"); const b=2;')).not.toThrow();
    for(const code of ['new Function("return 1");','globalThis.eval("1");','globalThis["eval"]("1");','(eval)("1");'])
      expect(()=>assertHarnessAstChange('a.ts','',code)).toThrow('HARNESS_AST_FORBIDDEN_DYNAMIC_CODE');
    expect(()=>assertHarnessAstChange('a.ts','','const x = ;')).toThrow('HARNESS_AST_SYNTAX_INVALID');
    expect(()=>assertHarnessAstChange('a.md','','eval("1")')).not.toThrow();
  });
});
