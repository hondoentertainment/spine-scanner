import { describe, it, expect } from 'vitest';
import { parseCollectionRecipient, collectionRows } from '../collectionHandoff.ts';
import type { BookEntry } from '../../types.ts';
const nonce='12345678-1234-1234-1234-123456789abc';
const hash=(recipient: string)=>'#rth='+encodeURIComponent(new URLSearchParams({recipient,nonce}).toString());
describe('private collection handoff',()=>{
  it('allows exact HTTPS Sites origin only',()=>{
    expect(parseCollectionRecipient(hash('https://example.chatgpt.site'))).toEqual({recipient:'https://example.chatgpt.site',nonce});
    for (const invalid of ['http://example.chatgpt.site','https://example.chatgpt.site.evil.test','https://example.chatgpt.site/path','https://evil.test','https://example.chatgpt.site:8443']) expect(parseCollectionRecipient(hash(invalid))).toBeNull();
    expect(parseCollectionRecipient('#rth=%')).toBeNull();
  });
  it('only emits minimal title, ISBN and review fields, bounded to 500',()=>{
    const book={id:'fixture',title:'Fixture',author:'Author',isbn:'wish-1',status:'to-read',notes:'PRIVATE',loan:{borrower:'PRIVATE'},locationRoom:'PRIVATE'} as unknown as BookEntry;
    const rows=collectionRows(Array(501).fill(book));
    expect(rows).toHaveLength(500);
    expect(rows[0]).toEqual({id:'fixture',title:'Fixture',author:'Author',isbn:'wish-1',status:'to-read',needs_review:false,wishlist:true});
    expect(JSON.stringify(rows)).not.toContain('PRIVATE');
  });
});
