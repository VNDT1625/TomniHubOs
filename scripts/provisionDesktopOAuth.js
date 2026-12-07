const fs=require('node:fs');
const path=require('node:path');

// Only native Desktop credentials may be distributed. Never package a confidential web client,
// a service-account key, user access/refresh tokens, or the original downloaded JSON.
function provisionDesktopOAuth(resourcesDir,env=process.env){
  const target=path.join(resourcesDir,'tomny-oauth-desktop.json');
  const file=env.TOMNY_GOOGLE_DESKTOP_CLIENT_FILE;
  if(!file){
    // Use a locally provisioned publisher configuration when an old terminal does not inherit setx.
    const local=env.LOCALAPPDATA?path.join(env.LOCALAPPDATA,'TomnyPublisher','tomny-oauth-desktop.json'):undefined;
    if(local&&fs.existsSync(local)){
      let value;
      try{
        const bytes=fs.readFileSync(local);
        if(bytes.length>16384)throw new Error();
        value=JSON.parse(bytes.toString('utf8'));
      }catch{throw new Error('Invalid local publisher OAuth configuration');}
      const c=value?.google;
      if(value?.version!==1||typeof c?.clientId!=='string'||! /^[a-zA-Z0-9_-]{1,200}\.apps\.googleusercontent\.com$/u.test(c.clientId)||typeof c?.clientSecret!=='string'||! /^[a-zA-Z0-9_-]{1,512}$/u.test(c.clientSecret))throw new Error('Invalid local publisher OAuth configuration');
      fs.writeFileSync(target,JSON.stringify({version:1,google:{clientId:c.clientId,clientSecret:c.clientSecret}}),'utf8');
      return true;
    }
    fs.rmSync(target,{force:true});
    if(env.TOMNY_REQUIRE_OFFICIAL_GOOGLE_OAUTH==='1')throw new Error('Tomny Google Desktop OAuth client not provisioned');
    return false;
  }
  let raw;
  try{
    const bytes=fs.readFileSync(file);
    if(bytes.length>16384)throw new Error();
    raw=JSON.parse(bytes.toString('utf8'));
  }catch{throw new Error('Invalid Google Desktop OAuth credential file');}
  const c=raw?.installed;
  if(raw?.web||!c||typeof c.client_id!=='string'||! /^[a-zA-Z0-9_-]{1,200}\.apps\.googleusercontent\.com$/u.test(c.client_id)
    ||typeof c.client_secret!=='string'||! /^[a-zA-Z0-9_-]{1,512}$/u.test(c.client_secret)
    ||!['https://accounts.google.com/o/oauth2/auth','https://accounts.google.com/o/oauth2/v2/auth'].includes(c.auth_uri)
    ||c.token_uri!=='https://oauth2.googleapis.com/token'){
    throw new Error('Expected a registered Google Desktop OAuth client, not a web client or account credential');
  }
  fs.writeFileSync(target,JSON.stringify({version:1,google:{clientId:c.client_id,clientSecret:c.client_secret}}),'utf8');
  return true;
}
function provisionLocalPublisherOAuth(file,env=process.env){
  if(!file||!env.LOCALAPPDATA)throw new Error('A Desktop client file and LOCALAPPDATA are required');
  const dir=path.join(env.LOCALAPPDATA,'TomnyPublisher');
  fs.mkdirSync(dir,{recursive:true});
  return provisionDesktopOAuth(dir,{TOMNY_GOOGLE_DESKTOP_CLIENT_FILE:file,TOMNY_REQUIRE_OFFICIAL_GOOGLE_OAUTH:'1'});
}
module.exports={provisionDesktopOAuth,provisionLocalPublisherOAuth};
if(require.main===module){
  if(process.argv[2]!=='--local' || !process.argv[3])throw new Error('Usage: node scripts/provisionDesktopOAuth.js --local <desktop-client-json>');
  provisionLocalPublisherOAuth(process.argv[3]);
  console.log('Local Tomny publisher OAuth configured.');
}
