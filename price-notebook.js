import {connect} from './shared-lists.js?v=0.14';

const byId = id => document.getElementById(id);
const retailers = new Map([['Lidl','lidl'],['Hofer','hofer'],['Spar','spar'],['Tuš','tus'],['Mercator','mercator'],['Eurospin','eurospin']]);
const storeSelect = byId('notebookStore');
const searchInput = byId('notebookQuery');
const output = byId('notebookEntries');
const status = byId('notebookStatus');
const listMore = byId('notebookMore');
const localSection = byId('notebookLocal');
const syncButton = byId('notebookSync');
const syncStatus = byId('notebookSyncStatus');
const pageSize = 30;
const sourceLabels = {website:'Spletni vir',catalogue:'Katalog',receipt:'Račun',manual:'Ročni vnos'};
const unitLabels = {kg:'kg',l:'l',kos:'kos',list:'list',rol:'rol'};
let revision = 0, currentOffset = 0, busy = false;
let anonymousConnection;

for (const [name, id] of retailers) storeSelect.add(new Option(name, id));

async function remoteClient() {
  const url = localStorage.getItem('cn_sb_url')?.replace(/\/$/, '') || '';
  const key = localStorage.getItem('cn_sb_key') || '';
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !isPublicSupabaseKey(key)) return null;
  if (url === 'https://pccpqzkdmuedtshpbvph.supabase.co') return connect();
  if (anonymousConnection?.url !== url || anonymousConnection?.key !== key) {
    const client = window.supabase.createClient(url, key, {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    anonymousConnection = {url,key,client};
  }
  return anonymousConnection.client;
}

function dateLabel(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return '';
  return new Date(date+'T12:00:00Z').toLocaleDateString('sl-SI',{timeZone:'Europe/Ljubljana'});
}

function priceLine(row) {
  const unitPrice = Number(row.unit_price_eur);
  const unit = unitLabels[row.quantity_unit];
  return unitPrice > 0 && unit
    ? money(row.price_eur)+' · '+(unit==='list'?money(unitPrice*100)+'/100 listov':money(unitPrice)+'/'+unit)
    : money(row.price_eur);
}

function sourceLabel(row) {
  const description = [sourceLabels[row.source_kind], row.price_kind==='loyalty'?'Lidl Plus':''];
  if (row.price_status==='unverified') description.push('Nepotrjena cena');
  if (row.valid_from) description.push('Od '+dateLabel(row.valid_from));
  if (row.valid_until) description.push('Do '+dateLabel(row.valid_until));
  return description.filter(Boolean).join(' · ');
}

function historyLine(row) {
  const entry = document.createElement('p');
  const heading = document.createElement('b');
  heading.textContent = dateLabel(row.observed_on)+' · '+priceLine(row);
  const source = document.createElement('small');
  source.textContent = sourceLabel(row);
  entry.append(heading,document.createElement('br'),source);
  if (validOfferLink(row.source_url)) {
    const link = document.createElement('a');
    link.href = row.source_url;
    link.textContent = 'Odpri vir ↗';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    entry.append(document.createElement('br'),link);
  }
  return entry;
}

function productEntry(row, loadHistory) {
  const item = document.createElement('details');
  item.className = 'line notebook-item';
  const title = document.createElement('summary');
  const name = document.createElement('strong');
  name.textContent = row.product_name;
  const subtitle = document.createElement('span');
  subtitle.className = 'notebook-caption muted';
  const variant = document.createElement('small');
  variant.textContent = [
    normalize(row.product_name).includes(normalize(row.brand))?'':row.brand,
    row.product_variant,row.packaging,dateLabel(row.observed_on)
  ].filter(Boolean).join(' · ');
  const price = document.createElement('small');
  price.textContent = priceLine(row)+(row.price_kind==='loyalty'?' · Lidl Plus':'');
  subtitle.append(variant,price);
  title.append(name,subtitle);
  const history = document.createElement('div');
  history.className = 'notebook-history';
  item.append(title,history);
  item.addEventListener('toggle', async () => {
    if (!item.open || history.children.length) return;
    let offset = 0;
    const more = document.createElement('button');
    more.className = 'light';
    more.type = 'button';
    more.textContent = 'Več zabeleženih cen';
    async function fetchPage() {
      more.disabled = true;
      try {
        const rows = await loadHistory(offset);
        more.remove();
        history.querySelector('[role="status"]')?.remove();
        history.append(...rows.slice(0,pageSize).map(historyLine));
        offset += Math.min(rows.length,pageSize);
        if (rows.length>pageSize) history.append(more);
      } catch {
        if (!history.querySelector('[role="status"]')) {
          const message = document.createElement('p');
          message.setAttribute('role','status');
          message.textContent = 'Zgodovina trenutno ni dosegljiva.';
          history.append(message);
        }
        history.append(more);
      } finally { more.disabled = false; }
    }
    more.onclick = fetchPage;
    const waiting = document.createElement('p');
    waiting.setAttribute('role','status');
    waiting.textContent = 'Nalagam zgodovino …';
    history.append(waiting);
    await fetchPage();
  });
  return item;
}

function localRow(row) {
  const count = amount(row.unit);
  const quantity = count && count.v>0 && count.count>0 ? count.v*count.count : null;
  const unitPrice = quantity ? row.price/quantity : null;
  return {
    retailer_id:retailers.get(row.store), product_name:String(row.name || '').trim().slice(0,160),
    packaging:String(row.unit || '').trim().slice(0,100), quantity_value:quantity,
    quantity_unit:quantity?count.kind:null, price_eur:row.price,
    unit_price_eur:unitPrice>=0.00005?unitPrice:null, source_kind:row.manual?'manual':'receipt',observed_on:row.date
  };
}

function renderLocal() {
  const target = byId('notebookLocalEntries');
  target.replaceChildren();
  const q = normalize(searchInput.value);
  const groups = new Map();
  for (const row of localNotebookPrices().map(localRow)) {
    if (row.retailer_id!==storeSelect.value||!normalize(row.product_name+' '+row.packaging).includes(q)) continue;
    const identity = JSON.stringify([normalize(row.product_name),amount(row.packaging)]);
    const entries = groups.get(identity) || [];
    entries.push(row);
    groups.set(identity,entries);
  }
  localSection.hidden = !groups.size;
  for (const entries of groups.values()) {
    target.append(productEntry(entries[0], offset => entries.slice(offset,offset+pageSize+1)));
  }
}

async function publicNotebook(more=false) {
  if (more && busy) return;
  const expected = more ? revision : ++revision;
  if (!more) {
    output.replaceChildren();
    currentOffset = 0;
    listMore.hidden = true;
    renderLocal();
  }
  const store = storeSelect.value;
  const query = searchInput.value.trim();
  status.textContent = 'Nalagam beležnico …';
  busy = true;
  listMore.disabled = true;
  try {
    const client = await remoteClient();
    if (revision !== expected) return;
    if (!client) {
      status.textContent = 'Za javne cene odpri nastavitve Supabase.';
      return;
    }
    const {data,error} = await client.rpc('retailer_notebook_list',{p_retailer:store,p_search:query,p_offset:currentOffset});
    if (revision !== expected) return;
    if (error) throw error;
    const rows = data || [];
    for (const row of rows.slice(0,pageSize)) {
      output.append(productEntry(row, async offset => {
        const {data,error} = await client.rpc('retailer_notebook_history',{p_retailer:store,p_product:row.product_key,p_offset:offset});
        if (error) throw error;
        return data || [];
      }));
    }
    currentOffset += Math.min(rows.length,pageSize);
    listMore.hidden = rows.length <= pageSize;
    status.textContent = currentOffset ? '' : 'Za ta izbor še ni shranjenih cen.';
  } catch {
    if (revision === expected) status.textContent = 'Javna beležnica trenutno ni dosegljiva.';
  } finally {
    if (revision === expected) {
      busy = false;
      listMore.disabled = false;
    }
  }
}

async function syncPrices(rows) {
  const client = await remoteClient();
  if (!client) return false;
  const {data:{session}} = await client.auth.getSession();
  if (!session) return false;
  const payload = rows.map(localRow).filter(row => row.retailer_id && row.product_name && typeof row.price_eur==='number'
    && row.price_eur>0 && /^\d{4}-\d{2}-\d{2}$/.test(row.observed_on||'') && row.observed_on>='2000-01-01');
  for (let i=0;i<payload.length;i+=100) {
    const {data:{session:current}} = await client.auth.getSession();
    if (session.user.id!==current?.user.id) throw new Error('Račun se je med prenosom zamenjal.');
    const {error} = await client.from('personal_product_prices').upsert(payload.slice(i,i+100), {
      onConflict:'user_id,retailer_id,product_name,packaging,observed_on,source_kind,price_eur',
      ignoreDuplicates:true, defaultToNull:false
    });
    if (error) throw error;
  }
  return true;
}

function refreshOpenNotebook() {
  if (location.hash==='#beleznica') void publicNotebook();
}

syncButton.onclick = async () => {
  syncButton.disabled = true;
  syncStatus.textContent = 'Prenašam cene …';
  try {
    syncStatus.textContent = await syncPrices(localNotebookPrices())
      ? 'Tvoje cene so shranjene v računu.'
      : 'Za prenos se prijavi z Googlom v zavihku Seznami.';
    refreshOpenNotebook();
  } catch {
    syncStatus.textContent = 'Prenos ni uspel. Cene so še vedno shranjene na tej napravi.';
  } finally { syncButton.disabled = false; }
};
storeSelect.onchange = () => void publicNotebook();
byId('notebookSearch').onsubmit = event => { event.preventDefault(); void publicNotebook(); };
listMore.onclick = () => void publicNotebook(true);
for (const event of ['hashchange','cn-notebook-profile','cn-notebook-account','cn-notebook-connection']) {
  window.addEventListener(event,refreshOpenNotebook);
}
window.addEventListener('cn-notebook-save',event=>{
  refreshOpenNotebook();
  void syncPrices(event.detail).then(refreshOpenNotebook,()=>{
    syncStatus.textContent = 'Cena je shranjena na tej napravi. Prenos v račun lahko ponoviš v beležnici.';
  });
});
refreshOpenNotebook();
