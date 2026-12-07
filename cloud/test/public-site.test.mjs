import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const site=fileURLToPath(new URL('../site/',import.meta.url));
const pages=['index.html','privacy/index.html','terms/index.html','google/index.html','404.html'];
test('public site is standalone, uses existing local files and exposes legal navigation without authentication',async()=>{
  for(const page of pages){
    const html=await readFile(path.join(site,page),'utf8');
    assert.match(html,/<html lang="en">/);
    assert.match(html,/<meta name="viewport"/);
    assert.match(html,/<title>[^<]+Tomny<\/title>/);
    assert.doesNotMatch(html,/<script\b|<iframe\b|<form\b|\son\w+\s*=/i);
    assert.doesNotMatch(html,/client_secret|access_token|refresh_token|supabase_anon_key/i);
    for(const [,href] of html.matchAll(/href="([^"]+)"/g)){
      if(href.startsWith('#')){
        assert.ok(html.includes('id="'+href.slice(1)+'"'),page+' missing anchor '+href);
        continue;
      }
      if(!href.startsWith('/')){assert.match(href,/^https:\/\//);continue;}
      const [route,fragment]=href.split('#');
      const relative=route.endsWith('/')?route.slice(1)+'index.html':route.slice(1);
      const destination=path.resolve(site,relative);
      assert.ok(destination.startsWith(site));
      assert.ok((await stat(destination)).isFile());
      if(fragment)assert.ok((await readFile(destination,'utf8')).includes('id="'+fragment+'"'));
    }
  }
  const home=await readFile(path.join(site,'index.html'),'utf8');
  for(const route of ['/privacy/','/terms/','/google/'])assert.ok(home.includes('href="'+route+'"'));
});
test('staging does not falsely advertise Google verification or local-only processing',async()=>{
  const privacy=await readFile(path.join(site,'privacy/index.html'),'utf8');
  assert.match(privacy,/Draft for publisher review/);
  assert.match(privacy,/selected AI provider/);
  assert.match(privacy,/Limited Use/);
  assert.match(privacy,/does not automatically erase/);
  assert.match(await readFile(path.join(site,'robots.txt'),'utf8'),/Disallow: \//);
  const headers=await readFile(path.join(site,'_headers'),'utf8');
  assert.match(headers,/Content-Security-Policy: default-src 'none'/);
  assert.match(headers,/frame-ancestors 'none'/);
});
