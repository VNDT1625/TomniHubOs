import { useRef, useState } from 'react';
import type React from 'react';

/** Only internal drags may rearrange sources. Never consume dropped URLs or arbitrary text. */
export const useSourceReorder = (onMove: (fromId:string,toId:string)=>void) => {
  const dragging = useRef<string|null>(null);
  const [target,setTarget] = useState<string|null>(null);
  const clear = () => { dragging.current=null; setTarget(null); };
  const handle = (id:string) => ({
    draggable:true,
    onDragStart:(event:React.DragEvent) => {
      dragging.current=id;
      event.dataTransfer.effectAllowed='move';
      event.dataTransfer.setData('text/plain',id);
    },
    onDragEnd:clear,
  });
  const dropZone = (id:string) => ({
    'data-drop-target':target===id ? 'true':undefined,
    onDragOver:(event:React.DragEvent) => {
      if(!dragging.current||dragging.current===id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect='move';
      if(target!==id) setTarget(id);
    },
    onDragLeave:(event:React.DragEvent) => {
      if(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setTarget(current=>current===id?null:current);
    },
    onDrop:(event:React.DragEvent) => {
      const from=dragging.current;
      if(!from) return;
      event.preventDefault();
      event.stopPropagation();
      clear();
      if(from!==id) onMove(from,id);
    },
  });
  return {handle,dropZone};
};
