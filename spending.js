'use strict';
const spending=(()=>{
  let account=null,lastScope='';
  const scope=()=>JSON.stringify([activeProfile,account]);
  const prefix=()=>'listk_spending_v1:'+scope()+':';
  const rules=[
    ['Sadje in zelenjava',/banan|jabol|jagod|solat|paprik|krompir|borovnic|hrusk|buck|paradiznik|zelenjav|koren|malin|sampinjon/],
    ['Mlečni izdelki in jajca',/mlek|jog|smetan|maslo|\bsir\b|jajc|skut|mocarel/],
    ['Meso in ribe',/salama|poli\b|piscanc|govej|svinj|hrenov|klobas|prsut|tunin|losos|narezek/],
    ['Pekovski izdelki',/kruh|struck|kajzer|zemlj|roglji|toast|sendvic/],
    ['Pijače',/\b(vino|pivo|sok|voda|kava|rebula|caj)\b/],
    ['Shramba in prigrizki',/ketchup|kecap|nutella|namaz|gres|griz|testenin|riz\b|moka|kosmi|kasa|zdrob|keks|cokol|cips|sladkor|majonez/],
    ['Gospodinjstvo in nega',/praln|detergent|brisac|papir|plenice|cistil|milo|sampon|robck|vatr|madez/]
  ];
  const categories=[...rules.map(([name])=>name),'Drugo'];
  const groupFor=name=>rules.find(([,pattern])=>pattern.test(normalize(name)))?.[0]||'Drugo';
  const num=value=>String(value??'').trim()===''?NaN:Number(String(value).replace(',','.'));
  function field(row,label,el){const box=document.createElement('label');box.append(label+' ',el);row.append(box);return el;}
  function analyticsName(name){
    const cleaned=name.replace(/^(?:(?:SB|S[- ]Budget|SPAR)\s+)+/i,'')
      .replace(/[\s,;/-]+(?:\d+\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:kg|g|ml|cl|dl|l|kos)\.?\s*$/i,'').trim()||name;
    const key=listkAliases.receiptKey(cleaned);
    if(/^kaj[zs]eric[ae]$/.test(key))return 'Kajzerica';
    if(/\bfrutek\b/.test(key)&&/\b(?:kasa|kasica|sadnakasa)\b/.test(key))return 'Frutek kaša';
    if(/^sadnakasa(?: |$)/.test(key))return 'Sadna kaša';
    return cleaned;
  }
  function analyticsKey(name){
    return listkAliases.receiptKey(analyticsName(name)).split(/\s+/).sort().join(' ');
  }
  function reviewRow(row,data){
    const controls=document.createElement('details');controls.className='sp-controls';
    const title=document.createElement('summary');title.textContent='Podatki za analitiko';controls.append(title);
    const include=field(controls,'Upoštevaj postavko',document.createElement('input'));
    include.type='checkbox';include.checked=Boolean(data.name);include.className='sp-use';
    const qty=field(controls,'Kupljena količina',document.createElement('input'));
    qty.inputMode='decimal';qty.className='sp-qty';qty.value=data.purchased??data.receiptValues?.[0]??'';
    const unit=field(controls,'Enota',document.createElement('select'));unit.className='sp-unit';
    unit.add(new Option('kos','kos'));unit.add(new Option('kg','kg'));unit.value=data.receiptByWeight?'kg':'kos';
    const paid=field(controls,'Znesek vrstice po popustu (€)',document.createElement('input'));
    paid.inputMode='decimal';paid.className='sp-line-paid';paid.value=data.linePaid??data.receiptValues?.[3]??'';
    const discount=field(controls,'Popust na postavko (€)',document.createElement('input'));
    discount.className='sp-discount';discount.inputMode='decimal';
    discount.value=data.savedCents!=null?(data.savedCents/100).toFixed(2):data.receiptValues?.[2]??data.receiptDetail?.match(/Popust na računu: ([0-9,.]+)/)?.[1]??'';
    const group=field(controls,'Skupina izdelka',document.createElement('select'));group.className='sp-group';
    group.add(new Option('Samodejno',''));categories.forEach(c=>group.add(new Option(c,c)));
    const family=field(controls,'Skupni naziv za analitiko in iskanje',document.createElement('input'));
    family.className='sp-family';family.maxLength=80;
    family.value=analyticsName(data.productFamily||data.name||'');
    const original=row.querySelectorAll('input')[1];
    original.addEventListener('input',()=>{family.value=analyticsName(original.value);});
    if(data.name&&paid.value==='')controls.open=true;
    row.append(controls);
  }
  const db=async()=>(await import('./shared-lists.js?v=0.39')).connect();
  let generation=0,sharedCache=null;
  function clearShared(){sharedCache=null;}
  function setLists(lists){
    if(sharedCache&&!lists.some(list=>list.id===sharedCache.target))clearShared();
    for(const [id,label] of [['spView','Moja poraba'],['spTarget','Samo moja poraba']]){
      const select=$(id),before=select.value;
      select.replaceChildren(new Option(label,''));
      lists.forEach(list=>select.add(new Option(list.name,list.id)));
      if(lists.some(list=>list.id===before))select.value=before;
      if(id==='spView'&&before!==select.value&&!$('analyticsView').hidden)render();
    }
    $('spRefBox').hidden=!$('spTarget').value;
  }
  async function save(id,store,date,rows,totalText){
    const lines=[];
    for(const row of rows.children){
      if(!row.querySelector('.sp-use').checked)continue;
      const name=row.querySelectorAll('input')[1].value.trim();
      const rawQty=row.querySelector('.sp-qty').value,qty=num(rawQty);
      const paid=num(row.querySelector('.sp-line-paid').value),unit=row.querySelector('.sp-unit').value;
      if(!name||!Number.isFinite(paid)||paid<0||rawQty.trim()&&(!Number.isFinite(qty)||qty<=0||unit==='kos'&&!Number.isInteger(qty))){
        row.querySelector('details').open=true;throw Error('Preveri naziv, količino in plačani znesek postavke za analitiko.');
      }
      const discount=row.querySelector('.sp-discount').value.trim();
      const savedCents=discount?Math.round(num(discount)*100):null;
      if(discount&&(!Number.isSafeInteger(savedCents)||savedCents<0))throw Error('Preveri znesek popusta.');
      const pack=row.querySelectorAll('input')[2].value.trim();
      lines.push({name,pack,savedCents,productFamily:row.querySelector('.sp-family').value.trim(),qty:Number.isFinite(qty)?qty:null,unit,cents:Math.round(paid*100),category:row.querySelector('.sp-group').value||groupFor(name)});
    }
    const total=num(totalText),hasTotal=totalText.trim()!=='';
    if(hasTotal&&(!Number.isFinite(total)||total<0))throw Error('Preveri končni znesek računa.');
    if(!hasTotal&&!lines.length)throw Error('Za analitiko vnesi končni znesek ali izberi vsaj eno postavko.');
    const cents=hasTotal?Math.round(total*100):lines.reduce((sum,line)=>sum+line.cents,0);
    const target=$('spTarget').value, currentScope=scope(), key=prefix()+id;
    let message='Račun je shranjen v osebni analitiki.';
    if(target){
      const params={target,digest:id,shop:store,purchased:date,paid:cents,total_known:hasTotal,items:lines,receipt_no:$('spRef').value.trim()};
      const client=await db();
      if(currentScope!==scope())throw Error('Profil se je spremenil. Znova izberi račun.');
      const submit=async allow=>{
        const {data,error}=await client.rpc('share_spending_receipt',{...params,allow_similar:allow});
        if(error)throw Error('Shranjevanje v skupni listek ni uspelo. '+error.message);
        return data;
      };
      let result=await submit(false);
      if(result==='similar'&&currentScope===scope()&&confirm('V skupni porabi je že račun z enakim datumom, trgovcem, zneskom in postavkami. Potrdi samo, če gre za drug nakup.'))result=await submit(true);
      clearShared();
      message=result==='added'?'Račun je dodan v osebno in skupno porabo.':result==='existing'?'Ta račun je že v skupni porabi. Upoštevan je enkrat.':'Podoben račun je že v skupni porabi. Dodaten nakup ni bil prištet.';
    }
    if(currentScope!==scope())throw Error('Profil se je spremenil.');
    try{localStorage.setItem(key,JSON.stringify({store,date,cents,hasTotal,lines}));}
    catch{throw Error('Za shranjevanje analitike na napravi ni dovolj prostora.');}
    localCache=null;
    insights.load(true);
    renderSuggestions();
    $('spMonth').value=date.slice(0,7);
    extras.afterSave({store,date,cents,hasTotal,lines});
    return message;
  }
  const monthLabel=m=>new Intl.DateTimeFormat('sl-SI',{month:'short',year:'numeric'}).format(new Date(m+'-15T12:00:00'));
  function aggregate(rows,key,value){
    const totals=new Map();
    for(const row of rows){const k=key(row);totals.set(k,(totals.get(k)||0)+value(row));}
    return [...totals].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'sl'));
  }
  function bars(id,rows,format,empty='Ni podatkov.'){
    const root=$(id);root.replaceChildren();
    if(!rows.length){root.textContent=empty;return;}
    const max=Math.max(1,...rows.map(row=>row[1]||0));
    function addRow([label,value,entries]){
      const line=document.createElement(entries?'summary':'div'),name=document.createElement('span'),amount=document.createElement('b');
      const track=document.createElement('div'),fill=document.createElement('i');
      line.className='sp-line';name.textContent=label;amount.textContent=value===null?'Brez računov':format(value);
      track.className='sp-track';fill.style.width=((value||0)/max*100)+'%';track.append(fill);
      line.append(name,amount,track);
      if(!entries){root.append(line);return;}
      const detail=document.createElement('details');
      detail.className='sp-product';
      detail.append(line);
      detail.ontoggle=()=>{
        if(!detail.open||detail.childElementCount>1)return;
        for(const entry of entries){
          const item=document.createElement('div'),meta=document.createElement('small');
          item.className='sp-entry';item.textContent=entry.name;
          const [,month,day]=entry.date.split('-');
          meta.textContent=Number(day)+'. '+Number(month)+'. · '+entry.store+' · '+format(entry.value);
          item.append(meta);detail.append(item);
        }
      };
      root.append(detail);
    }
    const limit=rows[0][2]?10:rows.length;
    rows.slice(0,limit).forEach(addRow);
    if(rows.length>limit){
      const more=document.createElement('button');
      more.type='button';more.className='soft';more.textContent='Prikaži vse ('+rows.length+')';
      more.onclick=()=>{more.remove();rows.slice(limit).forEach(addRow)};
      root.append(more);
    }
  }
  let localCache=null;
  window.addEventListener('storage',event=>{
    if(!event.key||event.key.startsWith(prefix())){
      localCache=null;
      if(!$('analyticsView').hidden&&!$('spView').value)render();
      if(!sharedEditor){insights.load(true);renderSuggestions();}
    }
  });
  function localRecords(){
    const records=[],key=prefix();
    if(localCache?.key===key)return localCache.records;
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);
      if(!k?.startsWith(key))continue;
      const row=read(k,null);
      if(row)records.push({...row,key:k});
    }
    localCache={key,records};
    return records;
  }
  // Keep only one scope in memory. Never persist another member's receipts.
  function sharedRecords(target){
    const key=JSON.stringify([scope(),target]);
    if(sharedCache?.key===key&&Date.now()<sharedCache.expires)return sharedCache.promise;
    const entry={key,target,expires:Infinity};
    sharedCache=entry;
    entry.promise=fetchShared(target).then(rows=>{
      entry.expires=Date.now()+30000;
      return rows;
    },error=>{
      if(sharedCache===entry)clearShared();
      throw error;
    });
    return entry.promise;
  }
  async function fetchShared(target){
    const client=await db(),records=[];
    for(let offset=0;;offset+=250){
      const {data,error}=await client.from('shared_spending_receipts').select('date,store,cents,has_total,lines').eq('list_id',target)
        .order('date').order('image_hash').range(offset,offset+249);
      if(error)throw error;
      records.push(...data.map(row=>({...row,hasTotal:row.has_total})));
      if(data.length<250)return records;
    }
  }
  async function render(){
    const revision=++generation,target=$('spView').value,records=[];
    $('spLoad').textContent='';
    if(target){
      const context=scope()+target;
      if(lastScope!==context)display([],target);
      $('spLoad').textContent='Nalagam skupno porabo …';
      try{
        const shared=await sharedRecords(target);
        if(revision!==generation)return;
        records.push(...shared);
      }catch{if(revision===generation){display([],target);$('spLoad').textContent='Skupne porabe ni bilo mogoče naložiti.';}return;}
      $('spLoad').textContent='';
    }else{

      records.push(...localRecords());
    }
    display(records,target);
  }
  function display(records,target){
    records.sort((a,b)=>b.date.localeCompare(a.date));
    const input=$('spMonth');
    if(!input.value||lastScope!==scope()+target)input.value=records[0]?.date.slice(0,7)||couponDay.format(new Date()).slice(0,7);
    if(!target||records.length)lastScope=scope()+target;
    const month=input.value, receipts=records.filter(r=>r.date.startsWith(month)),lines=receipts.flatMap(r=>r.lines);
    const eur=cents=>money(cents/100),total=receipts.reduce((s,r)=>s+r.cents,0);
    extras.analytics(records,month,target,receipts,total);
    $('spTotal').textContent=receipts.length?eur(total):'—';
    const partial=receipts.filter(r=>!r.hasTotal).length;
    $('spCoverage').textContent=receipts.length?'Število računov: '+receipts.length+(partial?' · Seštevek postavk namesto končnega zneska na '+partial+' računih.':''):'Za izbrani mesec še ni shranjenih računov.';
    const trend=[],period=Number($('spPeriod').value),[year,m]=month.split('-').map(Number);
    for(let i=period-1;i>=0;i--){
      const date=new Date(Date.UTC(year,m-1-i,15)).toISOString().slice(0,7);
      const group=records.filter(r=>r.date.startsWith(date));
      trend.push([monthLabel(date),group.length?group.reduce((sum,r)=>sum+r.cents,0):null]);
    }
    bars('spTrend',trend,eur);bars('spStores',aggregate(receipts,r=>r.store,r=>r.cents),eur);
    const categories=aggregate(lines,r=>r.category,r=>r.cents);
    const balance=total-lines.reduce((sum,r)=>sum+r.cents,0);
    bars('spGroups',categories,eur);
    if(balance){const note=document.createElement('p');note.textContent='Razlika do končnega zneska (npr. popust na račun ali manjkajoča postavka): '+eur(balance);$('spGroups').append(note);}
    const knownFamilies=new Map();
    for(const receipt of records){
      for(const row of receipt.lines){
        if(!row.productFamily)continue;
        const key=analyticsKey(row.name);
        if(!knownFamilies.has(key))knownFamilies.set(key,row.productFamily);
      }
    }
    const ranked=unit=>spendingGroups.rank(receipts,{
      grouped:$('spGrouped').checked,unit,knownFamilies,analyticsKey,analyticsName
    });
    bars('spProducts',ranked(null),eur);
    const unit=$('spUnit').value;
    bars('spQuantities',ranked(unit),v=>v.toLocaleString('sl-SI',{maximumFractionDigits:3})+' '+unit);
    const missing=lines.filter(r=>r.qty===null).length;
    if(missing){const note=document.createElement('p');note.textContent='Postavke brez razvidne količine: '+missing+'. Njihov znesek je vključen v porabo.';$('spQuantities').append(note);}
    const list=$('spReceipts');list.replaceChildren();
    if(!receipts.length)list.textContent='Ni računov.';
    const dateFormat=new Intl.DateTimeFormat('sl-SI');
    for(const receipt of receipts){
      const row=document.createElement('div'),label=document.createElement('span'),remove=document.createElement('button');
      row.className='row line';label.textContent=dateFormat.format(new Date(receipt.date+'T12:00:00'))+' · '+receipt.store+' · '+eur(receipt.cents);
      remove.type='button';remove.className='light';remove.textContent='Odstrani';
      remove.onclick=()=>{if(confirm('Odstrani ta račun iz osebne analitike?')){localStorage.removeItem(receipt.key);localCache=null;insights.load(true);renderSuggestions();render();}};
      row.append(label,extras.compareButton(receipt));if(!target)row.append(remove);list.append(row);
    }
  }
  for(const id of ['spMonth','spPeriod','spUnit','spView','spGrouped'])document.getElementById(id).addEventListener('change',render);
  window.addEventListener('wallet-account',event=>{++generation;localCache=null;clearShared();account=event.detail;setLists([]);if(!document.getElementById('analyticsView').hidden)render();});
  document.getElementById('spTarget').onchange=()=>{$('spRefBox').hidden=!$('spTarget').value;};
  document.getElementById('spInclude').onchange=()=>{$('spTarget').disabled=!$('spInclude').checked;$('spRefBox').hidden=$('spTarget').disabled||!$('spTarget').value;};
  function refreshShared(){if(!document.hidden&&!$('analyticsView').hidden&&$('spView').value)render();}
  window.addEventListener('focus',refreshShared);
  window.setInterval(refreshShared,60000);
  return {render,scope,save,reviewRow,setLists,db,localRecords,sharedRecords,groupFor,categories,analyticsName,analyticsKey};
})();
