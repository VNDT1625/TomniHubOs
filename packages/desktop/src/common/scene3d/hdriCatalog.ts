import type {Scene3DEnvironmentPreset} from './sceneSpec';
export type HdriResolution='1k'|'2k';
export type HdriMode='off'|'lighting'|'background';
export type HdriProfile='studio'|'outdoor'|'workshop'|'forest';
type FileInfo=readonly [number,string];
const make=(slug:string,title:string,one:FileInfo,two:FileInfo)=>({slug,title,credit:'Powered by Poly Haven · CC0',sourceUrl:'https://polyhaven.com/a/'+slug,files:{'1k':one,'2k':two}});
export const HDRI_CATALOG={
 studio:make('studio_small_01','Studio Small 01',[1701440,'a2d308672f077b0872686a439d76dc3ace91274380ae2e5f02c653c3ccbc8407'],[6730854,'95371708de9c6449c677d0009cf15bb481525ebad7c16223c9aaed66c6cbcf81']),
 outdoor:make('kloofendal_48d_partly_cloudy_puresky','Partly Cloudy Pure Sky',[1435119,'fd94c84997b8a3c353b62c2125a9b44e19509956986a126e472684432a02d798'],[5451493,'5244534e9cf5b606f2ff513aa00ddb161b0a4826ffd88a0d3bd03ac29247d198']),
 workshop:make('small_hangar_01','Small Hangar 01',[1697028,'2ddc8b58715d325fde50f35bafe3cbe37434252bb51e1b744697f902bfebfb98'],[6684096,'cb7d97c4896891579ed92c306949acf8d1c18510905e8d5e5041716fbd12d036']),
 forest:make('forest_grove','Forest Grove',[1922024,'9f8afec8d7b6701e5f7975ad3bb3e6b7dde5f5a134677f9c02c332aa2cf84137'],[7632285,'d781c073b27ae15d28946e27696a01ca2ec9b58be034914e03f4a225c756b83d']),
} as const;
export const getHdriProfile=(preset:Scene3DEnvironmentPreset):HdriProfile|null=>{
 switch(preset){case 'lab':return 'studio';case 'workshop':return 'workshop';case 'forest':return 'forest';case 'outdoor':case 'launchpad':case 'ocean':case 'desert':return 'outdoor';default:return null;}
};
export type HdriFile={id:string;profile:HdriProfile;resolution:HdriResolution;url:string;bytes:number;sha256:string;width:number;height:number;sourceUrl:string;credit:string;title:string};
export function getHdriFile(profile:unknown,resolution:unknown):HdriFile|null{
 if(typeof profile!=='string'||!Object.hasOwn(HDRI_CATALOG,profile)||(resolution!=='1k'&&resolution!=='2k'))return null;
 const entry=HDRI_CATALOG[profile as HdriProfile];const [bytes,sha256]=entry.files[resolution];
 return {id:'hdri.'+profile+'.r'+resolution,profile:profile as HdriProfile,resolution,url:'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/'+resolution+'/'+entry.slug+'_'+resolution+'.hdr',bytes,sha256,width:resolution==='1k'?1024:2048,height:resolution==='1k'?512:1024,sourceUrl:entry.sourceUrl,credit:entry.credit,title:entry.title};
}
export const isApprovedHdriUrl=(url:string)=>Object.keys(HDRI_CATALOG).some(profile=>['1k','2k'].some(resolution=>getHdriFile(profile,resolution)?.url===url));

export type HdriStatus={phase:'loading'|'ready'|'error';loaded:number;total:number};
export type HdriResult={url:string;bytes:number;sourceUrl:string;credit:string;title:string}|null;
