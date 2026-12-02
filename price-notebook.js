import {connect} from './shared-lists.js?v=0.37';

const retailers = new Map([['Lidl','lidl'],['Hofer','hofer'],['Spar','spar'],['Tuš','tus'],['Mercator','mercator'],['Eurospin','eurospin']]);
const status = document.getElementById('notebookSyncStatus');

function localRow(row) {
  const count = amount(row.unit);
  const quantity = count && count.v>0 && count.count>0 ? count.v*count.count : null;
  const price=numericPrice(row);
  const unitPrice = quantity ? price/quantity : null;
  const localDate=String(row.date||'').trim();
  const parts=localDate.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\.?$/);
  const day=parts?[parts[3],parts[2].padStart(2,'0'),parts[1].padStart(2,'0')].join('-'):localDate;
  return {
    retailer_id:retailers.get(row.store), product_name:String(row.name || '').trim().slice(0,160),
    packaging:String(row.unit || '').trim().slice(0,100), quantity_value:quantity,
    quantity_unit:quantity?count.kind:null, price_eur:price,
    unit_price_eur:unitPrice>=0.00005?unitPrice:null, source_kind:row.manual?'manual':'receipt',observed_on:day
  };
}

export async function syncPrices(rows,expected=notebookAccount) {
  let client;
  try { client = await connect(); } catch { return false; }
  const {data:{session}} = await client.auth.getSession();
  if (!session || !expected || session.user.id!==expected) return false;
  if(!rows.length)throw Error('V tem profilu ni cen za prenos.');
  const payload=rows.map(localRow).filter(row => row.retailer_id && row.product_name && typeof row.price_eur==='number'
    && row.price_eur>0 && /^\d{4}-\d{2}-\d{2}$/.test(row.observed_on||'') && row.observed_on>='2000-01-01');
  for (let i=0;i<payload.length;i+=100) {
    const {data:{session:current}} = await client.auth.getSession();
    if (session.user.id!==current?.user.id) throw new Error('Račun se je med prenosom zamenjal.');
    const {error} = await client.from('personal_product_prices').upsert(payload.slice(i,i+100), {
      onConflict:'user_id,retailer_id,product_name,packaging,observed_on,source_kind,price_eur',
      ignoreDuplicates:true, defaultToNull:false
    }).setHeader('Authorization','Bearer '+current.access_token);
    if (error) throw error;
  }
  if(payload.length!==rows.length)throw Error('Uspešno obdelano: '+payload.length+' od '+rows.length+'. Pri preostalih preveri naziv, trgovino, datum in ceno.');
  return true;
}

let running=false,queued=false;
async function syncLocalPrices(){
  if(running){queued=true;return;}
  const user=notebookAccount,profile=activeProfile;
  if(!user||!navigator.onLine)return;
  const current=()=>user===notebookAccount&&profile===activeProfile;
  running=true;
  try{
    const rows=localNotebookPrices();
    if(!rows.length)return;
    const owner=readProfile('listk_price_history_owner',null)||user;
    writeProfile('listk_price_history_owner',owner);
    const mine=rows.filter(row=>(row.notebookOwner||owner)===user);
    if(!mine.length)return;
    const key='listk_price_sync_v1:'+user;
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(mine)));
    const signature=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    if(!current()||readProfile(key,null)===signature)return;
    const client=await connect();
    const {data:admin,error}=await client.rpc('is_price_admin');
    if(error)throw error;
    if(!current())return;
    const direct=mine.filter(row=>admin||!row.manual);
    if(direct.length&&!await syncPrices(direct,user))return;
    if(!admin)for(const row of mine.filter(row=>row.manual)){
      if(!current())return;
      await submitProposal(row);
    }
    if(!current())return;
    writeProfile(key,signature);
    manualRequest=null;
    status.textContent='';
    if(!$('pricesView').hidden||!$('listView').hidden)void loadManualPrices();
  }catch{
    if(current())status.textContent='Nekatere cene še čakajo na prenos. Aplikacija bo poskusila znova.';
  }finally{
    running=false;
    if(queued){queued=false;void syncLocalPrices();}
  }
}
window.addEventListener('cn-notebook-account',()=>{status.textContent='';void syncLocalPrices();});
window.addEventListener('cn-profile-changed',()=>{status.textContent='';void syncLocalPrices();});
window.addEventListener('online',syncLocalPrices);
window.addEventListener('cn-notebook-save',syncLocalPrices);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void syncLocalPrices();});
setInterval(()=>{if(!document.hidden)void syncLocalPrices();},60000);
void syncLocalPrices();

export async function submitProposal(row,expected=notebookAccount){
  const db=await connect(), entry=localRow(row);
  const {data:{session}}=await db.auth.getSession();
  if(!session||session.user.id!==expected)throw Error('Za oddajo se znova prijavi.');
  const {error}=await db.rpc('submit_price_proposal',{
    shop:entry.retailer_id,item:entry.product_name,packaging:entry.packaging,eur:entry.price_eur,
    qty:entry.quantity_value,measure:entry.quantity_unit,day:entry.observed_on
  }).setHeader('Authorization','Bearer '+session.access_token);
  if(error)throw error;
}

