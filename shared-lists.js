const byId = id => document.getElementById(id);
const project = 'https://pccpqzkdmuedtshpbvph.supabase.co';
const appUrl = new URL('.', location.href);
const inviteKey = 'cn_pending_shared_invite';
const address = new URL(location.href);
const fragmentInvite = new URLSearchParams(address.hash.slice(1)).get('povabilo');
const invitation = fragmentInvite ?? address.searchParams.get('povabilo');
if (invitation) {
  if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(invitation)) {
    sessionStorage.setItem(inviteKey, invitation);
  }
  address.searchParams.delete('povabilo');
  if (fragmentInvite !== null) address.hash = '';
  history.replaceState(null, '', address);
}

let client, account, lists = [], current = '', generation = 0;
let updating = false;
const status = message => { byId('sharedStatus').textContent = message; };

export async function connect() {
  if (client) return client;
  const configuredUrl = localStorage.getItem('cn_sb_url')?.replace(/\/$/, '');
  if (configuredUrl && configuredUrl !== project) throw new Error('Za prijavo izberi projekt cenejsi-nakup v nastavitvah povezave.');
  const savedKey = localStorage.getItem('cn_sb_key');
  const key = isPublicSupabaseKey(savedKey || '') ? savedKey : accountPublicKey;
  client = window.supabase.createClient(project, key, {auth: {flowType: 'pkce'}});
  client.auth.onAuthStateChange((event, session) => {
    setTimeout(() => syncAccount(session?.user), 0);
  });
  return client;
}

async function query(request) {
  const {data, error} = await request;
  if (error) throw error;
  return data;
}

function action(handler) {
  return async event => {
    event.preventDefault();
    if (updating) return;
    updating = true;
    try { await handler(event); }
    catch (error) { status(error.message || 'Dejanja ni bilo mogoče dokončati.'); }
    finally { updating = false; }
  };
}

async function syncAccount(user) {
  if (account?.id === user?.id && account) return;
  if(sharedEditor)selectEditor(null,activeList().items);
  account = user;
  window.dispatchEvent(new CustomEvent('wallet-account',{detail:user?.id||null}));
  priceAdmin=false;
  byId('adminBadge').hidden=true;
  byId('searchInbox').open=false;
  byId('searchInbox').hidden=true;
  byId('searchInboxRows').replaceChildren();
  byId('searchInboxStatus').textContent='';
  byId('manualPrices').hidden=byId('priceInbox').hidden=!user;
  byId('priceInbox').open=false;
  byId('inboxRows').replaceChildren();
  byId('inboxStatus').textContent=byId('manualStatus').textContent='';
  byId('manualHint').textContent='Predlog in odločitev najdeš v predalu za cene.';
  byId('manualPriceForm').querySelector('button').textContent='Pošlji v potrditev';
  render();
  if(user)void refreshAdmin(user.id);
  window.dispatchEvent(new Event('cn-notebook-account'));
  generation++;
  current = '';
  lists = [];
  byId('sharedCards').replaceChildren();
  byId('sharedUser').textContent = user?.email || '';
  byId('sharedAccount').hidden = !user;
  byId('accountGuest').hidden = Boolean(user);
  byId('accountSignedIn').hidden = !user;
  if (user) {
    clearPendingEmail();
    byId('authStatus').textContent = '';
  }
  byId('sharedBasket').hidden = true;
  byId('sharedInvite').hidden = true;
  byId('sharedMembers').hidden = true;
  byId('sharedMemberRows').replaceChildren();
  hideLink();
  if (!user) return;
  try {
    const token = sessionStorage.getItem(inviteKey), revision = generation;
    if (token) {
      sessionStorage.removeItem(inviteKey);
      try {
        const joined = await query(client.rpc('join_shared_list', {invitation: token}));
        if (revision !== generation) return;
        current = joined;
        status('Pridružil si se skupnemu listku.');
      } catch (error) { status(error.message); }
    }
    await refreshLists();
  } catch (error) { status(error.message); }
}

