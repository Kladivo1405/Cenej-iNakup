'use strict';
const STORES=['Lidl','Hofer','Spar','Tuš','Mercator','Eurospin'];
const storeLogos={
 Lidl:'https://www.lidl.si/cdn/assets/logos/1.0.1/lidl-logo-shop-cdn.svg',
 Hofer:'https://www.hofer.si/favicon.svg',
 Spar:'https://www.spar.si/favicon.ico',
 'Tuš':'https://www.tus.si/app/uploads/2018/10/flavicon_tus.png',
 Mercator:'https://www.mercator.si/mysite/images/favicon/android-chrome-192x192.png',
 Eurospin:'https://www.eurospin.si/wp-content/uploads/cropped-001_Eurospin_Logo_1200x1200px-192x192.jpg'
};
let openStore=null;
const $=id=>document.getElementById(id),money=new Intl.NumberFormat('sl-SI',{style:'currency',currency:'EUR'}).format;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const read=(k,f)=>{try{return JSON.parse(localStorage.getItem(k))??f}catch{return f}};
const profilesKey='cn_profiles_v1',activeProfileKey='cn_active_profile_v1';
const receiptKey='cn_receipt_prices_v1',itemsKey='cn_items_v04',choicesKey='cn_choices_v04',listsKey='cn_named_lists_v1';
const infoKey='cn_info_mode_v06',preferencesKey='cn_preferences_v1',priceLogKey='cn_price_notebook_v1';
let profiles=read(profilesKey,[{id:'default',name:'Moj profil'}]);
const storedProfile=read(activeProfileKey,'default');
let activeProfile=profiles.find(p=>p.id===storedProfile)?.id||'default';
const profileKey=key=>activeProfile==='default'?key:key+':'+activeProfile;
const readProfile=(key,fallback)=>read(profileKey(key),fallback);
const writeProfile=(key,value)=>localStorage.setItem(profileKey(key),JSON.stringify(value));
let receiptHistory=readProfile(receiptKey,[]);
function loadListState(){
 return readProfile(listsKey,{activeId:'default',lists:[{id:'default',name:'Moj nakupovalni listek',items:readProfile(itemsKey,[])}]});
}
let listState=loadListState(), sharedEditor=null, editorRevision=0;
const activeList=()=>listState.lists.find(list=>list.id===listState.activeId)||listState.lists[0];
let includeUnverified=readProfile(infoKey,false),items=activeList().items,choices=readProfile(choicesKey,{});
const pendingItems=()=>items.filter(item=>!item.bought);
let offers={},alternatives={},upcoming={},sources={},sourcesByItem={},failures={},busy=false;
let priceAdmin=false, publicPrices=[], manualRequest=null, previewTimer, previewRunning=false;
let retailerArchive=new Map(),archiveRequest=null;
const persist=()=>{
 if(!sharedEditor){
   activeList().items=items;
   writeProfile(listsKey,listState);
 }
 writeProfile(choicesKey,choices);
};
const normalize=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9%,.]+/g,' ').trim();
function productSearchKey(text){return listkAliases.canonical(normalize(text));}
function manualSearchNames(name){
 const names=[name,receiptName(name),...insights.aliases(name)];
 return [...new Set(names.flatMap(listkAliases.receiptSpellings))];
}

