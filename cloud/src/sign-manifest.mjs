// Run on the release workstation, never on the public Cloud server.
import {readFile,writeFile} from 'node:fs/promises';
import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {verifyManifest} from './distribution.mjs';
import {httpsOrigin} from './config.mjs';
const [manifestPath,keyPath,signaturePath]=process.argv.slice(2);
if(!manifestPath||!keyPath||!signaturePath||new Set([manifestPath,keyPath,signaturePath]).size!==3)throw Error('Usage: node src/sign-manifest.mjs <manifest.json> <private.pem> <new-signature-file>');
const origins=(process.env.TOMNY_RELEASE_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean).map(httpsOrigin);
if(!origins.length)throw Error('TOMNY_RELEASE_ORIGINS required');
const raw=await readFile(manifestPath);
if(raw.length>2*1024*1024)throw Error('Manifest too large');
const key=createPrivateKey(await readFile(keyPath));
if(key.asymmetricKeyType!=='ed25519')throw Error('Ed25519 key required');
const signature=sign(null,raw,key).toString('base64');
const manifest=verifyManifest(raw,signature,createPublicKey(key).export({type:'spki',format:'pem'}),origins);
await writeFile(signaturePath,signature+'\n',{flag:'wx',mode:0o600});
console.log('Signed release catalog revision '+manifest.revision+' ('+manifest.releases.length+' releases)');
