import {mkdir,readFile,rename,rm,stat,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {bookmarkRowsSchema,type BookmarkPort} from '@process/integrations/browserExtensions/api/groups/data/bookmarks';
export const createBookmarksPort=(file:string):BookmarkPort=>{
  if(!path.isAbsolute(file))throw new Error('Bookmark store must use an absolute path.');
  return {
    read:async()=>{
      try{
        if((await stat(file)).size>12*1024*1024)throw new Error('Bookmark file exceeds limit.');
        return bookmarkRowsSchema.parse(JSON.parse(await readFile(file,'utf8')));
      }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error;}
    },
    write:async rows=>{
      const data=JSON.stringify(bookmarkRowsSchema.parse(rows));
      if(Buffer.byteLength(data)>12*1024*1024)throw new Error('Bookmark file exceeds limit.');
      await mkdir(path.dirname(file),{recursive:true});
      const temp=file+'.'+randomUUID()+'.tmp';
      try{await writeFile(temp,data,{mode:0o600,flag:'wx'});await rename(temp,file);}
      finally{await rm(temp,{force:true});}
    },
  };
};