async function refreshAdmin(id){
  try{
    const allowed=await query(client.rpc('is_price_admin'));
    if(account?.id!==id || allowed!==true)return;
    priceAdmin=true;
    byId('manualHint').textContent='Cena se objavi neposredno v ceniku trgovca.';
    byId('manualPriceForm').querySelector('button').textContent='Objavi ceno';
    byId('manualPrices').hidden=byId('adminBadge').hidden=byId('searchInbox').hidden=false;
    render();
    const rows=localNotebookPrices();
    if(rows.length){
      const {syncPrices}=await import('./price-notebook.js?v=0.36');
      if(account?.id!==id)return;
      if(await syncPrices(rows)){
        manualRequest=null;
        if(!byId('pricesView').hidden||!byId('listView').hidden)void loadManualPrices();
      }
    }
  }catch{byId('notebookSyncStatus').textContent='Prenos cen lahko ponoviš z gumbom za prenos iz naprave.'}
}

function hideLink() {
  byId('sharedLinkRow').hidden = true;
  byId('sharedLink').value = '';
}

async function refreshLists(onlyChanges=false) {
  const revision = generation;
  const results = await query(client.rpc('my_shared_list_cards'));
  if (revision !== generation || !account) return;
  if(onlyChanges && JSON.stringify(lists)===JSON.stringify(results))return;
  lists = results;
  spending.setLists(lists);
  if(sharedEditor && !lists.some(list=>list.id===sharedEditor.id))selectEditor(null,activeList().items);
  const cards=byId('sharedCards');
  cards.replaceChildren();
  for(const list of lists){
    const button=document.createElement('button');
    button.type='button';
    button.className='list-card';
    const title=document.createElement('strong'),members=document.createElement('small');
    title.textContent=list.name;
    members.textContent=list.other_members.length?'Deliš z: '+list.other_members.join(', '):'Skupni listek · Za zdaj samo ti';
    button.append(title,members);
    button.onclick=action(async()=>{ await enterEditor(list); });
    if(list.owner_id===account.id){
      cards.append(listActions(button,list.name,'Skupni listek in njegove postavke bodo izbrisani za vse člane.',async()=>{
        await query(client.from('shared_lists').delete().eq('id',list.id).select('id').single());
        await refreshLists();
      }));
    }else cards.append(button);
  }
  const select = byId('sharedSelect');
  select.replaceChildren(...lists.map(list => new Option(list.name, list.id)));
  select.value = lists.some(list => list.id === current) ? current : lists[0]?.id || '';
  await openList(select.value);
}

async function openList(id) {
  current = id;
  byId('sharedSelect').value=id;
  generation++;
  hideLink();
  byId('sharedBasket').hidden = !id;
  const owner = lists.some(list => list.id === id && list.owner_id === account?.id);
  byId('sharedInvite').hidden = !owner;
  byId('sharedMembers').hidden = !owner;
  byId('sharedMemberRows').replaceChildren();
  if(owner)await refreshMembers();
}

async function refreshMembers() {
  const listId = current, revision = generation;
  const members = await query(client.rpc('shared_list_members_for_owner', {target: listId}));
  if (revision !== generation) return;
  const rows = byId('sharedMemberRows');
  rows.replaceChildren();
  if (!members.length) rows.textContent = 'Povabila še nihče ni sprejel.';
  for (const member of members) {
    const row = document.createElement('div');
    row.className = 'line row';
    const name = document.createElement('span');
    name.textContent = member.email || 'Član ' + member.user_id.slice(-8);
    name.style.overflowWrap = 'anywhere';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'light';
    remove.textContent = 'Odvzemi dostop';
    remove.setAttribute('aria-label', 'Odvzemi dostop: ' + name.textContent);
    remove.onclick = action(async () => {
      if (!confirm('Odvzamem dostop temu članu?')) return;
      const removed = await query(client.rpc('remove_shared_list_member', {target: listId, member: member.user_id}));
      if (revision !== generation) return;
      hideLink();
      status(removed ? 'Dostop je odvzet. Neuporabljeno povabilo je razveljavljeno.' : 'Član nima več dostopa.');
      await refreshLists();
    });
    row.append(name, remove);
    rows.append(row);
  }
}

