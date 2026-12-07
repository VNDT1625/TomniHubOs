import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import type { CoreMcpServer } from './coreAdapter';

/** This endpoint exposes schemas only. All actual calls MUST go through the Main-owned permission gate. */
export async function createConnectorSchemaHost(name:string,tools:readonly Tool[]):Promise<{server:CoreMcpServer;close:()=>Promise<void>}> {
  const authorization='Bearer '+randomBytes(32).toString('hex');
  const sessions=new Map<string,{transport:SSEServerTransport;server:Server}>();
  const listener=createServer((req,res)=>{
    void (async()=>{
      const actual=Buffer.from(req.headers.authorization??''), expected=Buffer.from(authorization);
      if(actual.length!==expected.length||!timingSafeEqual(actual,expected)){res.writeHead(401).end();return;}
      const url=new URL(req.url??'/','http://127.0.0.1');
      if(req.method==='GET'&&url.pathname==='/sse'){
        if(sessions.size>=4){res.writeHead(429).end();return;}
        const transport=new SSEServerTransport('/message',res);
        const server=new Server({name:'tomny-connector-schema',version:'1.0.0'},{capabilities:{tools:{}}});
        server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[...tools]}));
        server.setRequestHandler(CallToolRequestSchema,async()=>({isError:true,content:[{type:'text',text:'Connector execution requires Main authorization.'}]}));
        sessions.set(transport.sessionId,{transport,server});
        transport.onclose=()=>sessions.delete(transport.sessionId);
        try{await server.connect(transport);}catch{sessions.delete(transport.sessionId);await server.close().catch(():undefined=>undefined);throw Error('CONNECTOR_SCHEMA_HOST_FAILED');}
        return;
      }
      if(req.method==='POST'&&url.pathname==='/message'){
        const session=sessions.get(url.searchParams.get('sessionId')??'');
        if(!session){res.writeHead(404).end();return;}
        await session.transport.handlePostMessage(req,res);return;
      }
      res.writeHead(404).end();
    })().catch(()=>{if(!res.headersSent)res.writeHead(500);res.end();});
  });
  const port=await new Promise<number>((resolve,reject)=>{
    listener.once('error',reject);
    listener.listen(0,'127.0.0.1',()=>{const addr=listener.address();if(addr&&typeof addr==='object')resolve(addr.port);else reject(Error('CONNECTOR_SCHEMA_HOST_FAILED'));});
  });
  let closed=false;
  return {
    server:{name,transport:'sse',url:'http://127.0.0.1:'+port+'/sse',headers:[{name:'Authorization',value:authorization}],deferred:true},
    close:async()=>{
      if(closed)return;closed=true;
      await Promise.all([...sessions.values()].map(s=>s.server.close().catch(():undefined=>undefined)));
      sessions.clear();
      listener.closeAllConnections();
      await new Promise<void>(resolve=>listener.close(()=>resolve()));
    },
  };
}
