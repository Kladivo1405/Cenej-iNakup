'use strict';
const spending=(()=>{
  let account=null,lastScope='';
  const scope=()=>JSON.stringify([activeProfile,account]);
  const prefix=()=>'listk_spending_v1:'+scope()+':';
  const rules=[
    ['Sadje in zelenjava',/banan|jabol|jagod|solat|paprik|krompir|borovnic|hrusk|buck|paradiznik|zelenjav|koren|malin|sampinjon/],
    ['Mlečni izdelki in jajca',/mlek|jog|smetan|maslo|\bsir\b|jajc|skut|mocarel/],
    ['Meso in ribe',/salama|piscanc|govej|svinj|hrenov|klobas|prsut|tunin|losos|narezek/],
    ['Pekovski izdelki',/kruh|struck|kajzer|zemlj|roglji|toast|sendvic/],
    ['Pijače',/\b(vino|pivo|sok|voda|kava|rebula|caj)\b/],
    ['Shramba in prigrizki',/ketchup|kecap|nutella|namaz|testenin|riz\b|moka|kosmi|kasa|zdrob|keks|cokol|cips|sladkor|majonez/],
    ['Gospodinjstvo in nega',/praln|detergent|brisac|papir|plenice|cistil|milo|sampon|robck|vatr|madez/]
  ];
  const categories=[...rules.map(([name])=>name),'Drugo'];
  const groupFor=name=>rules.find(([,pattern])=>pattern.test(normalize(name)))?.[0]||'Drugo';
  const num=value=>String(value??'').trim()===''?NaN:Number(String(value).replace(',','.'));
  function field(row,label,el){const box=document.createElement('label');box.append(label+' ',el);row.append(box);return el;}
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
    const group=field(controls,'Skupina izdelka',document.createElement('select'));group.className='sp-group';
    group.add(new Option('Samodejno',''));categories.forEach(c=>group.add(new Option(c,c)));
    if(data.name&&paid.value==='')controls.open=true;
    row.append(controls);
  }
  function save(id,store,date,rows,totalText){
    const lines=[];
    for(const row of rows.children){
      if(!row.querySelector('.sp-use').checked)continue;
      const name=row.querySelectorAll('input')[1].value.trim();
      const rawQty=row.querySelector('.sp-qty').value,qty=num(rawQty);
      const paid=num(row.querySelector('.sp-line-paid').value),unit=row.querySelector('.sp-unit').value;
      if(!name||!Number.isFinite(paid)||paid<0||rawQty.trim()&&(!Number.isFinite(qty)||qty<=0||unit==='kos'&&!Number.isInteger(qty))){
        row.querySelector('details').open=true;throw Error('Preveri naziv, količino in plačani znesek postavke za analitiko.');
      }
      lines.push({name,qty:Number.isFinite(qty)?qty:null,unit,cents:Math.round(paid*100),category:row.querySelector('.sp-group').value||groupFor(name)});
    }
    const total=num(totalText),hasTotal=totalText.trim()!=='';
    if(hasTotal&&(!Number.isFinite(total)||total<0))throw Error('Preveri končni znesek računa.');
    if(!hasTotal&&!lines.length)throw Error('Za analitiko vnesi končni znesek ali izberi vsaj eno postavko.');
    const cents=hasTotal?Math.round(total*100):lines.reduce((sum,line)=>sum+line.cents,0);
    try{localStorage.setItem(prefix()+id,JSON.stringify({store,date,cents,hasTotal,lines}));}
    catch{throw Error('Za shranjevanje analitike na napravi ni dovolj prostora.');}
    $('spMonth').value=date.slice(0,7);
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
    for(const [label,value] of rows){
      const line=document.createElement('div'),name=document.createElement('span'),amount=document.createElement('b');
      const track=document.createElement('div'),fill=document.createElement('i');
      line.className='sp-line';name.textContent=label;amount.textContent=value===null?'Brez računov':format(value);
      track.className='sp-track';fill.style.width=((value||0)/max*100)+'%';track.append(fill);
      line.append(name,amount,track);root.append(line);
    }
  }
  function render(){
    const records=[],key=prefix();
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);if(k?.startsWith(key)){const row=read(k,null);if(row)records.push({...row,key:k});}
    }
    records.sort((a,b)=>b.date.localeCompare(a.date));
    const input=$('spMonth');
    if(!input.value||lastScope!==scope())input.value=records[0]?.date.slice(0,7)||couponDay.format(new Date()).slice(0,7);
    lastScope=scope();
    const month=input.value, receipts=records.filter(r=>r.date.startsWith(month)),lines=receipts.flatMap(r=>r.lines);
    const eur=cents=>money(cents/100),total=receipts.reduce((s,r)=>s+r.cents,0);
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
    const productKey=r=>listkAliases.receiptKey(r.name);
    const labels=new Map(lines.map(r=>[productKey(r),r.name]));
    const ranked=(rows,value)=>aggregate(rows,productKey,value).slice(0,10).map(([k,v])=>[labels.get(k),v]);
    bars('spProducts',ranked(lines,r=>r.cents),eur);
    const unit=$('spUnit').value;
    bars('spQuantities',ranked(lines.filter(r=>r.unit===unit&&r.qty!=null),r=>r.qty),v=>v.toLocaleString('sl-SI',{maximumFractionDigits:3})+' '+unit);
    const missing=lines.filter(r=>r.qty===null).length;
    if(missing){const note=document.createElement('p');note.textContent='Postavke brez razvidne količine: '+missing+'. Njihov znesek je vključen v porabo.';$('spQuantities').append(note);}
    const list=$('spReceipts');list.replaceChildren();
    if(!receipts.length)list.textContent='Ni računov.';
    for(const receipt of receipts){
      const row=document.createElement('div'),label=document.createElement('span'),remove=document.createElement('button');
      row.className='row line';label.textContent=new Date(receipt.date+'T12:00:00').toLocaleDateString('sl-SI')+' · '+receipt.store+' · '+eur(receipt.cents);
      remove.type='button';remove.className='light';remove.textContent='Odstrani';
      remove.onclick=()=>{if(confirm('Odstrani ta račun iz osebne analitike?')){localStorage.removeItem(receipt.key);render();}};
      row.append(label,remove);list.append(row);
    }
  }
  for(const id of ['spMonth','spPeriod','spUnit'])document.getElementById(id).addEventListener('change',render);
  window.addEventListener('wallet-account',event=>{account=event.detail;if(!document.getElementById('analyticsView').hidden)render();});
  return {render,scope,save,reviewRow};
})();
