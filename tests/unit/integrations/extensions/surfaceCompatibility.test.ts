import { describe, expect, it } from 'vitest';
import { browserExtensionRoute, extensionTarget, extensionTags, storeCategories, surfaceSupports } from '@/common/integrations/extensions/compatibility';
import { classifyRepository } from '@/common/packages/repoClassifier';

describe('multi-standard extensions',()=>{
  it('never treats visibility scope or missing native target as runtime authority',()=>{
    expect(extensionTarget({format:'chrome-mv3'})).toBe('browser');
    expect(extensionTarget({format:'vscode-extension'})).toBe('ide');
        expect(extensionTarget({format:'surface-extension-v1'})).toBeUndefined();
    expect(extensionTarget({targetHost:'browser'})).toBeUndefined();
    expect(browserExtensionRoute({targetHost:'browser'})).toBe(false);
    expect(browserExtensionRoute({format:'vscode-extension',targetHost:'browser'})).toBe(false);
    expect(browserExtensionRoute({format:'chrome-mv3',targetHost:'chat.card'})).toBe(false);
  });
  it('matches the declared format, exact surface and host API version',()=>{
    const ide={surface:'ide',apiVersion:1 as const,formats:['vscode-extension'] as const};
    expect(surfaceSupports(ide,{format:'vscode-extension',targetHost:'ide',hostApiVersion:1})).toBe(true);
    expect(surfaceSupports(ide,{format:'chrome-mv3',targetHost:'ide',hostApiVersion:1})).toBe(false);
    expect(surfaceSupports(ide,{format:'vscode-extension',targetHost:'chat.card',hostApiVersion:1})).toBe(false);
    expect(surfaceSupports(ide,{format:'vscode-extension',hostApiVersion:2})).toBe(false);
  });
  it('keeps Chrome manifest format and indexes the Browser destination',()=>{
    const result=classifyRepository({repositoryName:'demo',files:['manifest.json','content.js'],fileSnippets:{'manifest.json':JSON.stringify({manifest_version:3,name:'Demo',version:'1.0.0',permissions:['storage'],content_scripts:[{matches:['https://example.org/*'],js:['content.js']}]})}});
    expect(result.connections).toContainEqual(expect.objectContaining({kind:'extension',format:'chrome-mv3',targetHost:'browser'}));
    expect(extensionTags(result.manifest.tags)).toContainEqual({targetHost:'browser',format:'chrome-mv3'});
    expect(storeCategories(result.manifest)).toContain('extensions');
  });
  it('recognizes VS Code without claiming that the existing IDE can run it',()=>{
    const result=classifyRepository({repositoryName:'demo-ide',files:['package.json','README.md'],packageJson:{name:'demo-ide',version:'1.0.0',engines:{vscode:'^1.90.0'},main:'./out/extension.js'}});
    expect(result.connections).toContainEqual(expect.objectContaining({kind:'extension',format:'vscode-extension',targetHost:'ide',hostApiVersion:1,needsBuild:true}));
    expect(result.openItems).toContainEqual(expect.objectContaining({kind:'needs-runtime'}));
    expect(result.openItems).toContainEqual(expect.objectContaining({kind:'needs-build'}));
    expect(extensionTags(result.manifest.tags)).toContainEqual({targetHost:'ide',format:'vscode-extension'});
  });
});
