// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { classifyBooks, classifyChatGptPhotoMatches, cleanIsbn, planInserts, readConfig, claimsMatch, validateFileUrl, tools } from '../../../api/chatgpt-mcp.ts';
const owner = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const client = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const config = readConfig({ CHATGPT_MCP_ORIGIN:'https://scanner.example',SUPABASE_URL:'https://project.supabase.co',SUPABASE_ANON_KEY:'test-anon',CHATGPT_MCP_OWNER_ID:owner,CHATGPT_MCP_CLIENT_ID:client })!;
const token = (payload: object) => `test.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.unverified`;
const valid = {sub:owner,client_id:client,iss:'https://project.supabase.co/auth/v1',aud:'authenticated',exp:Date.now()/1000+60};

describe('private ChatGPT MCP safety and recognition',()=>{
  it('fails closed without an explicit owner, OAuth client, HTTPS origin and public database key',()=>{
    expect(readConfig({})).toBeNull();
    expect(readConfig({CHATGPT_MCP_ORIGIN:'http://scanner.example',SUPABASE_URL:'https://project.supabase.co',SUPABASE_ANON_KEY:'test',CHATGPT_MCP_OWNER_ID:owner,CHATGPT_MCP_CLIENT_ID:client})).toBeNull();
    expect(config.owner).toBe(owner);
  });
  it('only accepts expected OAuth claims (signature must separately be verified via Auth)',()=>{
    expect(claimsMatch(token(valid),config)).toBe(true);
    for (const bad of [{sub:client},{client_id:owner},{client_id:undefined},{iss:'https://attacker.example'},{aud:'anon'},{exp:0}]) expect(claimsMatch(token({...valid,...bad}),config)).toBe(false);
  });
  it('rejects attachment SSRF and untrusted URLs',()=>{
    expect(validateFileUrl('https://files.oaiusercontent.com/path?sig=secret',[]).hostname).toBe('files.oaiusercontent.com');
    for(const url of ['http://files.oaiusercontent.com/p','https://files.oaiusercontent.com.evil.com/p','https://127.0.0.1/','https://files.oaiusercontent.com:444/p','https://user:pass@files.oaiusercontent.com/p','https://169.254.169.254/latest']) expect(()=>validateFileUrl(url,[])).toThrow();
  });
  it('validates ISBN and canonicalizes ISBN-10',()=>{
    expect(cleanIsbn('0-14-103614-1')).toBe('9780141036144');
    expect(cleanIsbn('9780141036145')).toBe('');
    expect(cleanIsbn('9780141036144')).toBe('9780141036144');
  });
  it('leaves uncertain or missing confidence and missing authors for review',()=>{
    const {accepted,review}=classifyBooks([{title:'1984',author:'George Orwell',isbn:'9780141036144',confidence:.98},{title:'Maybe',author:'Unknown author',confidence:1},{title:'Blur',author:'A Writer',confidence:.6},{title:'Missing',author:'A Writer'},{title:'Anonymous',confidence:.99}]);
    expect(accepted.map(b=>b.title)).toEqual(['1984']);expect(review).toHaveLength(4);
  });
  it('keeps partial and inferred native-vision readings out of automatic saves',()=>{
    const {accepted,review}=classifyChatGptPhotoMatches([{title:'Existing',author:'Writer',legibility:'clear',isbn:'9780141036145'},{title:'Ambiguous',author:'Writer',legibility:'uncertain',confidence:1},{title:'Missing',author:'',legibility:'clear'},{title:'Unmarked',author:'Writer'}]);
    expect(accepted).toEqual([{title:'Existing',author:'Writer',isbn:''}]);expect(review).toHaveLength(3);
  });
  it('does not overwrite existing books; repeat connector inserts have stable owner-specific IDs',()=>{
    const books=[{title:'THE BOOK!',author:'José Author',isbn:''},{title:'The Book',author:'Jose Author',isbn:''},{title:'Different edition',author:'Someone',isbn:'9780141036144'}];
    const existing=[{id:'existing',title:'1984',author:'George Orwell',isbn:'9780141036144'}];
    const a=planInserts(owner,books,existing);expect(a.rows).toHaveLength(1);expect(a.duplicates).toHaveLength(2);expect(a.rows[0].hide_from_share).toBe(true);
    expect(planInserts(owner,books,existing).rows[0].id).toBe(a.rows[0].id);expect(planInserts(client,books,existing).rows[0].id).not.toBe(a.rows[0].id);
  });
  it('advertises a genuine ChatGPT file parameter and honest mutation hints',()=>{
    const scan=tools.find(t=>t.name==='scan_shelf')!;expect(scan._meta?.['openai/fileParams']).toEqual(['photo']);expect(scan.annotations?.readOnlyHint).toBe(false);expect(scan.annotations?.destructiveHint).toBe(false);
  });
});
