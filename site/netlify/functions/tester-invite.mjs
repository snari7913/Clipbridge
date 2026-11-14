import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {renderInviteCard} from './tester-invite-core.mjs';
const validId=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export default async request=>{
  const template=await readFile(join(process.cwd(),'invite/index.html'),'utf8');
  const id=new URL(request.url).searchParams.get('id');let name;
  if(validId(id)){
    try{
      const r=await fetch('https://mlhnaizofrknrydaxpuo.supabase.co/rest/v1/rpc/get_tester_invite_card',{method:'POST',headers:{apikey:'sb_publishable_PyeNPMJ28i0t-8iBhcvTAQ_T1Hgin5K','content-type':'application/json'},body:JSON.stringify({p_invite_id:id}),signal:AbortSignal.timeout(5000)});
      if(r.ok){const card=await r.json();if(typeof card?.invitee_name==='string')name=card.invitee_name;}
    }catch{/* The browser can retry the invitation; never fail the whole page. */}
  }
  return new Response(renderInviteCard(template,name),{headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','x-robots-tag':'noindex, nofollow'}});
};
