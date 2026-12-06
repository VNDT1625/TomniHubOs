import { describe, expect, it } from 'vitest';
import { findInstalledRepoIdentity } from '@process/extensions/package-manager/repoPackaging/sourceIdentity';
const source = {kind:'git' as const,display:'https://github.com/acme/docs.git',subdirectory:'packages/docs',commit:'a'.repeat(40)};
const old = {id:'com.community.docs',provenance:{kind:'git',url:'https://github.com/ACME/Docs',subdirectory:'packages/docs'}};
describe('installed repo identity',()=>{
  it('preserves a uniquely matching old package identity across changes of ref and commit',()=>{
    expect(findInstalledRepoIdentity({...source,ref:'next'},[old])).toBe(old.id);
  });
  it('never guesses by name or a different repository/subfolder',()=>{
    expect(findInstalledRepoIdentity(source,[{id:old.id}])).toBeUndefined();
    expect(findInstalledRepoIdentity({...source,subdirectory:'other'},[old])).toBeUndefined();
    expect(findInstalledRepoIdentity({...source,display:'https://github.com/other/docs.git'},[old])).toBeUndefined();
  });
  it('does not silently pick between duplicate installed identities or infer local paths',()=>{
    expect(findInstalledRepoIdentity(source,[old,{...old,id:'com.community.docs-new'}])).toBeUndefined();
    expect(findInstalledRepoIdentity({kind:'local',display:'C:/docs'},[old])).toBeUndefined();
  });
});
