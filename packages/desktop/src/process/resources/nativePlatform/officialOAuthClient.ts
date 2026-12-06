import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { GoogleWorkspaceClient } from '@/common/integrations/connectorCatalog';

/**
 * Google Desktop OAuth applications are public clients (PKCE, not confidential web clients).
 * Only a registered Tomny-owned Desktop credential may be provisioned for the release.
 * Never load a web client or an arbitrary authorization endpoint from this configuration.
 */
export function validateGoogleDesktopClient(value:unknown):GoogleWorkspaceClient|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
  const entry=value as Record<string,unknown>;
  if(typeof entry.clientId!=='string'||! /^[a-zA-Z0-9_-]{1,200}\.apps\.googleusercontent\.com$/u.test(entry.clientId)
    ||typeof entry.clientSecret!=='string'||! /^[a-zA-Z0-9_-]{1,512}$/u.test(entry.clientSecret))return undefined;
  return {clientId:entry.clientId,clientSecret:entry.clientSecret};
}
export function parseGoogleDesktopDownload(value:unknown):GoogleWorkspaceClient|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
  const raw=value as Record<string,unknown>;
  if(raw.web||!raw.installed||typeof raw.installed!=='object'||Array.isArray(raw.installed))return undefined;
  const entry=raw.installed as Record<string,unknown>;
  if(entry.auth_uri!=='https://accounts.google.com/o/oauth2/auth'&&entry.auth_uri!=='https://accounts.google.com/o/oauth2/v2/auth')return undefined;
  if(entry.token_uri!=='https://oauth2.googleapis.com/token')return undefined;
  return validateGoogleDesktopClient({clientId:entry.client_id,clientSecret:entry.client_secret});
}
type OfficialClientResult={state:'configured';client:GoogleWorkspaceClient;source:'release'|'development'}|{state:'missing'|'invalid'};
const MAX_CONFIG=16384;
async function readSmallJson(file:string):Promise<unknown>{
  const bytes=await readFile(file);
  if(bytes.length>MAX_CONFIG)throw new Error('OAUTH_CLIENT_CONFIG_TOO_LARGE');
  return JSON.parse(bytes.toString('utf8'));
}
export async function loadOfficialGoogleClient(options:{packaged?:boolean;resourcesPath?:string;env?:NodeJS.ProcessEnv}={}):Promise<OfficialClientResult>{
  const packaged=options.packaged??app?.isPackaged??false;
  const resources=options.resourcesPath??process.resourcesPath;
  const env=options.env??process.env;
  if(packaged){
    try{
      const value=await readSmallJson(path.join(resources,'tomny-oauth-desktop.json'));
      if(!value||typeof value!=='object'||(value as {version?:unknown}).version!==1)return {state:'invalid'};
      const client=validateGoogleDesktopClient((value as {google?:unknown}).google);
      return client?{state:'configured',client,source:'release'}:{state:'invalid'};
    }catch(error){return {state:(error as NodeJS.ErrnoException)?.code==='ENOENT'?'missing':'invalid'};}
  }
  if(env.TOMNY_GOOGLE_DESKTOP_CLIENT_FILE){
    try{
      const client=parseGoogleDesktopDownload(await readSmallJson(env.TOMNY_GOOGLE_DESKTOP_CLIENT_FILE));
      return client?{state:'configured',client,source:'development'}:{state:'invalid'};
    }catch{return {state:'invalid'};}
  }
      // A publisher may provision the desktop client once, outside the repository.
  // Read it on demand so an already-running developer terminal need not inherit a new environment variable.
  if(env.LOCALAPPDATA){
    try{
      const value=await readSmallJson(path.join(env.LOCALAPPDATA,'TomnyPublisher','tomny-oauth-desktop.json'));
      if(!value||typeof value!=='object'||(value as {version?:unknown}).version!==1)return {state:'invalid'};
      const client=validateGoogleDesktopClient((value as {google?:unknown}).google);
      return client?{state:'configured',client,source:'development'}:{state:'invalid'};
    }catch(error){if((error as NodeJS.ErrnoException)?.code!=='ENOENT')return {state:'invalid'};}
  }
  // Model-provider Google OAuth is a different client and must not be reused for Workspace MCP.
  return {state:'missing'};
}
