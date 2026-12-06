/** VS Code extension manifests are recognized but never executed by the detector. */
import { baseName, dirName, parseLooseJson, sourcePath } from '../agent/mcpShared';
import { addConnection, createContext, isRecord, report, titleOf, uniqueId } from '../browser/support';
import type { Detector } from '../types';

export const ideExtension: Detector = {
  id:'ide-extension',
  version:1,
  detect(inventory) {
    const context=createContext(inventory);
    for(const file of inventory.files){
      if(baseName(file)!=='package.json')continue;
      const raw=inventory.text(file);
      const pkg=raw===undefined?undefined:parseLooseJson(raw);
      if(!isRecord(pkg)||!isRecord(pkg.engines)||typeof pkg.engines.vscode!=='string'||!pkg.engines.vscode.trim()||typeof pkg.name!=='string'||!pkg.name.trim())continue;
      context.claimed.add(file);
      const dir=dirName(file);
      const id=uniqueId(context,['vscode-'+pkg.name,'vscode-extension']);
      const title=titleOf(typeof pkg.displayName==='string'?pkg.displayName:pkg.name,id);
      const entrypoints=[pkg.main,pkg.browser].filter((value):value is string=>typeof value==='string'&&value.trim()!=='');
      const needsBuild=entrypoints.some(entry=>{
        const relative=entry.replace(/^\.\//u,'').replaceAll('\\','/');
        return !inventory.files.includes(dir?dir+'/'+relative:relative);
      });
      const added=addConnection(context,{
        kind:'extension',id,title,format:'vscode-extension',targetHost:'ide',hostApiVersion:1,root:sourcePath(dir),
        ...(typeof pkg.version==='string'&&pkg.version.length>0&&pkg.version.length<=64?{version:pkg.version}:{}),
        permissions:[],hostPermissions:[],unsupported:[],
        ...(needsBuild?{needsBuild:true}:{}),
      },file);
      if(!added)continue;
      context.reasons.push('VS Code extension: '+title);
      report(context,{kind:'needs-runtime',connection:id,path:sourcePath(file),note:'Requires a compatible VS Code Extension Host in the IDE; Monaco alone cannot execute it.'});
      if(needsBuild)report(context,{kind:'needs-build',connection:id,path:sourcePath(file),note:'Declared entrypoint is absent. Review and build the original extension before importing the output.'});
    }
    return {connections:context.connections,openItems:context.openItems,reasons:context.reasons,claimed:[...context.claimed].sort()};
  }
};