function nameOf(o){return String(o.name||o.product_name||'')}
function brandOf(o){return typeof o.brand==='string'?o.brand:(o.brand&&typeof o.brand.name==='string'?o.brand.name:'')}
function storeOf(o){return STORES.find(s=>normalize(s)===normalize(o.store||o.retailer||''))}
function numericPrice(o){const n=typeof o.price==='number'?o.price:Number(String(o.price??'').trim().replace(/\s*€$/,'').replace(',','.'));return Number.isFinite(n)&&n>0?n:null}
function fat(s){const m=String(s).match(/(\d+(?:[,.]\d+)?)\s*%/);return m?Number(m[1].replace(',','.')):null}
function amount(text){
 const s=String(text||'').toLowerCase().replace(/,/g,'.');
 const paper=s.match(/\b(?:(\d+)\s*[x×]\s*)?(\d+)\s*(list(?:ov|i|a)?|rol(?:ic[ae]?|e|a)?|zvitk(?:ov|i|a))\b/);
 if(paper)return {v:Number(paper[2]),kind:paper[3].startsWith('list')?'list':'rol',count:Number(paper[1]??1)};
 const pieces=s.match(/\b(\d+)\s*(?:kos(?:ov|i|a)?\b|kom\b|pieces\b|\/\s*1\b)/);
 if(pieces)return {v:Number(pieces[1]),kind:'kos',count:1};
 const multi=s.match(/\b(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|dl|l)\b/);
 const reverse=s.match(/\b(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|dl|l)\s*[x×]\s*(\d+)\b/);
 const single=s.match(/\b(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|dl|l)\b/);
 if(!single)return null;
 const count=Number(multi?.[1]??reverse?.[3]??1);
 const value=Number(multi?.[2]??reverse?.[1]??single[1]);
 const unit=multi?.[3]??reverse?.[2]??single[2];
 return {v:value/({g:1000,ml:1000,cl:100,dl:10}[unit]??1),kind:unit.endsWith('g')?'kg':'l',count};
}
function formatUnitPrice(price,measure){
 if(measure==='list')return money(price*100)+'/100 listov';
 return money(price)+'/'+measure;
}
function unitPriceLabel(offer){
 const measure=offer.unit_measure;
 const reported=numericPrice({price:offer.unit_price});
 if(reported!==null&&['l','kg','kos','list','rol'].includes(measure))return formatUnitPrice(reported,measure);
 const quantity=amount(offer.unit)||amount(nameOf(offer));
 const price=numericPrice(offer);
 if(!quantity||quantity.v<=0||quantity.count<=0||price===null)return '';
 return formatUnitPrice(price/(quantity.v*quantity.count),quantity.kind);
}
function priceLabel(offer){
 return [money(numericPrice(offer)),unitPriceLabel(offer)].filter(Boolean).join(' · ');
}
function isComparable(item,o){
 const name=nameOf(o);
 if(!name||numericPrice(o)===null)return false;
 const requested=amount(item.name);
 const offered=amount(o.unit)||(!/\b(plenice|jajca)\b/i.test(name)?amount(name):null);
 if(requested&&(!offered||requested.kind!==offered.kind||requested.count!==offered.count||Math.abs(requested.v-offered.v)>0.000001))return false;
 const requestedFat=fat(item.name);
 return requestedFat===null||requestedFat===fat(name);
}
function canUsePrice(o){return !o.lidl_plus_only&&!o.coupon_condition&&(o.eligible_for_basket===true||(includeUnverified&&(o.price_status==='unverified'||(o.substitution_reason&&o.price_status==='current'))))}
function alternativesFor(item,store){
 return (alternatives[item.id]||[]).filter(o=>storeOf(o)===store&&numericPrice(o)!==null);
}
function archiveRows(item,store){
 const names=[item.name,receiptName(item.name)];
 return [...publicPrices.filter(row=>row.store===store&&(names.some(name=>listkAliases.receiptMatches(name,row.name))||insights.learned(item.name,row.name,store)||row.families?.includes(productSearchKey(item.name)))&&isComparable(item,row)),...(retailerArchive.get(item.name)||[])].filter(row=>storeOf(row)===store);
}
const leafletMatches = new Map();
const sparPlusCoffee={
 store:'Spar',name:'Barcaffè Classic, mleta pražena kava · SPAR plus',brand:'Barcaffè',unit:'335 g',
 price:5.99,regular_price:7.19,discount_percent:16,price_valid_from:'2026-12-09',price_valid_until:'2026-12-15',
 price_status:'current',promotion:true,member_price:true,eligible_for_basket:false,promotion_note:'S kartico SPAR plus'
};
function sparPlusOffers(item,today){
 const offer=sparPlusCoffee;
 if(today<offer.price_valid_from||today>offer.price_valid_until||!isComparable(item,offer))return [];
 const query=normalize(item.name).replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|g)\b/g,'').trim();
 const words=query.split(/\s+/).filter(Boolean);
 const title=normalize(offer.name).replace(/[^a-z0-9 ]/g,' ').split(/\s+/);
 return words.some(w=>w==='kava'||w==='barcaffe')&&words.every(w=>title.includes(w))?[offer]:[];
}
function printedOffers(item,store){
 if(store==='Spar')return sparPlusOffers(item,couponDay.format(new Date()));
 if(store!=='Lidl')return [];
 const query=productSearchKey(item.name),today=couponDay.format(new Date());
 const key=today+'|'+query;
 if(leafletMatches.has(key))return leafletMatches.get(key);
 const terms=query.replace(/\d+(?:[,.]\d+)?\s*(?:kg|ml|kosov|kos|g|l|%)?\b/g,'').split(/[^a-z]+/).filter(word=>word.length>2);
 const result=[];
 for(const row of printedLeafletKW49){
   if(!terms.length||row.until<today)continue;
   let title=productSearchKey(row.name);
   if(/kuhinjske brisacke/.test(title))title+=' papirnate brisace';
   if(/tekoci detergent/.test(title))title+=' pralni prasek';
   if(/zelenjava za juho/.test(title))title+=' jusna zelenjava';
   if(/stojalo za/.test(title)&&!terms.includes('stojalo'))continue;
   const words=title.split(/[^a-z]+/);
   if(!terms.every(term=>words.includes(term)))continue;
   const note=row.note||'',plus=note.startsWith('+');
   const offer={store,name:row.name,unit:row.unit,price:row.price,
     url:'https://www.lidl.si/l/sl/katalog/lidlov-katalog-2026-kw49/view/flyer/page/'+row.page,
     price_valid_from:row.from,price_valid_until:row.until,price_status:row.from>today?'upcoming':'current',
     eligible_for_basket:false,percentageOnly:row.price===null,promotion_note:note.replace(/^\+\s*/,'').trim(),
     minimum_quantity:note.includes('najmanj 2')?2:null};
   if(plus){
     offer.lidl_plus_only=true;
     offer.lidl_plus={price:row.price,from:row.from+'T00:00:00+01:00',until:row.until+'T23:59:59+01:00',coupon_required:note.includes('kupon')};
   }
   result.push(offer);
 }
 leafletMatches.set(key,result);
 return result;
}
function validityLabel(offer){
 const start=offer.available_from||offer.price_valid_from;
 if(!start)return '';
 const format=value=>new Date(value).toLocaleDateString('sl-SI',{day:'numeric',month:'numeric',timeZone:'Europe/Ljubljana'});
 return 'Od '+format(start)+(offer.available_until||offer.price_valid_until?' do '+format(offer.available_until||offer.price_valid_until):'');
}
function basketOffers(item,store){
 const future=(upcoming[item.id]||[]).filter(o=>storeOf(o)===store&&numericPrice(o)!==null)
   .map(o=>({...o,eligible_for_basket:false,price_valid_until:o.available_until||o.price_valid_until}));
 return [...candidates(item,store),...alternativesFor(item,store),...printedOffers(item,store).filter(o=>!o.percentageOnly),...future,...archiveRows(item,store)];
}
function offerRows(item,store){
 const byId=new Map();
 for(const offer of basketOffers(item,store)){
   const id=datedOfferId(offer)+'|'+Boolean(offer.lidl_plus_only);
   if(numericPrice(offer)!==null&&!byId.has(id)&&(hasCurrentPublicPrice(offer)||activeLidlPlus(offer)))byId.set(id,offer);
 }
 return [...byId.values()];
}
function offerPresentation(offer){
 const name=nameOf(offer),normalized=normalize(name);
 let brand=brandOf(offer);
 if(!brand){
   const known=normalized.match(/\b(persil|ariel|lenor|faks|duel|denkmit|poli|lasko|union|duracell|energizer|frutek|pampers|barcaffe)\b/)?.[1];
   if(known)brand=known==='lasko'?'Laško':known==='barcaffe'?'Barcaffè':known[0].toUpperCase()+known.slice(1);
 }
 let title=name,variant="";
 if(offer.detergent_form){
   title={powder:'Pralni prašek',liquid:'Tekoči detergent',capsules:'Pralne kapsule'}[offer.detergent_form]||name;
   variant=name
     .replace(/^(?:detergent(?: za pranje(?:(?: barvnega| občutljivega)? perila)?)?|pralni prašek)\s*/i,'')
     .replace(/\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l|pranj)\b/gi,'')
     .split(/[\s,]+/).filter(word=>word&&!normalize(brand).split(' ').includes(normalize(word))&&!/^(tekoci|gel|kapsule|prah)$/.test(normalize(word)))
     .join(' ').replace(/^[,.\s/]+|[,.\s/]+$/g,'');
 }else if(/\b(praln\w*|pranje)\b/.test(normalized)){
   if(/\b(prasek|prah)\b/.test(normalized))title='Pralni prašek';
   else if(/\b(gel|tekoc\w*)\b/.test(normalized))title='Gel za pranje';
   else if(/\bkapsul\w*\b/.test(normalized))title='Kapsule za pranje';
   variant=name.match(/\b(?:color|colour|universal|sensitive|regular|white|black|deep clean|touch of lenor)\b/i)?.[0]||'';
 }else if(/\bpol[iy]\b/.test(normalized)&&/\b(narez\w*|salam\w*|rezinah)\b/.test(normalized)){
   title=/\b(narez\w*|rezinah)\b/.test(normalized)?'Narezana salama':'Salama v kosu';
   brand='Poli';
   variant=name.match(/\b(?:mediteran|light|lahka|classic|green|z vrtninami|s sirom|mini)\b/i)?.[0]||'';
 }
 return {name,title,brand,variant};
}
function offerPromotion(offer){
 return offer.promotion===true&&offer.price_status==='current'&&
   typeof offer.price_valid_until==='string'&&offer.price_valid_until>=couponDay.format(new Date());
}
function discountLabel(percent){
 return Number.isFinite(percent)&&percent>0&&percent<100?'−'+percent+' %':'';
}
const lidlPlusChoice='lidl-plus:';
function activeLidlPlus(offer,now=Date.now()){
 const plus=storeOf(offer||{})==='Lidl'?offer.lidl_plus:null;
 return plus&&numericPrice(plus)!==null&&now<=Date.parse(plus.until)?plus:null;
}
function lidlPlusDates(plus){
 const format=new Intl.DateTimeFormat('sl-SI',{timeZone:'Europe/Ljubljana',day:'numeric',month:'numeric'});
 return format.format(new Date(plus.from))+' – '+format.format(new Date(plus.until));
}
function lidlPlusLabel(plus){
 return ['Lidl Plus',discountLabel(plus.percent),money(plus.price)].filter(Boolean).join(' ');
}
function hasCurrentPublicPrice(offer){
 return offer&&!offer.lidl_plus_only&&offer.price_status!=='expired'&&
   (!offer.price_valid_until||offer.price_valid_until>=couponDay.format(new Date()));
}
function offerForQuantity(offer,item,useLidlPlus=false){
 if(useLidlPlus){
   const plus=activeLidlPlus(offer);
   if(!plus||(offer.minimum_quantity&&item.qty<offer.minimum_quantity))return null;
   return {...offer,price:plus.price,unit_price:null,price_status:offer.price_status,eligible_for_basket:false,lidl_plus_selected:true};
 }
 if(!hasCurrentPublicPrice(offer)||offer.coupon_condition)return null;
 if(offer.minimum_quantity&&(!offerPromotion(offer)||item.qty<offer.minimum_quantity)){
   const price=numericPrice({price:offer.regular_price});
   if(price===null)return null;
   return {...offer,price,unit_price:null,promotion:false,price_status:'unverified',eligible_for_basket:false,minimum_quantity:null};
 }
 return offer;
}
function quantityPrice(offer){
 const perUnit=unitPriceLabel(offer);
 const perWash=Number.isSafeInteger(offer.wash_count)&&offer.wash_count>0?money(numericPrice(offer)/offer.wash_count)+'/pranje':'';
 return [perUnit,perWash].filter(Boolean).join(' · ');
}
function offerUnitValue(offer){
 const size=amount(offer.unit)||amount(nameOf(offer));
 const value=numericPrice({price:offer.unit_price})??(size?numericPrice(offer)/(size.count*size.v):Infinity);
 return [offer.unit_measure||size?.kind||'',value];
}
function beerBrand(offer){
 const brand=normalize(brandOf(offer)+' '+nameOf(offer)).match(/\b(lasko|union)\b/)?.[1];
 return brand==='lasko'?'Laško':brand==='union'?'Union':null;
}
const genericBeer=item=>/^pivo(?:\s|$)/.test(normalize(item.name))&&!/\b(lasko|union)\b/.test(normalize(item.name));
const offerDialog= $('offerDialog');
let offerOrigin=null;
offerDialog.addEventListener('close',()=>{
 if(offerOrigin?.isConnected)offerOrigin.focus();
 offerOrigin=null;
});
$('offerClose').onclick=()=>offerDialog.close();
const favouritesKey='cn_retailer_favourites_v1';
let favourites=new Set(readProfile(favouritesKey,[]));
function favouriteId(store,offer){
 return JSON.stringify([store,nameOf(offer),brandOf(offer),offer.unit,offer.lidl_variant].map(normalize));
}
// Keep the original keys for existing stars and store display labels separately.
function setFavourite(id,offer){
 const next=new Set(favourites);
 if(offer)next.add(id);else next.delete(id);
 writeProfile(favouritesKey,[...next]);
 favourites=next;
 const key=favouritesKey+'_labels';
 const labels=readProfile(key,{});
 if(offer)labels[id]=[nameOf(offer),brandOf(offer),offer.unit,offer.lidl_variant];
 else delete labels[id];
 try{writeProfile(key,labels)}catch{ /* The normalized key still contains the product. */ }
}
function favouriteProducts(){
 const labels=readProfile(favouritesKey+'_labels',{});
 const rows=[];
 for(const id of favourites){
   let fields;
   try{fields=JSON.parse(id)}catch{continue}
   if(!Array.isArray(fields)||typeof fields[1]!=='string'||!fields[1])continue;
   const [shop,title,brand,unit,variant]=fields;
   const store=STORES.find(s=>normalize(s)===shop);
   if(!store)continue;
   const [name,maker,pack,kind]=labels[id]||[title[0].toUpperCase()+title.slice(1),brand,unit,variant];
   rows.push({id,store,name,brand:maker,unit:pack,lidl_variant:kind});
 }
 return rows.reverse();
}
function isFavourite(store,offer){return favourites.has(favouriteId(store,offer));}
function renderOfferPicker(item,store,line,rows){
 if(!rows.length&&!savedPick(item,store)&&!(store==='Spar'&&sparCoffeePaging.has(offers[item.id])))return;
 const member=rows.find(o=>o.member_price);
 if(member){
   const note=document.createElement('p');note.className='offer-badge';
   note.textContent=member.brand+' Classic · '+member.unit+' · '+money(member.price)+' s kartico SPAR plus';
   line.append(note);
 }
 const starred=rows.filter(offer=>isFavourite(store,offer));
 if(starred.length){
   const section=document.createElement('section'), heading=document.createElement('h4'),grid=document.createElement('div');
   heading.textContent='Priljubljeni izdelki';
   grid.className='offer-grid';
   const current=selected(item,store);
   grid.append(...starred.map(offer=>productCard(item,store,offer,current,()=>render())));
   section.append(heading,grid);
   line.append(section);
 }
 const button=document.createElement('button');
 button.className='soft offer-open';
 button.type='button';
 button.textContent=rows.length?'Primerjaj ponudbe ('+rows.length+')':'Shranjena izbira';
 button.dataset.offerItem=item.id;
 button.setAttribute('aria-haspopup','dialog');
 button.onclick=()=>openOfferPicker(item,store,rows,button);
 line.append(button);
}
function openOfferPicker(item,store,rows,origin){
 offerOrigin=origin;
 $('offerHeading').textContent=item.name;
 $('offerStore').textContent=store;
 const sort=$('offerSort');
 sort.value='personal';
 const match=offer=>!offer.substitution_reason&&isComparable(item,offer);
 const refresh=()=>{
   const pick=savedPick(item,store);
   $('offerReset').hidden=!pick&&(sharedEditor||!(choices[choiceKey(item,store)]||choices[legacyChoiceKey(item,store)]||(genericBeer(item)&&choices.beerBrand)));
   const current=selected(item,store);
   const output=$('offerGroups');
   output.replaceChildren();
   if(pick){const note=document.createElement('p');note.textContent='Shranjena izbira: '+[pick.name,pick.unit].filter(Boolean).join(' · ');output.append(note);}
   const scores=new Map(rows.map(o=>[o,insights.preference(item.name,store,o)]));
   function compare(a,b){
     const aPrice=offerForQuantity(a,item)??offerForQuantity(a,item,true)??a;
     const bPrice=offerForQuantity(b,item)??offerForQuantity(b,item,true)??b;
     if(sort.value==='unit'){
       const [ak,av]=offerUnitValue(aPrice),[bk,bv]=offerUnitValue(bPrice);
       if(ak!==bk)return (ak?0:1)-(bk?0:1)||ak.localeCompare(bk);
       if(av!==bv)return av-bv;
     }
     if(sort.value==='price')return numericPrice(aPrice)-numericPrice(bPrice);
     if(sort.value==='personal'&&scores.get(b)!==scores.get(a))return scores.get(b)-scores.get(a);
     return Number(Boolean(a.substitution_reason))-Number(Boolean(b.substitution_reason))||
       Number(Boolean(a.lastKnown))-Number(Boolean(b.lastKnown))||
       Number(offerPromotion(b)||Boolean(activeLidlPlus(b)))-Number(offerPromotion(a)||Boolean(activeLidlPlus(a)))||
       (b.match_score??100)-(a.match_score??100)||numericPrice(aPrice)-numericPrice(bPrice);
   }
   const other=rows.filter(offer=>!isFavourite(store,offer));
   for(const [title,group] of [
     ['Priljubljeni izdelki',rows.filter(offer=>isFavourite(store,offer))],
     ['Ujema se z iskanjem',other.filter(o=>!o.lastKnown&&match(o))],
     ['Podobni izdelki',other.filter(o=>!o.lastKnown&&!match(o))],
     ['Prejšnje ponudbe',other.filter(o=>o.lastKnown)]
   ]){
     if(!group.length)continue;
     const section=document.createElement('section');
     const heading=document.createElement('h3');
     heading.textContent=title;
     const grid=document.createElement('div');
     grid.className='offer-grid';
     grid.append(...group.sort(compare).map(offer=>productCard(item,store,offer,current,refresh)));
     section.append(heading,grid);
     output.append(section);
   }
 };
 const batch=offers[item.id], paging=store==='Spar'&&sparCoffeePaging.get(batch);
 const more=$('sparCoffeeMore');
 more.hidden=!paging||paging.page>=paging.pages;
 more.disabled=false;
 more.onclick=async()=>{
   more.disabled=true;
   const active=()=>offerDialog.open&&offerOrigin===origin&&offers[item.id]===batch;
   const url=localStorage.getItem('cn_sb_url'),key=localStorage.getItem('cn_sb_key');
   try{
     while(active()&&paging.page<paging.pages){
       const page=paging.page+1;
       more.textContent='Nalagam stran '+page+' od '+paging.pages+' …';
       const response=await fetch(url+'/functions/v1/search-prices',{method:'POST',
         headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+key},
         body:JSON.stringify({action:'spar-coffee-page',page}),signal:AbortSignal.timeout(25000)});
       if(!response.ok)throw Error();
       const data=await response.json();
       if(!active())return;
       if(data.page!==page||!Array.isArray(data.offers)||!Number.isInteger(data.pages))throw Error();
       const seen=new Set(batch.map(o=>o.url));
       for(const offer of data.offers)if(offer.store==='Spar'&&!seen.has(offer.url)){batch.push(offer);seen.add(offer.url);}
       paging.page=page;paging.pages=data.pages;
     }
   }catch{if(active())$('offerError').textContent='Prenos se je prekinil. Že naložene kave ostanejo na voljo.';}
   finally{
     if(active()){
       rows=offerRows(item,store);refresh();render();
       more.disabled=false;more.hidden=paging.page>=paging.pages;more.textContent='Naloži preostale Sparove kave';
     }
   }
 };
 more.textContent='Naloži preostale Sparove kave';
 sort.onchange=refresh;
 $('offerError').textContent='';
 $('offerReset').disabled=false;
 $('offerReset').onclick=async()=>{
   if(sharedEditor){await saveSharedPick(item,store,null,$('offerReset'));return;}
   if(item.offerPicks)delete item.offerPicks[store];
   delete choices[choiceKey(item,store)];
   delete choices[legacyChoiceKey(item,store)];
   if(genericBeer(item))delete choices.beerBrand;
   finishOfferPick(item);
 };
 refresh();
 offerDialog.showModal();
}
function finishOfferPick(item){
 persist();
 offerDialog.close();
 render();
 const next=[...document.querySelectorAll('.offer-open')].find(button=>button.dataset.offerItem===item.id);
 (next??$('storesHeading')).focus({preventScroll:true});
}
function productCard(item,store,offer,current,refresh){
 const card=document.createElement('article');
 card.className='offer-card';
 const effective=offerForQuantity(offer,item),{name,title,brand,variant}=offerPresentation(offer);
 const activePromo=offerPromotion(offer);
 const plus=activeLidlPlus(offer);
 const photo=document.createElement('div');
 photo.className='product-photo';
 const placeholder=document.createElement('span');
 placeholder.setAttribute('aria-hidden','true');
 placeholder.textContent=/praln|pranje/.test(normalize(name))?'🧺':/\bpivo\b/.test(normalize(name))?'🍺':/mlek|jogurt|masl/.test(normalize(name))?'🥛':'🛒';
 photo.append(placeholder);
 if(typeof offer.image_url==='string'&&offer.image_url.startsWith('https://')){
   const img=document.createElement('img');
   img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';
   img.onload=()=>placeholder.hidden=true;
   img.onerror=()=>img.remove();
   img.src=offer.image_url;
   photo.append(img);
 }
 const star=document.createElement('button'),id=favouriteId(store,offer);
 star.type='button';star.className='favourite-star';
 star.dataset.favourite=id;
 star.textContent=favourites.has(id)?'★':'☆';
 star.setAttribute('aria-pressed',String(favourites.has(id)));
 star.setAttribute('aria-label','Priljubljeni izdelek: '+name);
 star.onclick=()=>{
   try{setFavourite(id,favourites.has(id)?null:offer)}
   catch{$('offerError').textContent='Zvezdice ni bilo mogoče shraniti na napravi.';return;}
   if(offerDialog.open){
     render();
     offerOrigin=[...document.querySelectorAll('.offer-open')].find(button=>button.dataset.offerItem===item.id);
   }
   refresh();
   const container=offerDialog.open?offerDialog:$('stores');
   const target=[...container.querySelectorAll('.favourite-star')].find(button=>button.dataset.favourite===id);
   (target??[...container.querySelectorAll('.offer-open')].find(button=>button.dataset.offerItem===item.id))?.focus({preventScroll:true});
 };
 photo.append(star);
 card.append(photo);
 const info=document.createElement('div');
 info.className='product-info';
 const titleEl=document.createElement('strong');titleEl.textContent=title;
 const meta=document.createElement('small');
 meta.textContent=[brand,variant,offer.lidl_variant,offer.unit,offer.wash_count?offer.wash_count+' pranj':''].filter(Boolean).join(' · ');
 const price=document.createElement('b');price.className='product-price';price.textContent=money(numericPrice(offer));
 const unit=document.createElement('small');unit.textContent=quantityPrice(offer);
 info.append(titleEl,meta);
 if(hasCurrentPublicPrice(offer))info.append(price,unit);
 if(plus){
   const block=document.createElement('div');
   block.className='lidl-plus-price';
   const amount=document.createElement('b');
   amount.textContent=lidlPlusLabel(plus);
   const perUnit=quantityPrice({...offer,price:plus.price,unit_price:null});
   const detail=document.createElement('small');
   detail.textContent=[plus.previous_price?'Prej '+money(plus.previous_price):'',perUnit,lidlPlusDates(plus),plus.coupon_required?'Aktiviraj kupon':''].filter(Boolean).join(' · ');
   block.append(amount,detail);
   info.append(block);
 }
 if(activePromo){
   const promo=document.createElement('small');
   promo.className='offer-badge';
   const discount=discountLabel(offer.discount_percent??offer.lidl_discount_percent);
   promo.textContent=offer.minimum_quantity?'Akcija ob nakupu '+offer.minimum_quantity+' ali več':discount?'Akcija '+discount:'V akciji';
   if(discount&&offer.regular_price)promo.textContent+=' · Prej '+money(offer.regular_price);
   info.append(promo);
 }
 if(offer.minimum_quantity&&item.qty<offer.minimum_quantity&&effective){
   const standard=document.createElement('small');
   standard.textContent='Pri '+item.qty+' × '+[money(effective.price)+' na kos',quantityPrice(effective)].filter(Boolean).join(' · ');
   info.append(standard);
 }
 if(/\bhr6\b/i.test(nameOf(offer))){const note=document.createElement('small');note.textContent='AA za ponovno polnjenje';card.append(note);}
 const reason=offer.substitution_reason||(!isComparable(item,offer)?'Drugačno ali neznano pakiranje':'');
 const record=offer.lastKnown?'Zabeleženo '+new Date(offer.checked_at).toLocaleDateString('sl-SI')+' · Današnja razpoložljivost ni potrjena':
   effective?.price_status==='unverified'?'Nepotrjena cena':'';
 const hints=[validityLabel(offer),reason===title?'':reason,record,offer.promotion_note||'',offer.coupon_condition||''].filter(Boolean);
 if(hints.length){
   const detail=document.createElement('small');
   detail.className='offer-note';
   detail.textContent=hints.join(' · ');
   info.append(detail);
 }
 if(name!==title||validOfferLink(offer.url)){
   const details=document.createElement('details');
   const toggle=document.createElement('summary');toggle.textContent='Podrobnosti';
   details.append(toggle);
   if(name!==title){const full=document.createElement('small');full.textContent=name;details.append(full)}
   if(validOfferLink(offer.url)){
     const link=document.createElement('a');
     link.href=offer.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Odpri ponudbo ↗';
     details.append(link);
   }
   info.append(details);
 }
 const picked=savedPick(item,store);
 const selectedNow=picked?.offer_key===datedOfferId(offer);
 const choose=(useLidlPlus=false)=>{
   const candidate=offerForQuantity(offer,item,useLidlPlus);
   const active=selectedNow&&Boolean(picked.plus)===useLidlPlus&&candidate&&current&&numericPrice(candidate)===numericPrice(current);
   const button=document.createElement('button');
   button.type='button';
   button.className=active?'light product-pick':'primary product-pick';
   button.textContent=active?'Izbrano':offer.member_price?'Izberi s kartico SPAR plus':sharedEditor?(useLidlPlus?'Skupaj izberi Lidl Plus':'Izberi za skupni listek'):useLidlPlus?'Izberi ceno Lidl Plus':effective?.price_status==='unverified'?'Izberi informativno':'Izberi';
   button.disabled=active||(useLidlPlus?!offerForQuantity(offer,item,true):!effective);
   button.setAttribute('aria-label',button.textContent+': '+name);
   button.onclick=async()=>{
     if(!candidate)return;
     const promotion=offerPromotion(offer)||useLidlPlus;
     const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}/.test(value)?value.slice(0,10):null;
     const pick={
       store,name:nameOf(offer),brand:brandOf(offer)||'',unit:offer.unit||'',offer_key:datedOfferId(offer),
       price:numericPrice(candidate),plus:useLidlPlus,regular_price:promotion?numericPrice({price:offer.regular_price}):null,
       minimum_qty:promotion&&candidate.minimum_quantity?candidate.minimum_quantity:null,
       starts:day(useLidlPlus?plus.from:offer.available_from||offer.price_valid_from),
       ends:day(useLidlPlus?plus.until:offer.available_until||offer.price_valid_until),
       checked_at:new Date().toISOString()
     };
     if(sharedEditor){await saveSharedPick(item,store,pick,button);return;}
     item.offerPicks??={};
     item.offerPicks[store]=pick;
     insights.remember(item.name,pick);
     rememberProduct(item.name);
     delete choices[legacyChoiceKey(item,store)];
     const brand=genericBeer(item)&&beerBrand(offer);
     if(brand)choices.beerBrand=brand;
     finishOfferPick(item);
   };
   return button;
 };
 card.append(info);
 if(hasCurrentPublicPrice(offer))card.append(choose());
 if(plus)card.append(choose(true));
 return card;
}
function validOfferLink(url){return typeof url==='string'&&/^https:\/\//i.test(url)}

// Product prices transcribed from Lidl receipts, using purchases without a listed discount.
const lidlReceiptPrices=[
 {pattern:/^lasko pivo(?:\s*(?:0[,.]5\s*l|500\s*ml|50\s*cl|5\s*dl))?$/,name:'Laško pivo',unit:'0,5 l',price:1.32,reportedDate:'22. 11. 2026'},
 {pattern:/^poli narezek$/,name:'Poli narezek',price:2.29,receiptDate:'20. 11. 2026'},
 {pattern:/^(?:trajno )?mleko 3[,.]5\s*%$/,name:'Trajno mleko 3,5 %',price:0.93,receiptDate:'17. 11. 2026'},
 {pattern:/^(?:grski jogurt|jogurt na grski nacin)$/,name:'Jogurt na grški način',price:1.15,receiptDate:'14. 11. 2026',referenceOnly:true},
 {pattern:/^sadna kasa$/,name:'Marelična kaša s 3 žiti',price:1.18,receiptDate:'20. 11. 2026',referenceOnly:true},
 {pattern:/^kajzeric[ae]$/,name:'Kajzerica',unit:'1 kos',price:0.21,receiptDate:'6. 11. 2026'},
 {pattern:/^(?:belo vino|chardonnay)$/,name:'Chardonnay',price:4.98,receiptDate:'17. 11. 2026'},
 {pattern:/^(?:cips|chio(?: cips)? soljen|soljeni cips(?: chio)?)$/,name:'Soljeni čips Chio',price:2.69,receiptDate:'17. 11. 2026'},
 {pattern:/^(?:gorski|planinski) caj$/,name:'Gorski čaj',price:1.39,receiptDate:'17. 11. 2026'},
 {pattern:/^(?:edamec rezine|edamec v rezinah)$/,name:'Edamec v rezinah',price:1.14,receiptDate:'14. 11. 2026'},
 {pattern:/^sirova strucka$/,name:'Sirova štručka',unit:'1 kos',price:0.59,receiptDate:'3. 11. 2026'},
 {pattern:/^psenicna strucka$/,name:'Pšenična štručka',unit:'1 kos',price:0.25,receiptDate:'6. 11. 2026'},
 {pattern:/^banane$/,name:'Banane',unit:'1 kg',price:1.39,receiptDate:'20. 11. 2026'}
];
function liveMatches(item,store){
 return (offers[item.id]||[]).filter(o=>storeOf(o)===store&&o.price_status!=='expired'&&isComparable(item,o));
}
function receiptPrice(item,store){
 if(liveMatches(item,store).some(offer=>offerForQuantity(offer,item)))return null;
 const historical=importedPrice(item,store);
 if(historical)return historical;
 if(/^(?:plenice pampers|pampers(?: plenice)?) 52\s*(?:kos(?:ov|i|a)?|kom)$/.test(normalize(item.name)))
   return knownPrice({store,name:'Pampers plenice',unit:'52 kos',price:20.99,reportedDate:'22. 11. 2026'});
 if(store!=='Lidl')return null;
 const query=normalize(item.name).replace(/\s+/g,' ');
 // Match an unlabelled package by product name for display only when a size was requested.
 const withoutSize=query.replace(/\s+\d+(?:[,.]\d+)?\s*(?:kg|g|ml|cl|dl|l)$/, '');
 const row=lidlReceiptPrices.find(entry=>entry.pattern.test(query)||
   (!entry.unit&&entry.pattern.test(withoutSize)));
 if(!row)return null;
 const receiptNote=withoutSize==='planinski caj'?'Možen nadomestek':
   !row.unit&&(withoutSize!==query||row.referenceOnly)?'Pakiranje na računu ni navedeno':
   row.unit==='1 kg'?'Cena za kilogram':'';
 return {...row,store,lastKnown:true,receiptNote,price_status:'unverified',eligible_for_basket:false};
}
function renderReceiptPrice(row,line){
 const note=document.createElement('p');
 note.className='source';
 note.textContent=[row.name,row.unit==='1 kg'?unitPriceLabel(row):priceLabel(row),'Zadnja znana cena',row.receiptNote,'Zunaj seštevka'].filter(Boolean).join(' · ');
 line.append(note);
}

const flyerPrices=[
 {store:'Lidl',pattern:/^(?:trajno )?mleko (?:3[,.]5|2[,.]8)\s*%\s*1 ?l$/,name:'Pilos trajno mleko 2,8 %',unit:'1 l',price:0.59,date:'zajeto 17. 11. 2026',url:'https://www.lidl.si/p/pilos-trajno-mleko/p11263139'},
 {store:'Hofer',pattern:/^jajca(?: 10(?: kos(?:ov)?|\/1)?)?(?: l)?$/, name:'Jajca L iz hlevske reje',unit:'10 kos',price:2.30,date:'43. teden 2026',url:'https://letaki.hofer.si/letak_kw43_2026_dober_razlog_za_vsak_nakup_po_hofer_ceni/page/12-13'},
 {store:'Lidl',pattern:/^(?:parmezan|parmigiano reggiano)(?: 100 ?g)?$/,name:'Deluxe Parmigiano Reggiano, nastrgan',unit:'100 g',price:2.49,date:'2.–7. 11. 2026',url:'https://www.lidl.si/p/deluxe-parmigiano-reggiano/p11000959'},
 {store:'Lidl',pattern:/^(?:belo vino|sauvignon blanc)(?: 0[,.]75 ?l| 750 ?ml)?$/,name:'Sauvignon Blanc Marlborough',unit:'0,75 l',price:3.99,date:'5.–11. 11. 2026',url:'https://www.lidl.si/p/sauvignon-blanc-marlborough/p11327744'}
];
function renderFlyerPrice(item,store,line){
 const row=flyerPrices.find(entry=>entry.store===store&&entry.pattern.test(normalize(item.name).replace(/\s+/g,' ')));
 if(!row)return;
 const details=document.createElement('details');
 details.open=true;
 const heading=document.createElement('summary');
 heading.textContent='Prejšnja cena · '+priceLabel(row);
 const label=document.createElement('p');
 label.className='source';
 label.textContent=[row.name,row.unit,row.date,'Orientacijsko, brez vključitve v seštevek'].join(' · ');
 const link=document.createElement('a');
 link.href=row.url;
 link.target='_blank';
 link.rel='noopener noreferrer';
 link.textContent='Odpri vir ↗';
 details.append(heading,label,link);
 line.append(details);
}

function renderUpcoming(item,store,line){
 const rows=(upcoming[item.id]||[]).filter(row=>storeOf(row)===store&&numericPrice(row)!==null);
 if(!rows.length)return false;
 const formatDate=value=>new Date(value).toLocaleDateString('sl-SI',{timeZone:'Europe/Ljubljana'});
 const details=document.createElement('details');
 details.open=true;
 const heading=document.createElement('summary');
 heading.textContent='Napovedane ponudbe';
 details.append(heading);
 for(const row of rows){
   const text=document.createElement('p');
   text.className='source';
   text.textContent=[row.substitution_reason?'Nadomestek: '+nameOf(row):nameOf(row),row.unit,priceLabel(row),formatDate(row.available_from)+' – '+formatDate(row.available_until),row.substitution_reason].filter(Boolean).join(' · ');
   details.append(text);
   if(/^https:\/\//i.test(row.url||'')){
     const link=document.createElement('a');
     link.href=row.url;
     link.target='_blank';
     link.rel='noopener noreferrer';
     link.textContent='Odpri napoved ↗';
     details.append(link);
   }
 }
 line.append(details);
 return true;
}

function candidates(item,store){return (offers[item.id]||[]).filter(o=>storeOf(o)===store&&numericPrice(o)!==null)}
function options(item,store){return liveMatches(item,store).map(offer=>offerForQuantity(offer,item)).filter(o=>o&&canUsePrice(o)).sort((a,b)=>numericPrice(a)-numericPrice(b))}
function legacyChoiceKey(item,store){return item.id+'|'+store}
function choiceKey(item,store){return 'query|'+store+'|'+item.name.trim().toLowerCase().replace(/\s+/g,' ')}
function exclusionKey(item,store){return 'exclude|'+(sharedEditor?.id||activeList().id)+'|'+item.id+'|'+store}
function savedPick(item,store){
 return sharedEditor ? items.find(row=>row.id===item.id)?.shared_offer_choices?.find(row=>row.store===store) : item.offerPicks?.[store];
}
async function saveSharedPick(item,store,pick,button){
 const editor=sharedEditor;
 button.disabled=true;
 try{
   await editor.change('offer',{id:item.id,store,pick});
   if(sharedEditor===editor){
     if(pick)rememberProduct(item.name);
     finishOfferPick(item);
   }
 }catch{
   if(sharedEditor===editor){
     const note=offerDialog.open?$('offerError'):$('progress');
     note.textContent='Skupne izbire ni bilo mogoče shraniti. Poskusi znova.';
     button.disabled=false;
   }
 }
}
function priceFromSavedPick(pick,item){
 const today=couponDay.format(new Date());
 if(pick.ends&&pick.ends<today){
   const regular=numericPrice({price:pick.regular_price});
   const price=regular??numericPrice(pick);
   if(price===null)return null;
   const ended=new Date(pick.ends+'T12:00:00Z').toLocaleDateString('sl-SI');
   const condition=pick.minimum_qty?' pri nakupu vsaj '+pick.minimum_qty+' kosov':'';
   const label=regular?'Zadnja znana redna cena':(pick.plus?'Prejšnja cena z Lidl Plus':'Prejšnja cena')+condition;
   return {store:pick.store,name:pick.name,brand:pick.brand,unit:pick.unit,price,
     sharedPick:Boolean(sharedEditor),lastKnown:true,checked_at:pick.checked_at,
     expiredNote:label+' · ponudba je potekla '+ended+' · ocena',
     price_status:'unverified',eligible_for_basket:false};
 }
 const meetsMinimum=!pick.minimum_qty||item.qty>=pick.minimum_qty;
 if(!meetsMinimum&&(pick.plus||!pick.regular_price))return null;
 return {store:pick.store,name:pick.name,brand:pick.brand,unit:pick.unit,price:Number(meetsMinimum?pick.price:pick.regular_price),
   member_price:pick.store==='Spar'&&pick.name.endsWith('· SPAR plus'),
   promotion:Boolean(meetsMinimum&&(pick.regular_price>pick.price||pick.minimum_qty)),sharedPick:Boolean(sharedEditor),lastKnown:true,checked_at:pick.checked_at,price_valid_from:pick.starts,price_valid_until:pick.ends,
   price_status:'unverified',eligible_for_basket:false,lidl_plus_selected:pick.plus,
   lidl_plus:pick.plus?{price:pick.price,from:pick.starts+'T00:00:00',until:pick.ends+'T23:59:59'}:null};
}
function selected(item,store){
 if(choices[exclusionKey(item,store)])return null;
 const pick=savedPick(item,store);
 if(pick){
   const today=couponDay.format(new Date());
   if(pick.ends&&pick.ends<today){
     for(const offer of offerRows(item,store)){
       if(offer.lastKnown||offer.member_price||offer.coupon_condition||offer.price_status==='upcoming')continue;
       if((offer.available_from||offer.price_valid_from||'').slice(0,10)>today)continue;
       if((offer.available_until||offer.price_valid_until||'9999-12-31').slice(0,10)<today)continue;
       if(normalize(nameOf(offer))!==normalize(pick.name)||normalize(brandOf(offer))!==normalize(pick.brand)||
          normalize(offer.unit)!==normalize(pick.unit))continue;
       const price=offerForQuantity(offer,item);
       if(price)return {...price,sharedPick:Boolean(sharedEditor)};
     }
     return priceFromSavedPick(pick,item);
   }
   if(!sharedEditor){
     const rows=offerRows(item,store);
     const exact=rows.find(o=>datedOfferId(o)===pick.offer_key);
     const current=exact||rows.find(o=>!o.lastKnown&&normalize(nameOf(o))===normalize(pick.name)&&
       normalize(brandOf(o))===normalize(pick.brand)&&normalize(o.unit)===normalize(pick.unit));
     const price=offerForQuantity(current,item,pick.plus);
     if(price)return price;
   }
   return priceFromSavedPick(pick,item);
 }
 const exact=options(item,store);
 const wanted=!sharedEditor&&(choices[choiceKey(item,store)]??choices[legacyChoiceKey(item,store)]);
 const useLidlPlus=typeof wanted==='string'&&wanted.startsWith(lidlPlusChoice);
 const id=useLidlPlus?wanted.slice(lidlPlusChoice.length):wanted;
 const available=offerRows(item,store);
 const chosen=id&&available.find(o=>datedOfferId(o)===id||offerId(o)===id||legacyOfferId(o)===id||previousOfferId(o)===id);
 const preferred=!sharedEditor&&genericBeer(item)&&choices.beerBrand?exact.find(o=>beerBrand(o)===choices.beerBrand):null;
 const local=includedReceiptPrice(item,store);
 const saved=archiveRows(item,store).find(o=>o.lastKnownForBasket&&isComparable(item,o));
 const explicit=(useLidlPlus?offerForQuantity(chosen,item,true):null)||offerForQuantity(chosen,item);
 if(explicit||preferred||exact[0])return explicit||preferred||exact[0];
 const current=available.filter(o=>!o.lastKnown&&!o.member_price).map(o=>offerForQuantity(o,item)).filter(Boolean);
 const today=couponDay.format(new Date());
 function priority(offer){
   const future=(offer.available_from||offer.price_valid_from||'').slice(0,10)>today;
   return (future?4:0)+(offer.substitution_reason?2:0)+(isComparable(item,offer)?0:1);
 }
 current.sort((a,b)=>priority(a)-priority(b)||(b.match_score??0)-(a.match_score??0)||numericPrice(a)-numericPrice(b));
 const historical=saved?.adminPrice&&(!local?.date||saved.checked_at>=local.date)?saved:local;
 return current[0]||historical||saved||available.filter(o=>o.lastKnown).map(o=>offerForQuantity(o,item)).find(Boolean);
}
function includedReceiptPrice(item,store){
 const row=receiptPrice(item,store);
 return row&&(row.manual||row.unit!=='1 kg')&&row.receiptNote!=='Možen nadomestek'?row:null;
}
function legacyOfferId(o){return String(o.url||'')+'|'+nameOf(o)+'|'+numericPrice(o)+'|'+String(o.unit||'')}
function previousOfferId(o){return JSON.stringify([o.url||nameOf(o),o.unit||''])}
function datedOfferId(o){return JSON.stringify([offerId(o),o.available_from||o.price_valid_from||'',o.available_until||o.price_valid_until||''])}
function offerId(o){return JSON.stringify([o.url||'',normalize(nameOf(o)),o.unit||''])}
function add(){const name=$('newItem').value.trim();if(!name)return;
 if(sharedEditor){
   const input=$('newItem'), editor=sharedEditor;
   input.value='';renderSuggestions();
   void editShared('add', {name}).then(saved=>{
     if(sharedEditor!==editor)return;
     if(saved)rememberProduct(name);
     else if(!input.value)input.value=name;
     renderSuggestions();
   });
   return;
 }
 addPersonalProduct(name);$('newItem').value='';render();
}
function addPersonalProduct(name){
 const existing=items.find(item=>choiceKey(item,'')===choiceKey({name},''));
 if(existing){
   existing.qty=existing.bought?1:existing.qty+1;
   existing.bought=false;
 }
 else items.push({id:(crypto.randomUUID?crypto.randomUUID():String(Date.now()+Math.random())),name,qty:1});
 rememberProduct(name);persist();
}
function modify(id,delta){if(sharedEditor)return editShared('quantity',{id,delta});items=items.map(i=>i.id===id?{...i,qty:Math.max(1,i.qty+delta)}:i);persist();render()}
function remove(id){if(sharedEditor)return editShared('remove',{id});items=items.filter(i=>i.id!==id);delete offers[id];delete alternatives[id];delete upcoming[id];persist();render()}
const couponSources={
 Spar:'https://www.spar.si/promocije-in-projekti/aktualne-promocije',
 Mercator:'https://www.mercator.si/akcije-in-ugodnosti/novo-ta-vikend-dobite-vec/',
 'Tuš':'https://www.tus.si/katalog/tedenski-kuponi/'
};
const couponSelections={};
const couponDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'});
let couponInfo={},couponRefresh=0,couponLoading=false,couponRenderDay='';
async function refreshCoupons(){
 if($('pricesView').hidden||document.hidden||couponLoading||Date.now()<couponRefresh)return;
 const url=localStorage.getItem('cn_sb_url'),key=localStorage.getItem('cn_sb_key');
 if(!url||!isPublicSupabaseKey(key||''))return;
 couponLoading=true;
 render();
 try{
   const response=await fetch(url.replace(/\/$/,'')+'/functions/v1/search-prices',{
     method:'POST',headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+key},
     body:JSON.stringify({action:'coupons'}),signal:AbortSignal.timeout(42000)
   });
   if(!response.ok)throw Error('HTTP '+response.status);
   const data=await response.json();
   if(!data?.stores||typeof data.stores!=='object')throw Error('Manjkajo rezultati kuponov');
   couponInfo=data.stores;
   couponRefresh=Date.now()+(Object.keys(couponSources).every(store=>couponInfo[store]?.available)?60:5)*60000;
 }catch{couponRefresh=Date.now()+5*60000}
 finally{couponLoading=false;render();}
}
function currentCoupons(store,today){
 const coupons=couponInfo[store]?.coupons;
 return Array.isArray(coupons)?coupons.filter(coupon=>
   Array.isArray(coupon.dates)&&coupon.dates.includes(today)&&['item','basket','credit'].includes(coupon.kind)&&
   Number.isFinite(coupon.rate)&&coupon.rate>0&&coupon.rate<1&&Number.isFinite(coupon.minimum)&&
   coupon.minimum>=0&&typeof coupon.id==='string'
 ): [];
}
function couponLabel(coupon){
 if(coupon.kind==='item')return Math.round(coupon.rate*100)+' % na en izdelek';
 if(coupon.kind==='credit')return Math.round(coupon.rate*100)+'–'+Math.round((coupon.maximumRate||coupon.rate)*100)+' % vračila kot D*NAR';
 return Math.round(coupon.rate*100)+' % na nakup';
}
function couponAllowed(coupon,offer){
 const name=normalize([nameOf(offer),brandOf(offer),offer.unit,typeof offer.category==='string'?offer.category:''].join(' '));
 const common=/\b(cigaret\w*|toba[kc]\w*|casopis\w*|revij\w*|dariln\w* (kartic|bon)\w*|povratn\w* embalaz\w*|zacetn\w* formul\w*|sim kartic\w*|zvezdar|select ?box)\b/;
 if(common.test(name))return false;
 const sugar25=/\bsladkor\b/.test(name)&&/\b25\s*kg\b/.test(name);
 const ham=/\bprsut\w*\b/.test(name)&&/\bs kostjo\b/.test(name);
 const mobileTopUp=/\b(polnit\w*|vrednostnic\w*)\b/.test(name)&&/\b(mobil\w*|telefon\w*)\b/.test(name);
 if(mobileTopUp&&coupon.id!=='mercator-item'&&coupon.id!=='mercator-basket')return false;
 const book=/\b(knjiga|knjige)\b/.test(name);
 const wine=/\b(vino|vina|penina|peneca vina?|prosecco|chardonnay|rebula|merlot|cabernet|rizling|spumante|cvicek|teran)\b/.test(name);
 const spirits=/\b(zganje|zgana pijaca|zgane pijace|vodka|whisk\w*|gin|rum|liker|konjak|tequila|tekila|schnapps|brandy)\b/.test(name);
 const beer=/\b(pivo|piva|radler|lager|ipa)\b/.test(name);
 switch(coupon.id){
 case 'spar-item':
   if(wine||spirits||/\b(koktejl\w*|cocktail|racka|raca|gos|gosi|briketi za ogrevanje|noro znizanje|vec je ceneje|znizani favoriti|gratis)\b/.test(name)||ham)return false;
   if(beer&&!/\b(plocevink\w*|nepovratn\w*)\b/.test(name))return false;
   // The basket coupon has a shorter exclusion list and accepts promotional prices.
 case 'spar-basket':
   return !sugar25&&!/\b(tchibo|paysafe\w*|vinjet\w*|susi|sushi|urbana|egmont|selectbox|supercard|sreck\w*|peleti za ogrevanje|zascitn\w* mask\w*|izenacena despar cena|tocke zvestobe|slicice za album\w*)\b/.test(name)&&!(book&&/\blotus\b/.test(name))&&!(/sodastream/.test(name)&&/polnit/.test(name))&&!(/postrezn\w* svinj/.test(name)&&/\beu\b/.test(name));
 case 'mercator-item':
   if(((wine||spirits)&&/\bkarton\w*\b/.test(name))||/\b(gratis|vec se splaca|nasa izbira|pika akcija|posebna ponudba|odprodaja|znizano)\b/.test(name))return false;
 case 'mercator-basket':
   return !sugar25&&!ham&&!/\b(vinjet\w*|sreck\w*|vozovnic\w*|vstopnic\w*|postn\w* vrednotnic\w*|solsk\w* vadnic\w*|pobarvank\w*|atlas\w*|playstation|rolljet|select card|plinsk\w* jeklenk\w*|pnevmatik\w*|program zvestobe|vinotoc\w*|selectbox)\b/.test(name)&&brandOf(offer).toLowerCase()!=='apple'&&!(/samsung/.test(name)&&/telefon/.test(name));
 case 'tus-item':
   if((/promocijsk\w* pakiranje/.test(name)&&/mleko/.test(name))||wine||spirits||sugar25||/\b(iskra|mojih 10|bum|trajno znizano)\b/.test(name))return false;
   if(beer&&/\b(steklenic\w*|sod\w*|promocijsk\w*)\b/.test(name))return false;
 case 'tus-credit':
   return !book&&!/\b(za kratek cas|super cena|odprodaja|plinsk\w* jeklenk\w*|poloznic\w*|vrednostnic\w*)\b/.test(name)&&!(coupon.kind==='credit'&&/\bpelet\w*\b/.test(name));
 default:return false;
 }
}
function couponChoices(coupon,rows,complete){
 const today=couponDay.format(new Date());
 if(rows.some(({offer})=>(offer.available_from||offer.price_valid_from||'').slice(0,10)>today))return [];
 const rowsEligible=rows.filter(({offer})=>!offer.expiredNote&&(coupon.kind==='basket'||!offer.member_price)&&couponAllowed(coupon,offer)&&(offer.available_from||offer.price_valid_from||'').slice(0,10)<=today&&!offer.lidl_plus_selected);
 const eligible=rowsEligible.reduce((total,row)=>total+row.cents*row.item.qty,0);
 const threshold=Math.round(coupon.minimum*100);
 if(coupon.kind==='item'){
   return rowsEligible.filter(({offer,cents})=>
     !offer.promotion&&!offerPromotion(offer)&&(!offer.lastKnown||storeOf(offer)==='Spar')&&(!threshold||(complete&&eligible-cents>threshold))
   ).map(row=>({...row,saving:Math.round(row.cents*coupon.rate)}));
 }
 if(!complete||eligible<=threshold)return [];
 if(coupon.kind==='credit')return rowsEligible.some(({offer})=>!offer.promotion&&!offer.member_price)?[{saving:0}]:[];
 return [{saving:Math.round((coupon.id==='spar-basket'?Math.min(50000,eligible):eligible)*coupon.rate)}];
}
function couponStatus(coupon,result){
 const options=couponChoices(coupon,result.rows,!result.missing.length);
 if(coupon.kind==='credit'){
   return 'Pri nakupu nad '+money(coupon.minimum)+'. Dobropis za upravičene izdelke po redni ceni se naloži po nakupu.';
 }
 if(coupon.kind==='item'){
   const condition=coupon.minimum?'Preostala košarica mora presegati '+money(coupon.minimum)+'. ':'';
   const best=Math.max(0,...options.map(option=>option.saving));
   return condition+(best?'Ocenjeni prihranek do '+money(best/100)+'.':'V košarici še ni primernega izdelka.');
 }
 if(options.length)return 'Pri nakupu nad '+money(coupon.minimum)+'. Ocenjeni prihranek '+money(options[0].saving/100)+'.';
 return 'Pri nakupu nad '+money(coupon.minimum)+'. '+(result.missing.length?'Za oceno dodaj manjkajoče cene.':'Pogoj v košarici še ni dosežen.');
}
function chooseCoupon(store,selection,focus){
 couponSelections[store]=selection;
 render();
 $(focus)?.focus({preventScroll:true});
}
function renderCoupon(result,card){
 const {store,coupons,today,discount}=result;
 if(!couponSources[store])return;
 const section=document.createElement('div');
 section.className='line';
 const title=document.createElement('b');
 title.textContent='Današnji kuponi';
 section.append(title);
 const current=couponSelections[store];
 const choices=document.createElement('div');
 choices.className='coupon-options';
 for(const coupon of coupons){
   const row=document.createElement('div');
   row.className='coupon-choice';
   const title=document.createElement('strong');
   title.textContent=couponLabel(coupon);
   const note=document.createElement('p');
   note.className='status';
   note.textContent=couponStatus(coupon,result);
   row.append(title,note);
   const terms=document.createElement('p');
   terms.className='status';
   terms.textContent=({Spar:'Za nakup v poslovalnici s kartico SPAR plus.',Mercator:'Za nakup v poslovalnici s kartico Pika.','Tuš':'Za nakup v poslovalnici s kartico Tuš klub.'})[store]+' Ocena je odvisna tudi od oznak na izdelku in embalaže. Preveri pogoje kupona.';
   const details={
     'spar-item':'Kupon se ne sešteva z akcijo. Izključeni so tudi vino in žgane pijače. Pri pivu preveri nepovratno embalažo. Pri svežem postrežnem mesu je meja 5 kg, pri sadju ali zelenjavi 10 kg.',
     'spar-basket':'Velja tudi za akcijske izdelke. Največji prihranek je 50 €.',
     'mercator-item':'Kupon se obračuna od redne cene. Izključena so kartonska pakiranja vina in žganih pijač. Za sveže postreženo meso velja meja 10 kg.',
     'mercator-basket':'Velja tudi za izdelke v akciji.',
     'tus-item':'Kupon se ne sešteva z drugimi popusti. Izključeni so vino, žgane pijače, promocijska pakiranja piva ter pivo v steklenici ali sodu.',
     'tus-credit':'Dobropis se obračuna na upravičene izdelke po redni ceni.'
   };
   if(details[coupon.id])terms.textContent+=' '+details[coupon.id];
   row.append(terms);
   const options=couponChoices(coupon,result.rows,!result.missing.length);
   const chosen=current?.day===today&&current.id===coupon.id;
   if(coupon.kind==='item'&&options.length){
     const select=document.createElement('select');
     select.id='coupon-'+coupon.id;
     select.setAttribute('aria-label','Izberi izdelek za kupon '+store);
     select.add(new Option('Brez kupona',''));
     for(const option of options){
       const label=option.offer.lastKnown?' · Ocenjeni prihranek po zadnji znani ceni: ':' · ';
       select.add(new Option(offerPresentation(option.offer).title+label+money(option.saving/100),option.item.id));
     }
     if(chosen&&discount)select.value=current.itemId;
     select.onchange=()=>{
       const option=options.find(({item})=>item.id===select.value);
       chooseCoupon(store,option?{id:coupon.id,day:today,itemId:option.item.id,offerId:legacyOfferId(option.offer)}:null,select.id);
     };
     row.append(select);
   }
   if(coupon.kind==='basket'&&options.length){
     const button=document.createElement('button');button.type='button';button.className='soft';
     button.id='coupon-'+coupon.id;
     button.textContent=chosen&&discount?'Odstrani kupon':'Uporabi v izračunu';
     button.onclick=()=>chooseCoupon(store,chosen?null:{id:coupon.id,day:today},button.id);
     row.append(button);
   }
   const link=document.createElement('a');
   link.href=validOfferLink(coupon.source)?coupon.source:couponSources[store];
   link.target='_blank';link.rel='noopener noreferrer';link.textContent='Pogoji pri trgovcu ↗';
   row.append(link);
   choices.append(row);
 }
 if(choices.children.length)section.append(choices);
 else{
   const note=document.createElement('p');
   note.className='status';
   note.textContent=couponLoading?'Preverjam kupone …':couponInfo[store]?.available?'Danes ni potrjenega splošnega kupona.':'Današnje objave kuponov ni bilo mogoče potrditi.';
   const link=document.createElement('a');
   link.href=couponSources[store];link.target='_blank';link.rel='noopener noreferrer';link.textContent='Kuponi pri trgovcu ↗';
   section.append(note,link);
 }
 card.append(section);
}
function calc(store,today){
 const rows=[],missing=[],unverified=[],excluded=[];
 let total=0;
 for(const item of pendingItems()){
   if(choices[exclusionKey(item,store)]){excluded.push(item.name);continue}
   const offer=selected(item,store);
   if(!offer){missing.push(item.name);continue}
   const cents=Math.round(numericPrice(offer)*100);
   rows.push({item,offer,cents});
   total+=cents*item.qty;
   if(offer.eligible_for_basket!==true)unverified.push(item.name);
 }
 const coupons=currentCoupons(store,today);
 const choice=couponSelections[store];
 const coupon=coupons.find(coupon=>choice?.day===today&&choice.id===coupon.id);
 const options=coupon?couponChoices(coupon,rows,!missing.length):[];
 const match=coupon?.kind==='item'?options.find(option=>option.item.id===choice.itemId&&choice.offerId===legacyOfferId(option.offer)):options[0];
 const saving=match?.saving??0;
 return {store,total:(total-saving)/100,discount:saving/100,missing,excluded,unverified,rows,coupons,today};
}

