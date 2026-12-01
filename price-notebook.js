import {connect} from './shared-lists.js?v=0.24';

const retailers = new Map([['Lidl','lidl'],['Hofer','hofer'],['Spar','spar'],['Tuš','tus'],['Mercator','mercator'],['Eurospin','eurospin']]);
const button = document.getElementById('notebookSync');
const status = document.getElementById('notebookSyncStatus');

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

export async function syncPrices(rows) {
  let client;
  try { client = await connect(); } catch { return false; }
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

button.onclick = async () => {
  button.disabled = true;
  status.textContent = 'Prenašam cene …';
  try {
    status.textContent = await syncPrices(localNotebookPrices().filter(row=>!row.manual||priceAdmin))
      ? 'Tvoje cene so shranjene v računu.'
      : 'Za prenos se prijavi v razdelku Moj račun.';
  } catch {
    status.textContent = 'Prenos ni uspel. Cene so še vedno shranjene na tej napravi.';
  } finally { button.disabled = false; }
};

window.addEventListener('cn-notebook-save', event => {
  void syncPrices(event.detail).catch(() => {
    status.textContent = 'Cena je shranjena na tej napravi. Prenos v račun lahko ponoviš tukaj.';
  });
});
