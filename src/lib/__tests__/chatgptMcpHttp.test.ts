// @vitest-environment node
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import handler from '../../../api/chatgpt-mcp.ts';
const owner='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', client='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const origin='https://scanner.example', supabase='https://project.supabase.co';
function token(overrides: object={}) {return `test.${Buffer.from(JSON.stringify({sub:owner,client_id:client,iss:`${supabase}/auth/v1`,aud:'authenticated',exp:Date.now()/1000+60,...overrides})).toString('base64url')}.mock`;}
function configure(){vi.stubEnv('CHATGPT_MCP_ORIGIN',origin);vi.stubEnv('SUPABASE_URL',supabase);vi.stubEnv('SUPABASE_ANON_KEY','test-anon');vi.stubEnv('CHATGPT_MCP_OWNER_ID',owner);vi.stubEnv('CHATGPT_MCP_CLIENT_ID',client);}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});
async function run(fn:(url:string,realFetch:typeof fetch)=>Promise<void>) {
  configure(); const realFetch=fetch; const srv=createServer((req,res)=>{void handler(req,res).catch(()=>{if(!res.headersSent){res.statusCode=500;res.end();}});});
  await new Promise<void>(resolve=>srv.listen(0,'127.0.0.1',resolve));
  try { await fn(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/chatgpt-mcp`,realFetch); } finally { srv.closeAllConnections();await new Promise<void>(resolve=>srv.close(()=>resolve())); }
}
const headers=(t=token())=>({'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:`Bearer ${t}`,'MCP-Protocol-Version':'2025-06-18'});
const rpc=(method:string,params:object={})=>JSON.stringify({jsonrpc:'2.0',id:1,method,params});
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
describe('private MCP HTTP transport',()=>{
  it('publishes discovery but rejects a missing or foreign access token without touching the database',async()=>run(async(url,f)=>{
    const mocked=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('unexpected upstream call'));
    expect((await f(url,{method:'POST',body:rpc('tools/list'),headers:{'Content-Type':'application/json'}})).status).toBe(401);
    expect((await f(url,{method:'POST',body:rpc('tools/list'),headers:headers(token({sub:client}))})).status).toBe(401);
    const metadata=await f(url.replace('/api/chatgpt-mcp','/.well-known/oauth-protected-resource/api/chatgpt-mcp'));
    expect(await metadata.json()).toMatchObject({resource:`${origin}/api/chatgpt-mcp`,authorization_servers:[`${supabase}/auth/v1`]});
    expect(mocked).not.toHaveBeenCalled();
  }));
  it('authenticates at the provider, recognizes an attachment, saves only confident new matches, and reports results',async()=>run(async(url,f)=>{
    const image=await sharp({create:{width:64,height:32,channels:3,background:'#ffffff'}}).png().toBuffer();
    let inserts:Record<string,unknown>[]=[];
    vi.spyOn(globalThis,'fetch').mockImplementation(async(input,init)=>{
      const u=typeof input==='string'?input:input instanceof URL?input.href:input.url;
      const method=init?.method??(input instanceof Request?input.method:'GET');
      if(u.startsWith(`${supabase}/auth/v1/user`))return json({id:owner,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'});
      if(u.startsWith('https://files.oaiusercontent.com/'))return new Response(new Uint8Array(image),{headers:{'Content-Type':'image/png'}});
      if(u===`${origin}/api/shelf-vision`){expect(JSON.parse(String(init?.body)).image).toMatch(/^data:image\/jpeg;base64,/);return json({books:[{title:'Existing',author:'Writer',confidence:.99},{title:'New',author:'Writer',confidence:.97},{title:'Uncertain',author:'Writer',confidence:.4}]});}
      if(u.startsWith(`${supabase}/rest/v1/books`)&&method==='GET')return json([{id:'already',title:'Existing',author:'Writer',isbn:''}]);
      if(u.startsWith(`${supabase}/rest/v1/books`)&&method==='POST'){inserts=JSON.parse(String(init?.body));expect(new Headers(init?.headers).get('prefer')).toContain('resolution=ignore-duplicates');return json(inserts.map(({id,title,author,isbn})=>({id,title,author,isbn})));}
      throw new Error('Unexpected request');
    });
    const list=await f(url,{method:'POST',headers:headers(),body:rpc('tools/list')});expect(list.status).toBe(200);expect((await list.json()).result.tools).toHaveLength(4);
    const scan=await f(url,{method:'POST',headers:headers(),body:rpc('tools/call',{name:'scan_shelf',arguments:{photo:{file_id:'file_test',download_url:'https://files.oaiusercontent.com/attachment'},auto_save:true}})});
    expect(scan.status).toBe(200);const body=await scan.json();expect(body.result.structuredContent.saved).toHaveLength(1);expect(body.result.structuredContent.duplicates).toHaveLength(1);expect(body.result.structuredContent.review).toHaveLength(1);expect(inserts).toHaveLength(1);expect(inserts[0]).toMatchObject({title:'New',user_id:owner,hide_from_share:true});
  }));
  it('uses native-vision matches without photo downloads or paid recognition, saves only clear matches, and skips preview writes',async()=>run(async(url,f)=>{
    const inserts:Record<string,unknown>[][]=[];
    vi.spyOn(globalThis,'fetch').mockImplementation(async(input,init)=>{
      const u=typeof input==='string'?input:input instanceof URL?input.href:input.url;
      const method=init?.method??(input instanceof Request?input.method:'GET');
      if(u.startsWith(`${supabase}/auth/v1/user`))return json({id:owner,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'});
      if(u.startsWith(`${supabase}/rest/v1/books`)&&method==='GET')return json([{id:'already',title:'Existing',author:'Writer',isbn:''}]);
      if(u.startsWith(`${supabase}/rest/v1/books`)&&method==='POST'){const rows=JSON.parse(String(init?.body));inserts.push(rows);return json(rows);}
      throw new Error('Unexpected photo or vision provider request');
    });
    const base={photo:{file_id:'file_test',download_url:'https://files.oaiusercontent.com/attachment',mime_type:'image/jpeg'},books:[{title:'Existing',author:'Writer',legibility:'clear'},{title:'New',author:'Writer',legibility:'clear'},{title:'Maybe',author:'Writer',legibility:'uncertain'}]};
    const preview=await f(url,{method:'POST',headers:headers(),body:rpc('tools/call',{name:'sync_photo_matches',arguments:{...base,auto_save:false}})});
    expect((await preview.json()).result.structuredContent.saved).toHaveLength(0);expect(inserts).toHaveLength(0);
    const scan=await f(url,{method:'POST',headers:headers(),body:rpc('tools/call',{name:'sync_photo_matches',arguments:{...base,auto_save:true}})});
    const body=(await scan.json()).result.structuredContent;expect(body.recognitionSource).toBe('chatgpt_vision');expect(body.saved).toHaveLength(1);expect(body.duplicates).toHaveLength(1);expect(body.review).toHaveLength(1);expect(inserts[0]).toHaveLength(1);expect(inserts[0][0]).toMatchObject({title:'New',user_id:owner,hide_from_share:true});
  }));

});
