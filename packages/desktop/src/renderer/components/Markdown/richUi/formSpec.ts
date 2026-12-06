export type FormField = {id:string;label:string;kind:'text'|'select'|'checkbox';required:boolean;initial:string|boolean;options?:string[]};
export type FormSpec = {prompt:string;fields:FormField[];action:'draft'};
const obj=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
const str=(v:unknown,max:number):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
export function parseFormSpec(raw:unknown):FormSpec|null {
 const o=obj(raw);
 if(!o||o.action!=='draft'||!str(o.prompt,600)||!Array.isArray(o.fields)||o.fields.length<1||o.fields.length>6)return null;
 const ids=new Set<string>(),fields:FormField[]=[];
 for(const rawField of o.fields){
  const f=obj(rawField);
  if(!f||!str(f.id,32)||!/^[a-z][a-z0-9_]*$/u.test(f.id)||ids.has(f.id)||!str(f.label,120))return null;
  const kind=f.kind;
  if(kind!=='text'&&kind!=='select'&&kind!=='checkbox')return null;
  if(f.required!==undefined&&typeof f.required!=='boolean')return null;
  let initial:string|boolean=kind==='checkbox'?false:'';
  let options:string[]|undefined;
  if(kind==='select'){
   if(!Array.isArray(f.options)||f.options.length<2||f.options.length>10||!f.options.every(v=>str(v,160))||new Set(f.options).size!==f.options.length)return null;
   options=f.options as string[];
  }
  if(f.initial!==undefined){
   if(kind==='checkbox'){if(typeof f.initial!=='boolean')return null;initial=f.initial;}
   else {if(typeof f.initial!=='string'||f.initial.length>500||(options&&f.initial!==''&&!options.includes(f.initial)))return null;initial=f.initial;}
  }
  ids.add(f.id);fields.push({id:f.id,label:f.label,kind,required:f.required===true,initial,...(options?{options}:{})});
 }
 return {action:'draft',prompt:o.prompt,fields};
}
/** Route only to the matching editable conversation; never modify an existing slash command. */
export function appendReviewedDraft(currentConversationId:string|undefined,targetConversationId:string,previous:string,draft:string,blocked:boolean):string|null {
 if(blocked||!currentConversationId||currentConversationId!==targetConversationId||previous.trimStart().startsWith('/')||!draft.startsWith('Form request (review before sending): '))return null;
 const next=previous.trim()?previous+'\n\n'+draft:draft;
 return next.length<=40000?next:null;
}
export function buildFormDraft(spec:FormSpec,values:Readonly<Record<string,string|boolean>>):string|null {
 const answers:{field:string;value:string|boolean}[]=[];
 for(const f of spec.fields){
  const v=values[f.id];
  if(f.kind==='checkbox'){
   if(typeof v!=='boolean'||(f.required&&!v))return null;
  } else {
   if(typeof v!=='string'||v.length>500||(f.required&&!v.trim())||(f.options&&v!==''&&!f.options.includes(v)))return null;
  }
  answers.push({field:f.label,value:v});
 }
 // Prefix prevents form-generated text from entering the slash-command path.
 return 'Form request (review before sending): '+spec.prompt+'\n'+JSON.stringify(answers,null,2);
}