function loadRows(id){
  return query(client.from('shared_list_items').select('id,name,qty,bought,shared_offer_choices(*)')
    .eq('list_id',id).order('created_at').order('id'));
}

async function enterEditor(list){
  if(!account || !list)return;
  const user=account.id, start=editorRevision;
  const rows=await loadRows(list.id);
  if(account?.id!==user || start!==editorRevision)return;
  let serial=0;
  async function reload(){
    const request=++serial;
    const latest=await loadRows(list.id);
    if(sharedEditor!==editor || request!==serial)return;
    if(!latest.length){
      const available=await query(client.from('shared_lists').select('id').eq('id',list.id).maybeSingle());
      if(sharedEditor!==editor || request!==serial)return;
      if(!available){
        selectEditor(null,activeList().items);
        location.hash='seznami';
        status('Dostop do listka je bil odvzet.');
        await refreshLists();
        return;
      }
    }
    $('editorStatus').textContent='';
    if(JSON.stringify(items)!==JSON.stringify(latest)){
      items=latest;
      render();
      if(offerDialog.open){
        if(!items.some(row=>row.id===offerOrigin?.dataset.offerItem))offerDialog.close();
        else $('offerSort').onchange?.();
      }
    }
  }
  async function change(operation,args){
    const table=()=>client.from('shared_list_items');
    if(operation==='add' || operation==='quantity'){
      await query(client.rpc('adjust_shared_item',{target:list.id,product_name:args.name??null,
        row_id:args.id??null,delta:args.delta??1}));
    }else if(operation==='offer'){
      const selections=client.from('shared_offer_choices');
      if(args.pick)await query(selections.upsert({...args.pick,item_id:args.id,store:args.store},{onConflict:'item_id,store'}));
      else await query(selections.delete().eq('item_id',args.id).eq('store',args.store));
    }else if(operation==='check'){
      await query(table().update({bought:args.bought}).eq('list_id',list.id).eq('id',args.id));
    }else if(operation==='remove'){
      await query(table().delete().eq('list_id',list.id).eq('id',args.id));
    }else if(operation==='clear' && args.ids.length){
      await query(table().delete().eq('list_id',list.id).in('id',args.ids));
    }
    await reload();
  }
  const editor={id:list.id,name:list.name,change,reload};
  selectEditor(editor,rows);
  location.hash='listek';
}

