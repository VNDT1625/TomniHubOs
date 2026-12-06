export type AppPermissionRequest = {id:string; title:string; message:string; detail:string; buttons:string[]; cancelId:number; expiresAt:number};
export type AppPermissionNativeAPI = {
  pending:()=>Promise<AppPermissionRequest|null>;
  decide:(payload:{id:string;response:number})=>Promise<boolean>;
};