const inbox=document.getElementById('priceInbox');
let limit=25, revision=0, deciding=false;
const labels={pending:'V pregledu',approved:'Odobreno',rejected:'Zavrnjeno'};
function inboxRow(entry){
  const detail=document.createElement('details'), title=document.createElement('summary');
  detail.dataset.id=entry.id;
  const shop=[...retailers].find(([,id])=>id===entry.retailer)?.[0]||entry.retailer;
  title.textContent=entry.product+' · '+shop+' · '+money(entry.price)+' · '+labels[entry.state];
  const info=document.createElement('p');
  info.textContent=[priceAdmin?entry.sender:'',entry.pack,'Datum cene '+entry.observed,
    entry.decided?'Odločitev '+new Date(entry.decided).toLocaleString('sl-SI'):''].filter(Boolean).join(' · ');
  detail.append(title,info);
  if(priceAdmin && entry.state==='pending')for(const [approve,label] of [[true,'Odobri'],[false,'Zavrni']]){
    const button=document.createElement('button');
    button.type='button';button.className=approve?'primary':'light';button.textContent=label;
    button.onclick=async()=>{
      if(deciding)return;
      deciding=true;
      for(const b of detail.querySelectorAll('button'))b.disabled=true;
      try{
        const db=await connect();
        const {error}=await db.rpc('decide_price_proposal',{target:entry.id,approve});
        if(error)throw error;
        manualRequest=null;await refreshInbox();
      }catch{document.getElementById('inboxStatus').textContent='Odločitve ni bilo mogoče potrditi. Osveži predal in poskusi znova.'}
      finally{deciding=false;for(const b of detail.querySelectorAll('button'))b.disabled=false}
    };
    detail.append(button);
  }
  return detail;
}
async function refreshInbox(){
  if(!inbox.open||inbox.hidden)return;
  const request=++revision, rows=document.getElementById('inboxRows'),note=document.getElementById('inboxStatus');
  try{
    const db=await connect();
    const {data,error}=await db.rpc('price_inbox').range(0,limit);
    if(request!==revision||!inbox.open||inbox.hidden)return;
    if(error)throw error;
    const expanded=new Set([...rows.querySelectorAll('details[open]')].map(el=>el.dataset.id));
    rows.replaceChildren(...data.slice(0,limit).map(entry=>{
      const detail=inboxRow(entry);detail.open=expanded.has(entry.id);return detail;
    }));
    document.getElementById('inboxMore').hidden=data.length<=limit;
    note.textContent=data.length?'':'Predal je prazen.';
  }catch{if(request===revision)note.textContent='Predala ni bilo mogoče naložiti.'}
}
inbox.ontoggle=()=>{limit=25;void refreshInbox()};
document.getElementById('inboxMore').onclick=()=>{limit+=25;void refreshInbox()};
window.addEventListener('cn-notebook-account',()=>{revision++;limit=25});
setInterval(()=>{if(!document.hidden&&!deciding)void refreshInbox()},15000);

const searchInbox=document.getElementById('searchInbox');
let searchRevision=0;
searchInbox.ontoggle=refreshSearchInbox;
async function refreshSearchInbox(){
  const revision=++searchRevision;
  if(searchInbox.hidden||!searchInbox.open)return;
  const rows=document.getElementById('searchInboxRows'),status=document.getElementById('searchInboxStatus');
  try{
    const db=await connect();
    const {data,error}=await db.rpc('product_search_inbox');
    if(revision!==searchRevision||searchInbox.hidden)return;
    if(error)throw error;
    rows.replaceChildren();
    status.textContent=data.length?'Poveži izraz z nazivom, po katerem naj Listk išče pri vseh trgovcih.':'Ni ponavljajočih se iskanj brez zadetkov.';
    for(const entry of data){
      const form=document.createElement('form'),label=document.createElement('label');
      const input=document.createElement('input'),button=document.createElement('button');
      label.textContent=entry.term+' ('+entry.misses+'×) ';
      input.required=true;input.minLength=2;input.maxLength=100;input.placeholder='Naziv izdelka ali skupine';
      button.textContent='Poveži';button.type='submit';label.append(input);form.append(label,button);rows.append(form);
      form.onsubmit=async event=>{
        event.preventDefault();button.disabled=true;
        try{
          const {error}=await db.rpc('link_product_term',{search_term:entry.term,product:input.value.trim()});
          if(error)throw error;
          form.remove();status.textContent='Povezava je shranjena.';
        }catch{status.textContent='Povezave ni bilo mogoče shraniti. Preveri naziv in poskusi znova.'}
        finally{button.disabled=false}
      };
    }
  }catch{if(revision===searchRevision)status.textContent='Predala ni bilo mogoče naložiti.'}
}