const pendingEmailKey = 'cn_signup_email';
const authStatus = message => { byId('authStatus').textContent = message; };
function showCode(email) {
  sessionStorage.setItem(pendingEmailKey, email);
  byId('emailAccess').open = true;
  byId('emailForm').hidden = true;
  byId('codeForm').hidden = false;
  byId('loginPassword').value = '';
  authStatus('Preveri e-pošto na ' + email + '. Vnesi kodo ali uporabi potrditveno povezavo v sporočilu.');
}
function clearPendingEmail() {
  sessionStorage.removeItem(pendingEmailKey);
  byId('emailForm').hidden = false;
  byId('codeForm').hidden = true;
  byId('codeForm').reset();
  byId('loginPassword').value = '';
}
function authAction(handler) {
  return action(async event => {
    authStatus('');
    try { await handler(event); }
    catch (error) { authStatus(error.message || 'Prijava ni uspela. Poskusi znova.'); }
  });
}
byId('emailForm').onsubmit = authAction(async event => {
  const email = byId('loginEmail').value.trim();
  const password = byId('loginPassword').value;
  const {auth} = await connect();
  if (event.submitter?.value === 'register') {
    const data = await query(auth.signUp({email,password,options:{emailRedirectTo:appUrl.href}}));
    if (!data.session) showCode(email);
  } else {
    const {error} = await auth.signInWithPassword({email,password});
    if (error?.code === 'email_not_confirmed') showCode(email);
    else if (error) throw error;
  }
});
byId('codeForm').onsubmit = authAction(async () => {
  const {auth} = await connect();
  await query(auth.verifyOtp({email:sessionStorage.getItem(pendingEmailKey),token:byId('loginCode').value.trim(),type:'signup'}));
});
byId('resendCode').onclick = authAction(async () => {
  const {auth} = await connect();
  await query(auth.resend({type:'signup',email:sessionStorage.getItem(pendingEmailKey),options:{emailRedirectTo:appUrl.href}}));
  authStatus('Potrditveno sporočilo je bilo ponovno poslano.');
});
byId('changeEmail').onclick = action(async () => {clearPendingEmail(); authStatus('');});
byId('googleLogin').onclick = authAction(async () => {
  const auth = (await connect()).auth;
  await query(auth.signInWithOAuth({provider:'google',options:{redirectTo:appUrl.href}}));
});
byId('googleLogout').onclick = authAction(async () => {
  await query(client.auth.signOut());
  authStatus('Odjavljen si.');
});
if (sessionStorage.getItem(pendingEmailKey)) showCode(sessionStorage.getItem(pendingEmailKey));
export async function createWithMember(name,email){
  const db=await connect();
  if(!account)throw new Error('Najprej se prijavi v razdelku Moj račun.');
  current=await query(db.rpc('share_list_by_email',{member_email:email,list_name:name}));
  await refreshLists();
  await enterEditor(lists.find(list=>list.id===current));
  status('Skupni listek je ustvarjen. Oba ga lahko urejata.');
}
byId('memberForm').onsubmit=action(async()=>{
  const input=byId('memberEmail');
  await query(client.rpc('share_list_by_email',{member_email:input.value.trim(),target:current}));
  input.value='';
  await refreshLists();
  status('Uporabnik ima dostop do skupnega listka.');
});
byId('sharedCreate').onsubmit = action(async () => {
  const input = byId('sharedName');
  const name = input.value.trim();
  if (!name) return;
  const initial = byId('sharedCopy').checked ? items.map(({name, qty}) => ({name, qty})) : [];
  current = await query(client.rpc('create_shared_list',{list_name:name,initial_items:initial}));
  input.value = '';
  await refreshLists();
  await enterEditor(lists.find(list=>list.id===current));
  status('Skupni listek je ustvarjen.');
});
byId('sharedSelect').onchange = action(event => openList(event.target.value));
byId('openShared').onclick=action(()=>enterEditor(lists.find(list=>list.id===current)));
byId('sharedInvite').onclick = action(async () => {
  const token = await query(client.rpc('invite_to_shared_list',{target:current}));
  const link = new URL(appUrl);
  link.hash = new URLSearchParams({povabilo: token}).toString();
  byId('sharedLink').value = link.href;
  byId('sharedLinkRow').hidden = false;
  status('Povezava velja sedem dni in omogoča eno pridružitev.');
});
byId('sharedCopyLink').onclick = action(async () => {
  const input = byId('sharedLink');
  try {
    await navigator.clipboard.writeText(input.value);
    status('Povezava je kopirana.');
  } catch {
    input.focus();
    input.select();
    status('Kopiraj označeno povezavo.');
  }
});
connect().catch(error => authStatus(error.message));
if (invitation) status('Prijavi se v razdelku Moj račun, da se pridružiš listku.');
setInterval(() => {
  const editor=sharedEditor;
  if(editor && !document.hidden)editor.reload().catch(error=>{if(sharedEditor===editor)$('editorStatus').textContent=error.message;});
}, 4000);

setInterval(()=>{
  if(account && !document.hidden && !updating && !byId('overviewView').hidden)refreshLists(true).catch(error=>status(error.message));
},15000);
