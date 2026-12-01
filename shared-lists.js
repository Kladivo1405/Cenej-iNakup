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

let client, account, lists = [], current = '', generation = 0, rowsSignature = '';
let updating = false;
const status = message => { byId('sharedStatus').textContent = message; };

export async function connect() {
  if (client) return client;
  const configuredUrl = localStorage.getItem('cn_sb_url')?.replace(/\/$/, '');
  if (configuredUrl && configuredUrl !== project) throw new Error('Za prijavo izberi projekt CenejšiNakup v nastavitvah povezave.');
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
  account = user;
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
  byId('sharedItems').replaceChildren();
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

function hideLink() {
  byId('sharedLinkRow').hidden = true;
  byId('sharedLink').value = '';
}

async function refreshLists(onlyChanges=false) {
  const revision = generation;
  const results = await query(client.from('shared_lists').select('id,name,owner_id').order('created_at'));
  if (revision !== generation || !account) return;
  if(onlyChanges && JSON.stringify(lists)===JSON.stringify(results))return;
  lists = results;
  const cards=byId('sharedCards');
  cards.replaceChildren();
  for(const list of lists){
    const button=document.createElement('button');
    button.type='button';
    button.className='list-card';
    button.textContent=list.name+' · Skupni listek';
    button.onclick=action(async()=>{ await openList(list.id); revealShared(); });
    cards.append(button);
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
  rowsSignature = '';
  hideLink();
  byId('sharedItems').replaceChildren();
  byId('sharedBasket').hidden = !id;
  const owner = lists.some(list => list.id === id && list.owner_id === account?.id);
  byId('sharedInvite').hidden = !owner;
  byId('sharedMembers').hidden = !owner;
  byId('sharedMemberRows').replaceChildren();
  await Promise.all([refreshRows(), owner ? refreshMembers() : undefined]);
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
      await refreshMembers();
    });
    row.append(name, remove);
    rows.append(row);
  }
}

async function refreshRows() {
  if (!account || !current) return;
  const listId = current, revision = generation;
  const rows = await query(client.from('shared_list_items')
    .select('id,name,qty,bought').eq('list_id',listId).order('created_at').order('id'));
  if (revision !== generation) return;
  if (!rows.length && !lists.some(list => list.id === listId && list.owner_id === account.id)) {
    const available = await query(client.from('shared_lists').select('id').eq('id', listId).maybeSingle());
    if (revision !== generation) return;
    if (!available) {
      status('Dostop do tega listka je bil odvzet.');
      await refreshLists();
      return;
    }
  }
  const signature = JSON.stringify(rows);
  if (signature === rowsSignature) return;
  rowsSignature = signature;
  const container = byId('sharedItems');
  container.replaceChildren();
  for (const row of rows) {
    const line = document.createElement('div');
    line.className = 'line row';
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.style.width = 'auto';
    checkbox.checked = row.bought;
    const text = document.createElement(row.bought ? 's' : 'span');
    text.textContent = ' ' + row.qty + ' × ' + row.name;
    label.append(checkbox, text);
    checkbox.onchange = async () => {
      checkbox.disabled = true;
      try {
        await query(client.from('shared_list_items').update({bought: checkbox.checked}).eq('id', row.id).eq('list_id',listId));
        await refreshRows();
      } catch (error) {
        checkbox.checked = row.bought;
        status(error.message);
      } finally { checkbox.disabled = false; }
    };
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'delete';
    remove.textContent = '✕';
    remove.setAttribute('aria-label', 'Odstrani ' + row.name);
    remove.onclick = action(async () => {
      await query(client.from('shared_list_items').delete().eq('id',row.id).eq('list_id',listId));
      await refreshRows();
    });
    line.append(label, remove);
    container.append(line);
  }
  if (!rows.length) container.textContent = 'Skupni listek je prazen.';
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
function revealShared(){
  byId('sharedTools').open=true;
  byId('sharedTools').scrollIntoView({block:'start'});
}
export async function createWithMember(name,email){
  const db=await connect();
  if(!account)throw new Error('Najprej se prijavi v razdelku Moj račun.');
  current=await query(db.rpc('share_list_by_email',{member_email:email,list_name:name}));
  await refreshLists();
  revealShared();
  status('Skupni listek je ustvarjen. Oba ga lahko urejata.');
}
byId('memberForm').onsubmit=action(async()=>{
  const input=byId('memberEmail');
  await query(client.rpc('share_list_by_email',{member_email:input.value.trim(),target:current}));
  input.value='';
  await refreshMembers();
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
  status('Skupni listek je ustvarjen.');
});
byId('sharedSelect').onchange = action(event => openList(event.target.value));
byId('sharedAdd').onsubmit = action(async () => {
  const input = byId('sharedProduct');
  const name = input.value.trim();
  if (!name || !current) return;
  await query(client.from('shared_list_items').insert({list_id:current,name}));
  input.value = '';
  await refreshRows();
});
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
  if (!document.hidden && !updating && byId('sharedTools').open) refreshRows().catch(error => status(error.message));
}, 4000);

setInterval(()=>{
  if(account && !document.hidden && !updating && !byId('overviewView').hidden)refreshLists(true).catch(error=>status(error.message));
},15000);
