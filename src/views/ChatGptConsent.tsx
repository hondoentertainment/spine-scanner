import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase.ts';
import { useAuthStore } from '../store/useAuthStore.ts';

const allowedClient = import.meta.env.VITE_CHATGPT_MCP_CLIENT_ID as string | undefined;
function chatGptRedirect(raw: string) {
  try { const url = new URL(raw); return !url.username && !url.password && ['https://chatgpt.com','https://chat.openai.com'].includes(url.origin); }
  catch { return false; }
}

/** Supabase hosts OAuth issuance; this screen uses the existing sign-in session to check owner access. */
export default function ChatGptConsent() {
  const [params] = useSearchParams();
  const id = params.get('authorization_id');
  const { user, session, loading, error: authError, signInWithGoogle } = useAuthStore();
  const [owner,setOwner] = useState<boolean|null>(null);
  const [details,setDetails] = useState<{name:string;scope:string}|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  useEffect(()=>{
    setDetails(null); setError(''); setOwner(null);
    if (!supabase || !allowedClient || !id || !user || !session?.access_token) return;
    let active=true;
    const client = supabase;
    void fetch('/api/chatgpt-mcp?consent=1',{headers:{Authorization:`Bearer ${session.access_token}`},cache:'no-store'}).then(async response=>{
      if(!active)return;
      if(!response.ok){setOwner(false);return;}
      const result=await response.json();if(!active)return;if(result.owner!==true){setOwner(false);return;}
      setOwner(true);
      const {data,error:err}=await client.auth.oauth.getAuthorizationDetails(id);
      if (!active) return;
      if (err || !data) { setError('Could not load the authorization request. Return to ChatGPT and try again.'); return; }
      if ('redirect_url' in data) {
        // Supabase may return this after existing consent. Only return to the known ChatGPT host.
        if (chatGptRedirect(data.redirect_url)) window.location.assign(data.redirect_url);
        else setError('Unexpected authorization destination.');
        return;
      }
      if (data.client.id !== allowedClient || data.user.id !== user.id || !chatGptRedirect(data.redirect_uri)) { setError('This authorization request is not for your private ChatGPT integration.'); return; }
      setDetails({name:data.client.name,scope:data.scope});
    }).catch(()=>{if(active)setError('Authorization service unavailable.');});
    return ()=>{active=false;};
  },[id,user,session?.access_token]);
  const decide=async(approve:boolean)=>{
    if(!supabase||!id||!details||busy||owner!==true)return;
    setBusy(true);setError('');
    try {
      const response=approve?await supabase.auth.oauth.approveAuthorization(id,{skipBrowserRedirect:true}):await supabase.auth.oauth.denyAuthorization(id,{skipBrowserRedirect:true});
      if(response.error||!response.data||!chatGptRedirect(response.data.redirect_url)){setError('Authorization could not be completed securely.');return;}
      window.location.assign(response.data.redirect_url);
    }catch{setError('Authorization service unavailable.');}finally{setBusy(false);}
  };
  return <section style={{padding:'24px',maxWidth:'32rem',margin:'0 auto'}} aria-labelledby="chatgpt-consent-title">
    <h1 id="chatgpt-consent-title">Connect Spine Scanner to ChatGPT</h1>
    <p>Private owner-only access to recognize shelf photos, add new books and check your synced library. Existing books, notes and reading progress will not be changed by the connector.</p>
    {!supabase||!allowedClient||!id?<p role="alert">This private connection is not configured or the authorization link has expired.</p>:loading?<p role="status">Checking your account…</p>:!user?<button onClick={()=>void signInWithGoogle()}>Sign in with your Spine Scanner Google account</button>:owner===false?<p role="alert">This integration is only available to the authorized owner.</p>:details?<><p><strong>Requesting app:</strong> {details.name}</p><p><strong>Requested scopes:</strong> {details.scope}</p><button disabled={busy} onClick={()=>void decide(true)}>Authorize private connection</button>{' '}<button disabled={busy} onClick={()=>void decide(false)}>Deny</button></>:<p role="status">Checking authorization request…</p>}
    {(error||authError)&&<p role="alert">{error||authError}</p>}
  </section>;
}