function renderStoreNavigation(results){
 const nav=$('storeNav');
 nav.replaceChildren();
 const ranks=extras.ranks(results);
 const order=[...ranks.keys(),...results.filter(r=>!ranks.has(r))];
 for(const result of order){
   const button=document.createElement('button');
   button.type='button';
   button.className='store-tile';
   button.setAttribute('aria-expanded',String(openStore===result.store));
   button.setAttribute('aria-controls','stores');
   const mark=document.createElement('span');
   mark.className='store-mark';
   mark.setAttribute('aria-hidden','true');
   const logo=document.createElement('img');
   logo.alt='';
   logo.referrerPolicy='no-referrer';
   logo.onerror=()=>{mark.textContent=result.store.slice(0,2).toUpperCase()};
   logo.src=storeLogos[result.store];
   mark.append(logo);
   const total=document.createElement('span');
   total.className='store-total';
   total.textContent=result.rows.length?money(result.total):'—';
   const coverage=document.createElement('small');
   coverage.textContent=!pendingItems().length?'Ni preostalih izdelkov':result.missing.length?(busy?'Preverjam cene …':result.missing.length+' brez cene'):'Vse cene najdene';
   if(result.rows.some(({offer})=>(offer.available_from||offer.price_valid_from||'').slice(0,10)>result.today))coverage.textContent+=' · vključuje napoved';
   if(result.excluded.length)coverage.textContent=result.rows.length+' v izračunu · '+result.excluded.length+' izpuščenih';
   button.append(mark,document.createTextNode(result.store),total,coverage);
   if(ranks.has(result)){
     const rank=document.createElement('small');rank.className='rank';
     const {place,difference}=ranks.get(result);
     if(place===1)button.classList.add('first-place');
     rank.textContent=place+'. mesto · '+(difference?'+'+money(difference):'najceneje')+(result.unverified.length?' (ocena)':'');
     button.append(rank);
   }
   if(result.coupons.length){
     const note=document.createElement('small');
     note.className='offer-badge';
     note.textContent=result.coupons.length===1?'1 kupon':result.coupons.length+' kupona';
     button.append(note);
   }
   button.onclick=()=>{
     openStore=openStore===result.store?null:result.store;
     render();
     nav.children[order.indexOf(result)].focus();
   };
   nav.append(button);
 }
}
function showView(focus=false){
 const view={'#cene':'prices','#listek':'list','#recept':'recipe','#kartice':'cards','#analitika':'analytics'}[location.hash]||'overview';
 if(view!=='prices'&&offerDialog.open)offerDialog.close();
 for(const panel of ['overview','list','prices','cards','analytics','recipe']){
   $(panel+'View').hidden=panel!==view;
   const tab=$(panel+'Tab');
   if(panel===view)tab.setAttribute('aria-current','page');
   else tab.removeAttribute('aria-current');
 }
 window.dispatchEvent(new Event('wallet-view'));
 $('overviewTools').hidden=view!=='overview';
 if(view==='overview'||view==='list')$(view==='overview'?'overviewReceipt':'listReceipt').append($('receiptPanel'));
 extras.navigate(view);
 if(view==='analytics')spending.render();
 if(view==='list'||view==='overview')render();
 if(view==='prices'){
   render();
   void loadManualPrices();
   void refreshCoupons();
   void refreshRetailerArchive();
 }
 if(location.hash==='#nastavitve'&&priceAdmin){
   $('connectionSettings').open=true;
   if(focus)$('sburl').focus();
 }else if(focus){
   window.scrollTo(0,0);
   $(view+'Heading').focus({preventScroll:true});
 }
}
window.addEventListener('hashchange',()=>showView(true));
function checkCouponClock(){
 if($('pricesView').hidden||document.hidden)return;
 if(couponRenderDay!==couponDay.format(new Date()))render();
 void refreshCoupons();
}
document.addEventListener('visibilitychange',checkCouponClock);
setInterval(checkCouponClock,60000);
async function editShared(operation, args){
 const editor=sharedEditor;
 try{
   await editor.change(operation,args);
   return true;
 }catch(error){
   if(editor===sharedEditor){
     $('editorStatus').textContent=error.message||'Spremembe ni bilo mogoče shraniti.';
     render();
   }
   return false;
 }
}
function selectEditor(editor,rows){
 if(offerDialog.open)offerDialog.close();
 sharedEditor=editor;
 $('sharedTools').open=false;
 $('sharedTools').hidden=!editor?.owner;
 items=rows;
 editorRevision++;
 busy=false;
 $('editorStatus').textContent='';
 $('sources').textContent='Še ni iskanja.';
 offers={};alternatives={};upcoming={};sources={};sourcesByItem={};failures={};
 for(const store of STORES)delete couponSelections[store];
 openStore=null;
 $('progress').textContent='';
 $('priceSettings').hidden=true;
 $('newItem').value='';
 render();
}
function openList(id){
 if(notebookAccount)writeProfile('lastSharedList:'+notebookAccount,null);
 listState.activeId=id;
 selectEditor(null,activeList().items);
 persist();
 location.hash='listek';
}
function updateProgress(element,rows){
 const count=rows.filter(row=>row.bought).length;
 element.querySelector('.progress-fill').style.setProperty('--progress',(rows.length?100*count/rows.length:0)+'%');
 element.querySelector('.progress-count').textContent=count+' / '+rows.length+' kupljenih';
}
function listActions(card,name,note,onDelete){
 const wrap=document.createElement('div'),menu=document.createElement('button');
 wrap.className='list-actions-wrap';
 menu.type='button';menu.className='list-menu';menu.textContent='⋯';
 menu.setAttribute('aria-label','Možnosti listka '+name);
 menu.setAttribute('aria-haspopup','dialog');
 function show(){
   const dialog=$('deleteListDialog'),confirm=$('confirmDeleteList');
   if(dialog.open)return;
   $('deleteListTitle').textContent='Izbrišem listek »'+name+'«?';
   $('deleteListNote').textContent=note;
   $('deleteListError').textContent='';
   $('cancelDeleteList').onclick=()=>dialog.close();
   dialog.oncancel=event=>{if(confirm.disabled)event.preventDefault()};
   confirm.onclick=async()=>{
     confirm.disabled=true;$('cancelDeleteList').disabled=true;
     try{await onDelete();dialog.close()}
     catch(error){$('deleteListError').textContent=error.message||'Brisanje ni uspelo.'}
     finally{confirm.disabled=false;$('cancelDeleteList').disabled=false}
   };
   dialog.showModal();
 }
 menu.onclick=show;
 let timer,startX,startY,held=false;
 const cancel=()=>clearTimeout(timer);
 card.onpointerdown=e=>{
   cancel();held=false;
   if(e.button!==0||!e.isPrimary)return;
   startX=e.clientX;startY=e.clientY;
   timer=setTimeout(()=>{held=true;show()},550);
 };
 card.onpointermove=e=>{if(Math.hypot(e.clientX-startX,e.clientY-startY)>10)cancel()};
 card.onpointerup=card.onpointercancel=card.onpointerleave=cancel;
 card.oncontextmenu=e=>{e.preventDefault();cancel();held=true;show()};
 card.addEventListener('click',e=>{if(held){e.stopImmediatePropagation();e.preventDefault();held=false}},true);
 wrap.append(card,menu);
 return wrap;
}
function deletePersonalList(list){
 if(!listState.lists.includes(list))return;
 listState.lists=listState.lists.filter(entry=>entry!==list);
 if(!listState.lists.length)listState.lists.push({id:crypto.randomUUID(),name:'Moj nakupovalni listek',items:[]});
 if(listState.activeId===list.id){
   listState.activeId=listState.lists[0].id;
   if(!sharedEditor)selectEditor(null,activeList().items);
 }
 writeProfile(listsKey,listState);
 render();
}
function renderShoppingLists(){
 const container=$('listCards'),current=activeList();
 container.replaceChildren();
 for(const list of listState.lists){
   const card=document.createElement('button');
   card.type='button';
   card.className='list-card';
   card.disabled=busy;
   card.innerHTML='<strong></strong><div class="list-progress"><div class="progress-track"><span class="progress-fill"></span></div><span class="progress-count"></span></div>';
   card.querySelector('strong').textContent=list.name;
   updateProgress(card,list.items);
   card.onclick=()=>openList(list.id);
   container.append(listActions(card,list.name,'Izbrisane bodo tudi vse postavke tega listka.',()=>deletePersonalList(list)));
 }
 $('listHeading').textContent=sharedEditor?.name||current.name;
 updateProgress($('editorProgress'),items);
}
$('shareNewList').ontoggle=()=>{
 const field=$('newMemberEmail');
 field.disabled=!$('shareNewList').open;
 field.required=!field.disabled;
};
$('newListForm').onsubmit=async event=>{
 event.preventDefault();
 if(busy)return;
 const input=$('newListName'),name=input.value.trim();
 if(!name)return;
 const form=event.currentTarget,email=$('shareNewList').open?$('newMemberEmail').value.trim():'';
 $('newListStatus').textContent='';
 if(email){
   const button=form.querySelector('button');
   if(button.disabled)return;
   button.disabled=true;
   try{
     const {createWithMember}=await import('./shared-lists.js?v=0.39');
     await createWithMember(name,email);
     form.reset();$('shareNewList').open=false;$('createList').open=false;
   }catch(error){$('newListStatus').textContent=error.message;}
   finally{button.disabled=false;}
   return;
 }
 const id=crypto.randomUUID();
 listState.lists.push({id,name,items:[]});
 input.value='';
 $('createList').open=false;
 openList(id);
};
function renderLidlPromotion(item,line,offer,rows){
 const promotion=offerPromotion(offer||{});
 const discount=promotion?discountLabel(offer.lidl_discount_percent):'';
 const badgeText=discount?'Akcija '+discount:promotion?offer.promotion_note:'';
 const matched=rows.filter(row=>!row.substitution_reason&&isComparable(item,row));
 const plusRow=offer&&activeLidlPlus(offer)?offer:matched
   .filter(row=>activeLidlPlus(row))
   .sort((a,b)=>a.lidl_plus.price-b.lidl_plus.price)[0];
 const plus=activeLidlPlus(plusRow);
 if(badgeText){
   const badge=document.createElement('small');
   badge.className='offer-badge';
   const until=new Date(offer.price_valid_until+'T12:00:00Z').toLocaleDateString('sl-SI',{day:'numeric',month:'numeric',timeZone:'Europe/Ljubljana'});
   badge.textContent=[badgeText,offer.regular_price?'Prej '+money(offer.regular_price):'','do '+until].filter(Boolean).join(' · ');
   line.append(badge);
 }
 if(!plus)return;
 const note=document.createElement('div');
 note.className='lidl-plus-price';
 const amount=document.createElement('b');
 amount.textContent=lidlPlusLabel(plus);
 const detail=document.createElement('small');
 const label=[nameOf(plusRow),plusRow.lidl_variant,plusRow.unit].filter(Boolean).join(' · ');
 const unit=quantityPrice({...plusRow,price:plus.price,unit_price:null});
 detail.textContent=[plusRow!==offer?label:'',plus.previous_price?'Prej '+money(plus.previous_price):'',unit,
   lidlPlusDates(plus),plus.coupon_required?'Aktiviraj kupon':''].filter(Boolean).join(' · ');
 note.append(amount,detail);
 line.append(note);
}
function renderStoreProduct(item,store){
 const offer=selected(item,store);
 const rows=offerRows(item,store);
 const line=document.createElement('div');
 const key=exclusionKey(item,store),excluded=Boolean(choices[key]);
 const toggle=document.createElement('button');
 toggle.type='button';toggle.className='soft';
 toggle.textContent=excluded?'Ponovno vključi':'Izloči iz izračuna';
 toggle.onclick=()=>{
   if(excluded)delete choices[key];else choices[key]=true;
   writeProfile(choicesKey,choices);render();
 };
 if(excluded){
   line.className='line';const label=document.createElement('p');
   label.textContent=item.name+' · Izpuščeno pri '+store;
   line.append(label,toggle);return line;
 }
 const receipt=offer||savedPick(item,store)?null:receiptPrice(item,store);
 line.className='line';
 if(offer){
   const unitPrice=quantityPrice(offer);
   const status=offer.expiredNote?offer.expiredNote:(offer.available_from||offer.price_valid_from||'').slice(0,10)>couponDay.format(new Date())?'Napovedana cena'+(offer.lidl_plus_selected?' z Lidl Plus':''):offer.lidl_plus_selected?'Lidl Plus · '+lidlPlusDates(offer.lidl_plus)
     :offer.eligible_for_basket===true?'✓ Potrjena ponudba'
     :offer.lastKnown?'Zadnja znana cena · preveri razpoložljivost'
     :offer.price_status==='current'?'Aktualna ponudba – informativno':'⚠ Nepotrjena cena – informativno';
   line.innerHTML=`<div class="offer">
     <div style="flex:1">
       <small>${offer.sharedPick?'Skupna izbira · ':''}${esc(item.name)} · ${item.qty} ×</small><br>
       <b>${offer.substitution_reason?'Nadomestek: ':''}${esc(nameOf(offer))}</b><br>
       <small>${esc([brandOf(offer),offer.lidl_variant,offer.unit].filter(Boolean).join(' · '))}</small><br>
       ${offer.substitution_reason?`<small>${esc(offer.substitution_reason)}</small><br>`:''}
       <small>${esc([status,validityLabel(offer),offer.promotion_note].filter(Boolean).join(' · '))}</small>
       ${offer.checked_at?`<br><small>Zajeto: ${esc(new Date(offer.checked_at).toLocaleString('sl-SI'))}</small>`:''}
       ${validOfferLink(offer.url)?`<br><a href="${esc(offer.url)}" target="_blank" rel="noopener noreferrer">Odpri ponudbo ↗</a>`:''}
     </div>
     <div class="offerprice" data-item="${esc(item.id)}">${money(numericPrice(offer)*item.qty)}
       ${unitPrice?`<small class="unit-price">${esc(unitPrice)}</small>`:''}
     </div>
   </div>`;
 }else{
   const searched=Object.hasOwn(offers,item.id);
   const looking=!searched&&(busy||previewRunning);
   const unavailable=savedPick(item,store);
   const message=unavailable?(sharedEditor?'Skupna izbira: ':'Shranjena izbira: ')+unavailable.name+' · preveri veljavnost ali količino.':rows.length?'Izberi eno od ponudb':looking?'Iskanje še poteka …':
     failures[item.id]?'Iskanje ni uspelo':!searched?'Cene še niso bile preverjene':
     sourcesByItem[item.id]?.[store]?.startsWith('ni podatka:')?'Cen trgovine trenutno ni bilo mogoče preveriti':
     'Ni potrjene primerljive ponudbe';
   line.innerHTML=`<div class="row"><div><b>${esc(item.name)}</b><br><small>${esc(message)}</small></div>
     ${rows.length||looking||!searched||failures[item.id]?'':'<span class="warn">Ni cene</span>'}</div>`;
   if(receipt)renderReceiptPrice(receipt,line);
 }
 if(failures[item.id]){
   const retry=document.createElement('button');
   retry.type='button';
   retry.className='soft';
   retry.textContent='Ponovi iskanje za ta izdelek';
   retry.disabled=busy;
   retry.onclick=()=>search(item);
   line.append(retry);
 }
 if(store==='Lidl'){
   renderLidlPromotion(item,line,offer,rows);
   for(const promo of printedOffers(item,store).filter(o=>o.percentageOnly)){
     const detail=document.createElement('p');detail.className='source';
     detail.textContent=[promo.name,'Lidl Plus '+promo.promotion_note,validityLabel(promo)].join(' · ');
     line.append(detail);
   }
 }
 renderOfferPicker(item,store,line,rows);
 if(sharedEditor&&savedPick(item,store)&&!offer){const reset=document.createElement('button');reset.type='button';reset.className='soft';reset.textContent='Počisti skupno izbiro';reset.onclick=()=>saveSharedPick(item,store,null,reset);line.append(reset);}
 if(offer)line.append(toggle,extras.historyButton(offer));
 const hasUpcoming=renderUpcoming(item,store,line);
 if(!offer&&!savedPick(item,store)&&!hasUpcoming&&!receipt)renderFlyerPrice(item,store,line);
 if(offer?.lastKnown&&!rows.length&&!hasUpcoming&&Object.hasOwn(offers,item.id)&&!failures[item.id]){
   const note=document.createElement('small');
   note.textContent='Trenutno ni drugih ponudb za primerjavo.';
   line.append(note);
 }
 return line;
}
function render(){
 const onList=!$('listView').hidden,onPrices=!$('pricesView').hidden;
 if(onList)renderSuggestions();
 else if(onPrices)insights.load();
 renderShoppingLists();
 const pending=pendingItems();
 $('listCount').textContent=pending.length;
 $('listCount').hidden=!pending.length;
 extras.update();
 if(!onList&&!onPrices)return;
 $('priceEmpty').textContent=items.length?'Vsi izdelki na tem seznamu so označeni kot kupljeni.':'Najprej dodaj izdelke na listek.';
 $('priceEmpty').hidden=Boolean(pending.length);
 $('priceSummary').hidden=!pending.length;
 $('priceStores').hidden=!pending.length;
 $('clear').disabled=!items.length;
 $('refresh').disabled=busy||!pending.length;
 $('refresh').textContent=pending.length===items.length?'Poišči cene':'Poišči cene za preostale';
 $('refreshPrices').disabled=busy||!pending.length;
 $('refreshPrices').textContent=busy?'Preverjam cene …':'Poišči cene';
 if(onList){
 const list=$('list');
 list.replaceChildren();
 if(!items.length)list.innerHTML='<p class="muted">Dodaj prvi izdelek.</p>';
 const department=item=>spending.groupFor(item.name);
 const sorted=pending.slice().sort((a,b)=>spending.categories.indexOf(department(a))-spending.categories.indexOf(department(b)));
 for(const i of [...sorted,...items.filter(item=>item.bought)]){
   const div=document.createElement('div');
   div.className='line row'+(i.bought?' is-bought':'');
   div.innerHTML=`<label class="check-item"><input type="checkbox"><span>${esc(i.name)}${i.recipeAmount?'<br><small>'+esc(i.recipeAmount)+'</small>':''}</span></label><div class="qty"><button class="light" data-act="minus" aria-label="Zmanjšaj količino">−</button><b>${i.qty}</b><button class="light" data-act="plus" aria-label="Povečaj količino">+</button><button class="delete" data-act="remove" aria-label="Odstrani izdelek">✕</button></div>`;
   const check=div.querySelector('input');
   check.checked=Boolean(i.bought);
   check.dataset.itemId=i.id;
   check.onchange=()=>{
     if(sharedEditor){void editShared('check',{id:i.id,bought:check.checked});return;}
     i.bought=check.checked;persist();render();
     Array.from(list.querySelectorAll('input')).find(input=>input.dataset.itemId===i.id)?.focus({preventScroll:true});
   };
   div.querySelector('[data-act=minus]').onclick=()=>modify(i.id,-1);
   div.querySelector('[data-act=plus]').onclick=()=>modify(i.id,1);
   div.querySelector('[data-act=remove]').onclick=()=>remove(i.id);
   list.append(div);
 }
}
couponRenderDay=couponDay.format(new Date());
const results=STORES.map(store=>calc(store,couponRenderDay)),complete=[...extras.ranks(results).keys()],confirmed=complete.filter(x=>!x.unverified.length&&!x.discount),winner=[...confirmed].sort((a,b)=>a.total-b.total)[0],infoWinner=[...complete].sort((a,b)=>a.total-b.total)[0];$('winner').textContent=winner?winner.store+' · '+money(winner.total):'—';$('winnerNote').textContent=winner?'Najcenejša popolna košarica s potrjenimi cenami.':'Nobena trgovina nima potrjenih cen za vse izdelke.';let info=$('infoSummary');if(info){info.textContent=(infoWinner||results.some(r=>r.discount))?(infoWinner?'Informativno najcenejša: '+infoWinner.store+' · '+money(infoWinner.total)+(infoWinner.discount?' (ocena s kuponom)':infoWinner.unverified.length?' (vključuje nepotrjene cene)':''):'Ni popolne informativne košarice.'):'Za primerjavo celotnega listka potrebuje trgovina ceno za vsako postavko.'}
insights.showSplit(results,pending);
const badge=$('listWinner');
badge.hidden=!pending.length;
badge.replaceChildren();
if(pending.length){
 const checking=pending.some(item=>!offers[item.id]);
 badge.disabled=!infoWinner;
 if(infoWinner){
   const logo=document.createElement('img');logo.src=storeLogos[infoWinner.store];logo.alt='';logo.onerror=()=>logo.hidden=true;
   badge.append(logo,document.createTextNode(infoWinner.store+' · '+money(infoWinner.total)+' · '+(infoWinner.unverified.length||infoWinner.discount?'Ocena za celoten listek':'Najcenejši celoten listek')+(checking?' · preverjam še ponudbe':'')));
   badge.onclick=()=>{openStore=infoWinner.store;location.hash='cene';render()};
 }else badge.textContent=checking?'Iščem cene za celoten listek …':'Nobena trgovina nima cen za vse preostale izdelke.';
}
schedulePreview();
if(!onPrices)return;
renderStoreNavigation(results);
const root=$('stores');root.replaceChildren();for(const r of results.filter(result=>result.store===openStore)){const card=document.createElement('section');card.className='card store';const head=document.createElement('div');head.className='storehead';head.innerHTML=`<h2>${esc(r.store)}</h2>${winner&&winner.store===r.store?'<span class="pill">Najcenejša potrjena</span>':r.missing.length?`<span class="warn">⚠ ${r.missing.length} manjka</span>`:''}`;card.append(head);
for(const item of pending)card.append(renderStoreProduct(item,r.store));
if(!$('pricesView').hidden)queueMicrotask(()=>{if(card.isConnected)insights.lights(r.store,r.rows)});
renderCoupon(r,card);
const manualButton=document.createElement('button');
manualButton.type='button';
manualButton.className='soft';
manualButton.textContent='Vnesi ceno za '+r.store;
manualButton.onclick=()=>{
 $('manualPrices').open=true;
 $('manualStore').value=r.store;
 $('manualName').focus();
};
if(!$('manualPrices').hidden)card.append(manualButton);
const bottom=document.createElement('div');bottom.className='total row';bottom.innerHTML=`<span>${r.missing.length||r.excluded.length?'Delni seštevek':r.discount?'Ocenjeno plačilo s kuponom':r.unverified.length?'Informativni seštevek':'Skupaj'}</span><span>${r.rows.length?money(r.total):'Ni podatkov'}</span>`;card.append(bottom);if(r.unverified.length){const caution=document.createElement('p');caution.className='warn';caution.style.fontSize='12px';caution.textContent='Nepotrjene cene: '+r.unverified.join(', ')+'. Preveri v trgovini.';card.append(caution)}if(r.missing.length){const note=document.createElement('p');note.className='warn';note.style.fontSize='12px';note.textContent='Manjka: '+r.missing.join(', ');card.append(note)}root.append(card)} }
async function refreshRetailerArchive(){
 const url=localStorage.getItem('cn_sb_url'),key=localStorage.getItem('cn_sb_key');
 const queries=[...new Set(pendingItems().map(item=>item.name).filter(name=>name.length>=2&&name.length<=100))];
 if(!url||!isPublicSupabaseKey(key||'')||!queries.length)return;
 const signature=JSON.stringify([url,key,[...queries].sort()]);
 if(archiveRequest?.signature===signature&&Date.now()<archiveRequest.expires)return;
 const request={signature,expires:Infinity};
 archiveRequest=request;
 retailerArchive=new Map(queries.filter(q=>retailerArchive.has(q)).map(q=>[q,retailerArchive.get(q)]));
 let incomplete=false;
 try{
   for(let start=0;start<queries.length;start+=20){
     const response=await fetch(url.replace(/\/$/,'')+'/functions/v1/search-prices',{
       method:'POST',headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+key},
       body:JSON.stringify({action:'retailer-archive',queries:queries.slice(start,start+20)}),signal:AbortSignal.timeout(18000)
     });
     if(archiveRequest!==request)return;
     if(!response.ok)throw Error('HTTP '+response.status);
     const data=await response.json();
     if(!Array.isArray(data.results))throw Error('Manjkajo rezultati Beležnice');
     if(archiveRequest!==request)return;
     for(const result of data.results){
       if(!Array.isArray(result.offers))continue;
       if(result.partial){
         incomplete=true;
         const old=retailerArchive.get(result.query)||[];
         const fresh=new Set(result.offers.map(offerId));
         retailerArchive.set(result.query,[...result.offers,...old.filter(o=>!fresh.has(offerId(o)))]);
       }else retailerArchive.set(result.query,result.offers);
     }
   }
   if(archiveRequest!==request)return;
   request.expires=Date.now()+(incomplete?60000:5*60000);
 }catch{
   if(archiveRequest!==request)return;
   request.expires=Date.now()+15000;
 }
 render();
}
async function loadManualPrices(){
 const names=[...new Set(pendingItems().flatMap(item=>manualSearchNames(item.name)))];
 const signature=JSON.stringify([spending.scope(),sharedEditor?.id,names]);
 if(manualRequest?.signature===signature && Date.now()<manualRequest.expires)return;
 const request={signature,expires:Infinity};manualRequest=request;
 try{
   const db=await (await import('./shared-lists.js?v=0.39')).connect();
   const prices=[];
   const {data:links}=await db.rpc('listk_receipt_names',{terms:names}).then(result=>result,()=>({data:[]}));
   if(manualRequest!==request)return;
   for(const link of links||[])if(!names.includes(link.label))names.push(link.label);
   for(let i=0;i<names.length;i+=100){
     const {data,error}=await db.rpc('list_manual_prices',{names:names.slice(i,i+100)});
     if(error)throw error;
     for(const row of data)prices.push({
       families:(links||[]).filter(link=>link.shop===row.retailer_id&&link.label===row.product_name).map(link=>productSearchKey(link.family)),
       store:STORES.find(s=>normalize(s)===row.retailer_id),name:row.product_name,unit:row.packaging,
       price:Number(row.price_eur),checked_at:row.observed_on,adminPrice:true,lastKnown:true,lastKnownForBasket:true,price_status:'unverified'});
   }
   if(manualRequest!==request)return;
   publicPrices=prices.sort((a,b)=>b.checked_at.localeCompare(a.checked_at));request.expires=Date.now()+60000;render();
 }catch{request.expires=Date.now()+15000}
}
async function fetchItemPrice(url,key,item,reportMiss=false){
 const response=await fetch(url.replace(/\/$/,'')+'/functions/v1/search-prices',{
       method:'POST',headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+key},
       body:JSON.stringify({query:item.name,reportMiss}),signal:AbortSignal.timeout(35000)
     });
     if(!response.ok)throw Error('HTTP '+response.status);
 return response.json();
}
const sparCoffeePaging=new WeakMap();
function applyItemOffers(item,data){
 offers[item.id]=Array.isArray(data.offers)?data.offers:[];
 if(data.sparCoffeePages>1)sparCoffeePaging.set(offers[item.id],{page:1,pages:data.sparCoffeePages});
     alternatives[item.id]=Array.isArray(data.alternatives)?data.alternatives:[];
     upcoming[item.id]=Array.isArray(data.upcoming)?data.upcoming:[];
     sourcesByItem[item.id]=data.sources||{};
     Object.assign(sources,sourcesByItem[item.id]);
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedulePreview()});
function schedulePreview(){
 clearTimeout(previewTimer);
 previewTimer=setTimeout(async()=>{
   if(($('listView').hidden&&$('pricesView').hidden)||document.hidden)return;
   void loadManualPrices();
   void refreshRetailerArchive();
   if(previewRunning||busy)return;
   const item=pendingItems().find(row=>!offers[row.id]);
   if(!item)return;
   const url=localStorage.getItem('cn_sb_url'),key=localStorage.getItem('cn_sb_key');
   if(!url||!isPublicSupabaseKey(key||''))return;
   const revision=editorRevision;
   previewRunning=true;
   try{
     const data=await fetchItemPrice(url,key,item);
     if(revision===editorRevision&&!busy&&!offers[item.id])applyItemOffers(item,data);
   }catch(error){
     if(revision===editorRevision&&!busy&&!offers[item.id]){offers[item.id]=[];failures[item.id]=error.message}
   }finally{previewRunning=false;render()}
 },350);
}
async function search(itemToRetry){
 const revision=editorRevision;
 const requested=itemToRetry?[itemToRetry]:pendingItems();
 if(busy||!requested.length)return;
 const url=localStorage.getItem('cn_sb_url'),key=localStorage.getItem('cn_sb_key');
 if(!url||!isPublicSupabaseKey(key||'')){
   location.hash='cene';showView(true);
   $('progress').textContent=priceAdmin?'Najprej shrani povezavo s Supabase.':'Povezava s cenikom ni na voljo.';
   $('priceSettings').hidden=!priceAdmin;
   return;
 }
 $('priceSettings').hidden=true;
 busy=true;
 if(itemToRetry){
   delete failures[itemToRetry.id];
   delete offers[itemToRetry.id];
 }else{
   offers={};alternatives={};upcoming={};failures={};sources={};sourcesByItem={};
 }
 location.hash='cene';showView(true);
 $('progress').textContent='Pridobivam ponudbe …';
 render();
 let count=0;
 for(const [index,item] of requested.entries()){
   try{
     const data=await fetchItemPrice(url,key,item,!STORES.some(store=>includedReceiptPrice(item,store)||archiveRows(item,store).length||printedOffers(item,store).length));
     if(revision!==editorRevision)return;
     applyItemOffers(item,data);
     count+=offers[item.id].length+alternatives[item.id].length;
   }catch(error){
     if(revision!==editorRevision)return;
     offers[item.id]=[];
     failures[item.id]=String(error.message||error);
   }
   $('progress').textContent='Preverjeno '+(index+1)+'/'+requested.length+' izdelkov.';
   render();
 }
 $('sources').textContent=Object.entries(sources).map(([store,status])=>store+': '+status).join(' | ')||'Viri niso vrnili statusa.';
 $('progress').textContent='Prejetih ponudb: '+count+'. Preglej seštevke po trgovinah in primerjaj ponudbe pri posameznem izdelku.';
 busy=false;
 render();
}
$('refreshPrices').onclick=()=>search();
function knownPrice(row){
 return {...row,lastKnown:true,price_status:'unverified',eligible_for_basket:false};
}
function receiptName(text){
 return normalize(text.replace(/\s+\d+(?:[,.]\d+)?\s*(?:kg|g|ml|cl|dl|l|kos(?:ov|i|a)?|kom)$/i,'')).replace(/\s+/g,' ');
}
// Preserve receipt order and package checks, including negative matches.
let receiptCache={};
function importedPrice(item,store){
 const revision=insights.revision();
 if(receiptCache.rows!==receiptHistory||receiptCache.revision!==revision)
   receiptCache={rows:receiptHistory,revision,matches:new Map()};
 const key=JSON.stringify([item.name,store]);
 if(receiptCache.matches.has(key))return receiptCache.matches.get(key);
 const price=findReceiptPrice(item,store);
 receiptCache.matches.set(key,price);
 return price;
}
function findReceiptPrice(item,store){
 const name=receiptName(item.name);
 const requested=amount(item.name);
 const row=receiptHistory.find(row=>{
   if(row.store!==store)return false;
   if(!listkAliases.receiptMatches(name,receiptName(row.name))&&
      !insights.learned(item.name,row.name,store))return false;
   if(!requested)return true;
   const size=amount(row.unit);
   return size&&size.kind===requested.kind&&size.count===requested.count&&Math.abs(size.v-requested.v)<0.000001;
 });
 return row?knownPrice(row):null;
}
function parseSparReceiptLine(line){
 const fields=line.match(/^(.+?)(?:\s*[x×+]\s*|\s+)(\d+(?:[,.]\d{1,3})?)\s*[x×]?\s+(\d+[,.]\d{2})\s+(\d+[,.]\d{2})\s+(\d+[,.]\d{2})(?:\s*[A-F])?$/i);
 if(!fields||!/[a-z]/.test(normalize(fields[1])))return null;
 const [,label,quantity,price,discount,total]=fields;
 const numeric=value=>Number(value.replace(',','.'));
 const count=numeric(quantity),weighted=/[,.]/.test(quantity)&&!Number.isInteger(count);
 const suffix=label.match(/(?:\s+|\.)(\d+(?:[,.]\d+)?\s*(?:kg|g|ml|cl|dl|l|kos(?:ov|i|a)?|kom))$/i);
 const cents=value=>Math.round(numeric(value)*100);
 const expected=Math.round(count*cents(price))-cents(discount);
 const valid=count>0&&cents(price)>0&&Math.abs(expected-cents(total))<=(weighted?1:0);
 return {
   name:suffix?label.slice(0,suffix.index):label,
   unit:weighted?'1 kg':suffix?.[1].toLowerCase(),
   price:cents(price)>0?price:'',
   receiptVerified:valid,
   receiptByWeight:weighted,
   receiptLabel:label,
   receiptValues:[quantity,price,discount,total].map(numeric),
   use:valid&&cents(discount)===0,
   receiptDetail:'Količina '+quantity+(weighted?' kg':'')+' · Popust '+discount+' € · Znesek '+total+' €'+
     (valid?'':' · Računica se ne ujema. Preveri odčitek')
 };
}
function parseReceipt(text,store){
 const found=text.match(/\b(\d{1,2})[./]\s*(\d{1,2})[./]\s*(20\d{2})\b/);
 const date=found?[found[3],found[2].padStart(2,'0'),found[1].padStart(2,'0')].join('-'):'';
 const paidMatch=text.match(/^\s*(?:za plačilo|za placilo|skupaj(?: za plačilo)?)\s*[:€]?\s*(\d+[,.]\d{2})(?:\s*(?:€|eur))?\s*$/im);
 const paidTotal=paidMatch?Number(paidMatch[1].replace(',','.')):null;
 const rows=[];
 for(const raw of text.split(/\r?\n/)){
   const line=raw.trim(),key=normalize(line);
   if(/^(za placilo|skupaj|placilo|kartica|gotovina|potrdilo za kupca)\b/.test(key))break;
   if(/(?:na|za) (?:celoten )?(?:racun|nakup)|popust skupaj/.test(key))continue;
   if(/\b(popust|kupon|vzemi \d+ ali vec)\b/.test(key)){
     if(rows.length){
       const previous=rows.at(-1);previous.use=false;
       const discount=line.match(/[-−]\s*(\d+[,.]\d{2})/);
       if(discount)previous.savedCents=(previous.savedCents||0)+Math.round(Number(discount[1].replace(',','.'))*100);
       previous.linePaid=discount&&previous.linePaid!=null?Math.max(0,Math.round((previous.linePaid-Number(discount[1].replace(',','.')))*100)/100):null;
     }
     continue;
   }
   const weighed=line.match(/^\d+[,.]\d+\s*kg\s*[x×]\s*(\d+[,.]\d{2})/i);
   if(weighed&&rows.length){Object.assign(rows.at(-1),{unit:'1 kg',receiptByWeight:true,purchased:Number(line.trim().split(/\s*kg/i)[0].replace(',','.')),price:weighed[1],use:false});continue}
   if(store==='Spar'){
     const row=parseSparReceiptLine(line);
     if(row)rows.push(row);
     continue;
   }
   const match=line.match(/^(.+?)\s+(?:(\d+)\s*[x×]\s*)?(?:(\d+[,.]\d{2})\s+)?(\d+[,.]\d{2})(?:\s+[A-F])?$/i);
   if(!match||(!match[2]&&!/\s[A-F]$/i.test(line))||!/[a-z]/.test(normalize(match[1])))continue;
   rows.push({name:match[1],purchased:Number(match[2]||1),linePaid:Number(match[4].replace(',','.')),price:match[3]||(Number(match[4].replace(',','.'))/Number(match[2]||1)).toFixed(2),use:true});
 }
 return {date,rows,paidTotal};
}
function reconcileSparReceipts(first,second){
 if(first.date&&second.date&&first.date!==second.date)return first;
 const key=row=>normalize(row.receiptLabel);
 const rows=first.rows.map(row=>{
   const label=key(row);
   if(first.rows.filter(candidate=>key(candidate)===label).length!==1)return row;
   const matches=second.rows.filter(candidate=>key(candidate)===label);
   if(matches.length!==1||!matches[0].receiptVerified)return row;
   const other=matches[0];
   if(!row.receiptVerified)return {...other,use:false,receiptDetail:other.receiptDetail+' · Ponovno prebrano. Preveri na računu.'};
   if(row.receiptValues.some((value,index)=>value!==other.receiptValues[index])){
     return {...row,use:false,receiptDetail:row.receiptDetail+' · Odčitka se razlikujeta. Preveri na računu.'};
   }
   return row;
 });
 return {date:first.date||second.date,rows,paidTotal:first.paidTotal??second.paidTotal};
}
async function prepareReceiptImage(file,enhance=true){
 const image=await createImageBitmap(file);
 try{
   const scale=Math.min(2,2200/image.width,4800/image.height);
   const canvas=document.createElement('canvas');
   canvas.width=Math.max(1,Math.round(image.width*scale));
   canvas.height=Math.max(1,Math.round(image.height*scale));
   const context=canvas.getContext('2d',{alpha:false});
   context.fillStyle='white';
   context.fillRect(0,0,canvas.width,canvas.height);
   if(enhance)context.filter='grayscale(1) contrast(1.35)';
   context.drawImage(image,0,0,canvas.width,canvas.height);
   return canvas;
 }finally{image.close()}
}
async function recognizeReceipt(file,store){
 const base=new URL('./vendor/ocr/',location.href);
 const {default:{createWorker}}=await import(new URL('tesseract.esm.min.js',base).href);
 const worker=await createWorker('slv',1,{
   workerPath:new URL('worker.min.js',base).href,
   workerBlobURL:false,
   corePath:new URL('tesseract-core-lstm.wasm.js',base).href,
   langPath:base.href
 });
 try{
   const first=parseReceipt((await worker.recognize(file)).data.text,store);
   if(store!=='Spar'||(first.rows.length&&first.rows.every(row=>row.receiptVerified)))return first;
   try{
     const image=await prepareReceiptImage(file);
     await worker.setParameters({tessedit_pageseg_mode:'6'});
     const second=parseReceipt((await worker.recognize(image)).data.text,store);
     return first.rows.length?reconcileSparReceipts(first,second):second;
   }catch{return first}
 }
 finally{await worker.terminate()}
}
async function recognizeReceiptWithAI(file,store){
 const {connect}=await import('./shared-lists.js?v=0.39');
 const client=await connect();
 const {data:{session},error}=await client.auth.getSession();
 if(error||!session)throw new Error('Za branje z AI se prijavi v razdelku Moj račun.');
 const image=await prepareReceiptImage(file,false);
 const jpeg=await new Promise(resolve=>image.toBlob(resolve,'image/jpeg',0.86));
 if(!jpeg||jpeg.size>3*1024*1024)throw new Error('Slika je prevelika za AI.');
 const endpoint=localStorage.getItem('cn_sb_url').replace(/\/$/,'')+'/functions/v1/read-receipt';
 const response=await fetch(endpoint,{
   method:'POST',
   headers:{
     Authorization:'Bearer '+session.access_token,
     apikey:localStorage.getItem('cn_sb_key'),
     'Content-Type':'image/jpeg',
     'x-receipt-store':store==='Tuš'?'Tus':store
   },
   body:jpeg,
   signal:AbortSignal.timeout(55000)
 });
 const result=await response.json().catch(()=>null);
 if(!response.ok){
   const detail=typeof result?.error==='string'?result.error:'Supabase je vrnil HTTP '+response.status+'.';
   throw new Error(detail);
 }
 if(!Array.isArray(result?.rows)||!result.rows.length)throw new Error('AI ni našel postavk.');
 return result;
}
function initReceiptImport(){
 const mode=$('receiptMode'),saveStatus=$('receiptSaveStatus');
 const store=$('receiptStore'),image=$('receiptImage'),review=$('receiptReview'),status=$('receiptStatus'),date=$('receiptDate'),rows=$('receiptRows');
 for(const name of STORES)store.add(new Option(name,name));
 let receiptId='',owner='';
 function addRow(data={}){
   const row=document.createElement('div');
   row.className='line';
   row.innerHTML='<label><input type="checkbox" style="width:auto"> Shrani</label> <label>Izdelek <input maxlength="100"></label> <label>Pakiranje <input maxlength="40" placeholder="Npr. 150 g"></label> <label><span>Cena (€)</span> <input inputmode="decimal"></label>';
   const [use,name,unit,price]=row.querySelectorAll('input');
   use.checked=data.use!==false;
   name.value=data.name||'';
   const readUnit=(data.unit||'').trim();
   unit.value=/^(?:kos|kom|pcs?)[.]?$/i.test(readUnit)?'1 kos':
     /^(?:pakiranje|paket|pak)[.]?$/i.test(readUnit)?'':readUnit;
   price.value=data.price||'';
   if(data.receiptByWeight)row.querySelector('span').textContent='Cena na kilogram (€/kg)';
   if(data.receiptDetail){
     const detail=document.createElement('small');
     detail.textContent=data.receiptDetail;
     row.append(detail);
   }
   spending.reviewRow(row,data);
   rows.append(row);
 }
 $('receiptAdd').onclick=()=>addRow();
 image.onchange=async ()=>{
   const file=image.files[0];
   if(!file)return;
   image.value='';
   if(!store.value){status.textContent='Najprej izberi trgovino.';store.focus();return}
   review.hidden=true;
   rows.replaceChildren();
   saveStatus.textContent='';
   date.value='';
   receiptId='';owner=spending.scope();$('spTarget').value='';$('spTarget').disabled=false;$('spRef').value='';$('spRefBox').hidden=true;$('spPaid').value='';$('spInclude').checked=true;
   mode.disabled=store.disabled=image.disabled=true;
   status.textContent=mode.value==='ai'?'Berem račun z AI …':'Berem račun v brskalniku …';
   try{
     const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
     receiptId=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
     let result, locally=mode.value==='local', fallback='';
     if(!locally){
       try{result=await recognizeReceiptWithAI(file,store.value)}
       catch(error){
         locally=true;
         fallback=(error.name==='TimeoutError'?'Branje z AI je trajalo predolgo.':error.message||'Branje z AI ni uspelo.')+' ';
         status.textContent=fallback+'Berem v brskalniku …';
       }
     }
     if(locally)result=await recognizeReceipt(file,store.value);
     if(owner!==spending.scope())return;
     $('spPaid').value=result.paidTotal??'';
     date.value=result.date;
     result.rows.forEach(addRow);
     status.textContent=fallback+(result.rows.length?(locally?'Lokalni odčitek. ':'Odčitek AI. ')+'Preveri postavke.':'Postavk nisem našel. Vneseš jih lahko ročno.');
   }catch{
     status.textContent='Branje slike ni uspelo. Poskusi z drugo sliko ali vnesi postavke ročno.';
   }finally{
     if(!rows.children.length)addRow();
     review.hidden=false;
     mode.disabled=store.disabled=image.disabled=false;
   }
 };
 $('receiptForm').onsubmit=async event=>{
   event.preventDefault();
   if(review.hidden)return;
   saveStatus.textContent='';
   for(const row of rows.children){
     row.querySelector('.receipt-row-error')?.remove();
     for(const input of row.querySelectorAll('[aria-invalid]'))input.removeAttribute('aria-invalid');
   }
   if(!STORES.includes(store.value)||!date.value||!date.validity.valid){
     const missingStore=!STORES.includes(store.value);
     saveStatus.textContent=missingStore?'Izberi trgovino.':'Vnesi veljaven datum nakupa.';
     (missingStore?store:date).focus();
     return;
   }
   const accepted=[];
   let invalidCount=0,firstError;
   for(const row of rows.children){
     const [use,nameInput,unitInput,priceInput]=row.querySelectorAll('input');
     if(!use.checked)continue;
     const name=nameInput.value.trim(),unit=unitInput.value.trim(),price=numericPrice({price:priceInput.value});
     const size=unit?amount(unit):null;
     let input,message;
     if(!receiptName(name)){input=nameInput;message='Vnesi naziv izdelka.'}
     else if(price===null){input=priceInput;message='Vnesi ceno, večjo od 0 €.'}
     else if(unit&&(!size||!(size.v>0)||!(size.count>0))){
       input=unitInput;
       message='Vnesi pakiranje, npr. 150 g, 0,5 l ali 10 kos. Če ni znano, pusti prazno.';
     }
     if(input){
       input.setAttribute('aria-invalid','true');
       const error=document.createElement('p');
       error.className='warn receipt-row-error';
       error.textContent=message;
       row.append(error);
       firstError??=input;
       invalidCount++;
       continue;
     }
     accepted.push({row,entry:{store:store.value,name,unit:unit||(amount(name)?name:''),price,date:date.value}});
   }
   let analysed=false,analysisMessage='';
   if($('spInclude').checked){
     if(invalidCount){saveStatus.textContent='Pred shranjevanjem popravi označene postavke.';firstError.focus();return;}
     if(!receiptId||owner!==spending.scope()){saveStatus.textContent='Znova izberi sliko v trenutnem profilu.';return;}
     const button=$('receiptForm').querySelector('button[type=submit]');
     button.disabled=true;
     try{
       analysisMessage=await spending.save(receiptId,store.value,date.value,rows,$('spPaid').value);
       if(owner!==spending.scope())return;
       analysed=true;
     }
     catch(error){saveStatus.textContent=error.message;return;}
     finally{button.disabled=false;}
   }
   if(!accepted.length&&!invalidCount&&!analysed){
     saveStatus.textContent='Označi vsaj eno postavko.';
     return;
   }
   let receiptMessage='';
   if(accepted.length){
     const entries=accepted.map(item=>item.entry);
     try{savePrices(entries,false)}
     catch{saveStatus.textContent='Shranjevanje v brskalnik ni uspelo. Postavke so še na voljo za urejanje.';return}
     const save=$('receiptForm').querySelector('button[type=submit]');
     save.disabled=true;
     try{
       const {syncPrices}=await import('./price-notebook.js?v=0.39');
       if(await syncPrices(entries)){
         const pairs=accepted.filter(({row})=>row.querySelector('.sp-use')?.checked)
           .map(({row,entry})=>({label:entry.name,family:row.querySelector('.sp-family').value.trim()}))
           .filter(pair=>pair.family&&normalize(pair.family)!==normalize(pair.label));
         if(analysed&&pairs.length)void insights.shareNames(entries[0].store,pairs);
         receiptMessage='Shranjeno v skupni cenik trgovca: '+entries.length+'.';
         manualRequest=null;void loadManualPrices();
       }else receiptMessage='Shranjeno na napravi. Po prijavi se bodo cene prenesle samodejno.';
     }catch{receiptMessage='Shranjeno na napravi. Prenos v cenik ni uspel. Aplikacija bo prenos ponovila samodejno.'}
     finally{save.disabled=false}
   }
   if(invalidCount){
     for(const {row} of accepted)row.remove();
     const message=(receiptMessage?receiptMessage+' ':'')+'Za pregled: '+invalidCount+'. Popravi označena polja.';
     status.textContent=saveStatus.textContent=message;
     firstError.focus();
   }else{
     rows.replaceChildren();
     date.value='';
     review.hidden=true;
     status.textContent=[receiptMessage,analysisMessage].filter(Boolean).join(' ');
     status.focus();
   }
   if(accepted.length||analysed)render();
 };
}
function localNotebookPrices(){
 const entries=[...receiptHistory,...readProfile(priceLogKey,[])];
 const history=new Map(entries.map(row=>[
   JSON.stringify([row.store,normalize(row.name),amount(row.unit),row.date,row.price,Boolean(row.manual),row.notebookOwner||'']),row
 ]));
 return [...history.values()].sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
}
let notebookAccount=null;
window.addEventListener('wallet-account',event=>{
 notebookAccount=event.detail;
 if(!$('pricesView').hidden)render();else renderSuggestions();
});
function savePrices(imported,publish=true){
 if(notebookAccount)imported=imported.map(row=>({...row,notebookOwner:notebookAccount}));
 const latest=new Map();
 for(const row of [...readProfile(receiptKey,[]),...imported]){
   const key=JSON.stringify([row.store,receiptName(row.name),amount(row.unit)]);
   if(!latest.has(key)||latest.get(key).date<=row.date)latest.set(key,row);
 }
 const next=[...latest.values()].sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
 const previous=localNotebookPrices();
 writeProfile(priceLogKey,[...previous,...imported]);
 writeProfile(receiptKey,next);
 receiptHistory=next;
 if(publish)window.dispatchEvent(new CustomEvent('cn-notebook-save',{detail:imported}));
 renderSuggestions();
}
function suggestionHistoryKey(){
 const account=notebookAccount ? ':account:'+notebookAccount : '';
 const list=sharedEditor ? ':shared:'+sharedEditor.id : '';
 return preferencesKey+account+list;
}
function rememberProduct(name){
 const storage=suggestionHistoryKey();
 const history=readProfile(storage,[]);
 const key=productSearchKey(name);
 const previous=history.find(product=>productSearchKey(product.name)===key);
 const recent={name,count:(previous?.count||0)+1};
 writeProfile(storage,[recent,...history.filter(product=>productSearchKey(product.name)!==key)].slice(0,200));
}
function closeSpelling(token,word){
 if(!/^[a-z]{5,}$/.test(token)||!/^[a-z]+$/.test(word)||Math.abs(token.length-word.length)>1)return false;
 let i=0;
 while(i<token.length&&token[i]===word[i])i++;
 if(token.length!==word.length){
   const [longer,shorter]=token.length>word.length?[token,word]:[word,token];
   return longer.slice(i+1)===shorter.slice(i);
 }
 return token.slice(i+1)===word.slice(i+1)||
   (token[i]===word[i+1]&&token[i+1]===word[i]&&token.slice(i+2)===word.slice(i+2));
}
function suggestionScore(query,name){
 if(!query)return 1;
 const label=normalize(name);
 if(label.startsWith(query))return 5;
 const tokens=query.split(' ');
 const names=[label,...listkAliases.spellings(productSearchKey(name)).map(normalize)];
 if(names.some(text=>tokens.every(token=>text.includes(token))))return 4;
 if(listkAliases.receiptSpellings(query).some(alias=>label.startsWith(normalize(alias)+' ')))return 3;
 if(listkAliases.receiptMatches(query,label))return 3;
 if(['pralni prasek','detergent','tekoci detergent'].includes(query)&&
   /^(pralni prasek|tekoci detergent za perilo)/.test(label))return 2;
 if(query.endsWith(' strucka')&&label.endsWith(' strucka'))return 2;
 const words=names.flatMap(text=>text.split(' '));
 if(tokens.every(token=>words.some(word=>word.startsWith(token)||closeSpelling(token,word))))return 2;
 return 0;
}
const commonProducts=['Mleko','Trajno mleko 3,5 % 1 l','Sveže mleko','Kruh','Kajzerica','Jajca 10 kos','Maslo 250 g','Kečap','Paradižnik','Sladkor','Sladkor v prahu','Krušne drobtine','Ovseni kosmiči','Toaletni papir','Papirnate brisače','Prozorni lepilni trak','Pšenični zdrob','Grški jogurt 500 g','Poli narezek 150 g','Sir','Čips','Baterije AA','Planinski čaj','Hrenovke','Jabolka','Banane','Krompir','Pivo','Belo vino','Riž','Testenine','Moka','Kava','Mineralna voda','Sadna kaša','Plenice','Pšenična štručka','Sirova štručka','Pralni prašek','Tekoči detergent za perilo','Nutella'];
function renderSuggestions(){
 if($('listView').hidden)return;
 const target=$('suggestions'),query=normalize($('newItem').value);
 target.replaceChildren();
 const matches=new Map();
 const habits=insights.suggest(query);
 const history=readProfile(suggestionHistoryKey(),[]);
 const bought=items.filter(item=>item.bought);
 const active=new Set(pendingItems().map(item=>productSearchKey(item.name)));
 const receipts=sharedEditor?[]:receiptHistory.filter(row=>(row.notebookOwner||null)===notebookAccount);
 const defaults=query?commonProducts.map(name=>({name})):[];
 for(const product of [...history,...habits,...bought,...receipts,...defaults]){
   const key=productSearchKey(product.name);
   if(!key||matches.has(key)||(!query&&active.has(key)))continue;
   const score=suggestionScore(query,product.name);
   if(score)matches.set(key,{...product,score});
 }
 const ranked=[...matches.entries()].sort(([,x],[,y])=>y.score-x.score||(y.count||0)-(x.count||0));
 $('suggestionPanel').hidden=!ranked.length;
 $('suggestionLabel').textContent=query?'Predlogi':'Pogosto dodano';
 for(const [,product] of ranked.slice(0,6)){
   const button=document.createElement('button');
   button.type='button';
   button.className='soft';
   button.textContent='+ '+product.name;
   button.onclick=()=>{$('newItem').value=product.name;add();$('newItem').focus()};
   target.append(button);
 }
}
function renderProfiles(){
 $('legacyProfiles').hidden=profiles.length<2;
 const select=$('profileSelect');
 select.replaceChildren(...profiles.map(p=>new Option(p.name,p.id)));
 select.value=activeProfile;
}
function profileReady(){
 if(!busy&&!$('receiptImage').disabled)return true;
 $('profileStatus').textContent='Počakaj, da se iskanje ali uvoz konča.';
 renderProfiles();
 return false;
}
function switchProfile(id){
 if(!profileReady())return;
 localStorage.setItem(activeProfileKey,JSON.stringify(id));
 sharedEditor=null;editorRevision++;
 activeProfile=id;
 window.dispatchEvent(new Event("wallet-view"));
 listState=loadListState();
 items=activeList().items;
 choices=readProfile(choicesKey,{});
 favourites=new Set(readProfile(favouritesKey,[]));
 receiptHistory=readProfile(receiptKey,[]);
 includeUnverified=readProfile(infoKey,false);
 offers={};alternatives={};upcoming={};sources={};sourcesByItem={};failures={};
 for(const store of STORES)delete couponSelections[store];
 openStore=null;
 $('infoMode').checked=includeUnverified;
 $('newItem').value='';
 renderSuggestions();
 $('progress').textContent='';
 $('sources').textContent='Še ni iskanja.';
 $('receiptForm').reset();
 $('receiptReview').hidden=true;
 $('receiptSaveStatus').textContent='';
 $('receiptRows').replaceChildren();
 $('receiptStatus').textContent='Po branju preglej postavke in potrdi shranjevanje.';
 $('manualPriceForm').reset();
 $('manualStatus').textContent='';
 $('profileStatus').textContent='';
 renderProfiles();
 window.dispatchEvent(new Event("cn-profile-changed"));
 render();
}
function initProfiles(){
 renderProfiles();
 $('profileSelect').onchange=event=>switchProfile(event.target.value);
 $('newItem').addEventListener('input',renderSuggestions);
 renderSuggestions();
 for(const store of STORES)$('manualStore').add(new Option(store,store));
 $('manualPriceForm').onsubmit=async event=>{
   event.preventDefault();
   if($('manualPrices').hidden)return;
   const store=$('manualStore').value,name=$('manualName').value.trim(),unit=$('manualUnit').value.trim();
   const price=numericPrice({price:$('manualPrice').value});
   if(!STORES.includes(store)||!receiptName(name)||price===null){
     $('manualStatus').textContent='Preveri trgovino, izdelek, pakiranje in ceno.';
     return;
   }
   const row={store,name,unit:unit||(amount(name)?name:''),price,manual:true,date:couponDay.format(new Date())};
   const submit=event.currentTarget.querySelector('button');
   submit.disabled=true;
   try{
     const {syncPrices,submitProposal}=await import('./price-notebook.js?v=0.39');
     if(priceAdmin){
       savePrices([row],false);
       if(!await syncPrices([row]))throw Error('Za objavo se prijavi.');
       manualRequest=null;void loadManualPrices();
       $('manualStatus').textContent='Cena je shranjena v ceniku trgovca.';
     }else{
       await submitProposal(row);
       $('manualStatus').textContent='Predlog je shranjen. Odločitev najdeš pod Seznami → Predal za cene.';
     }
   }catch(error){$('manualStatus').textContent='Cena ni potrjena v ceniku. '+(error.message||'Preveri povezavo in poskusi znova.');return}
   finally{submit.disabled=false}
   $('manualName').value=$('manualUnit').value=$('manualPrice').value='';
   render();
 };
}
const accountProject='https://pccpqzkdmuedtshpbvph.supabase.co';
const accountPublicKey='sb_publishable_ssk5PmyzFVAr7c33BHxXmQ_VslE0idh';
if(!localStorage.getItem('cn_sb_url')&&!localStorage.getItem('cn_sb_key')){
 localStorage.setItem('cn_sb_url',accountProject);
 localStorage.setItem('cn_sb_key',accountPublicKey);
}
extras.setup();
insights.setup();
initProfiles();
showView();
initReceiptImport();
$('infoMode').checked=includeUnverified;$('infoMode').onchange=e=>{includeUnverified=e.target.checked;writeProfile(infoKey,includeUnverified);render()};$('productForm').onsubmit=event=>{event.preventDefault();add();$('newItem').focus()};$('refresh').onclick=()=>search();$('clear').onclick=()=>{if(confirm('Izbrišem vse postavke na tem seznamu?')){if(sharedEditor)return editShared('clear',{ids:items.map(item=>item.id)});for(const item of [...items])for(const store of STORES)delete choices[legacyChoiceKey(item,store)];items=[];offers={};alternatives={};upcoming={};sourcesByItem={};failures={};persist();render()}};
function isPublicSupabaseKey(key){
 if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return true;
 try{
   const parts=key.split('.');
   return parts.length===3&&JSON.parse(atob(parts[1].replace(/-/g,'+').replace(/_/g,'/'))).role==='anon';
 }catch{return false}
}
$('save').onclick=()=>{
 if(!priceAdmin)return;
 const url=$('sburl').value.trim().replace(/\/$/,'');
 const key=$('sbkey').value.trim();
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)||!isPublicSupabaseKey(key)){
   $('configState').textContent='Vnesi pravilen Supabase URL in publishable/anon ključ.';
   return;
 }
 localStorage.setItem('cn_sb_url',url);
 localStorage.setItem('cn_sb_key',key);
 couponRefresh=0;couponInfo={};archiveRequest=null;retailerArchive=new Map();
 $('configState').textContent='Povezava je shranjena v tem brskalniku.';
};
$('sburl').value=localStorage.getItem('cn_sb_url')||'';
const savedConnectionKey=localStorage.getItem('cn_sb_key');
if(savedConnectionKey&&!isPublicSupabaseKey(savedConnectionKey)){
 localStorage.removeItem('cn_sb_key');
 $('configState').textContent='Neveljaven ključ je bil odstranjen iz brskalnika. Če je bil skrivni ključ, ga zamenjaj v Supabase.';
}else if(savedConnectionKey){
 $('sbkey').value=savedConnectionKey;
 $('configState').textContent='Shranjena povezava je bila naložena.';
}
if($('overviewView').hidden&&$('listView').hidden&&$('pricesView').hidden)render();
