'use strict';
const extras=(()=>{
 const el=(tag,text,cls)=>{
   const node=document.createElement(tag);
   if(text!=null)node.textContent=text;
   if(cls)node.className=cls;
   return node;
 };
 const button=(text,action,style='soft')=>{
   const node=el('button',text,style);
   node.type='button';node.onclick=action;return node;
 };
 const today=()=>couponDay.format(new Date());
 const eur=cents=>money(cents/100);
 const sum=(rows,get)=>rows.reduce((total,row)=>total+get(row),0);
 const storeName=id=>STORES.find(s=>normalize(s)===id)||id;
 function top(rows,key){
   const counts=new Map();
   for(const r of rows)counts.set(key(r),(counts.get(key(r))||0)+1);
   return [...counts].sort((a,b)=>b[1]-a[1])[0];
 }
 function ranks(results){
   const complete=results.filter(r=>r.rows.length&&!r.excluded.length&&!r.missing.length&&
     !r.rows.some(({offer})=>(offer.available_from||offer.price_valid_from||'').slice(0,10)>r.today))
     .sort((a,b)=>a.total-b.total);
   return new Map(complete.map(r=>[r,{place:1+complete.findIndex(c=>c.total===r.total),difference:r.total-complete[0].total}]));
 }
 let token=0,mode='',shop=null,lastHome=null,activeBudget=null;
 function panel(title,kind){
   token++;mode=kind;
   $('toolsHeading').textContent=title;
   const body=$('toolsBody');body.className='';body.replaceChildren();
   if(!$('toolsDialog').open)$('toolsDialog').showModal();
   $('toolsDialog').scrollTop=0;
   return body;
 }
 function close(){
   token++;mode='';shop=null;
   if($('toolsDialog').open)$('toolsDialog').close();
 }
 function navigate(view){
   close();
   $('quick').hidden=!['list','prices','overview'].includes(view);
 }
 const budgetKey=(month,target)=>'listk_budget:'+JSON.stringify([spending.scope(),target||'',month]);
 function meter(root,total,limit){
   if(!limit)return;
   const bar=el('progress');bar.max=limit;bar.value=Math.min(total,limit);
   bar.setAttribute('aria-label','Poraba glede na proračun');
   root.append(bar,el('small',(limit>=total?'Preostane '+eur(limit-total):'Preseženo za '+eur(total-limit))+' · proračun '+eur(limit)));
 }
 function savings(rows){
   const known=rows.flatMap(r=>r.lines).filter(line=>Number.isSafeInteger(line.savedCents)&&line.savedCents>=0);
   return known.length?'Zabeleženi popusti · '+eur(sum(known,r=>r.savedCents)):'Popusti niso zabeleženi';
 }
 function home(){
   const month=today().slice(0,7),records=spending.localRecords();
   const limit=read(budgetKey(month,''),0);
   const key=JSON.stringify([today(),limit,spending.scope(),[...favourites]]);
   if(lastHome?.records===records&&lastHome.key===key)return;
   lastHome={records,key};
   const rows=records.filter(r=>r.date.startsWith(month)),total=sum(rows,r=>r.cents);
   const monthText=new Intl.DateTimeFormat('sl-SI',{month:'long',year:'numeric'}).format(new Date(month+'-15'));
   $('hello').textContent='Živjo! · Moja poraba · '+monthText;
   $('monthAmount').textContent=rows.length?eur(total):'Še brez računov';
   const facts=$('monthFacts');
   facts.replaceChildren();
   if(rows.length)facts.append(el('small',savings(rows)),el('small','Največ nakupov · '+top(rows,r=>r.store)[0]+' · računov '+rows.length));
   meter(facts,total,limit);
   void alerts();
 }
 async function alerts(){
   const area=$('saleAlerts');area.replaceChildren();
   const stars=favouriteProducts().map(p=>[p.store,p.name,p.brand,p.unit].map(normalize));
   const shops=[...new Set(stars.map(a=>a[0]))];
   if(!shops.length)return;
   const box=el('details'),head=el('summary','★ Preverjam akcije …');box.append(head);area.append(box);
   let count=0,failed=0;
   await Promise.all(shops.map(async id=>{
     try{
       const db=await spending.db();
       const {data,error}=await db.rpc('listk_deals',{shop:id});
       if(error)throw error;
       for(const deal of data){
         if(deal.starts>today()||deal.ends<today())continue;
         if(!stars.some(([s,name,,pack])=>s===id&&normalize(deal.product)===name&&(!pack||normalize(deal.pack)===pack)))continue;
         const link=el('a',storeName(id)+' · '+deal.product+' · '+money(deal.price));
         if(/^https:\/\//.test(deal.link)){link.href=deal.link;link.target='_blank';link.rel='noopener noreferrer'}
         box.append(link,el('small','Do '+dateLabel(deal.ends)+' · '+[deal.terms,deal.minimum>1?'Najmanj '+deal.minimum+' kosov':'',deal.kind==='loyalty'?'S kartico':''].filter(Boolean).join(' · ')));
         count++;
       }
     }catch{failed++}
   }));
   if(!box.isConnected)return;
   head.textContent='★ Akcije za priljubljene · '+count+(failed?' · del podatkov manjka':'');
   if(!count)box.append(el('small',failed?'Preverjanje ni uspelo za vse trgovine.':'Za označene izdelke ni najdenih veljavnih akcij.'));
 }
 function analytics(records,month,target,receipts,total){
   const key=budgetKey(month,target);
   activeBudget={key,total};
   const limit=read(key,0);
   $('budgetValue').value=limit?(limit/100).toFixed(2):'';
   showBudget();
   const note=$('spNotes');
   note.replaceChildren(el('h3','Nakupi v mesecu'));
   if(!receipts.length){note.append(el('p','Za ta mesec ni računov.'));return;}
   note.append(el('p','Povprečen račun · '+eur(total/receipts.length)),el('small',savings(receipts)));
   const prev=new Date(month+'-01T00:00:00Z');prev.setUTCMonth(prev.getUTCMonth()-1);
   const previous=records.filter(r=>r.date.startsWith(prev.toISOString().slice(0,7)));
   if(previous.length){
     const prior=sum(previous,r=>r.cents),delta=total-prior;
     note.append(el('p','Glede na celoten prejšnji mesec · '+(delta>0?'+':'')+eur(delta)));
     const totals=rows=>{
       const out=new Map();
       for(const r of rows)for(const l of r.lines){
         const label=spendingGroups.family(l.name)||spending.analyticsName(l.productFamily||l.name);
         out.set(label,(out.get(label)||0)+l.cents);
       }
       return out;
     };
     const old=totals(previous);
     const change=[...totals(receipts)].filter(([k,v])=>old.get(k)>0&&v!==old.get(k))
       .sort(([a,x],[b,y])=>Math.abs(y-old.get(b))-Math.abs(x-old.get(a)))[0];
     if(change){
       const [k,v]=change;
       note.append(el('small',k+' · prej '+eur(old.get(k))+', zdaj '+eur(v)));
     }
   }
   const groups=new Map();
   for(const r of receipts)for(const name of new Set(r.lines.map(l=>spendingGroups.family(l.name)).filter(Boolean))){
     if(!groups.has(name))groups.set(name,[]);
     groups.get(name).push(r);
   }
   const frequent=[...groups].sort((a,b)=>b[1].length-a[1].length)[0];
   if(frequent&&frequent[1].length>1){
     const [store,count]=top(frequent[1],r=>r.store);
     note.append(el('p',frequent[0]+' · na '+frequent[1].length+' računih'),el('small','Najpogosteje v trgovini '+store+' ('+count+'×)'));
   }
 }
 function showBudget(){
   const box=$('budgetInfo'),{key,total}=activeBudget;
   box.replaceChildren();meter(box,total,read(key,0));
 }
 function receipt(){
   close();
   if($('listView').hidden&&$('overviewView').hidden){location.hash='seznami';showView();}
   $('receiptPanel').open=true;
   $('receiptPanel').scrollIntoView({block:'start'});
   $('receiptStore').focus({preventScroll:true});
 }
 function quick(){
   const body=panel('Hitro dodaj','quick');
   body.className='tool-actions';
   body.append(button('Dodaj izdelek',()=>{
     close();location.hash='listek';showView();$('newItem').focus();
   },'primary'),button('Naloži račun',receipt));
 }
 async function weekly(){
   insights.load();
   const body=panel('Tedenski listek','weekly'),id=token,rev=editorRevision;
   body.append(el('p','Pripravljam predloge …'));
   let rows=[],offline=false;
   try{rows=sharedEditor?await spending.sharedRecords(sharedEditor.id):spending.localRecords()}catch{offline=true}
   if(id!==token||rev!==editorRevision)return;
   const active=new Set(pendingItems().map(i=>productSearchKey(i.name)));
   const suggestions=new Map();
   function suggest(name,why){
     const k=productSearchKey(name);
     if(k&&!active.has(k)&&!suggestions.has(k)&&name.length<=100&&suggestions.size<14)suggestions.set(k,{name,why});
   }
   for(const p of insights.predictions(rows,today()))suggest(p.name,'Običajno na '+Math.round(p.interval)+' dni');
   const visits=new Map();
   for(const r of rows.filter(r=>r.date<=today()).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,20)){
     for(const name of new Set(r.lines.filter(l=>l.cents>0).map(l=>l.productFamily||spending.analyticsName(l.name))))
       visits.set(name,(visits.get(name)||0)+1);
   }
   for(const [name,n] of [...visits].sort((a,b)=>b[1]-a[1]))if(n>1)suggest(name,'Na '+n+' računih');
   for(const p of insights.recent().filter(p=>p.hits>=2).sort((a,b)=>b.hits-a.hits))
     suggest(p.term,'Pogosto izbrano · '+p.store);
   for(const p of readProfile(suggestionHistoryKey(),[]).sort((a,b)=>b.count-a.count))suggest(p.name,'Dodano '+p.count+'×');
   for(const i of items)if(i.bought)suggest(i.name,'Že kupljeno');
   body.replaceChildren(el('p',sharedEditor?.name||activeList().name));
   if(offline)body.append(el('small','Skupnih računov trenutno ni mogoče prebrati.'));
   if(!suggestions.size){body.append(el('p','Za nove predloge še ni dovolj nakupov.'));return;}
   const inputs=[];
   for(const {name,why} of suggestions.values()){
     const label=el('label',null,'weekly-check'),check=el('input'),text=el('span',name);
     check.type='checkbox';check.checked=true;text.append(el('small',why));
     label.append(check,text);body.append(label);inputs.push({check,name});
   }
   const addAll=button('Dodaj označene',async()=>{
     addAll.disabled=true;
     for(const {check,name} of inputs){
       if(!check.checked||editorRevision!==rev||id!==token||pendingItems().some(i=>productSearchKey(i.name)===productSearchKey(name)))continue;
       if(sharedEditor){
         if(!await editShared('add',{name})){addAll.disabled=false;body.append(el('p','Vseh izdelkov ni bilo mogoče dodati. Poskusi znova.'));return;}
         if(rev!==editorRevision)return;
         rememberProduct(name);
       }else{
         const existing=items.find(i=>productSearchKey(i.name)===productSearchKey(name));
         if(existing){existing.bought=false;existing.qty=1}
         else items.push({id:crypto.randomUUID(),name,qty:1});
         rememberProduct(name);
       }
       check.checked=false;
     }
     if(id!==token||rev!==editorRevision)return;
     persist();close();location.hash='listek';render();
   },'primary');
   body.append(addAll);
 }
 function showStars(){
   const body=panel('Priljubljeni','stars'),revision=editorRevision;
   const products=favouriteProducts();
   const filters=el('div',null,'star-filters');
   const search=el('input'),store=el('select'),list=el('div'),status=el('small');
   search.type='search';search.placeholder='Poišči izdelek';
   search.setAttribute('aria-label','Poišči priljubljeni izdelek');
   store.setAttribute('aria-label','Filtriraj po trgovcu');
   store.add(new Option('Vsi trgovci',''));
   for(const shop of STORES)if(products.some(p=>p.store===shop))store.add(new Option(shop,shop));
   filters.append(search,store);
   status.setAttribute('role','status');
   body.append(el('small','Dodajaš na '+(sharedEditor?'skupni listek »':'listek »')+(sharedEditor?.name||activeList().name)+'«'),filters,status,list);
   function draw(){
     const q=normalize(search.value);
     list.replaceChildren();
     for(const product of products){
       const {id,name,brand,unit,lidl_variant:variant}=product;
       if(!favourites.has(id)||store.value&&store.value!==product.store)continue;
       if(!normalize([name,brand,unit,variant,product.store].join(' ')).includes(q))continue;
       const row=el('article',null,'star-row'),logo=el('img');
       logo.src=storeLogos[product.store];logo.alt='';logo.referrerPolicy='no-referrer';
       logo.onerror=()=>logo.hidden=true;
       const info=el('div');
       info.append(el('strong',name),el('small',[product.store,brand,unit,variant].filter(Boolean).join(' · ')));
       const remove=button('★',()=>{
         try{setFavourite(id,null)}catch{status.textContent='Spremembe ni bilo mogoče shraniti.';return;}
         status.replaceChildren(document.createTextNode('Odstranjeno. '),button('Razveljavi',()=>{
           try{setFavourite(id,product)}catch{status.textContent='Spremembe ni bilo mogoče shraniti.';return;}
           status.replaceChildren();draw();render();
         }));
         draw();render();
       },'light');
       remove.setAttribute('aria-label','Odstrani iz priljubljenih: '+name);
       const label=[name,brand,variant].filter((v,i)=>v&&(!i||!normalize(name).includes(normalize(v)))).join(' ');
       const suffix=unit&&!amount(name)&&!normalize(name).includes(normalize(unit))?' '+unit:'';
       const entry=label.slice(0,100-suffix.length).trim()+suffix;
       const added=pendingItems().some(i=>normalize(i.name)===normalize(entry));
       const add=button(added?'Na listku':'+ Na listek',async()=>{
         if(editorRevision!==revision){close();return;}
         add.disabled=true;
         if(sharedEditor){
           const ok=await editShared('add',{name:entry});
           if(revision!==editorRevision)return;
           if(!ok){status.textContent='Dodajanje ni uspelo. Poskusi znova.';add.disabled=false;return;}
           rememberProduct(entry);
         }else addPersonalProduct(entry);
         status.textContent='Dodano · '+entry;
         draw();render();
       },added?'light':'primary');
       add.disabled=added;
       row.append(logo,info,remove,add);list.append(row);
     }
     if(!list.children.length)list.append(el('p',favourites.size?'Ni zadetkov. Poskusi drug filter.':'Pri primerjavi ponudb pritisni ☆ ob izdelku, da ga shraniš sem.'));
   }
   search.oninput=store.onchange=draw;
   draw();
 }
 function chooseShop(){
   const body=panel('V trgovini','choose');
   const grid=el('div',null,'store-choice');body.append(grid);
   for(const store of STORES){
     const logo=el('img');logo.src=storeLogos[store];logo.alt='';logo.referrerPolicy='no-referrer';
     const pick=button(store,()=>{
       const ids=new Set(pendingItems().map(i=>i.id));
       shop={store,ids,revision:editorRevision,prices:new Map(),saving:false};
       panel(store,'shopping');drawShop();
     });
     pick.prepend(logo);grid.append(pick);
   }
 }
 function drawShop(){
   if(!shop||shop.revision!==editorRevision){close();return;}
   const current=shop,{store,ids,prices}=shop;
   const body=$('toolsBody'),offset=$('toolsDialog').scrollTop;
   const head=el('div',null,'basket-head'),rows=el('div');
   body.replaceChildren(head,rows);
   for(const i of pendingItems())ids.add(i.id);
   let total=0,missing=0,bought=0;
   const visible=items.filter(i=>ids.has(i.id)).sort((a,b)=>Number(!!a.bought)-Number(!!b.bought));
   for(const i of visible){
     const offer=i.bought&&prices.has(i.id)?prices.get(i.id):selected(i,store);
     if(!i.bought)prices.set(i.id,offer);
     const future=(offer?.available_from||offer?.price_valid_from||'').slice(0,10)>today();
     const cents=offer&&!future?Math.round(numericPrice(offer)*100)*i.qty:null;
     if(i.bought){bought++;if(cents==null)missing++;else total+=cents}
     const line=el('label',null,'shop-check'+(i.bought?' done':''));
     const check=el('input');check.type='checkbox';check.checked=!!i.bought;check.disabled=shop.saving;
     const text=el('span',i.qty+' × '+i.name+(i.recipeAmount?' · '+i.recipeAmount:''));
     if(offer)text.append(el('small',[nameOf(offer),offer.unit,offer.lastKnown?'Zadnja cena':'',future?'Še ne velja':'',validityLabel(offer)].filter(Boolean).join(' · ')));
     line.append(check,text,el('b',cents===null?'—':eur(cents)));rows.append(line);
     check.onchange=async()=>{
       if(!sharedEditor){i.bought=check.checked;persist();render();return;}
       current.saving=true;
       const next=check.checked;drawShop();
       const ok=await editShared('check',{id:i.id,bought:next});
       if(shop!==current)return;
       current.saving=false;drawShop();
       if(!ok)$('toolsBody').prepend(el('p','Sprememba ni uspela. Poskusi znova.','warn'));
     };
   }
   head.append(el('strong',eur(total),'big-amount'),el('small','V košarici '+bought+' / '+visible.length+' · ocena brez kuponov'+(missing?' · brez cene '+missing:'')));
   const actions=el('div',null,'tool-actions');
   actions.append(button('Kartica '+store,()=>window.dispatchEvent(new CustomEvent('shopping-card',{detail:store})),'primary'),
     button('Zamenjaj',()=>{shop=null;chooseShop()}));head.append(actions);
   if(!visible.length)rows.append(el('p','Na listku ni več izdelkov za nakup.'));
   $('toolsDialog').scrollTop=offset;
 }
 const dateLabel=date=>date.split('-').reverse().join('. ');
 function descriptor(name,pack='',maker=''){
   const size=amount(name)||amount(pack);
   const bare=normalize(name).replace(/\b(?:\d+\s*x\s*)?\d+(?:[,.]\d+)?\s*(kg|g|ml|cl|dl|l|kos|kom)\b/g,' ');
   let words=[...new Set(listkAliases.receiptKey(bare+' '+maker).split(' ').filter(Boolean))];
   if(words.includes('nutella')&&words.every(w=>['nutella','ferrero','kremni','namaz','lesnikov','kakavov','s','kakavom'].includes(w)))words=['nutella'];
   const rawWords=normalize(bare+' '+maker).split(/[^a-z0-9]+/);
   const term=rawWords.filter(w=>w.length>=3&&w.length<=48&&!/^\d+$/.test(w)).sort((a,b)=>b.length-a.length)[0];
   return {term:words.includes('nutella')?'nutella':term,size,key:JSON.stringify([words.sort(),size])};
 }
 async function series(terms,purchased=null){
   const db=await spending.db(),rows=[];
   for(let i=0;i<terms.length;i+=12){
     const args={words:terms.slice(i,i+12),purchased};
     for(let start=0;start<12000;start+=1000){
       const {data,error}=await db.rpc('listk_series',args).range(start,start+999);
       if(error)throw error;
       rows.push(...data);
       if(data.length<1000)break;
     }
   }
   return rows;
 }
 function compatible(d,row){
   if(row.term!==d.term||!Number.isFinite(Number(row.price))||Number(row.price)<=0)return false;
   const match=descriptor(row.product,row.pack,row.maker);
   return d.key===match.key||d.key===descriptor(row.product,row.pack).key;
 }
 function historyButton(offer){
   return button('Gibanje cene',()=>history(offer));
 }
 async function history(offer){
   const body=panel('Gibanje cene','history'),id=token;
   body.append(el('b',[nameOf(offer),offer.unit].filter(Boolean).join(' · ')),el('p','Iščem zapise za zadnjih 90 dni …'));
   try{
     const d=descriptor(nameOf(offer),offer.unit,brandOf(offer));
     const data=d.term?await series([d.term]):[];
     if(id!==token)return;
     body.lastChild.remove();
     const rows=data.filter(r=>compatible(d,r)&&normalize(r.variant)===normalize(offer.lidl_variant)
       &&(d.size||r.shop===normalize(storeOf(offer))&&normalize(r.pack)===normalize(offer.unit)));
     if(!rows.length){body.append(el('p','Za ta izdelek in pakiranje ni primerljive zgodovine.'));return;}
     const low=rows.reduce((a,b)=>Number(a.price)<Number(b.price)?a:b);
     body.append(el('strong',money(low.price),'big-amount'),el('small','Najnižja zabeležena cena · '+storeName(low.shop)+' · '+dateLabel(low.day)));
     const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
     svg.setAttribute('viewBox','0 0 320 158');svg.setAttribute('role','img');svg.setAttribute('aria-label','Javne cene v evrih v zadnjih 90 dneh');
     const draw=(tag,attrs,text)=>{
       const n=document.createElementNS(svg.namespaceURI,tag);
       for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
       if(text)n.textContent=text;svg.append(n);
     };
     const hi=Math.max(...rows.map(r=>Number(r.price))),lo=Number(low.price);
     const end=Date.parse(today()),span=89*86400000;
     const x=r=>54+252*Math.max(0,1-(end-Date.parse(r.day))/span);
     const y=r=>hi===lo?73:124-105*(Number(r.price)-lo)/(hi-lo);
     for(const price of new Set([hi,lo])){
       const h=y({price});
       draw('path',{d:'M50 '+h+'H310',stroke:'#395342'});
       draw('text',{x:3,y:h+4,fill:'#c6d6c9','font-size':11},price.toFixed(2).replace('.',','));
     }
     draw('text',{x:50,y:148,fill:'#c6d6c9','font-size':11},'Pred 89 dnevi');
     draw('text',{x:271,y:148,fill:'#c6d6c9','font-size':11},'Danes');
     body.append(svg,el('small','Zadnja javna cena na dan zajema. Brez članskih in količinskih popustov.'));
     STORES.forEach((s,i)=>{
       const points=rows.filter(r=>r.shop===normalize(s)).sort((a,b)=>a.day.localeCompare(b.day));
       if(!points.length)return;
       const color=['#85d5ff','#b4fa71','#ff9d90','#fdd963','#cdabff','#55e2ce'][i];
       const details=el('details'),last=points.at(-1),summary=el('summary',s+' · '+money(last.price)+' · '+dateLabel(last.day));
       summary.style.color=color;details.append(summary);
       let previous;
       for(const point of points){
         if(previous&&Date.parse(point.day)-Date.parse(previous.day)===86400000)
           draw('line',{x1:x(previous),y1:y(previous),x2:x(point),y2:y(point),stroke:color,'stroke-width':2});
         draw('circle',{cx:x(point),cy:y(point),r:2.7,fill:color});
         previous=point;
       }
       for(const point of points.reverse())details.append(el('small',dateLabel(point.day)+' · '+money(point.price)+' · '+point.product));
       body.append(details);
     });
   }catch{if(id===token)body.replaceChildren(el('p','Zgodovine ni bilo mogoče prebrati.'),button('Poskusi znova',()=>history(offer)))}
 }
 function compareButton(receipt){
   return button('Primerjaj nakup',()=>compare(receipt,panel('Primerjava nakupa','receipt')));
 }
 function afterSave(receipt){
   const box=$('savedComparison');box.hidden=false;
   box.replaceChildren(compareButton(receipt));
   void compare(receipt,box);
 }
 async function compare(receipt,box){
   const stamp=crypto.randomUUID();box.dataset.request=stamp;
   const owner=spending.scope(),request=token;
   const valid=()=>box.dataset.request===stamp&&owner===spending.scope()&&(box.id!=='toolsBody'||token===request);
   const pending=el('p','Primerjam cene na dan nakupa …');box.append(pending);
   const lines=receipt.lines.map(line=>({line,d:descriptor(line.name,line.unit==='kg'?'1 kg':line.pack)}))
     .filter(({line,d})=>d.size&&!(d.size.kind==='kos'&&d.size.v===1)&&d.term&&line.qty>0);
   if(!lines.length){pending.textContent='Za primerjavo sta potrebna pakiranje in kupljena količina.';return;}
   try{
     const data=await series([...new Set(lines.map(x=>x.d.term))],receipt.date);
     if(!valid())return;
     pending.textContent=receipt.store+' · '+dateLabel(receipt.date)+' · plačano '+eur(receipt.cents);
     box.append(el('small','Le primerljive postavke z znanim pakiranjem in javno ceno na dan nakupa. Brez kuponov in popustov na celoten račun.'));
     let any=false;
     for(const s of STORES){
       if(normalize(s)===normalize(receipt.store))continue;
       const details=el('details');
       let cost=0,paid=0,count=0;
       for(const {line,d} of lines){
         const candidates=data.filter(r=>r.shop===normalize(s)&&!r.variant&&compatible(d,r));
         if(!candidates.length||new Set(candidates.map(r=>normalize(r.maker))).size>1)continue;
         const best=candidates.sort((a,b)=>a.price-b.price)[0];
         const cents=Math.round(Number(best.price)*100*line.qty);
         cost+=cents;paid+=line.cents;count++;
         details.append(el('p',line.name+' · '+eur(line.cents)),el('small',best.product+' · '+line.qty+' '+line.unit+' · '+eur(cents)));
       }
       if(!count)continue;
       any=true;
       details.prepend(el('summary',s+' · '+eur(cost)+' · '+count+'/'+receipt.lines.length+' postavk'),
         el('small','Na računu '+eur(paid)+' za iste postavke · razlika '+(cost>paid?'+':'')+eur(cost-paid)));
       box.append(details);
     }
     if(!any)box.append(el('p','Za ta dan v drugih trgovinah ni dovolj primerljivih cen.'));
   }catch{if(valid())pending.textContent='Primerjava trenutno ni na voljo. Poskusi znova v analitiki.'}
 }
 function update(){
   for(const id of ['homeStars','listStars'])$(id).textContent='★ Priljubljeni ('+favourites.size+')';
   if(!$('overviewView').hidden)home();
   if(mode==='shopping')drawShop();
 }
 function setup(){
   $('homeStars').onclick=$('listStars').onclick=showStars;
   $('weekly').onclick=$('homeWeekly').onclick=weekly;
   $('quick').onclick=quick;$('shopNow').onclick=chooseShop;
   $('homeReceipt').onclick=receipt;
   $('toolsClose').onclick=close;
   $('toolsDialog').oncancel=close;
   $('budgetForm').onsubmit=e=>{
     e.preventDefault();
     if(!activeBudget)return;
     const input=$('budgetValue').value.trim(),value=Math.round(Number(input.replace(',','.'))*100);
     if(input&&(!Number.isSafeInteger(value)||value<=0)){$('budgetInfo').textContent='Vnesi pozitiven znesek.';return;}
     try{
       if(input)localStorage.setItem(activeBudget.key,JSON.stringify(value));
       else localStorage.removeItem(activeBudget.key);
       showBudget();
     }catch{$('budgetInfo').textContent='Proračuna ni bilo mogoče shraniti.'}
   };
   const clear=()=>{
     close();lastHome=null;
     if(!$('analyticsView').hidden)void spending.render();else activeBudget=null;
     const box=$('savedComparison');box.hidden=true;box.replaceChildren();delete box.dataset.request;
   };
   window.addEventListener('focus',()=>{if(!$('overviewView').hidden)home()});
   window.addEventListener('wallet-account',clear);
   window.addEventListener('cn-profile-changed',clear);
 }
 return {setup,navigate,ranks,update,analytics,afterSave,compareButton,historyButton};
})();
