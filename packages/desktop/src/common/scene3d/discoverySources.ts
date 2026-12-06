/** Public metadata endpoints only. Queries are evaluated locally, never sent to providers. */
export const NASA_SCENE_REVISION='11ebb4ee043715aefbba6aeec8a61746fad67fa7';
export const KHRONOS_SCENE_REVISION='e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea';
export const SCENE_DISCOVERY_SOURCES={
 NASA:'https://api.github.com/repos/nasa/NASA-3D-Resources/git/trees/'+NASA_SCENE_REVISION+'?recursive=1',
 Khronos:'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/'+KHRONOS_SCENE_REVISION+'/Models/model-index.json',
 'Poly Haven':'https://api.polyhaven.com/assets?t=models',
} as const;
export type SceneDiscoveryProvider=keyof typeof SCENE_DISCOVERY_SOURCES;
export const isSceneDiscoveryUrl=(url:string):boolean=>Object.values(SCENE_DISCOVERY_SOURCES).some(value=>value===url);
export const SCENE_DISCOVERY_CREDIT='Powered by Poly Haven';
