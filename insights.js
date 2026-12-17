'use strict';
const insights=(()=>{
  let context='', purchases=[], picks=[], version=0;
  let purchaseRevision=0,dueDay='',due=[],labels=new Map(),families=new Map();
  function setPurchases(rows){
    purchases=rows;
    purchaseRevision++;
    dueDay='';
    labels=new Map();
    families=new Map();
    for(const r of rows)for(const line of r.lines){
      const name=family(line),key=spending.analyticsKey(name);
      if(!families.has(key))families.set(key,new Set());
      if(line.name.length<=100)families.get(key).add(line.name);
      const label=normalize(line.name);
      if(!labels.has(label))labels.set(label,new Map());
      const matches=labels.get(label);
      if(!matches.has(key))matches.set(key,new Set());
      matches.get(key).add(r.store);
    }
  }
  const shopId=store=>normalize(store);
  const scope=()=>JSON.stringify([spending.scope(),sharedEditor?.id]);
  const today=()=>couponDay.format(new Date());
  const node=(type,text,style)=>{
    const el=document.createElement(type);
    el.textContent=text;
    if(style)el.className=style;
    return el;
  };
  async function rpc(name,args){
    const client=await spending.db();
    const {data,error}=await client.rpc(name,args);
    if(error)throw error;
    return data;
  }
  async function shareNames(store,pairs){
    try{
      for(let i=0;i<pairs.length;i+=100){
        await rpc('learn_receipt_names',{shop_id:shopId(store),pairs:pairs.slice(i,i+100)});
      }
    }catch{
      $('notebookSyncStatus').textContent='Povezave imen so ostale v osebni analitiki.';
    }
  }
  function load(force=false){
    if(!force&&context===scope())return;
    context=scope();
    const token=++version;
    if($('dealPanel').open){
      dealRequest++;
      $('dealPanel').open=false;
      $('dealRows').replaceChildren();
    }
    const target=sharedEditor?.id, user=notebookAccount;
    if(!force){manualRequest=null;publicPrices=[];}
    setPurchases(target?[]:spending.localRecords());
    // Older versions kept earlier cumulative counts after each choice, newest first.
    const seen=new Set();
    picks=target||user?[]:readProfile('guestPicks',[]).filter(p=>{
      const key=JSON.stringify([p.term,p.store,p.product,p.brand,p.pack]);
      if(seen.has(key))return false;
      seen.add(key);
      return true;
    });
    if(!user)return;
    void spending.db().then(async client=>{
      if(token!==version)return;
      const request=client.from('listk_preferences').select('term,store,product,brand,pack,hits');
      const {data,error}=await (target?request.eq('list_id',target):request.eq('owner_id',user))
        .order('chosen_at',{ascending:false}).limit(500);
      if(token!==version||error)return;
      picks=data;
      renderSuggestions();
    }).catch(()=>{});
    if(target)void spending.sharedRecords(target).then(rows=>{
      if(token!==version)return;
      setPurchases(rows);
      if(!$('pricesView').hidden){render();void loadManualPrices();}
      else renderSuggestions();
    }).catch(()=>{});
  }
  function remember(term,pick){
    const row={term,store:pick.store,product:pick.name,brand:pick.brand,pack:pick.unit};
    const identity=Object.keys(row);
    const same=p=>identity.every(k=>p[k]===row[k]);
    row.hits=1+(Number(picks.find(same)?.hits)||0);
    picks=[row,...picks.filter(p=>!same(p))].slice(0,500);
    if(sharedEditor)return;
    if(!notebookAccount){writeProfile('guestPicks',picks);return;}
    void rpc('remember_listk_pick',{search:term,shop:pick.store,label:pick.name,maker:pick.brand,packaging:pick.unit})
      .catch(()=>{$('editorStatus').textContent='Izbira je na listku. Sinhronizacija navad ni uspela.'});
  }
  let indexedPicks=null;
  const byTerm=new Map();
  function preference(term,store,offer){
    if(indexedPicks!==picks){
      byTerm.clear();
      for(const pick of picks){
        const key=JSON.stringify([pick.store,productSearchKey(pick.term)]);
        if(!byTerm.has(key))byTerm.set(key,[]);
        byTerm.get(key).push(pick);
      }
      indexedPicks=picks;
    }
    const relevant=byTerm.get(JSON.stringify([store,productSearchKey(term)]));
    if(!relevant)return 0;
    const name=normalize(nameOf(offer)),brand=normalize(brandOf(offer)),pack=normalize(offer.unit);
    let score=0;
    for(const p of relevant){
      const exact=normalize(p.product)===name;
      if(!exact&&(!brand||normalize(p.brand)!==brand))continue;
      score+=Number(p.hits)*(exact?5:1)*(pack&&normalize(p.pack)===pack?2:1);
    }
    return score;
  }
  function family(line){
    return line.productFamily||spending.analyticsName(line.name);
  }
  function aliases(query){
    return [...(families.get(spending.analyticsKey(query))||[])].slice(0,8);
  }
  function learned(query,label,store){
    const matches=labels.get(normalize(label));
    if(!matches)return false;
    const stores=matches.get(spending.analyticsKey(query));
    return !!stores&&(!store||stores.has(store));
  }
  function predictions(records,day){
    const groups=new Map();
    for(const r of records){
      if(!r.date||r.date>day)continue;
      for(const line of r.lines){
        const name=family(line),key=spending.analyticsKey(name);
        if(!key||line.cents<=0)continue;
        if(!groups.has(key))groups.set(key,{name,dates:new Set()});
        groups.get(key).dates.add(Date.parse(r.date));
      }
    }
    const due=[];
    for(const {name,dates} of groups.values()){
      if(dates.size<3)continue;
      const sorted=[...dates].sort((a,b)=>a-b);
      const gaps=sorted.slice(1).map((d,i)=>(d-sorted[i])/86400000).slice(-6).sort((a,b)=>a-b);
      const interval=(gaps[Math.floor(gaps.length/2)]+gaps[Math.floor((gaps.length-1)/2)])/2;
      const age=(Date.parse(day)-sorted.at(-1))/86400000;
      if(age>0&&age>=interval-2&&age<=interval*3)due.push({name,interval,priority:age/interval});
    }
    return due.sort((a,b)=>b.priority-a.priority);
  }
  function suggest(query){
    load();
    const panel=$('predictions');
    panel.replaceChildren();
    const active=new Set(pendingItems().map(i=>spending.analyticsKey(i.name)));
    const todayKey=today();
    if(!query){
      if(dueDay!==todayKey){due=predictions(purchases,todayKey);dueDay=todayKey;}
      const upcoming=due.filter(p=>!active.has(spending.analyticsKey(p.name))).slice(0,4);
      if(upcoming.length)panel.append(node('p','Verjetno potrebuješ','status'));
      for(const p of upcoming){
        const button=node('button','+ '+p.name,'soft');
        button.title='Običajno na '+Math.round(p.interval)+' dni';
        button.onclick=()=>{$('newItem').value=p.name;add()};
        panel.append(button);
      }
    }
    const choices=picks.map(p=>({name:p.term,count:Number(p.hits)}));
    if(query){
      for(const row of purchases)for(const line of row.lines){
        if(normalize(line.name).includes(query))choices.push({name:family(line)});
      }
    }
    return choices;
  }
  function split(results,pending){
    let best=null;
    const rows=results.map(result=>new Map(result.rows.filter(({offer})=>{
      const from=offer.available_from||offer.price_valid_from;
      const until=offer.available_until||offer.price_valid_until;
      return (!from||from.slice(0,10)<=today())&&(!until||until.slice(0,10)>=today());
    }).map(row=>[row.item.id,row])));
    for(let i=0;i<results.length;i++)for(let j=i+1;j<results.length;j++){
      const parts=new Map();
      let cents=0;
      for(const item of pending){
        const a=rows[i].get(item.id),b=rows[j].get(item.id);
        if(!a&&!b){cents=Infinity;break;}
        const index=!b||(a&&a.cents<=b.cents)?i:j;
        const row=rows[index].get(item.id),store=results[index].store;
        if(!parts.has(store))parts.set(store,[]);
        parts.get(store).push(row);
        cents+=row.cents*item.qty;
      }
      if(Number.isFinite(cents)&&(!best||cents<best.cents))best={parts,cents};
    }
    return best;
  }
  function showSplit(results,pending){
    const box=$('splitResult');
    box.replaceChildren();
    if(!$('splitToggle').checked||!pending.length)return;
    const best=split(results,pending);
    if(!best){box.textContent='Za cel listek še ni dovolj cen v dveh trgovinah.';return;}
    box.append(node('h3','Ocena brez kuponov · '+money(best.cents/100)));
    for(const [store,rows] of best.parts){
      const subtotal=rows.reduce((n,r)=>n+r.cents*r.item.qty,0);
      box.append(node('b',store+' · '+money(subtotal/100)));
      for(const {item,offer,cents} of rows)box.append(node('p',item.qty+' × '+nameOf(offer)+' · '+money(item.qty*cents/100)+(offer.eligible_for_basket===true?'':' (ocena)')));
    }
  }
  const history=new Map();
  async function lights(store,rows){
    const labels=[...new Set(rows.map(r=>nameOf(r.offer)))].filter(Boolean).sort();
    if(!labels.length)return;
    const elements=[...document.querySelectorAll('#stores .offerprice')];
    const key=JSON.stringify([today(),store,labels]);
    if(!history.has(key)){
      if(history.size>=50)history.delete(history.keys().next().value);
      const requests=[];
      for(let index=0;index<labels.length;index+=100){
        requests.push(rpc('listk_history',{shop:shopId(store),labels:labels.slice(index,index+100)}));
      }
      history.set(key,Promise.all(requests).then(batches=>batches.flat()));
    }
    try{
      const data=await history.get(key);
      for(const price of elements){
        if(!price.isConnected)continue;
        const row=rows.find(r=>r.item.id===price.dataset.item);
        if(!row)continue;
        const offer=row.offer;
        const stats=data.find(d=>d.product===nameOf(offer)&&normalize(d.pack)===normalize(offer.unit)&&normalize(d.brand_name)===normalize(brandOf(offer)));
        if(!stats)continue;
        const ratio=numericPrice(offer)/stats.average;
        const [dot,title]=ratio<=0.95?['🟢','Ugodna cena']:ratio>=1.05?['🔴','Višja cena']:['🟡','Običajna cena'];
        const el=node('span',dot);
        el.title=title+' glede na povprečje v zadnjih 90 dneh';
        el.setAttribute('aria-label',el.title);
        el.setAttribute('role','img');
        price.prepend(el);
      }
    }catch{history.delete(key);}
  }
  const catalogues={
    Lidl:'https://www.lidl.si/c/spletni-katalog/s10019133',
    Hofer:'https://www.hofer.si/aktualni-letaki-in-brosure',
    Spar:'https://www.spar.si/letak',
    Mercator:'https://www.mercator.si/katalogi/',
    Tuš:'https://www.tus.si/katalog/',
    Eurospin:'https://www.eurospin.si/letak/'
  };
  function link(label,url){
    const a=node('a',label);
    a.href=url;a.target='_blank';a.rel='noopener noreferrer';
    return a;
  }
  let dealRequest=0;
  async function deals(){
    const box=$('dealRows'),store=$('dealShop').value,token=++dealRequest;
    box.replaceChildren(link('Odpri kataloge ↗',catalogues[store]),node('p','Nalagam akcije …'));
    try{
      const rows=await rpc('listk_deals',{shop:shopId(store)});
      if(token!==dealRequest)return;
      box.lastChild.remove();
      const names=[...readProfile(suggestionHistoryKey(),[]).slice(0,40),...items].map(i=>productSearchKey(i.name)).filter(x=>x.length>=3);
      for(const pick of picks.filter(p=>p.store===store))names.push(productSearchKey(pick.product));
      const marked=new Set(rows.filter(r=>{
        const product=productSearchKey(r.product);
        return names.some(q=>q&&product.includes(q));
      }));
      const relevant=r=>marked.has(r);
      rows.sort((a,b)=>Number(relevant(b))-Number(relevant(a))||a.starts.localeCompare(b.starts));
      if(!rows.length)box.append(node('p','V bazi trenutno ni akcij z datumi.'));
      for(const r of rows){
        const div=node('div','','line');
        div.append(node('b',(relevant(r)?'★ ':'')+r.product+' · '+money(r.price)));
        const dates=(r.starts>today()?'Od ':'')+r.starts+' – '+r.ends;
        const terms=[r.pack,dates,r.terms|| (r.kind==='loyalty'?'S kartico':''),r.minimum>1?'Najmanj '+r.minimum+' kosov':''].filter(Boolean);
        div.append(node('p',terms.join(' · '),'status'));
        if(validOfferLink(r.link))div.append(link('Ponudba ↗',r.link));
        box.append(div);
      }
    }catch{if(token===dealRequest)box.lastChild.textContent='Prenos akcij ni uspel.';}
  }
  async function dashboard(){
    const root=$('adminData');
    root.replaceChildren();
    const format=t=>t?new Date(t).toLocaleString('sl-SI'):'—';
    for(const store of STORES){
      const row=node('div',store+' …','line');
      root.append(row);
      rpc('listk_admin_stats',{shop:shopId(store)}).then(data=>{
        if(!priceAdmin||!row.isConnected)return;
        row.replaceChildren(node('b',store+' · '+data.total+' izdelkov'));
        row.append(node('p','Danes novih '+data.added+' · V akciji '+data.active));
        row.append(node('small','Zadnji vnos iz kataloga '+format(data.catalogue)));
        if(data.run)row.append(node('p','Spletni uvoz '+format(data.run.done)+' · Napake '+data.run.failures+' '+(data.run.error||'')));
      }).catch(()=>{row.textContent=store+' · Pregled ni dosegljiv.'});
    }
    const misses=node('div','','line');
    root.append(misses);
    try{
      const rows=await rpc('product_search_inbox',{});
      if(priceAdmin)misses.textContent='Pogosta iskanja brez zadetkov · '+(rows.slice(0,10).map(r=>r.term+' ('+r.misses+')').join(', ')||'—');
    }catch{misses.textContent='Iskanja niso dosegljiva.';}
  }
  function setup(){
    $('splitToggle').onchange=()=>render();
    window.addEventListener('focus',()=>{
      if(sharedEditor&&!$('listView').hidden)load(true);
    });
    $('dealShop').replaceChildren(...STORES.map(store=>new Option(store,store)));
    $('dealShop').onchange=deals;
    $('dealPanel').ontoggle=()=>{if($('dealPanel').open)deals()};
    $('adminPanel').ontoggle=()=>{if(priceAdmin&&$('adminPanel').open)dashboard()};
    window.addEventListener('wallet-account',()=>{
      dealRequest++;
      $('dealPanel').open=false;
      $('dealRows').replaceChildren();
      $('adminData').replaceChildren();
      $('adminPanel').open=false;
      $('adminPanel').hidden=true;
    });
  }
  return {recent:()=>picks.slice(),revision:()=>purchaseRevision,shareNames,aliases,suggest,remember,preference,learned,load,split,showSplit,lights,setup,predictions};
})();
