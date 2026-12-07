// Explicit allowlist shared by Cloud static serving and local fixtures.
export const screenNames=Object.freeze(["store","distribution","workspace","execution","intelligence","cloud-files","connectors","notifications","schedules","administration","commerce","developer","service-status"]);
// Explicit aliases only: never turn unknown API/file paths into HTML.
export const webChatPaths=Object.freeze(['/app','/chat','/login']);
export const screenAssets=[
 ...screenNames.map(name=>['/screen-'+name+'.js',['screen-'+name+'.js','text/javascript; charset=utf-8']]),
 ...webChatPaths.flatMap(path=>[path,path+'/'].map(route=>[route,['index.html','text/html; charset=utf-8']]))
];
