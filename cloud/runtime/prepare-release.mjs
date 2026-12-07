// Run on a trusted Linux x64 release builder after preparing the pinned Core/CLI.
// No downloads, credentials or provider calls occur here.
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {repoBinaries} from './runner.mjs';
if(process.platform!=='linux'||process.arch!=='x64')throw Error('Build on Linux x64; Windows binaries cannot be deployed');
const repo=fileURLToPath(new URL('../../',import.meta.url));
await repoBinaries(repo);
const pkg=JSON.parse(await readFile(join(repo,'package.json'),'utf8'));
const release=fileURLToPath(new URL('./release/',import.meta.url));
await mkdir(release,{recursive:true});
await cp(join(repo,'resources','bundled-tomny-core','linux-x64'),join(release,'core'),{recursive:true});
await cp(join(repo,'resources','bundled-tomny-cli','linux-x64'),join(release,'cli'),{recursive:true});
await writeFile(join(release,'release.json'),JSON.stringify({core:{version:pkg.tomnyCoreVersion,commit:pkg.tomnyCoreCommit},cli:{version:pkg.tomnyCliVersion,commit:pkg.tomnyCliCommit}},null,2)+'\n');
console.log('Verified Linux runtime release staged.');
