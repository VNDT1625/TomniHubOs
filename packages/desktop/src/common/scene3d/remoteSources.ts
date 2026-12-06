/** Immutable reviewed upstream blobs. Never accept a URL from a scene or renderer. */
export const SCENE_REMOTE_SOURCES = {
 'space.saturnv': {
  provider:'NASA', version:'0.1.0-dev',
  url:'https://raw.githubusercontent.com/nasa/NASA-3D-Resources/11ebb4ee043715aefbba6aeec8a61746fad67fa7/3D%20Models/Saturn%20V/Saturn%20V.glb',
  bytes:927212, sha256:'6c44497bce54ee0b09d0edb8e33a6f484762a320dab1c54b383e434f5bba06b5',
  transform:'nasa-static-png-v1',
 },
 'food.avocado': {
  provider:'Khronos', version:'1.0.0',
  url:'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Avocado/glTF-Binary/Avocado.glb',
  bytes:8110040,sha256:'ccc9c3ce56423720b09399c2351537207cd5a65f859f9e6e2f30922762f3abd4',
  transform:'identity',
 },
 'furniture.armchair': {
  provider:'Poly Haven',version:'1.0.0',
  url:'https://dl.polyhaven.org/file/ph-assets/Models/gltf/2k/ArmChair_01/ArmChair_01_2k.gltf',
  bytes:2805307,transform:'polyhaven-gltf-v1',
  parts:[
   {name:'model.gltf',url:'https://dl.polyhaven.org/file/ph-assets/Models/gltf/2k/ArmChair_01/ArmChair_01_2k.gltf',bytes:2643,sha256:'fef57c24069f77767605f865332cb6b4bfa4b78352b230ce75ee66ed5566a9eb'},
   {name:'ArmChair_01.bin',url:'https://dl.polyhaven.org/file/ph-assets/Models/gltf/4k/ArmChair_01/ArmChair_01.bin',bytes:154012,sha256:'42a4206ea8bb3f7c3c1500ca3e408e084e8687cd3cc9cbf095b3344e215e0db6'},
   {name:'textures/Armchair_01_diff_2k.jpg',url:'https://dl.polyhaven.org/file/ph-assets/Models/jpg/2k/ArmChair_01/Armchair_01_diff_2k.jpg',bytes:723200,sha256:'d45d6f6328a924b5099deb7ed88023ab066128a376ee2d16f48149872cec47de'},
   {name:'textures/Armchair_01_arm_2k.jpg',url:'https://dl.polyhaven.org/file/ph-assets/Models/jpg/2k/ArmChair_01/Armchair_01_arm_2k.jpg',bytes:442886,sha256:'9f5011595cfc5ba523ac385b0bf978c5e455dcf9f9fb6f53d4bfcb4159224e39'},
   {name:'textures/Armchair_01_nor_gl_2k.jpg',url:'https://dl.polyhaven.org/file/ph-assets/Models/jpg/2k/ArmChair_01/Armchair_01_nor_gl_2k.jpg',bytes:1482566,sha256:'0bce11bc21a3259e13429e65bedc1cf28d2a672fc6dde6dc86f45e8b8f8a9af4'},
  ],
 },
} as const;
export type SceneRemoteSource=typeof SCENE_REMOTE_SOURCES[keyof typeof SCENE_REMOTE_SOURCES];
export function findSceneRemoteSource(id:string,version:string):SceneRemoteSource|undefined {
 if(!Object.hasOwn(SCENE_REMOTE_SOURCES,id))return undefined;
 const source=SCENE_REMOTE_SOURCES[id as keyof typeof SCENE_REMOTE_SOURCES];
 return source.version===version?source:undefined;
}
export function isApprovedSceneRemoteUrl(url:string):boolean{
 return Object.values(SCENE_REMOTE_SOURCES).some(source=>source.url===url||('parts' in source&&source.parts.some(part=>part.url===url)));
}
