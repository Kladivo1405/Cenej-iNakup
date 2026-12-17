import "./product-aliases.js";
import {getDocumentProxy,getResolvedPDFJS} from "npm:unpdf@1.4.0";

// CenejsiNakup Edge Function - quality-first adapter version
// Only public retailer pages/endpoints; robots.txt is checked before every fetch.

const SOURCES: Record<string, {base:string; endpoint:string}> = {
  tus: {base:"https://www.tus.si",endpoint:"/wp-json/wc/store/products"},
  eurospin: {base:"https://www.eurospin.si",endpoint:"/akcije/"},
  lidl: {base:"https://www.lidl.si",endpoint:"/p/export/SI/sl/product_sitemap.xml.gz"},
  hofer: {base:"https://www.hofer.si",endpoint:"/sitemap_products.xml"},
};
const UA="CenejsiNakup/0.9 (+https://github.com/Kladivo1405/Cenej-iNakup)";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const jsonHeaders={...cors,"Content-Type":"application/json; charset=utf-8"};
const norm=(s:string)=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const decodeHtml=(s:string)=>String(s??"").replace(/&nbsp;|&#160;/g," ").replace(/&euro;/g,"€").replace(/&#39;|&apos;/g,"'").replace(/&quot;|&#34;/g,'"').replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&");
const plainText=(s:string)=>decodeHtml(s.replace(/<[^>]+>/g," ")).replace(/\s+/g," ").trim();
// RFC 9309: match relevant user-agent group, longest Allow/Disallow rule,
// wildcard * and terminal $. No bypass of explicit restrictions.
type RobotRule={pattern:string;allow:boolean};
const ROBOT_TOKEN="CenejsiNakup";
function robotsDecision(txt:string, path:string, token=ROBOT_TOKEN):{allowed:boolean;reason:string}{
  const groups:{agents:string[];rules:RobotRule[]}[]=[];
  let agents:string[]=[],rules:RobotRule[]=[],hasRules=false;
  const flush=()=>{if(agents.length)groups.push({agents:[...agents],rules:[...rules]});agents=[];rules=[];hasRules=false;};
  for(const raw of txt.split(/\r?\n/)){
    const line=raw.split("#",1)[0].trim();if(!line)continue;
    const i=line.indexOf(":");if(i<0)continue;
    const key=line.slice(0,i).trim().toLowerCase(), val=line.slice(i+1).trim();
    if(key==="user-agent"){
      if(hasRules)flush();
      agents.push(val.toLowerCase());
    }else if((key==="allow"||key==="disallow")&&agents.length){
      hasRules=true;
      if(val)rules.push({pattern:val,allow:key==="allow"});
    }
  }
  flush();
  const ua=token.toLowerCase();
  const specific=groups.filter(g=>g.agents.some(a=>a!=="*"&&(ua===a||ua.includes(a))));
  const applicable=specific.length?specific:groups.filter(g=>g.agents.includes("*"));
  const candidates:{rule:RobotRule;length:number}[]=[];
  for(const g of applicable)for(const rule of g.rules){
    // Match against URL path + query, preserving anchored prefix semantics.
    const anchor=rule.pattern.endsWith("$");
    const rawPattern=anchor?rule.pattern.slice(0,-1):rule.pattern;
    const escaped=rawPattern.split("*").map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join(".*");
    try{if(new RegExp("^"+escaped+(anchor?"$":"")).test(path))candidates.push({rule,length:rawPattern.replace(/\*/g,"").length});}catch{return {allowed:false,reason:"neveljavno robots pravilo"};}
  }
  candidates.sort((a,b)=>b.length-a.length||Number(b.rule.allow)-Number(a.rule.allow));
  if(!candidates.length)return {allowed:true,reason:"ni ujemajočega se pravila"};
  const winner=candidates[0].rule;
  return {allowed:winner.allow,reason:`${winner.allow?"Allow":"Disallow"}: ${winner.pattern}`};
}
const robotsCache=new Map<string,{text:string;until:number}>();
async function fetchPublic(url:string,extraHeaders:Record<string,string>={},redirect:"error"|"manual"="error"):Promise<Response>{
  const u=new URL(url);
  if(u.protocol!=="https:")throw new Error("dovoljen je samo HTTPS");
  let cached=robotsCache.get(u.origin);
  if(!cached||cached.until<Date.now()){
    let rr:Response;
    try{rr=await fetch(u.origin+"/robots.txt",{headers:{"User-Agent":UA},signal:AbortSignal.timeout(12000),redirect:"error"});}
    catch(e){throw new Error(`robots.txt nedosegljiv: ${String(e).slice(0,90)}`);}
    const absentHoferRules=rr.status===404&&["https://letaki.hofer.si","https://view.publitas.com"].includes(u.origin);
    if(!rr.ok&&!absentHoferRules)throw new Error(`robots.txt HTTP ${rr.status}; vir preskočen`);
    cached={text:absentHoferRules?"":await rr.text(),until:Date.now()+15*60*1000};robotsCache.set(u.origin,cached);
  }
  const decision=robotsDecision(cached.text,u.pathname+(u.search||""));
  if(!decision.allowed)throw new Error(`robots.txt blokira ${u.pathname}: ${decision.reason}`);
  return await fetch(url,{headers:{"User-Agent":UA,"Accept":"application/json,text/html,application/xml,text/xml,*/*",...extraHeaders},signal:AbortSignal.timeout(18000),redirect});
}
function brandName(v:any):string|null { if(!v)return null;if(typeof v==="string")return v;if(Array.isArray(v))return brandName(v[0]);return typeof v.name==="string"?v.name:null; }
function parseQuantity(text:string):{amount:number;unit:"l"|"kg"|"kos"|"list"|"rol";label:string;count:number;each:number}|null {
  const t=String(text??"").replace(/,/g,".").toLowerCase();
  const paper=t.match(/\b(?:(\d+)\s*[x×]\s*)?(\d+)\s*(list(?:ov|i|a)?|rol(?:ic[ae]?|e|a)?|zvitk(?:ov|i|a))\b/);
  if(paper){
    const count=Number(paper[1]??1),each=Number(paper[2]);
    if(count<=0||each<=0)return null;
    const unit=paper[3].startsWith("list")?"list":"rol";
    return {amount:count*each,unit,label:(count>1?count+" × ":"")+each+(unit==="list"?" listov":" rol"),count,each};
  }
  const pieces=t.match(/\b(\d+)\s*(?:kos(?:ov|i|a)?\b|kom\b|pieces\b|\/\s*1\b)/);
  if(pieces)return {amount:Number(pieces[1]),unit:"kos",label:pieces[1]+" kos",count:1,each:Number(pieces[1])};
  const multi=t.match(/\b(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(ml|cl|dl|l|g|kg)\b/i);
  const reverse=t.match(/\b(\d+(?:\.\d+)?)\s*(ml|cl|dl|l|g|kg)\s*[x×]\s*(\d+)\b/i);
  let amount:number,unit:string;
  const count=Number(multi?.[1]??reverse?.[3]??1);
  if(multi){amount=Number(multi[2]);unit=multi[3];}
  else if(reverse){amount=Number(reverse[1]);unit=reverse[2];}
  else {const m=t.match(/\b(\d+(?:\.\d+)?)\s*(ml|cl|dl|l|g|kg)\b/i);if(!m)return null;amount=Number(m[1]);unit=m[2];}
  if(!Number.isFinite(amount*count)||amount<=0||count<=0)return null;
  const scale:Record<string,number>={ml:1000,cl:100,dl:10,g:1000};
  const each=amount/(scale[unit]??1);
  const label=`${count>1?`${count} × `:""}${amount} ${unit}`;
  return {amount:each*count,unit:unit.endsWith("g")?"kg":"l",label,count,each};
}
function productType(text:string):string|null {
 const n=matchingText(text);
 if(diaperProduct(n))return "diapers";
 if(/\b(cokoladno|kakav|cocoa|chocolate|napitek|drink)\b/.test(n)&&/\bmlek/.test(n))return "chocolate-milk";
 if(/\b(mleko|milk|milch)\b/.test(n))return "milk";
 if(/\bmaslen\w* namaz\b|\bnamaz\b.*\bmasl\w*\b/.test(n))return "butter-spread";
 if(/\b(maslo|butter)\b/.test(n)){
   if(/\b(arasid\w*|mandljev\w*|kakavov\w*|lesnikov\w*|sezamov\w*)\b/.test(n))return "nut-butter";
   return "butter";
 }
 if(/\bpoli\b/.test(n)&&/\b(narez\w*|salam\w*|rezinah|pecenica)\b/.test(n))return "poli";
 if(/\b(pivo|beer|bier)\b/.test(n))return "beer";
 const laundry=/\b(?:praln\w*\b.*\b(?:prask\w*|prasek|prah|gel|tekoc\w*|kapsul\w*|detergent\w*)|(?:detergent\w*|prask\w*|prasek|prah|gel|kapsul\w*)\b.*\b(?:za (?:strojno |rocno )?pranje|za (?:\w+ )?perilo|pranj\w*|tkanin\w*))\b/.test(n)||
   /\btekoc\w* detergent\w*\b/.test(n);
 if(laundry&&!/\b(mehcal\w*|posod\w*|pomivan\w*|cistil\w* za pralni stroj|lovil\w* barv|odstranjeval\w* madezev|wc|ciscenj\w* kopalnic)\b/.test(n))return "laundry";
 if(/\b(jajca|jajce|eggs)\b/.test(n))return "eggs";
 return null;
}
function poliForm(text:string){
 const n=norm(text);
 if(/\b(narez\w*|rezine|rezinah|narezana)\b/.test(n))return "sliced";
 if(/\b(salam\w*|kosu)\b/.test(n))return "whole";
 return null;
}
function detergentForm(text:string,packaging=""){
 const n=norm(text);
 if(/\b(kapsul\w*|pods|discs)\b/.test(n))return "capsules";
 if(/\b(gel|tekoc\w*|liquid)\b/.test(n))return "liquid";
 if(/\b(prask\w*|prasek|prah\w*|powder)\b/.test(n))return "powder";
 if(productType(text)!=="laundry")return null;
 const unit=(parseQuantity(text)??parseQuantity(packaging))?.unit;
 return unit==="l"?"liquid":unit==="kg"?"powder":null;
}
const laundryWords=/^(praln\w*|pranje|strojno|rocno|peril\w*|pranj|prask\w*|prasek|prah\w*|powder|gel|liquid|tekoc\w*|kapsul\w*|pods|discs|detergent\w*)$/;
function laundryTerms(query:string){
 return searchWords(query).filter(word=>!laundryWords.test(word));
}
function attributes(text:string){const n=norm(text);return {
 lactoseFree:/brez laktoze|lactose free|laktosefrei/.test(n),
 chocolate:/\b(cokoladno|kakav|cocoa|chocolate)\b/.test(n),
 };}
function milkType(text:string, fallback:"uht"|null=null):"fresh"|"uht"|null {
 const n=norm(text);
 const fresh=/\b(sveze|svezega|fresh|frisch|pasteriziran\w*)\b|podaljsano svezino/.test(n);
 const uht=/\b(trajno|uht|haltbar|steriliziran\w*)\b/.test(n);
 if(fresh&&uht)return null;
 return fresh?"fresh":uht?"uht":fallback;
}
function sameQuantity(requested:NonNullable<ReturnType<typeof parseQuantity>>,actual:ReturnType<typeof parseQuantity>){
 return !!actual&&requested.unit===actual.unit&&requested.count===actual.count&&Math.abs(requested.each-actual.each)<0.000001;
}
function packageQuantity(name:string,weight="",description=""){
 const piecesOnly=/\b(plenice|jajca|jajce)\b/.test(norm(name));
 if(piecesOnly){
   for(const field of [name,weight]){
     const quantity=parseQuantity(field);
     if(quantity?.unit==="kos")return quantity;
   }
   return null;
 }
 return parseQuantity(name)??parseQuantity(weight)??(productType(name)==="milk"?null:parseQuantity(description));
}
const measuredPackage=/\b(?:(?:\d+\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:kg|g|ml|cl|dl|l|kos(?:ov|i|a)?|kom|list(?:ov|i|a)?|rol(?:ic[ae]?|e|a)?|zvitk(?:ov|i|a)))\b/gi;
const aliases=(globalThis as typeof globalThis & {listkAliases:{
 receiptMatches:(query:string,name:string)=>boolean; receiptSpellings:(text:string)=>string[];
 canonical:(text:string)=>string; spellings:(text:string)=>string[]; has:(word:string)=>boolean;
}}).listkAliases;
const productSpellings=aliases.spellings;
function matchingText(text:string):string{return aliases.canonical(norm(text));}
function searchWords(q:string){
 return matchingText(q.replace(measuredPackage," "))
   .split(" ").filter(word=>word.length>=3&&/^[a-z]/.test(word)&&!["pak","kos","kom"].includes(word));
}
function diaperProduct(text:string){
 const n=norm(text);
 return /\b(?:plenice|plenicke|diapers|nappies)\b/.test(n)&&
   !/\b(?:robcki|podloge|torba|kos za plenice|vrecke za plenice)\b/.test(n);
}
function diaperUse(text:string){
 const n=norm(text);
 if(/\b(?:odrasl\w*|inkontinen\w*)\b/.test(n))return "adult";
 if(/\b(?:kopaln\w*|plavaln\w*|swim\w*|za plavanje|little swimmers)\b/.test(n))return "swim";
 if(/\b(?:pralne|vecnamenske|za veckratno uporabo)\b/.test(n))return "reusable";
 return "baby";
}
function diaperSize(text:string){
 const work=norm(text.replace(/\+/g," plus "));
 const size=work.match(/\b(?:velikost(?:i)?|vel|size|stevilka|st|maxi|junior|midi|s)\s*(\d{1,2})(?:\s+(plus))?\b|\bs(\d{1,2})(?:\s+(plus))?\b/);
 return size?(size[1]??size[3])+((size[2]||size[4])?"+":""):null;
}
function eggSize(text:string){return text.match(/\b(?:XL|[SML])\b/i)?.[0].toUpperCase()??null;}
function rearing(text:string){return norm(text).match(/\b(hlevska|prosta|talna|ekoloska|baterijska)\b/)?.[0]??null;}
function greekYogurt(text:string){
 const words=norm(text);
 return /\bjogurt(?:a)?\b/.test(words)&&/\b(?:grski|grskem|grski nacin|greek)\b/.test(words);
}
function greekYogurtTerms(q:string){
 return searchWords(q).filter(word=>!["grski","grskem","nacin","greek","jogurt","jogurta"].includes(word));
}
function hazelnutSpreadQuery(query:string){
 return searchWords(query).join(" ")==="lesnikov namaz";
}
function nutellaQuery(query:string){
 return /^(?:ferrero )?nutella(?: ferrero)?$/.test(searchWords(query).join(" "));
}
function hazelnutSpread(name:string,brand=""){
 const title=norm(name);
 const product=norm(name+" "+brand);
 if(/\b(?:sladoled\w*|keks\w*|piskot\w*|biskvit\w*|rogljic\w*|vaflj\w*|bonbon\w*|dariln\w*)\b/.test(title))return false;
 return /\b(?:nutoka|choco nussa)\b/.test(title)||/^(?:ferrero )?nutella(?: ferrero)?$/.test(searchWords(name).join(" "))||
   /\bnamaz\w*\b/.test(title)&&/\b(?:lesnik\w*|nutoka|choco nussa|nocciolata|nutella)\b/.test(product);
}
const rollWord=/\bstruck(?:a|e|o|i|ami|ah)?\b/;
function breadRoll(name:string){
 const title=norm(name);
 return rollWord.test(title)&&! /\bsendvic\w*\b/.test(title);
}
function rollQuery(input:string){
 if(norm(input)==="psenicna")return "pšenična štručka";
 return input.replace(/(?<!\p{L})[sš]tru[cč]k(?:ami|ah|[aeoi])?(?!\p{L})/giu,"štručka");
}
function queryMatches(q:string,name:string,description="",weight="",brand=""):boolean {
 const title=norm(name);const combined=name+' '+description;
 const requestedWords=norm(q);
 const family=matchingText(q);
 if(family.includes("papirnatebrisace")&&/\b(?:tekstil\w*|bombaz\w*|lanene|mikrovlak\w*)\b/.test(title))return false;
 const chemistry=requestedWords.match(/\b(?:hr6|lr6)\b/)?.[0];
 if(chemistry&&!norm(combined).split(" ").includes(chemistry))return false;

 if(rollWord.test(requestedWords)){
  const target=parseQuantity(q);
  return breadRoll(name)&&(!target||sameQuantity(target,packageQuantity(name,weight,description)))&&
    searchWords(q).filter(word=>!rollWord.test(word)).every(word=>norm(name+" "+brand).split(" ").includes(word));
 }
 const greek=greekYogurt(q);
 if(greek&&!greekYogurt(name))return false;
 if(/\bbaterij\w*\s+aa\b/.test(requestedWords)){
   const battery=norm(combined+" "+weight);
   if(!/\b(?:aa|lr6|hr6|r6)\b/.test(battery)||/\b(?:gumbn\w*|cr\d{4})\b/.test(title))return false;
 }
 if(/^parmezan(?:\s+\d.*)?$/.test(requestedWords)&&/\b(?:namaz|salama|omaka|juha|prigrizek)\b/.test(title))return false;
 // Avoid incidental matches (e.g. body milk for milk), without blocking the requested product itself.
 const nonFood=/\b(?:mleko za telo|losjon|lotion|milo|lonec|robcki|kopel|sampon|balzam|krema|kozmet\w*)\b/;
 if(nonFood.test(title)&&!nonFood.test(requestedWords)&&!(/\bzobna pasta\b/.test(requestedWords)&&/\bzobna pasta\b/.test(title)))return false;
 if(/^(?:sampon|sampon za lase)$/.test(requestedWords)&&/\b(?:avto\w*|pse|macke|psov|zivali|preproge)\b/.test(title))return false;
 const qt=productType(q),nt=productType(name);if(qt&&nt!==qt)return false;
 if(qt==="poli"&&poliForm(q)&&poliForm(name)!==poliForm(q))return false;
 if(qt==="laundry"&&detergentForm(q)&&detergentForm(name,weight||description)!==detergentForm(q))return false;
 if(qt==="eggs"&&((eggSize(q)&&eggSize(name)!==eggSize(q))||(rearing(q)&&rearing(combined)!==rearing(q))))return false;
 if(qt==="diapers"){
   const size=requestedDiaperSize(q);
   if(diaperUse(q)!==diaperUse(name)||size&&requestedDiaperSize(combined)!==size)return false;
 }
 if(qt==="milk"){
   if(/\balpsko\b/.test(norm(q))&&!/\balpsko\b/.test(norm(name+" "+brand)))return false;
   const a=attributes(q),b=attributes(combined);
   if(a.lactoseFree!==b.lactoseFree||a.chocolate!==b.chocolate)return false;
   if(/\b(napitek|kislo|kondenzirano|kozje|ovcje|sojino|ovseno|rizevo|mandljevo|kokosovo)\b|\bv prahu\b/.test(title))return false;
   const requestedType=milkType(q,"uht");
   if(!requestedType||requestedType!==milkType(combined))return false;
 }
 const qFat=q.match(/(\d+(?:[,.]\d+)?)\s*%/), nFat=(qt==="milk"?name:combined).match(/(\d+(?:[,.]\d+)?)\s*%/);
 if(qFat){if(!nFat||Math.abs(Number(qFat[1].replace(',','.'))-Number(nFat[1].replace(',','.')))>0.01)return false;}
 const requested=parseQuantity(q);
 const actual=packageQuantity(name,weight,description);
 if(requested&&!sameQuantity(requested,actual))return false;
 if(hazelnutSpreadQuery(q))return hazelnutSpread(name,brand);
 if(nutellaQuery(q)&&!hazelnutSpread(name,brand))return false;
 if(qt==="diapers"){
   const words=new Set(norm(combined+" "+brand).split(" "));
   return searchWords(q.replace(/\b(?:velikost(?:i)?|vel|size|številka|št\.?)\s*\d{1,2}\b(?:\s*(?:\+|plus\b))?/gi," "))
     .filter(word=>!["plenice","plenicke","diapers","nappies"].includes(word))
     .every(word=>words.has(word));
 }
 if(!qt||["eggs","poli","beer","laundry","butter","butter-spread","nut-butter"].includes(qt)){
   const terms=/\bplenice\b/.test(norm(q))&&diaperSize(q)?q.replace(/\b(?:velikost|vel|size|maxi|junior|midi|s)\s*\d{1,2}\b|\bs\d{1,2}\b/gi," "):q;
   const categoryWords:Record<string,RegExp>={
     poli:/^(poli|narez\w*|salam\w*|rezin\w*|kosu)$/,
     beer:/^(pivo|beer|bier)$/,
     laundry:laundryWords,
     butter:/^(maslo|butter)$/,
     "butter-spread":/^(maslen\w*|namaz|maslo)$/,
   };
   const meaningful=(greek?greekYogurtTerms(terms):searchWords(terms))
     .filter(word=>!categoryWords[qt??""]?.test(word));
   const words=new Set(matchingText(name+" "+brand).split(" "));
   if((!qt&&!greek&&!meaningful.length)||!meaningful.every(word=>words.has(word)))return false;
 }
 return true;
}
function validity(validUntil:any):{status:"current"|"expired"|"unverified";date:string|null} {
  if(!validUntil)return {status:"unverified",date:null};
  const d=new Date(validUntil);if(Number.isNaN(d.getTime()))return {status:"unverified",date:null};
  const date=typeof validUntil==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(validUntil)?validUntil:slovenianDay.format(d);
  return {status:date>=slovenianDay.format(new Date())?"current":"expired",date};
}
function imageUrl(image:any,base:string):string|null {
  const value=Array.isArray(image)?image[0]:image;
  const raw=typeof value==="string"?value:value?.contentUrl??value?.url??value?.src;
  if(typeof raw!=="string")return null;
  try{
    const url=new URL(decodeHtml(raw),base);
    const hosts=["www.lidl.si","imgproxy-retcat.assets.schwarz","www.hofer.si","s7g10.scene7.com","www.spar.si","online.spar.si","cdn.interspar.at","cdn1.interspar.at","www.tus.si","www.mercator.si","trgovina.mercator.si","mercatoronline.si","www.eurospin.si"];
    return url.protocol==="https:"&&hosts.includes(url.hostname)&&!url.username&&!url.password&&!url.port?url.href:null;
  }catch{return null;}
}
function pageImage(html:string){
  for(const tag of html.matchAll(/<meta\b[^>]+>/gi)){
    if(/\bproperty=["']og:image["']/i.test(tag[0]))return tag[0].match(/\bcontent=["']([^"']+)["']/i)?.[1]??null;
  }
  return null;
}
function makeOffer(input:any){
  const price=Number(input.price);if(!Number.isFinite(price)||price<=0)return null;
  const name=decodeHtml(input.name??"Neimenovan izdelek").replace(/\s+/g," ").trim();
  const quantity=packageQuantity(name,input.weight,input.description);
  const valid=validity(input.priceValidUntil);
  const washCount=norm(name+" "+(input.weight??"")).match(/\b(\d{1,3})\s*(?:pranj\w*|pralnih ciklov|wash\w*)\b/)?.[1];
  const regular=Number(input.regularPrice);
  const promotion=Boolean(input.promotion&&valid.status==="current");
  return {store:input.store,name,brand:brandName(input.brand)??(productType(name)==="poli"?"Poli":null),price,
    unit:quantity?.label??null,unit_price:quantity?price/quantity.amount:null,unit_measure:quantity?.unit??null,
    wash_count:washCount?Number(washCount):null,image_url:imageUrl(input.image,input.url),
    ...(productType(name)==="laundry"?{detergent_form:detergentForm(name,quantity?.label??"")}:{}),
    regular_price:Number.isFinite(regular)&&regular>price?regular:null,promotion,
    minimum_quantity:promotion&&Number.isSafeInteger(input.minimumQuantity)&&input.minimumQuantity>1?input.minimumQuantity:null,
    price_valid_until:valid.date,price_status:valid.status,coupon_condition:input.couponCondition as string|undefined,
    price_valid_from:input.priceValidFrom as string|undefined,listed_promotion:Boolean(input.promotion),
    verified_regular_price:Boolean(input.verifiedRegularPrice),
    spar_deal:input.sparDeal as {price:number;from:string;until:string}|undefined,
    eligible_for_basket:false,url:input.url??null,source:input.source??null,checked_at:new Date().toISOString()};
}
function applyBasketEligibility(offer:any,query:string,description=""){
  const requested=parseQuantity(query);
  const matchingPack=Boolean(requested&&sameQuantity(requested,parseQuantity(offer.unit)));
  const needsDiaperSize=(offer.store==="Lidl"||offer.store==="Hofer")&&
    productType(offer.name)==="diapers"&&!requestedDiaperSize(query);
  const verifiedRetailerPrice=offer.store==="Lidl"&&offer.lidl_catalogue_match===true||
    offer.store==="Hofer"&&offer.hofer_regular_price===true;
  const catalogueMatch=verifiedRetailerPrice&&(!requested||matchingPack);
  offer.eligible_for_basket=Boolean(!needsDiaperSize&&!offer.lidl_plus_only&&!offer.coupon_condition&&offer.price_status==="current"&&
    (catalogueMatch||(matchingPack&&queryMatches(query,offer.name,description,offer.unit??"",offer.brand??""))));
  return offer;
}
const TUS_PRODUCT_URL=/^https:\/\/www\.tus\.si\/izdelki\/[a-z0-9-]+\/$/;
type TusCard={url:string;name:string;image:string|null;price:number|null;brand:string|null;source:string};

function tusPhoto(input:any,url:string){
 const candidates=Array.isArray(input)?input:[input];
 for(const candidate of candidates){
   const found=imageUrl(candidate,url);
   if(found&&new URL(found).origin===SOURCES.tus.base&&new URL(found).pathname.startsWith("/app/images/"))return found;
 }
 return null;
}
function tusProductPhoto(html:string,product:any,url:string){
 const gallery=[...html.matchAll(/<a\b[^>]*class=["'][^"']*\brsImg\b[^"']*["'][^>]*>/gi)]
   .map(match=>match[0].match(/\bdata-rsBigImg=["']([^"']+)["']/i)?.[1]??match[0].match(/\bhref=["']([^"']+)["']/i)?.[1]);
 return tusPhoto(product.image,url)??tusPhoto(gallery,url);
}
function tusCards(html:string,source:string):TusCard[]{
 const cards:TusCard[]=[];
 for(const entry of html.matchAll(/<li\b[^>]*class="[^"]*\btype-product\b[^"]*\binstock\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi)){
   const card=entry[1];
   const heading=card.match(/<h3[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/h3>/i);
   const url=heading&&decodeHtml(heading[1]);
   if(!url||!TUS_PRODUCT_URL.test(url))continue;
   const name=plainText(heading[2]);
   const sku=card.match(/\bdata-product-ean="(\d+)"/)?.[1];
   const images=[...card.matchAll(/<img\b[^>]*\b(?:data-src|src)="([^"]+)"/gi)].map(match=>match[1]);
   const image=sku?tusPhoto(images.filter(src=>src.includes("/"+sku+".")),url):tusPhoto(images,url);
   const priceText=card.match(/<p\b[^>]*class="[^"]*\bprice-regular-desktop\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1];
   const regular=plainText(priceText??"").match(/Redna cena:\s*(\d+[,.]\d{2})\s*€/i)?.[1];
   const discounted=/\b(?:sale|price-regular|discount|m10-activate)\b/i.test(entry[0].slice(0,entry[0].indexOf(">"))+" "+card);
   const visible=plainText(card.match(/<span\b[^>]*class="price"[^>]*>([\s\S]*?)<\/span>/i)?.[1]??"").match(/^(\d+[,.]\d{2})\s*€$/)?.[1];
   const amount=regular??(discounted?null:visible);
   const brand=card.match(/\bdata-gtm4wp_product_brand="([^"]+)"/)?.[1]??null;
   cards.push({url,name,image,price:amount?Number(amount.replace(",",".")):null,brand,source});
 }
 return cards;
}
const tusLaundryCategory=SOURCES.tus.base+"/kategorija/pranje-perila/";
let tusLaundryCache:{until:number;cards:Promise<TusCard[]>}|null=null;
function tusLaundryCards(){
 if(tusLaundryCache&&tusLaundryCache.until>Date.now())return tusLaundryCache.cards;
 const cards=(async()=>{
   const response=await fetchPublic(tusLaundryCategory);
   if(!response.ok)throw new Error("Tuš: kategorija za pranje perila ni dosegljiva");
   const html=await response.text();
   const extra=[...new Set([...html.matchAll(/href="(https:\/\/www\.tus\.si\/kategorija\/pranje-perila\/page\/[2-9]\/)"/g)]
     .map(link=>link[1]))].slice(0,3);
   const additional=await Promise.allSettled(extra.map(async url=>{
     const page=await fetchPublic(url);
     return page.ok?tusCards(await page.text(),url):[];
   }));
   return [...tusCards(html,tusLaundryCategory),...additional.flatMap(page=>page.status==="fulfilled"?page.value:[])];
 })();
 tusLaundryCache={until:Date.now()+5*60*1000,cards};
 return cards.catch(error=>{tusLaundryCache=null;throw error;});
}

async function tusStoreLinks(term:string){
 const url=SOURCES.tus.base+"/trgovina/?"+new URLSearchParams({s:term,post_type:"product"});
 const response=await fetchPublic(url);
 if(!response.ok)throw new Error("Tuševa trgovina HTTP "+response.status);
 const html=await response.text();
 const links=[...new Set([...html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)]
   .map(match=>decodeHtml(match[1])).filter(link=>TUS_PRODUCT_URL.test(link)))];
 return {links,cards:tusCards(html,url)};
}
async function tusApiLinks(q:string,term:string){
 const url=SOURCES.tus.base+SOURCES.tus.endpoint+"?"+new URLSearchParams({search:term,per_page:"50"});
 const response=await fetchPublic(url);
 if(!response.ok)throw new Error("Tuš katalog HTTP "+response.status);
 const products=await response.json();
 if(!Array.isArray(products))throw new Error("Tuš: neprepoznan odgovor kataloga");
 const quantity=parseQuantity(q);
 return products.filter(p=>{
   if(typeof p.name!=="string"||!TUS_PRODUCT_URL.test(p.permalink))return false;
   const description=plainText(p.description??p.short_description??"");
   return (!quantity||sameQuantity(quantity,packageQuantity(p.name)))&&
     (productType(q)==="milk"?productType(p.name)==="milk":queryMatches(q,decodeHtml(p.name),description,"",brandName(p.brands)??""));
 }).map(p=>({url:p.permalink as string,image:tusPhoto(p.images,p.permalink)}));
}
function tusProductPricing(html:string,price:number|null){
  const current=html.match(/<p class="price-discounted"[^>]*>([\s\S]*?)<\/p>/i)?.[1]??"";
  const display=plainText(current);
  const promoPrice=Number(display.match(/(\d+,\d{2})\s*€/i)?.[1]?.replace(",","."));
  const datesText=plainText(html.match(/Veljavnost akcije:\s*<\/b>([^<]+)/i)?.[1]??"");
  const dates=printedCouponDates(datesText);
  const today=slovenianDay.format(new Date());
  const starts=dates[0],ends=dates[1]??dates[0];
  const multi=norm(display).match(/(?:ob nakupu )?(\d+|dva|tri|stiri) (?:ali vec|kos\w*)/);
  const min=multi?({dva:2,tri:3,stiri:4}[multi[1]]??Number(multi[1])):null;
  const unsupported=/m10-activate|cartShoppingList/i.test(html)||
    /\bkupon\b|\bgratis\b|1\s*\+\s*1/i.test(display)||
    (/ob nakupu|ali vec/i.test(display)&&!min);
  if(unsupported||price===null||!(promoPrice>0&&promoPrice<price)||!starts||starts>today||ends<today){
    return {price,regularPrice:price,verifiedRegularPrice:true};
  }
  return {price:promoPrice,regularPrice:price,priceValidFrom:starts,priceValidUntil:ends,promotion:true,minimumQuantity:min,verifiedRegularPrice:true};
}

async function searchTus(q:string){
 const terms=discoveryTerms(q);
 if(!terms.length)return [];
 const storefront=productSpellings(terms.join(" ")).map(term=>tusStoreLinks(term));
 const catalogues=productSpellings(terms[0]).map(term=>tusApiLinks(q,term));
 const [stores,apis,category]=await Promise.all([
   Promise.allSettled(storefront),Promise.allSettled(catalogues),
   (productType(q)==="laundry"?tusLaundryCards():Promise.resolve([])).catch(()=>[])
 ]);
 if(stores.every(page=>page.status==="rejected")&&apis.every(page=>page.status==="rejected")&&!category.length)throw new Error("Tuš: viri niso dosegljivi");
 const catalog=category.filter(card=>queryMatches(q,card.name,"","",card.brand??""));
 const api=apis.flatMap(page=>page.status==="fulfilled"?page.value:[]);
 const pages=stores.flatMap(page=>page.status==="fulfilled"?[page.value]:[]);
 const photos=new Map<string,string>();
 for(const row of [...api,...pages.flatMap(page=>page.cards),...catalog])if(row.image)photos.set(row.url,row.image);
 const urls=new Set(api.map(row=>row.url));
 const fromStore=pages.flatMap(page=>page.links);
 const rankCandidate=candidateRanker(q,terms);
 const ranked=fromStore.map(url=>({url,rank:rankCandidate(new URL(url).pathname.replace(/\/$/,""))}))
   .filter(item=>item.rank>0).sort((a,b)=>b.rank-a.rank);
 for(const {url} of ranked)urls.add(url);
 for(const card of catalog)urls.add(card.url);
 const listed=new Map(catalog.flatMap(card=>{
   const offer=makeOffer({store:"Tuš",...card});
   return offer?[[card.url,offer] as const]:[];
 }));
 const details=await searchProductPages("Tuš",[...urls],(html,url)=>{
   const product=structuredProducts(html)[0];
   if(typeof product?.name!=="string")return null;
   const ingredientsTab=html.match(/<li\s+data-id="(\d+)"\s+class="[^"]*\bingredients\b[^"]*"/i)?.[1];
   const ingredients=ingredientsTab
     ?plainText(html.match(new RegExp('<div class="tab-content js-tab-content[^"]*" data-id="'+ingredientsTab+'"[^>]*>([\\s\\S]*?)<\\/div>',"i"))?.[1]??"")
     :"";
   const milk=productType(q)==="milk";
   let description=milk?ingredients||plainText(product.description??""):plainText(product.description??"");
   // Tuš can put shelf-stability in the storage instructions instead of the title.
   if(milk&&!milkType(product.name+" "+description)){
     const storage=plainText(html.match(/<h4[^>]*>\s*Pogoji shranjevanja\s*<\/h4>([\s\S]*?)(?=<h4\b|<\/div>)/i)?.[1]??"");
     if(/\bsobna temperatura\b/.test(norm(storage))&&!/\b(?:hladilnik\w*|hlajeno)\b/.test(norm(storage))){
       description+=" Trajno mleko";
     }
   }
   const name=milk?milkDisplayName(product.name,description):product.name;
   const brand=brandName(product.brand);
   if(!queryMatches(q,name,description,"",brand??""))return null;
   const regular=html.match(/<p class="price-regular"[^>]*>\s*<label>\s*Redna cena:\s*<\/label>\s*([\d,]+)\s*(?:€|&euro;)\s*<\/p>/i)?.[1];
   const offer=product.offers;
   // The catalogue's sale price can require a club card, coupon or minimum quantity.
   const price=regular?Number(regular.replace(",",".")):
     /price-discounted|Veljavnost akcije:/i.test(html)?null:
     offer?.priceCurrency==="EUR"?offer.price:null;
   const regularPrice=typeof price==="number"?price:Number(price)||null;
   const result=makeOffer({store:"Tuš",name,description,brand,...tusProductPricing(html,regularPrice),
     image:tusProductPhoto(html,product,url)??photos.get(url),url,source:url});
   if(!result||!/\bbaterij\w*\b/.test(norm(name)))return result;
   const text=norm(name+" "+description);
   const aa=/\b(?:aa|lr6|hr6|r6)\b/.test(text);
   const other=/\b(?:aaa|lr03|hr03|r03|cr\d{4}|gumbn\w*)\b/.test(text);
   return {...result,battery_variant:aa?(other?"mixed":"aa"):other?"other":"unknown"};
 }).catch(error=>{if(!listed.size)throw error;return [];});
 for(const offer of details)listed.set(offer.url,offer);
 return [...listed.values()];
}
async function loadEurospinOffers(){
 const url="https://www.eurospin.si/akcije/";
 const response=await fetchPublic(url);
 if(!response.ok)throw new Error("Eurospin HTTP "+response.status);
 const html=await response.text();
 const cards=[...html.matchAll(/<a\b[^>]*class="sn_promo_grid_item"[^>]*>([\s\S]*?)<\/a>/gi)];
 if(!cards.length)throw new Error("Eurospin: neprepoznane kartice izdelkov");
 const result=[];
 for(const [,card] of cards){
   const name=plainText(card.match(/<h2\b[^>]*itemprop="name"[^>]*>([\s\S]*?)<\/h2>/i)?.[1]??"");
   const brand=plainText(card.match(/<div itemprop="brand"[^>]*>([^<]*)<\/div>/i)?.[1]??"");
   const weight=plainText(card.match(/<div class="i_price_info"[^>]*>([^<]*)<\/div>/i)?.[1]??"").split(/\s+-\s+/)[0];
   const range=plainText(card.match(/<div class="date_current_promo"[^>]*>([^<]*)<\/div>/i)?.[1]??"");
   const price=plainText(card.match(/<i itemprop="price"[^>]*>([^<]*)<\/i>/i)?.[1]??"").match(/^(\d+,\d{2})\s*€$/)?.[1];
   const dates=eurospinDates(range);
   if(!name||!price||!dates)continue;
   const input={store:"Eurospin",name,brand,weight,price:Number(price.replace(",",".")),
     priceValidFrom:dates.from,priceValidUntil:dates.until,promotion:true,image:card.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1],url,source:url};
   result.push({input,dates});
 }
 return result;
}
function eurospinDates(text:string,now=new Date()){
 const range=text.match(/^(\d{1,2})\.(\d{1,2})\.?\s*[-–]\s*(\d{1,2})\.(\d{1,2})\.?$/);
 if(!range)return null;
 const [year,month,day]=slovenianDay.format(now).split("-").map(Number);
 const start=Number(range[2])*100+Number(range[1]),end=Number(range[4])*100+Number(range[3]);
 const firstYear=year-(month===1&&Number(range[2])===12?1:0)+(month===12&&Number(range[2])===1?1:0);
 const from=Date.UTC(firstYear,Number(range[2])-1,Number(range[1]));
 const until=Date.UTC(firstYear+Number(start>end),Number(range[4])-1,Number(range[3]));
 const current=Date.UTC(year,month-1,day);
 if(until<current||from-current>31*86400000)return null;
 return {from:new Date(from).toISOString().slice(0,10),until:new Date(until).toISOString().slice(0,10),future:from>current};
}

function collectProducts(obj:any):any[]{if(!obj||typeof obj!=="object")return[];const found:any[]=[];if(obj["@type"]==="Product"||(Array.isArray(obj["@type"])&&obj["@type"].includes("Product")))found.push(obj);if(Array.isArray(obj))for(const x of obj)found.push(...collectProducts(x));else for(const v of Object.values(obj))if(v&&typeof v==="object")found.push(...collectProducts(v));return found;}
function structuredProducts(html:string):any[]{
  return [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].flatMap(match=>{
    try{return collectProducts(JSON.parse(match[1]));}catch{return [];}
  });
}
async function searchProductPages(store:string,urls:string[],parse:(html:string,url:string)=>ReturnType<typeof makeOffer>){
  const out:NonNullable<ReturnType<typeof makeOffer>>[]=[];
  let failures=0;
  const candidates=[...new Set(urls)].slice(0,12);
  for(let i=0;i<candidates.length;i+=4){
    const pages=await Promise.allSettled(candidates.slice(i,i+4).map(async url=>{
      const page=await fetchPublic(url);
      if(page.status===404||page.status===410)return null;
      if(!page.ok)throw new Error(store+" HTTP "+page.status);
      return parse(await page.text(),url);
    }));
    for(const page of pages){
      if(page.status==="rejected")failures++;
      else if(page.value)out.push(page.value);
    }
  }
  if(failures&&!out.length)throw new Error(store+": neuspešen dostop do strani izdelkov ("+failures+")");
  return out;
}
const CATEGORY_PAGES=[
  {words:/\b(mleko|maslo|jajca|sir|parmezan|jogurt|smetana|skuta)\b/,lidl:"/h/mlecni-izdelki-in-jajca/h10095761",hofer:"/izdelki/mleko-mlecni-izdelki-in-jajca/k/1588161418378170"},
  {words:/\b(riz|testenine|moka|sladkor|strocnice|leca)\b/,lidl:"/h/iz-shrambe/h10096095",hofer:"/izdelki/testenine-riz-in-strocnice/k/1588161418378190"},
  {words:/\b(poli|salama|hrenovke|piscanec|sunka|meso|prust|prsut)\b/,lidl:"/h/meso-in-perutnina/h10095752",hofer:"/izdelki/meso-mesni-izdelki-in-ribe/k/1588161418378160"},
  {words:/\b(kava|caj|kakav)\b/,lidl:"/h/kava-caj-in-kakav/h10071683",hofer:null},
  {words:/\b(cips|krekerji|kokice|piskoti|cokolada)\b/,lidl:"/h/sladkarije-in-prigrizki/h10096205",hofer:"/izdelki/sladki-in-slani-prigrizki/k/1588161418378240"},
  {words:/\b(plenice|robcki)\b/,lidl:"/h/dojencki-in-otroci/h10096283",hofer:"/izdelki/otroska-prehrana-in-nega/k/1588161418378290"},
  {words:/\b(kruh|kajzerica|zemlja|bageta)\b/,lidl:"/h/pekarna/h10096086",hofer:"/izdelki/pekovski-izdelki-namazi-in-kosmici/k/1588161418378180"},
  {words:/\b(pivo|vino|lasko)\b/,lidl:"/h/vino-pivo-in-zgane-pijace/h10096268",hofer:"/izdelki/alkoholne-pijace/k/1588161418378260"},
  {words:/\b(voda|sok|pijaca)\b/,lidl:"/h/pijace/h10071022",hofer:"/izdelki/brezalkoholne-pijace/k/1588161418378250"},
  {words:/\b(jabolka|banane|krompir|cebula|solata)\b/,lidl:"/h/sadje-in-zelenjava/h10071012",hofer:"/izdelki/sadje-in-zelenjava/k/1588161418378150"},
] as const;
type LidlPlusPrice={price:number;from:string;until:string;coupon_required:boolean;percent?:number;previous_price?:number};
type PriceOffer=NonNullable<ReturnType<typeof makeOffer>>&{substitution_reason?:string};
type LidlOffer=PriceOffer&{
  lidl_plus?:LidlPlusPrice; lidl_plus_only?:boolean;
  lidl_catalogue_match?:boolean;
  hofer_regular_price?:boolean;
  lidl_variant?:string; lidl_discount_percent?:number; promotion_note?:string;
  available_from?:string; available_until?:string;
};
const lidlBase="https://www.lidl.si";
const lidlHub=lidlBase+"/c/ponudba-novo-v-ponudbi/";
const lidlListings=new Map<string,{until:number;page:Promise<string>}>();

async function fetchLidlPage(url:string){
  const response=await fetchPublic(url);
  if(response.status===404||response.status===410)return "";
  if(!response.ok)throw new Error("Lidl HTTP "+response.status);
  return await response.text();
}
function lidlPage(url:string){
  if(url.startsWith(lidlBase+"/q/search?"))return fetchLidlPage(url);
  const known=lidlListings.get(url);
  if(known&&known.until>Date.now())return known.page;
  for(const [key,value] of lidlListings)if(value.until<=Date.now())lidlListings.delete(key);
  const page=fetchLidlPage(url);
  lidlListings.set(url,{until:Date.now()+10*60*1000,page});
  return page.catch(error=>{lidlListings.delete(url);throw error;});
}
async function lidlCatalogueUrls(){
  const html=await lidlPage(lidlHub);
  const links=[...html.matchAll(/\bhref="(\/c\/(?:store\/)?[a-z0-9-]+\/a\d+)"/gi)]
    .map(match=>lidlBase+match[1]);
  return [...new Set(links)].slice(0,16);
}
function wineWords(q:string){return /\bvin(?:o|a|om|u)\b/.test(norm(q));}
function lidlWineMatch(query:string,name:string,description:string,category:unknown,brand:string){
  const breadcrumbs=typeof category==="string"?category.split("/").map(norm):[];
  const info=norm(name+" "+description+" "+(breadcrumbs.at(-1)??"")+" "+brand);
  if(!breadcrumbs.includes("vino")&&!/\b(?:belo|rdece|rose|penece|mirno|polsuho|suho|polsladko) vino\b/.test(info))return false;
  if(/\b(?:kis|kislin\w*|vino za kuhanje)\b/.test(norm(name)))return false;
  const actual=new Set(info.split(" "));
  return searchWords(query).filter(word=>!/^vin(?:o|a|om|u)$/.test(word)).every(word=>actual.has(word));
}
function lidlDiscountPercent(record:any){
  const percent=record?.discount?.percentageDiscount;
  return record?.discount?.showPercentage===true&&Number.isFinite(percent)&&percent>0&&percent<100?percent:undefined;
}
function lidlPlusPrice(product:any,starts:number|null,ends:number|null,now:number):{price:LidlPlusPrice;weight:string}|null{
  if(starts===null||ends===null)return null;
  const region=product.regionsPrices?.["1"]?.currentLidlPlusPrice;
  const record=region?.price;
  if(record?.currencyCode!=="EUR"||record.variantsHaveDifferentPrices||!Number.isFinite(record.price)||record.price<=0)return null;
  const shown=Array.isArray(product.lidlPlus)?product.lidlPlus.find((entry:any)=>entry.price?.price===record.price):null;
  if(!shown)return null;
  const terms=[shown.lidlPlusText,region.lidlPlusText,region.highlightText].filter(Boolean).join(" ");
  if(!/Lidl\s*Plus/i.test(terms)||/\bob nakupu|\bpri nakupu|\bali več|\bgratis/i.test(terms))return null;
  const weight=plainText(shown.price?.packaging?.text??"");
  const regionalWeight=plainText(record.packaging?.text??"");
  const packaging=parseQuantity(weight);
  const ambiguous=(text:string)=>/\d\s*(?:[–-]|\/(?!\s*1\b))\s*\d|\b(?:od|do)\s+\d/i.test(text);
  if(!packaging||ambiguous(weight)||ambiguous(regionalWeight)||!sameQuantity(packaging,parseQuantity(regionalWeight)))return null;
  const from=Math.max(starts,Date.parse(record.startDate)),until=Math.min(ends,Date.parse(record.endDate));
  if(!Number.isFinite(from)||!Number.isFinite(until)||from>now||until<now)return null;
  const previous=Number(record.oldPrice??record.discount?.deletedPrice);
  return {weight,price:{
    price:record.price,from:new Date(from).toISOString(),until:new Date(until).toISOString(),coupon_required:/kupon/i.test(terms),
    percent:lidlDiscountPercent(record),
    ...(Number.isFinite(previous)&&previous>record.price?{previous_price:previous}:{})
  }};
}
function preferLidlOffer(previous:LidlOffer|undefined,next:LidlOffer){
  if(!previous)return next;
  const size=parseQuantity(previous.unit??"");
  const samePack=Boolean(size&&sameQuantity(size,parseQuantity(next.unit??"")));
  if(previous.lidl_plus_only&&!next.lidl_plus_only&&samePack)return {...next,lidl_plus:next.lidl_plus??previous.lidl_plus};
  if(previous.lidl_plus_only)return previous;
  if(!next.lidl_plus_only&&(next.lidl_catalogue_match&&!previous.lidl_catalogue_match||
      next.price_valid_until&&!previous.price_valid_until)){
    return {...next,lidl_plus:next.lidl_plus??(samePack?previous.lidl_plus:undefined)};
  }
  if(samePack&&next.lidl_plus&&!previous.lidl_plus)return {...previous,lidl_plus:next.lidl_plus};
  return previous;
}
const lidlProductAliases=[
  {words:/\b(?:jusn\w* zelenjav\w*|zelenjav\w* za juho|jusn\w* mesanic\w*)\b/,label:"jušna zelenjava",
    categories:["/h/sadje-in-zelenjava/h10071012","/h/zamrznjena-hrana-zamrznjena-hrana/h10071049"],
    exclude:/\b(?:kock\w*|osnov\w*|zacin\w*)\b/},
  {words:/\b(?:(?:kuhinjsk\w*|papirnat\w*)\s+(?:papirnat\w*\s+)?brisac\w*|papir za kuhinjo)\b/,label:"kuhinjske brisače",
    categories:["/h/higienicni-papir/h10096290"],exclude:/\b(?:vlazn\w*|tekstil\w*|bombaz\w*|lanene|mikrovlak\w*)\b/},
  {words:/\b(?:toaletn\w* papir\w*|wc (?:papir\w*|rolic\w*)|papir za wc)\b/,label:"toaletni papir",
    categories:["/h/higienicni-papir/h10096290"],exclude:/\bvlazn\w*\b/},
  {words:/\b(?:zobn\w* (?:past\w*|krem\w*)|past\w* za zobe)\b/,label:"zobna pasta",categories:["/h/zdravje-in-lepota/h10096275"]},
  {words:/\b(?:set\s+|paket\s+)?krp\w*\s+(?:(?:iz|z)\s+)?mikrovlak\w*\b/,label:"krpe iz mikrovlaken",
    categories:["/h/ciscenje-gospodinjstev/h10067527"]},
  {words:/\btekocin\w* za (?:(?:pranje|ciscenje) )?(?:(?:avtomobilsk\w*|vetrobransk\w*) )?(?:stekl\w*|brisalc\w*)\b/,
    label:"tekočina za vetrobransko steklo",categories:["/h/avto-in-motorno-kolo/h10067538"],
    title:/\b(?:vetrobransk\w*|brisalc\w*|avtomobilsk\w*)\b/},
  {words:/\bkrem\w* za rok\w*\b/,label:"krema za roke",categories:["/h/zdravje-in-lepota/h10096275"]},
];
function lidlAlias(query:string){return lidlProductAliases.find(rule=>rule.words.test(norm(query)));}
function requestedDiaperSize(query:string){
  if(!diaperProduct(query))return null;
  const explicit=diaperSize(query);
  const bare=norm(withoutPackaging(query).replace(/\+/g," plus "))
    .match(/ ([0-9])(?: (plus))?(?: (?:premi\w*|active|baby|care|pants|maxi|midi|mini|junior))*$/);
  return explicit??(bare?bare[1]+(bare[2]?"+":""):null);
}
function lidlProductMatches(query:string,name:string,details:string,weight:string,brand:string,category?:string){
  if(wineWords(query))return lidlWineMatch(query,name,details,category,brand);
  const rule=lidlAlias(query);
  if(!rule)return queryMatches(query,name,details,weight,brand);
  const title=norm(name);
  if(!rule.words.test(title)||rule.exclude?.test(title)||rule.title&&!rule.title.test(title))return false;
  const words=new Set(norm(name+" "+brand+" "+details+" "+weight).split(" "));
  const qualifiers=norm(query.replace(measuredPackage," ")).replace(rule.words," ").split(" ")
    .filter(word=>word.length>=3||word==="w5"||/^\d+$/.test(word));
  return qualifiers.every(word=>words.has(word));
}
function lidlCategories(q:string){
  const alias=lidlAlias(q);
  if(alias)return alias.categories;
  if(productType(q)==="laundry")return ["/h/ciscenje-gospodinjstev/h10067527","/h/pranje-in-likanje/h10067528"];
  if(productType(q)==="diapers")return ["/h/dojencki-in-otroci/h10096283","/h/higiena-za-zenske-in-dojencke/h10096280"];
  if(/\b(nutella|lesnikov namaz)\b/.test(norm(q)))return ["/h/kosmici-in-namazi/h10096153"];
  if(/\bjogurt\b/.test(norm(q)))return ["/h/jogurt/h10096076","/h/mlecni-izdelki-in-jajca/h10095761"];
  const category=CATEGORY_PAGES.find(entry=>entry.words.test(norm(q)))?.lidl;
  return category?[category]:[];
}
// These verified offers are printed in the leaflet without a public product tile.
const lidlPrintedOffers=[{
  name:"Zobna pasta Complete Protection",brand:"Sensodyne",weight:"75 ml",price:4.65,
  from:"2026-11-26",until:"2026-12-02",
  source:lidlBase+"/l/sl/katalog/lidlov-katalog-2026-kw48/view/flyer/page/24"
},{
  name:"Nutella",brand:"Ferrero",weight:"1 kg",price:7.19,
  from:"2026-11-26",until:"2026-12-02",
  source:lidlBase+"/l/sl/katalog/lidlov-katalog-2026-kw48/view/flyer/page/1",
  promotionNote:"34 % gratis",choosePack:true
}];
function lidlPrintedMatches(q?:string){
  const day=slovenianDay.format(new Date());
  const requested=q?parseQuantity(q):null;
  return lidlPrintedOffers.flatMap(row=>{
    if(day<row.from||day>row.until||(q&&!lidlProductMatches(q,row.name,"",row.weight,row.brand))||
      requested&&!sameQuantity(requested,parseQuantity(row.weight)))return [];
    const offer=makeOffer({...row,store:"Lidl",url:row.source,priceValidFrom:row.from,priceValidUntil:row.until,promotion:Boolean(row.promotionNote)});
    if(!offer)return [];
    const choosePack=row.choosePack&&!requested;
    return [{...offer,lidl_catalogue_match:!choosePack,promotion_note:row.promotionNote,
      ...(choosePack?{substitution_reason:"Izbirno pakiranje "+row.weight}:{})}];
  });
}
async function searchLidlListings(q:string,upcoming=false){
  const categories=lidlCategories(q);
  const terms=discoveryTerms(q);
  if(!terms.length)return [];
  const alias=lidlAlias(q);
  const term=/\balpsko\b/.test(norm(q))?"alpsko mleko":alias?.label??terms.join(" ");
  const searches=productSpellings(aliases.has(terms[0])?terms.join(" "):term).map(text=>lidlBase+"/q/search?q="+encodeURIComponent(text));
  const catalogue=await lidlCatalogueUrls().catch(()=>[]);
  const urls=[...catalogue,...categories.map(path=>lidlBase+path),...(upcoming?[]:searches)];
  const pages=await Promise.allSettled(urls.map(async url=>lidlGridOffers(await lidlPage(url),url,q,upcoming)));
  const offers=new Map<string,LidlOffer>();
  if(!upcoming)for(const offer of lidlPrintedMatches(q))offers.set(offer.url,offer);
  for(const page of pages)if(page.status==="fulfilled")for(const offer of page.value){
    offers.set(offer.url,preferLidlOffer(offers.get(offer.url),offer));
  }
  if(!offers.size&&pages.every(page=>page.status==="rejected"))throw new Error("Lidl: javne strani trenutno nedosegljive");
  return [...offers.values()];
}
function matchesToiletRolls(name:string,weight:string,description:string){
  if(!/\btoaletni papir\b/.test(norm(name)))return null;
  const rolls=parseQuantity(description);
  const sheets=parseQuantity(weight);
  if(rolls?.unit==="rol"&&sheets?.unit==="list"&&rolls.amount===sheets.count)return rolls.label;
  return null;
}
function lidlGridOffers(html:string,url:string,q?:string,upcoming=false,now=Date.now()){
  const tiles=[...html.matchAll(/\bdata-grid-data="([^"]+)"/g)];
  if(!tiles.length&&url.includes("/h/"))throw new Error("Lidl: neprepoznana kategorija izdelkov");
  const offers=new Map<string,LidlOffer>();
  const requested=q?parseQuantity(q):null;
  const diapers=q&&productType(q)==="diapers";
  const spread=q&&(hazelnutSpreadQuery(q)||nutellaQuery(q));
  for(const tile of tiles){
    let p;
    try{p=JSON.parse(decodeHtml(tile[1]));}catch{continue;}
    const path=p.canonicalPath;
    if(typeof path!=="string"||!/^\/p\/[a-z0-9-]+\/p\d+$/.test(path))continue;
    if(typeof p.fullTitle!=="string"||p.price?.currencyCode!=="EUR"||p.price.variantsHaveDifferentPrices)continue;
    if(diapers&&!diaperProduct(p.fullTitle)||spread&&!hazelnutSpread(p.fullTitle,brandName(p.brand)??""))continue;
    const schedule=p.stockAvailability?.badgeInfoV2?.find((entry:any)=>
      entry.badges?.some((badge:any)=>String(badge.type).includes("DATE_RANGE"))&&
      Number.isFinite(entry.validFrom)&&Number.isFinite(entry.validUntil));
    const starts=schedule?schedule.validFrom*1000:null;
    const ends=schedule?schedule.validUntil*1000:null;
    if(upcoming?(starts===null||starts<=now):(starts!==null&&starts>now)||(ends!==null&&ends<now))continue;
    if(!schedule&&p.stockAvailability?.badgeInfo?.badges?.some((badge:any)=>String(badge.type).includes("FUTURE")))continue;
    const region=p.regionsPrices?.["1"]?.currentPrice;
    const regionEnds=Date.parse(region?.endDate);
    const reference=upcoming?(starts??now):now;
    const regular=Number(region?.price);
    const shown=Number(p.price.price);
    const publicPrice=regionEnds<reference?null:shown>0?shown:
      regular>0&&region?.currencyCode==="EUR"&&Date.parse(region.startDate)<=reference&&regionEnds>=reference?regular:null;
    const plus=upcoming?null:lidlPlusPrice(p,starts,ends,now);
    if(publicPrice===null&&!plus)continue;
    const details=plainText(p.keyfacts?.description??"");
    const accessibility=plainText(p.imageList_V2?.[0]?.accessibility??"");
    const regularWeight=plainText(p.price?.packaging?.text??region?.packaging?.text??"");
    const rolls=matchesToiletRolls(p.fullTitle,regularWeight,accessibility);
    const weight=publicPrice===null?plus!.weight:rolls??regularWeight;
    const brand=brandName(p.brand)??(path==="/p/toaletni-papir/p11258202"&&rolls==="24 rol"?"Violeta":null);
    const name=productType(p.fullTitle)==="milk"?milkDisplayName(p.fullTitle,details):p.fullTitle;
    const size=diaperProduct(name)?diaperSize(accessibility+" "+details):null;
    const variant=size?"Velikost "+size:/\bkrema za roke\b/.test(norm(p.fullTitle))?details||undefined:undefined;
    const quantity=packageQuantity(name,weight);
    const matches=!q||lidlProductMatches(q,[name,variant].filter(Boolean).join(" "),
      details+" "+accessibility,weight,brand??"",p.keyfacts?.wonCategoryPrimary);
    if(!matches||requested&&!sameQuantity(requested,quantity))continue;
    if(p.multipack===true&&(!quantity||quantity.count===1))continue;
    const publicEnds=ends!==null&&Number.isFinite(regionEnds)?Math.min(ends,regionEnds):ends;
    const bundle=plainText(region?.discount?.discountText??"").match(/^(?:(\d+)\s*\+\s*)?(\d+)(?:\s+kos(?:ov)?)?\s+gratis\**$/i);
    const free=bundle?Number(bundle[2]):0;
    const paid=bundle?.[1]?Number(bundle[1]):(quantity?.count??0)-free;
    const bundleLabel=paid>0&&free>0&&quantity?.count===paid+free?paid+" + "+free+" gratis":undefined;
    const offer=makeOffer({store:"Lidl",name,brand,weight,price:publicPrice??plus?.price.price,
      regularPrice:p.price.oldPrice?.price??p.price.oldPrice??region?.discount?.deletedPrice,
      priceValidFrom:starts===null?undefined:new Date(starts).toISOString(),priceValidUntil:publicPrice===null?plus?.price.until:!upcoming&&publicEnds?new Date(publicEnds).toISOString():null,
      promotion:Boolean(p.price.oldPrice||lidlDiscountPercent(region)||bundleLabel),image:p.imageList_V2?.[0]?.variants?.find((v:any)=>v.ratio==="4:3")?.sizes?.mediumUrl??p.image??p.imageList?.[0],url:lidlBase+path,source:url});
    if(!offer)continue;
    const confirmedPublicPrice=publicPrice!==null&&region?.currencyCode==="EUR"&&region.price===publicPrice&&
      !region.variantsHaveDifferentPrices&&Date.parse(region.startDate)<=now&&regionEnds>=now&&
      !p.price.discount?.showFrom&&!region.discount?.showFrom;
    const row:LidlOffer={...offer,
      ...(q&&!upcoming&&quantity&&starts!==null&&publicEnds!==null&&confirmedPublicPrice?{lidl_catalogue_match:true}:{}),
      lidl_variant:variant,
      lidl_discount_percent:confirmedPublicPrice?lidlDiscountPercent(region):undefined,
      promotion_note:confirmedPublicPrice&&offer.promotion?bundleLabel:undefined,
      ...(plus&&quantity&&sameQuantity(quantity,parseQuantity(plus.weight))?{lidl_plus:plus.price,lidl_plus_only:publicPrice===null}:{}),
      ...(upcoming&&starts!==null&&ends!==null?{available_from:new Date(starts).toISOString(),available_until:new Date(ends).toISOString()}:{}),
    };
    if(publicPrice===null&&!row.lidl_plus)continue;
    offers.set(path,preferLidlOffer(offers.get(path),row));
  }
  return [...offers.values()];
}
function milkDisplayName(name:string,details:string){
  const fat=details.match(/\b\d+(?:[,.]\d+)?\s*%/)?.[0];
  return fat&&!name.includes("%")?name+", "+fat:name;
}
async function searchSitemap(store:"Lidl"|"Hofer",q:string){
  const dairy=["milk","butter","eggs"].includes(productType(q)??"");
  if(store==="Lidl"&&(dairy||wineWords(q)||lidlAlias(q)))return await searchLidlListings(q);
  const [details,listings]=await Promise.allSettled([
    searchCatalogDetails(store,q),
    store==="Lidl"?searchLidlListings(q):searchHoferListings(q)
  ]);
  const rows=[
    ...(details.status==="fulfilled"?details.value:[]),
    ...(listings.status==="fulfilled"?listings.value:[]),
  ];
  if(!rows.length){
    if(details.status==="rejected")throw details.reason;
    if(listings.status==="rejected")throw listings.reason;
  }
  const merged=new Map<string,LidlOffer>();
  for(const offer of rows){
    const existing=merged.get(offer.url);
    if(store==="Lidl")merged.set(offer.url,preferLidlOffer(existing,offer));
    else if(!existing||existing.price_status!=="current"&&offer.price_status==="current"||
      !existing.unit&&offer.unit&&existing.price===offer.price&&existing.price_status===offer.price_status)merged.set(offer.url,offer);
  }
  return [...merged.values()];
}
async function searchHoferListings(q:string){
  const base=SOURCES.hofer.base;
  const query=norm(q);
  const primary=CATEGORY_PAGES.find(entry=>entry.words.test(query))?.hofer;
  const fallback=/\b(?:strucka|namaz|nutella)\b/.test(query)
    ?"/izdelki/pekovski-izdelki-namazi-in-kosmici/k/1588161418378180"
    :productType(q)==="laundry"?"/izdelki/izdelki-za-dom-in-gospodinjstvo/k/1588161418378270":null;
  const vegetables=/\b(?:jusn\w* zelenjav\w*|zelenjav\w* za juho)\b/.test(query)?
    ["/izdelki/sadje-in-zelenjava/k/1588161418378150","/izdelki/zamrznjeni-izdelki/k/1588161418378220"]:[];
  const paths=new Set([primary,fallback,...vegetables,"/izdelki/vse-spuscene-cene/k/1588161418378360"]);
  const urls=[...paths].filter(Boolean).map(path=>base+path);
  const pages=await Promise.all(urls.map(readHoferCategory));
  if(pages.every(page=>!page.html))throw new Error("Hofer: javne kategorije trenutno nedosegljive");
  return pages.flatMap(({url,html})=>hoferGridOffers(html,url,q));
}
async function searchCatalogDetails(store:"Lidl"|"Hofer",q:string){
  const cfg=store==="Lidl"?SOURCES.lidl:SOURCES.hofer;
  const sitemap=cfg.base+cfg.endpoint;
  const dairy=store==="Hofer"&&["milk","butter","eggs"].includes(productType(q)??"");
  const categoryUrls=dairy?[
    cfg.base+"/izdelki/mleko-mlecni-izdelki-in-jajca/k/1588161418378170",
    cfg.base+"/izdelki/vse-spuscene-cene/k/1588161418378360"
  ]:[];
  const [sitemapResult,...categories]=await Promise.all([
    fetchPublic(sitemap).then(async response=>{
      if(!response.ok)throw new Error(store+" sitemap HTTP "+response.status);
      const xml=sitemap.endsWith(".gz")
        ?await new Response(response.body!.pipeThrough(new DecompressionStream("gzip"))).text()
        :await response.text();
      return {links:[...xml.matchAll(/<loc>([^<]+)<\/loc>/gi)].map(m=>m[1].trim()),error:null};
    }).catch(error=>({links:[],error})),
    ...categoryUrls.map(async url=>{
      const {html}=await readHoferCategory(url);
      return {links:await hoferCategoryLinks(url,html),error:null};
    })
  ]);
  const links=categories.flatMap(category=>category.links).concat(sitemapResult.links);
  if(!links.length&&sitemapResult.error)throw sitemapResult.error;
  const terms=discoveryTerms(q);
  if(!terms.length)return [];
  const path=store==="Hofer"?/^\/izdelek\/[a-z0-9-]+$/:/^\/p\/[a-z0-9-]+\/p\d+$/;

  const rankCandidate=candidateRanker(q,terms);
  const candidates=[...new Set(links)].flatMap(link=>{
    try{
      const url=new URL(link);
      if(url.origin!==cfg.base||!path.test(url.pathname))return [];
      const rank=rankCandidate(store==="Lidl"?url.pathname.replace(/\/p\d+$/,""):url.pathname);
      return rank?[{url:url.href,rank}]:[];
    }catch{return [];}
  }).sort((a,b)=>b.rank-a.rank);
  return await searchProductPages(store,candidates.map(p=>p.url),(html,url)=>{
    const p=structuredProducts(html)[0];
    if(typeof p?.name!=="string")return null;
    const brand=brandName(p.brand);
    const description=plainText(p.description??"");
    const isHofer=store==="Hofer";
    const visibleUnit=isHofer?plainText(html.match(/data-test="product-details__unit-of-measurement"[^>]*>([^<]*)/i)?.[1]??"").split("(")[0]:"";
    const weight=isHofer?[description,visibleUnit].filter(Boolean).join(" "):"";
    const size=isHofer&&diaperProduct(p.name)?diaperSize(description):null;
    const name=size?p.name+" – velikost "+size:isHofer&&productType(q)==="milk"?milkDisplayName(p.name,description):p.name;
    if(isHofer&&requestedDiaperSize(q)&&requestedDiaperSize(q)!==size)return null;
    if(!queryMatches(q,name,description,weight,brand??""))return null;
    const offers=Array.isArray(p.offers)?p.offers:p.offers?[p.offers]:[];
    const offer=offers.find((x:any)=>x["@type"]==="Offer"&&x.priceCurrency==="EUR");
    if(offer&&validity(offer.priceValidUntil).status==="expired")return null;
    const buyingArea=isHofer?html.match(/class="product-details__buying-area"([\s\S]*?)(?=<div class="(?:product-variant-dropdowns|product-details__information-wrapper))/i)?.[1]??"": "";
    const visible=buyingArea.match(/<span class="base-price__regular">\s*<span>\s*(\d+,\d{2})(?:\s|&nbsp;)*(?:€|&euro;)\s*<\/span>/i)?.[1];
    const price=visible?Number(visible.replace(",",".")):offer?.price;
    const result=makeOffer({store,name,description,weight,brand,price,image:p.image??pageImage(html),url,source:url});
    const regular=result&&visible&&price===Number(offer?.price)&&/\bTO NI AKCIJA\s*<\/div>/i.test(buyingArea);
    return regular?{...result,price_status:"current" as const,hofer_regular_price:true}:result;
  });
}
async function readHoferCategory(url:string){
  const html=await fetchPublic(url).then(r=>r.ok?r.text():"").catch(()=>"");
  return {url,html};
}
function hoferGridOffers(html:string,source:string,q:string){
  const out=[];
  const diaper=requestedDiaperSize(q);
  for(const card of html.matchAll(/<a href="(\/izdelek\/[a-z0-9-]+)" class="base-link product-tile__link[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)){
    const body=card[2];
    // This marker identifies the regular-price cards on Hofer's category pages.
    if(!body.includes("TO NI AKCIJA"))continue;
    const name=plainText(body.match(/<div class="product-tile__name"[^>]*>\s*<p[^>]*>([^<]*)/i)?.[1]??"");
    const brand=plainText(body.match(/<div class="product-tile__brandname"[^>]*>\s*<p[^>]*>([^<]*)/i)?.[1]??"");
    const weight=plainText(body.match(/class="product-tile__unit-of-measurement"[^>]*><p>([^<]*)/i)?.[1]??"")
      .replace(/\b(\d+)\s*[x×]\s*(?=kos\b)/i,"$1 ");
    const price=body.match(/<span class="base-price__regular">\s*<span>\s*(\d+,\d{2})(?:\s|&nbsp;)*(?:€|&euro;)\s*<\/span>/i)?.[1];
    if(!name||!price||diaper&&diaperSize(name)!==diaper||!queryMatches(q,name,"",weight,brand))continue;
    const offer=makeOffer({store:"Hofer",name,brand,weight,price:Number(price.replace(",",".")),image:body.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1],url:"https://www.hofer.si"+card[1],source});
    if(offer)out.push({...offer,price_status:"current" as const,hofer_regular_price:true});
  }
  return out;
}
async function hoferCategoryLinks(url:string,first:string){
  const category=new URL(url);
  const paths=[...first.matchAll(/href="([^"]+\?page=\d+)"/gi)].flatMap(m=>{
    try{
      const page=new URL(m[1],url);
      return page.origin===category.origin&&page.pathname===category.pathname?[page.href]:[];
    }catch{return [];}
  });
  const pages=[first,...(await Promise.all([...new Set(paths)].slice(0,4).map(readHoferCategory))).map(page=>page.html)];
  return pages.flatMap(html=>[...html.matchAll(/href="(\/izdelek\/[a-z0-9-]+)"/gi)].map(m=>category.origin+m[1]));
}

// SPAR search HTML streams Next.js records. Parse data only and use the detail
// page's EUR Offer for the price rather than the search card's promotion fields.
// React Flight text records can contain newlines and end directly before the
// next JSON record. Their hexadecimal length counts UTF-8 bytes.
function* sparFlightRecords(stream:string){
  const bytes=new TextEncoder().encode(stream);
  const decoder=new TextDecoder();
  let start=0;
  while(start<bytes.length){
    const colon=bytes.indexOf(58,start);
    if(colon<0)return;
    if(bytes[colon+1]===84){
      const comma=bytes.indexOf(44,colon+2);
      if(comma<0)return;
      const length=decoder.decode(bytes.subarray(colon+2,comma));
      if(!/^[a-f0-9]+$/i.test(length))return;
      start=comma+1+parseInt(length,16);
      continue;
    }
    const newline=bytes.indexOf(10,colon+1);
    const end=newline<0?bytes.length:newline;
    yield decoder.decode(bytes.subarray(start,end));
    start=end+1;
  }
}
function* sparProducts(html:string):Generator<Record<string,unknown>> {
  const chunks:string[]=[];
  for(const match of html.matchAll(/<script>self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)<\/script>/g)){
    chunks.push(JSON.parse(match[1]));
  }
  let models=0;
  for(const line of sparFlightRecords(chunks.join(""))){
    const record=line.match(/^[a-f0-9]+:([\[{].*)$/);
    if(!record||!line.includes('"CatalogProductModel"'))continue;
    let root:unknown;
    try{
      root=JSON.parse(record[1]);
    }catch{continue;}
    const pending:unknown[]=[root];
    while(pending.length){
      const value=pending.pop();
      if(!value||typeof value!=="object")continue;
      const p=value as Record<string,unknown>;
      if(p.__typename!=="CatalogProductModel"){
        const children=Object.values(value);
        for(let i=children.length-1;i>=0;i--)pending.push(children[i]);
        continue;
      }
      models++;
      if(p.isAvailable!==true||typeof p.name!=="string"||typeof p.slug!=="string"||!/^[a-z0-9-]+$/.test(p.slug))continue;
      yield p;
    }
  }
  if(!chunks.length||(!models&&html.includes("CatalogProductModel")))throw new Error("SPAR: neprepoznan izpis kataloga");
}
// The feed uses 22:00 UTC for midnight even on winter leaflet dates.
// Accept only complete trading days and two matching representations of a unit deal.
function sparPricing(p:Record<string,unknown>){
  const m=p.promotion as any;
  const list=p.promotions;
  const clear=m===null&&(list===null||Array.isArray(list)&&!list.length)
    &&p.promotionPricePerSubUnit===null&&p.previousPrice===null;
  if(clear)return {verifiedRegularPrice:true};
  if(!m||m.type!=="specialPrice"||!Array.isArray(list)||list.length!==1)return {};
  const v=list[0], price=v?.benefit?.value;
  if(v?.type!==m.type||v.isActive!==m.isActive||typeof m.isActive!=="boolean"||
    v.benefit?.type!=="unitPrice"||v.benefit.qty!=null||
    !Array.isArray(v.restrictions)||v.restrictions.length||!Array.isArray(v.conditions)||v.conditions.length||
    !Array.isArray(m.conditions)||m.conditions.length!==1||m.conditions[0]?.quantity!==0||
    typeof price!=="number"||price<=0||typeof p.price!=="number"||!(price<p.price)||m.conditions[0].price!==price||
    m.startDateTime!==v.startDateTime||m.endDateTime!==v.endDateTime||
    !/^\d{4}-\d{2}-\d{2}T22:00:00\.000[+]00:00$/.test(m.startDateTime)||
    !/^\d{4}-\d{2}-\d{2}T21:59:59\.000[+]00:00$/.test(m.endDateTime))return {};
  const start=Date.parse(m.startDateTime),end=Date.parse(m.endDateTime);
  if(!(end>start))return {};
  const from=new Date(start+7200000).toISOString().slice(0,10);
  const until=m.endDateTime.slice(0,10) as string;
  const today=slovenianDay.format(new Date());
  if(until<today||(!m.isActive&&from<=today))return {};
  return {verifiedRegularPrice:true,sparDeal:{price,from,until}};
}
const sparCoffeeCategories=new Set(["mleta kava kava v zrnu","kava v kapsulah","instant kava in kavovine","kave in kavni pripravki"]);
async function sparCoffeePage(page:number){
  const source="https://online.spar.si/search?name=kava&currentPage="+page;
  const response=await fetchPublic(source);
  if(!response.ok)throw new Error("Spar HTTP "+response.status);
  const html=await response.text();
  const pagination=html.replaceAll('\\"','"').match(/"pagination":\{"page":(\d+),"pages":(\d+)/);
  if(!pagination||Number(pagination[1])!==page)throw new Error("Spar: strani ni bilo mogoče potrditi");
  const offers=new Map<string,PriceOffer>();
  for(const p of sparProducts(html)){
    const category=Array.isArray(p.categories)&&p.categories.some(c=>sparCoffeeCategories.has(norm(c?.name)));
    const drink=/\b(?:ledena kava|kavni napitek|napitek s kavo|caffe latte)\b/.test(norm(String(p.name)));
    if(!category&&!drink)continue;
    const url="https://online.spar.si/p/"+p.slug;
    const weight=typeof p.subQty==="number"&&["KG","L"].includes(String(p.subUnit))?p.subQty+" "+String(p.subUnit).toLowerCase():undefined;
    const offer=makeOffer({store:"Spar",name:p.name,brand:p.brand,price:p.price,weight,...sparPricing(p),
      image:Array.isArray(p.photosUrl)?p.photosUrl[0]:null,url,source});
    if(offer)offers.set(url,offer);
  }
  return {offers:[...offers.values()],pages:Number(pagination[2]),page};
}
function sparProductPaths(html:string,q:string):string[]{
  const paths=new Set<string>();
  const milk=productType(q)==="milk";
  const requested=parseQuantity(q);
  const fat=q.match(/(\d+(?:[,.]\d+)?)\s*%/)?.[1]?.replace(",",".");
  for(const p of sparProducts(html)){
    const name=String(p.name);
    if(milk){
      const actual=parseQuantity(name);
      const actualFat=name.match(/(\d+(?:[,.]\d+)?)\s*%/)?.[1]?.replace(",",".");
      if(requested&&actual&&!sameQuantity(requested,actual))continue;
      if(fat&&actualFat&&Number(fat)!==Number(actualFat))continue;
    }
    paths.add("/p/"+p.slug);
  }
  return [...paths];
}
function sparDetail(html:string,url:string,q:string){
  const script=html.match(/<script\b[^>]*\bid="product-structured-data"[^>]*>([\s\S]*?)<\/script>/i);
  if(!script)return null;
  const p=JSON.parse(script[1]);
  const offer=p.offers;
  const price=offer?.priceSpecification?.price??offer?.price;
  const currency=offer?.priceSpecification?.priceCurrency??offer?.priceCurrency;
  if(p["@type"]!=="Product"||typeof p.name!=="string"||offer?.availability!=="https://schema.org/InStock"||currency!=="EUR")return null;
  const name=decodeHtml(p.name);
  const description=String(p.description??"");
  const weight=decodeHtml(description.match(/Neto količina<\/h3>\s*<p>([^<]*)<\/p>/i)?.[1]??"");
  const processing=decodeHtml(description.match(/Prehrambni tip artikla<\/h3>\s*<p>([^<]*)<\/p>/i)?.[1]??"");
  if(!queryMatches(q,name,processing,weight,brandName(p.brand)??""))return null;
  if(html.includes("CatalogProductModel")&&html.includes("self.__next_f.push([1,")){
    for(const model of sparProducts(html)){
      if(new URL(url).pathname!=="/p/"+model.slug||typeof model.price!=="number")continue;
      return makeOffer({store:"Spar",name,description:processing,weight,brand:p.brand,price:model.price,
        image:p.image??pageImage(html),url,source:url,...sparPricing(model)});
    }
  }
  // Repeated requests showed priceValidUntil advancing with the request time.
  return makeOffer({store:"Spar",name,description:processing,weight,brand:p.brand,price,image:p.image??pageImage(html),url,source:url});
}
function mercatorDetail(html:string,url:string,q:string){
  const title=html.match(/<h1 class="lib-analytics-product-name">([^<]*)<\/h1>/i)?.[1];
  // Only the visible package price. Ignore cards, old prices, unit rates and
  // analytics values that can still be present when a product cannot be bought.
  const price=html.match(/<div class="price-box\s*">\s*<span class="price">\s*(\d+,\d{2})\s*€\s*<\/span>/i)?.[1];
  if(!title||!price||!html.includes('data-analytics-label="AddToCartProductPage"'))return null;
  const name=decodeHtml(title).trim();
  if(!queryMatches(q,name))return null;
  const product=structuredProducts(html)[0];
 return makeOffer({store:"Mercator",name,brand:product?.brand,price:price.replace(",","."),image:product?.image??pageImage(html),url,source:url});
}
const mercatorOnline="https://mercatoronline.si";

function mercatorGridOffer(row:any,rolls:boolean|"all"=false){
  const data=row?.data;
  const name=typeof data?.name==="string"?plainText(data.name):"";
  const path=typeof row?.url==="string"?row.url:"";
  if(row?.type!=="product"||!name||(rolls!=="all"&&(rolls?!breadRoll(name):productType(name)!=="laundry"))||!/^\/izdelek\/\d+\/[a-z0-9-]+\/?$/.test(path))return null;
  const url=mercatorOnline+path;
  const normal=Number(data.normal_price),current=Number(data.current_price);
  if(!(current>0&&Number.isFinite(current)))return null;
  // A search price may be personalized. Only a dated public markdown can override the normal price.
  const today=slovenianDay.format(new Date()).replaceAll("-","");
  const discounts=Array.isArray(data.discounts)?data.discounts:[];
  const validDiscount=(entry:any)=>entry?.group_type==="other"&&!entry.coupon&&!entry.clubs&&!entry.clubs_array&&
    /^\d{14}$/.test(entry.valid_from)&&/^\d{14}$/.test(entry.valid_to)&&
    entry.valid_from.slice(0,8)<=today&&today<=entry.valid_to.slice(0,8);
  const markdown=discounts.find((entry:any)=>validDiscount(entry)&&entry.marker_code==="11"&&
    Number(entry.discount_price)===current&&current<normal);
  const bulk=discounts.find((entry:any)=>validDiscount(entry)&&entry.marker_code==="100"&&
    typeof entry.hover_text==="string"&&/ob nakupu \d+ izdelkov ali več/i.test(entry.hover_text));
  const offer=makeOffer({
    store:"Mercator",name,brand:data.brand_name,price:markdown||!Number.isFinite(normal)||normal<=0?current:normal,
    regularPrice:normal,priceValidUntil:markdown?.valid_to.replace(/^(\d{4})(\d{2})(\d{2}).*$/,"$1-$2-$3"),
    promotion:Boolean(markdown),verifiedRegularPrice:Number.isFinite(normal)&&normal>0,image:row.mainImageSrc,url,source:mercatorOnline+"/brskaj"
  });
  return offer&&{...offer,url,detergent_form:detergentForm(name),promotion_note:bulk?plainText(bulk.hover_text):null};
}

async function searchMercatorLaundry(query:string){
  // This is the public product grid used by Mercator's own search. Fetch one desktop-sized page.
  const required=laundryTerms(query);
  const form=detergentForm(query);
  const general=["detergent za pranje perila",...required].join(" ");
  const term=form==="powder"?["pralni prašek",...required].join(" "):
    form==="capsules"?["pralne kapsule",...required].join(" "):general;
  const load=(term:string)=>mercatorGrid(term,required);
  const rows=await load(term||query);
  return rows.length||term===general?rows:await load(general);
}

async function mercatorGrid(search:string,required:string[],rolls=false){
  const endpoint=mercatorOnline+"/products/browseProducts/getProducts";

    const parameters=new URLSearchParams({limit:"100",offset:"0",from:"0","filterData[search]":search});
    const response=await fetchPublic(endpoint+"?"+parameters,{"X-Requested-With":"XMLHttpRequest"});
    if(!response.ok)throw new Error("Mercator HTTP "+response.status);
    const data=await response.json();
    if(!Array.isArray(data?.products))throw new Error("Mercator: neprepoznan izpis iskanja");
    const offers=new Map<string,NonNullable<ReturnType<typeof mercatorGridOffer>>>();
    for(const row of data.products.slice(0,100)){
      const offer=mercatorGridOffer(row,rolls);
      if(!offer)continue;
      const words=new Set(norm(offer.name+" "+(offer.brand??"")).split(" "));
      if(required.every(word=>words.has(word)))offers.set(offer.url,offer);
    }
    return [...offers.values()];
}

function laundrySubstitute(query:string,offer:NonNullable<ReturnType<typeof mercatorGridOffer>>){
  const requested=detergentForm(query);
  const form=offer.detergent_form;
  const reason=requested!==form&&requested?
    (form==="powder"?"Pralni prašek":form==="liquid"?"Tekoči detergent":form==="capsules"?"Pralne kapsule":"Oblika ni navedena"):
    "Drugačno ali neznano pakiranje";
  return {...offer,eligible_for_basket:false,substitution_reason:reason,match_score:requested===form?90:70};
}

function discoveryTerms(q:string){
  const kind=productType(q);
  if(greekYogurt(q))return ["jogurt"];
  if(kind==="milk")return ["mleko"];
  if(kind==="butter")return searchWords(q).length>1?searchWords(q):["maslo"];
  if(kind==="butter-spread")return ["masleni","namaz"];
  if(kind==="poli")return ["poli"];
  if(kind==="beer")return searchWords(q);
  if(kind==="laundry"){
    const form=detergentForm(q);
    const label=form==="powder"?["pralni","prašek"]:form==="liquid"?["tekoči","detergent"]:
      form==="capsules"?["kapsule","za","pranje","perila"]:["detergent","za","pranje","perila"];
    return [...label,...laundryTerms(q)];
  }
  if(kind==="eggs")return ["jajca"];
  if(kind==="diapers")return ["plenice"];
  if(hazelnutSpreadQuery(q))return ["lešnikov","namaz"];
  return searchWords(q);
}
function candidateRanker(q:string,terms:string[],target=parseQuantity(q)){
  const kind=productType(q);
  const hazelnut=hazelnutSpreadQuery(q),greek=greekYogurt(q);
  const wanted=terms.map(matchingText);
  const diaper=kind==="diapers"?requestedDiaperSize(q):null;
  const diaperWords=kind==="diapers"?searchWords(q):[];
  const laundryForm=kind==="laundry"?detergentForm(q):null;
  const laundryWords=kind==="laundry"?laundryTerms(q):[];
  const requestedMilk=kind==="milk"?milkType(q,"uht"):null;
  const fat=q.match(/(\d+(?:[,.]\d+)?)\s*%/)?.[1]?.replace(/[,.]/," ");
  return (path:string)=>{
    const slug=matchingText(path.split("/").pop()??"");
    const words=" "+slug+" ";
    const contains=(word:string)=>words.includes(" "+word+" ");
    if(kind==="diapers"){
      if(!/\b(?:plenice|plenicke|diapers|nappies)\b/.test(slug)||!diaperProduct(slug))return 0;
      const observed=diaper?diaperSize(slug):null;
      if(diaper&&observed&&diaper!==observed)return 0;
      return 1+Number(Boolean(diaper&&observed===diaper))*5+diaperWords.filter(contains).length;
    }
    if(kind==="laundry"){
      if(!/\b(?:detergent\w*|prasek|praln\w*|prah\w*|gel|kapsul\w*)\b/.test(slug)||productType(slug)!=="laundry")return 0;
      const observed=laundryForm?detergentForm(slug):null;
      if(laundryForm&&observed&&laundryForm!==observed)return 0;
      return 1+Number(Boolean(laundryForm&&laundryForm===observed))*3+laundryWords.filter(contains).length;
    }
    if(greek){
      if(!contains("jogurt")||!greekYogurt(slug))return 0;
      const size=target?parseQuantity(path):null;
      if(!target||!size||size.unit!==target.unit||size.count!==target.count)return 1;
      return 2+1/(1+Math.abs(size.amount-target.amount)*1000);
    }
    const hits=wanted.filter(contains).length;
    if(hazelnut&&hazelnutSpread(slug))return 3;
    if(!hits)return 0;
    const type=requestedMilk?milkType(slug):null;
    if(type&&type!==requestedMilk)return 0;
    return hits+(type?2:0)+(fat&&contains(fat)?4:0);
  };
}

let mercatorProducts:{until:number;paths:Promise<string[]>}|undefined;
function mercatorProductPaths(){
  if(mercatorProducts&&mercatorProducts.until>Date.now())return mercatorProducts.paths;
  const paths=(async()=>{
    const response=await fetchPublic(mercatorOnline+"/sitemap.xml");
    if(!response.ok)throw new Error("Mercator HTTP "+response.status);
    const xml=await response.text();
    const result=[...xml.matchAll(/<loc>\s*https:\/\/mercatoronline\.si(\/izdelek\/\d+\/[a-z0-9-]+)\s*<\/loc>/gi)].map(match=>match[1]);
    if(!result.length)throw new Error("Mercator: zemljevid nima povezav do izdelkov");
    return [...new Set(result)];
  })().catch(error=>{mercatorProducts=undefined;throw error;});
  mercatorProducts={until:Date.now()+5*60*1000,paths};
  return paths;
}
async function searchRetailer(store:"Spar"|"Mercator",q:string,target=parseQuantity(q)){
  const spar=store==="Spar";
  const base=spar?"https://online.spar.si":"https://mercatoronline.si";
  const terms=discoveryTerms(q);
  if(!terms.length)return [];
  const variants=productSpellings(greekYogurt(q)?"grški":terms.join(" "));
  if(spar&&productType(q)==="laundry"&&detergentForm(q)==="liquid")variants.push(["gel za pranje",...laundryTerms(q)].join(" "));
  let paths:string[];
  if(spar){
    const pages=await Promise.allSettled(variants.map(async term=>{
      const response=await fetchPublic(base+"/search?name="+encodeURIComponent(term));
      if(!response.ok)throw new Error("Spar HTTP "+response.status);
      return sparProductPaths(await response.text(),q);
    }));
    if(pages.every(page=>page.status==="rejected"))throw pages[0].reason;
    paths=[...new Set(pages.flatMap(page=>page.status==="fulfilled"?page.value:[]))];
  }else paths=await mercatorProductPaths();
  const rankCandidate=candidateRanker(q,terms,target);
  const candidates=paths.map(path=>({path,rank:rankCandidate(path)}))
    .filter(p=>p.rank>0).sort((a,b)=>b.rank-a.rank).slice(0,12);
  const parse=spar?sparDetail:mercatorDetail;
  const out=[];
  let failures=0;
  for(let i=0;i<candidates.length;i+=4){
    const results=await Promise.allSettled(candidates.slice(i,i+4).map(async ({path})=>{
      const url=base+path;
      const page=await fetchPublic(url);
      if(page.status===404||page.status===410)return null;
      if(!page.ok)throw new Error(store+" HTTP "+page.status);
      return parse(await page.text(),url,q);
    }));
    for(const result of results){
      if(result.status==="rejected")failures++;
      else if(result.value)out.push(result.value);
    }
  }
  if(failures&&!out.length)throw new Error(store+": neuspešen dostop do strani izdelkov ("+failures+")");
  return out;
}
function substitutionFor(query:string):Substitution|null {
 const type=productType(query);
 const quantity=parseQuantity(query);
 if(type==="milk"&&quantity&&milkType(query,"uht")){
   const fat=query.match(/(\d+(?:[,.]\d+)?)\s*%/);
   if(fat){
     const target=Number(fat[1].replace(",","."));
     return {query:query.replace(fat[0]," ").replace(/\bm[.\s]*m\./i," ").trim(),reason:"Drugačen delež maščobe",rank:offer=>{
       const value=offer.name.match(/(\d+(?:[,.]\d+)?)\s*%/)?.[1];
       const difference=Math.abs(Number(value?.replace(",","."))-target);
       return difference>0?difference:Infinity;
     }};
   }
 }
 return null;
}

type Substitution={query:string;reason:string;rank:(offer:any)=>number};
function brandSubstitution(query:string):Substitution|null{
 const kind=productType(query);
 const rules=[
   {valid:kind==="diapers",brand:/\b(pampers|lupilu|mamia|violeta|babylove|bella happy|toujours)\b/i},
   {valid:kind==="eggs",brand:/\b(jata|agragold)\b/i},
   {valid:kind==="laundry",brand:/\b(ariel|persil|tandil|formil|frosch|denkmit|faks|duel|perwoll)\b/i},
   {valid:kind==="milk"||kind==="butter"||/\bjogurt\b/.test(norm(query)),
     brand:/\b(lyttos|pilos|milfina|zbregov|dukat|president|pomursko|alpsko|mu)\b/i},
   {valid:/\bkava\b/.test(norm(query))&&/\b(mleta|zrnju|instant)\b/.test(norm(query)),
     brand:/\b(barcaff[eéè]|lavazza|jacobs|dallmayr|franck|bellarom|barissimo)\b/i},
   {valid:!!lidlAlias(query),brand:/\b(floralys|kokett|violeta|sensodyne|colgate|dentalux|subrina|nivea)\b/i},
 ];
 const rule=rules.find(row=>row.valid&&row.brand.test(query));
 const brand=rule?.brand.exec(query)?.[0];
 if(!brand)return null;
 let relaxed=withoutPackaging(query.replace(brand," "));
 if(kind==="diapers"){
   relaxed=relaxed.replace(/\b(?:premium care|active baby|baby dry|premium)\b/gi," ").replace(/\s+/g," ").trim();
 }
 if(!relaxed||!discoveryTerms(relaxed).length)return null;
 const expected=parseQuantity(query);
 if(expected&&expected.amount<=0)return null;
 const matchesBrand=new RegExp("\\b"+norm(brand)+"\\b");
 return {query:relaxed,reason:"Druga znamka",rank:offer=>{
   if(matchesBrand.test(norm(offer.name+" "+(offer.brand??""))))return Infinity;
   const actual=parseQuantity(offer.unit);
   if(expected&&(!actual||actual.unit!==expected.unit))return Infinity;
   return 0.3+(expected&&actual?Math.min(0.45,Math.abs(actual.amount-expected.amount)/expected.amount):0);
 }};
}


type ProductFamily={vocabulary:RegExp;terms:string[];exclude:RegExp;reason:string};
const productFamilies:ProductFamily[]=[
 {vocabulary:/\b(?:salam[aeoi]|narezek|narezki|narezka)\b/,
  terms:["salama","narezek","Poli narezek"],exclude:/\b(?:sendvic\w*|pic[aeo]|pizz\w*|solat\w*|sirni|sir|zelenjavni|sadni|ribji|cokoladn\w*)\b/,
  reason:"Salame in mesni narezki"},
 {vocabulary:/\b(?:testenin[ae]|makaron[ie]|fusilli|peresniki|penne|spirale|spageti|spaghetti)\b/,
  terms:["testenine","makaroni"],exclude:/\b(?:solat\w*|juha|omaka|zlica|posoda)\b/,
  reason:"Druga oblika testenin"},
 {vocabulary:/\b(?:drobtine|drobtinice|prezle)\b/,
  terms:["drobtine","prezle"],exclude:/\b(?:paniran\w*|ocvrt\w*|zrez\w*)\b/,
  reason:"Drobtine za paniranje"},
];
function familyAlternatives(query:string):Substitution[]{
 const text=norm(withoutPackaging(query));
 const family=productFamilies.find(f=>f.vocabulary.test(text)&&!f.exclude.test(text));
 if(!family)return [];
 const qualifiers=searchWords(text.replace(family.vocabulary," "));
 return family.terms.filter(term=>norm(term)!==norm(query)).map(term=>({
  query:term,reason:family.reason,rank:offer=>{
   const title=norm(offer.name);
   if(!family.vocabulary.test(title)||family.exclude.test(title))return Infinity;
   const words=new Set(norm(title+" "+(offer.brand??"")).split(" "));
   if(!qualifiers.every(word=>words.has(word)))return Infinity;
   const target=parseQuantity(query);
   if(target&&!sameQuantity(target,parseQuantity(offer.unit)))return Infinity;
   return norm(term)==="poli narezek"&&words.has("poli")?0.22:0.35;
  }
 }));
}


function productSubstitution(query:string):Substitution|null{
 if(matchingText(query)==="papirnatebrisace")return {
   query:"Kuhinjske brisače",reason:"Kuhinjske papirnate brisače",
   rank:o=>/\b(?:list|rol)\w*/.test(norm(o.unit??""))&&!/\b(?:tekstil\w*|bombaz\w*|lanene|mikrovlak\w*)\b/.test(norm(o.name))?0.25:Infinity
 };
 if(breadRoll(query)&&norm(query)!=="strucka")return {
   query:"Štručka",reason:"Druga vrsta ali pakiranje štručke",rank:o=>breadRoll(o.name)?0.35:Infinity
 };
 if(nutellaQuery(query))return {
   query:"Lešnikov namaz",reason:"Čokoladno-lešnikov namaz druge znamke",
   rank:offer=>hazelnutSpread(offer.name,offer.brand)&&!/\bnutella\b/.test(norm(offer.name+" "+(offer.brand??"")))?0.45:Infinity
 };
 return null;
}

function hoferSubstitution(query:string):Substitution|null{
 if(productType(query)==="poli"&&poliForm(query)==="sliced"){
   return {query:"Piščančje prsi",reason:"Piščančji narezek druge znamke",
     rank:offer=>offer.url===SOURCES.hofer.base+"/izdelek/no-brand-piscancje-prsi-000000000000310835"?0.45:Infinity};
 }
 return null;
}

function hoferLaundryAlternative(query:string):Substitution|null{
  if(productType(query)!=="laundry"||!detergentForm(query))return null;
  return {query:["Detergent za pranje perila",...laundryTerms(query)].join(" "),
    reason:"Detergent za perilo – oblika ni navedena",
    rank:offer=>productType(offer.name)==="laundry"&&!offer.detergent_form?0.55:Infinity};
}

function typeSubstitution(query:string){
 const kind=productType(query);
 if(kind==="poli"&&poliForm(query))return {
   query:"Poli",reason:poliForm(query)==="sliced"?"V kosu":"Narezano",
   rank:(offer:any)=>productType(offer.name)==="poli"&&poliForm(offer.name)&&poliForm(offer.name)!==poliForm(query)?0.25:Infinity
 };
 if(kind==="butter"||kind==="butter-spread")return {
   query:kind==="butter"?"Masleni namaz":"Maslo",reason:"Druga vrsta izdelka",
   rank:(offer:any)=>productType(offer.name)===(kind==="butter"?"butter-spread":"butter")?0.45:Infinity
 };
 return null;
}
function laundrySubstitutions(query:string){
 const requested=detergentForm(query);
 if(productType(query)!=="laundry"||!requested)return [];
 const required=laundryTerms(query);
 return [
   {form:"powder",label:"pralni prašek",reason:"Pralni prašek"},
   {form:"liquid",label:"tekoči detergent",reason:"Tekoči detergent"},
   {form:"capsules",label:"kapsule za pranje perila",reason:"Pralne kapsule"},
 ].filter(rule=>rule.form!==requested).map(rule=>({
   query:[rule.label,...required].join(" "),reason:rule.reason,
   rank:(offer:any)=>(offer.detergent_form??detergentForm(offer.name,offer.unit??""))===rule.form?0.45:Infinity
 }));
}
function withoutPackaging(query:string){
 return query.replace(/\b\d+(?:[,.]\d+)?\s*(?:kg|g|ml|cl|dl|l)\s*[x×]\s*\d+\b|\b\d+\s*(?:pieces\b|\/\s*1\b)/i," ")
   .replace(measuredPackage," ").replace(/\s+/g," ").trim();
}
function packageSubstitution(query:string):Substitution|null{
 const target=parseQuantity(query);
 if(!target||target.amount<=0)return null;
 const relaxed=withoutPackaging(query);
 if(relaxed===query||!discoveryTerms(relaxed).length)return null;
 const eggs=productType(query)==="eggs";
 return {query:relaxed,reason:"Druga velikost pakiranja",rank:(offer:any)=>{
   const size=parseQuantity(offer.unit);
   if(!size||size.unit!==target.unit||sameQuantity(target,size))return Infinity;
   if(eggs&&/\b(?:testenine|rezanci|namaz|sendvic|pecivo)\b/.test(norm(offer.name)))return Infinity;
   const difference=Math.abs(size.amount-target.amount)/target.amount;
   return Math.min(0.85,difference+(size.count!==target.count?0.1:0));
 }};
}
function batterySubstitution(query:string){
 if(!/\bbaterij\w*\s+aa\b/.test(norm(query)))return null;
 return {query:query.replace(/\baa\b/i,"").trim(),reason:"Različica ni določena – preveri, da izbereš AA",rank:(offer:any)=>
   ["mixed","unknown"].includes(offer.battery_variant)?0.4:Infinity};
}

const slovenianDay=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Ljubljana",year:"numeric",month:"2-digit",day:"2-digit"});
const couponSources={
  Spar:"https://www.spar.si/promocije-in-projekti/aktualne-promocije",
  Mercator:"https://www.mercator.si/akcije-in-ugodnosti/novo-ta-vikend-dobite-vec/",
  "Tuš":"https://www.tus.si/katalog/",
};
type CouponStore=keyof typeof couponSources;
type Coupon={id:string;dates:string[];kind:"item"|"basket"|"credit";rate:number;minimum:number;maximumRate?:number;eligibility?:string;source:string};

function printedCouponDates(text:string):string[]{
  const matches=[...text.matchAll(/\b(\d{1,2})\s*\.\s*(\d{1,2})\s*\.(?:\s*(20\d{2}))?/g)];
  const lastYear=matches.findLast(match=>match[3])?.[3];
  if(!lastYear||matches.length>7)return [];
  const checked=matches.flatMap((match,index)=>{
    const next=matches.slice(index).find(date=>date[3]);
    const month=Number(match[2]),day=Number(match[1]);
    const year=Number(match[3]??next?.[3]??lastYear)-(!match[3]&&next&&month>Number(next[2])+6?1:0);
    const date=new Date(Date.UTC(year,month-1,day));
    return date.getUTCMonth()===month-1&&date.getUTCDate()===day?[date.toISOString().slice(0,10)]:[];
  });
  return [...new Set(checked)].sort();
}
function readSparCoupons(html:string):Coupon[]{
  const coupons:Coupon[]=[];
  for(const match of html.matchAll(/<p\b[^>]*class="[^"]*contentslider25-card__title[^"]*"[^>]*>([\s\S]*?)<\/p>([\s\S]{0,700}?)href="(\/promocije-in-projekti\/tisk-kuponov\/kupon-(10|25))"/gi)){
    const dates=printedCouponDates(plainText(match[1]));
    const item=match[4]==="25";
    if(!dates.length)continue;
    // The adjacent image alternative text identifies both the offer and its minimum spend.
    const tile=html.slice(Math.max(0,(match.index??0)-9000),match.index);
    const alt=[...tile.matchAll(/\balt="([^"]+)"[^>]*>/gi)].at(-1)?.[1]??"";
    if(item?!/25\s*%.*en izdelek/i.test(alt):!/10\s*%.*celoten nakup.*nad\s*30/i.test(alt))continue;
    coupons.push({id:item?"spar-item":"spar-basket",dates,kind:item?"item":"basket",rate:item?0.25:0.10,
      minimum:item?0:30,source:new URL(match[3],couponSources.Spar).href});
  }
  if(!coupons.length)throw new Error("SPAR: objave kuponov ni bilo mogoče potrditi");
  return coupons;
}
function readMercatorCoupons(html:string):Coupon[]{
  const text=plainText(html).replace(/\s+\./g,".");
  const offer=text.match(/Ta konec tedna,?\s+(.{0,180}?)\s*,?\s*lahko izberete svoj popust\s*:\s*(.{0,550}?)(?:Ta vikend pa|Koda za|Nazaj na)/i);
  if(!offer)throw new Error("Mercator: vikend ponudbe ni bilo mogoče potrditi");
  const dates=printedCouponDates(offer[1]);
  const coupons:Coupon[]=[];
  if(dates.length&&/25\s*%.*preostalega dela košarice.*nad\s*5\s*€/i.test(offer[2])){
    coupons.push({id:"mercator-item",dates,kind:"item",rate:0.25,minimum:5,source:couponSources.Mercator});
  }
  if(dates.length&&/10\s*%.*celoten nakup.*nad\s*30\s*€.*izdelke v akciji/i.test(offer[2])){
    coupons.push({id:"mercator-basket",dates,kind:"basket",rate:0.10,minimum:30,source:couponSources.Mercator});
  }
  if(!coupons.length)throw new Error("Mercator: pogojev kuponov ni bilo mogoče potrditi");
  return coupons;
}

type CouponPageText={str:string;x:number;y:number;width:number};
function readTusCouponPage(text:CouponPageText[],source:string):Coupon[]{
  const found=new Map<string,Coupon>();
  for(const line of text){
    const words=norm(line.str);
    const credit=words.includes("nakupa vam vrnemo");
    if(!credit&&!words.includes("za izdelek po vasi izbiri"))continue;
    const nearby=text.filter(part=>
      Math.abs(part.x+part.width/2-line.x-line.width/2)<76&&part.y>=line.y-16&&part.y<=line.y+108
    ).sort((a,b)=>Math.round(b.y)-Math.round(a.y)||a.x-b.x);
    const label=[...new Set(nearby.map(part=>part.str))].join(" ");
    if(credit?(!/10\s*[-–]\s*99\s*%/.test(label)||!(/nad\s*30\s*€/.test(label))):!(/\b25\s*%/.test(label)))continue;
    const dates=printedCouponDates(nearby.filter(part=>part.y>line.y+20).map(part=>part.str).join(" "));
    if(!dates.length)continue;
    const id=credit?"tus-credit":"tus-item";
    const merged=[...new Set([...(found.get(id)?.dates??[]),...dates])].sort();
    found.set(id,{id,dates:merged,kind:credit?"credit":"item",rate:credit?0.10:0.25,minimum:credit?30:0,
      ...(credit?{maximumRate:0.99,eligibility:"regular"}:{}),source});
  }
  return [...found.values()];
}
async function cataloguePdf(url:string){
  const limit=30*1024*1024,chunkSize=256*1024;
  const response=await fetchPublic(url,{Range:"bytes=0-"+(chunkSize-1)});
  if(!response.ok)throw new Error("Tuš: katalog ni dosegljiv");
  if(response.status===200){
    const length=Number(response.headers.get("content-length"));
    if(length>limit)throw new Error("Tuš: katalog je prevelik");
    if(length>0)return await getDocumentProxy(new Uint8Array(await response.arrayBuffer()));
    const reader=response.body?.getReader();
    if(!reader)throw new Error("Tuš: katalog je prazen");
    const chunks:Uint8Array[]=[];
    let size=0;
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>limit){await reader.cancel();throw new Error("Tuš: katalog je prevelik");}
      chunks.push(value);
    }
    const pdf=new Uint8Array(size);
    let offset=0;
    for(const chunk of chunks){pdf.set(chunk,offset);offset+=chunk.length;}
    chunks.length=0;
    return await getDocumentProxy(pdf);
  }
  const total=Number(response.headers.get("content-range")?.match(/^bytes 0-\d+\/(\d+)$/)?.[1]);
  if(response.status!==206||!(total>0&&total<=limit))throw new Error("Tuš: velikost kataloga ni znana");
  const {PDFDataRangeTransport}=await getResolvedPDFJS();
  const initial=new Uint8Array(await response.arrayBuffer());
  const transport=new PDFDataRangeTransport(total,initial);
  let rejectRange:(reason:unknown)=>void;
  const rangeFailure=new Promise<never>((_,reject)=>{rejectRange=reject});
  transport.requestDataRange=(start,end)=>{
    void (async()=>{
      const part=await fetchPublic(url,{Range:"bytes="+start+"-"+(end-1)});
      const expected="bytes "+start+"-"+(end-1)+"/"+total;
      if(part.status!==206||part.headers.get("content-range")!==expected){
        await part.body?.cancel();
        throw new Error("Tuš: del kataloga ni dosegljiv");
      }
      const bytes=new Uint8Array(await part.arrayBuffer());
      if(bytes.length!==end-start)throw new Error("Tuš: nepopoln prenos kataloga");
      transport.onDataRange(start,bytes);
    })().catch(rejectRange);
  };
  const {getDocument}=await getResolvedPDFJS();
  const task=getDocument({range:transport,rangeChunkSize:chunkSize,disableAutoFetch:true,disableStream:true,isEvalSupported:false});
  return {task,rangeFailure};
}

async function readTusCoupons(html:string):Promise<Coupon[]>{
  const links=[...new Set([...html.matchAll(/https:\/\/www\.tus\.si\/app\/uploads\/catalogues\/[a-z0-9_.-]+\.pdf/gi)].map(match=>match[0]))];
  const today=slovenianDay.format(new Date());
  const editions=[...html.matchAll(/<a href="(https:\/\/www\.tus\.si\/app\/uploads\/catalogues\/[a-z0-9_.-]+\.pdf)"[^>]*>[^<]*<\/a>([\s\S]{0,400}?)<\/li>/gi)]
    .flatMap(match=>{
      if(!/AKCIJSKI KATALOG/i.test(match[2]))return [];
      const dates=[...match[2].matchAll(/<time datetime="(\d{4}-\d{2}-\d{2})">/g)].map(date=>date[1]);
      return dates.length===2&&today<=dates[1]?[{url:match[1],from:dates[0]}]:[];
    })
    .sort((a,b)=>Number(b.from<=today)-Number(a.from<=today)||b.from.localeCompare(a.from));
  const url=editions[0]?.url??links.filter(link=>/_akcij(?:a_|ski_letak_)/i.test(link)).at(-1);
  if(!url)throw new Error("Tuš: akcijskega kataloga ni bilo mogoče potrditi");
  const document=await cataloguePdf(url);
  const bracket=<T>(operation:Promise<T>)=>"task" in document?Promise.race([operation,document.rangeFailure]):operation;
  try{
    const pdf="task" in document?await bracket(document.task.promise):document;
    const coupons=new Map<string,Coupon>();
    for(const number of [...new Set([pdf.numPages,Math.max(1,pdf.numPages-1),1,Math.min(2,pdf.numPages)])]){
      const page=await bracket(pdf.getPage(number));
      const data=await bracket(page.getTextContent());
      const items=data.items.flatMap(item=>"str" in item&&item.str.trim()?[{
        str:item.str.trim(),x:item.transform[4],y:item.transform[5],width:item.width
      }]:[]);
      for(const coupon of readTusCouponPage(items,url+"#page="+number)){
        const old=coupons.get(coupon.id);
        coupons.set(coupon.id,old?{...old,dates:[...new Set([...old.dates,...coupon.dates])].sort()}:coupon);
      }
      if(coupons.size>=2)break;
    }
    if(!coupons.size)throw new Error("Tuš: datumi kuponov v katalogu niso prepoznavni");
    return [...coupons.values()];
  }finally{
    if("task" in document)await document.task.destroy();
    else await document.destroy();
  }
}
const couponCache=new Map<CouponStore,{until:number;promise:Promise<Coupon[]>}>();
async function confirmedCoupons(store:CouponStore){
  const cached=couponCache.get(store);
  if(cached&&cached.until>Date.now())return await cached.promise;
  const promise=(async()=>{
    const response=await fetchPublic(couponSources[store]);
    if(!response.ok)throw new Error("Vir kuponov ni dosegljiv");
    const html=await response.text();
    if(store==="Spar")return readSparCoupons(html);
    if(store==="Mercator")return readMercatorCoupons(html);
    return await readTusCoupons(html);
  })();
  couponCache.set(store,{until:Date.now()+60*60*1000,promise});
  try{return await promise;}
  catch(error){
    couponCache.set(store,{until:Date.now()+5*60*1000,promise});
    throw error;
  }
}
async function couponResponse(){
  const entries=Object.keys(couponSources) as CouponStore[];
  const results=await Promise.allSettled(entries.map(confirmedCoupons));
  const stores=Object.fromEntries(entries.map((store,index)=>{
    const result=results[index];
    return [store,result.status==="fulfilled"?{available:true,coupons:result.value}:{available:false,coupons:[]}];
  }));
  return new Response(JSON.stringify({stores,checked_at:new Date().toISOString()}),{headers:{...jsonHeaders,"Cache-Control":"no-store"}});
}

const notebookRetailers:Record<string,string>={Lidl:"lidl",Hofer:"hofer",Spar:"spar","Tuš":"tus",Mercator:"mercator",Eurospin:"eurospin"};
const retailerNotebookHosts=new Set([
 "www.lidl.si","www.hofer.si","letaki.hofer.si","www.spar.si","online.spar.si","www.tus.si",
 "hitrinakup.com","www.mercator.si","mercatoronline.si","www.eurospin.si"
]);
function notebookSource(value:unknown){
 if(typeof value!=="string"||value.length>800)return null;
 try{
  const url=new URL(value);
  if(url.protocol!=="https:"||!retailerNotebookHosts.has(url.hostname)||url.username||url.password||url.port)return null;
  url.search="";url.hash="";
  return url.href;
 }catch{return null;}
}
function notebookDate(value:unknown){
 if(typeof value!=="string")return null;
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
 const epoch=Date.parse(value);
 return Number.isFinite(epoch)?slovenianDay.format(new Date(epoch)):null;
}
function notebookObservations(rows:PriceOffer[]){
 return rows.flatMap((offer:LidlOffer)=>{
  const retailer=notebookRetailers[offer.store];
  const source=notebookSource(offer.source)??notebookSource(offer.url);
  if(!retailer||!source||!offer.name||!Number.isFinite(offer.price)||offer.price<=0||offer.price>=10000000)return [];
  const pack=parseQuantity(offer.unit??"");
  const base={
   retailer_id:retailer,product_name:offer.name.slice(0,160),brand:offer.brand?.slice(0,100)??null,
   packaging:(offer.unit??"").slice(0,100),product_variant:(offer.lidl_variant??"").slice(0,100),
   quantity_value:pack?.amount??null,quantity_unit:pack?.unit??null,
   product_url:notebookSource(offer.url),source_url:source,checked_at:offer.checked_at,image_url:offer.image_url,
   source_kind:new URL(source).hostname==="letaki.hofer.si"||/\/l\/sl\/katalog\/|\/c\/|\/letak_|\/katalog\//.test(new URL(source).pathname)?"catalogue":"website",
   valid_from:notebookDate(offer.available_from??offer.price_valid_from),valid_until:notebookDate(offer.available_until??offer.price_valid_until)
  };
  const unitPrice=(price:number)=>pack&&price/pack.amount>=0.00005?price/pack.amount:null;
  const saved=[];
  const priceRole=offer.listed_promotion?"promotion":base.valid_until?"limited":
   offer.hofer_regular_price||offer.verified_regular_price?"regular":"observed";
  if(!offer.lidl_plus_only)saved.push({
   ...base,price_eur:offer.price,regular_price_eur:offer.regular_price,unit_price_eur:unitPrice(offer.price),
   price_kind:"public",price_status:offer.available_from?"upcoming":offer.price_status,price_role:priceRole,
   regular_price_verified:offer.verified_regular_price,discount_percent:offer.lidl_discount_percent,
   conditions:[offer.coupon_condition,offer.promotion_note].filter(Boolean).join(" · ")||null,
   minimum_quantity:offer.minimum_quantity
  });
  const deal=offer.spar_deal;
  // Keep conditional prices outside the automatic public basket.
  if(retailer==="spar"&&deal)saved.push({
   ...base,price_eur:deal.price,regular_price_eur:offer.price,unit_price_eur:unitPrice(deal.price),
   price_kind:"loyalty",price_status:deal.from>slovenianDay.format(new Date())?"upcoming":"current",
   price_role:"promotion",regular_price_verified:true,valid_from:deal.from,valid_until:deal.until,
   conditions:"SPAR Online · preveri pogoje kartice in poslovalnice"
  });
  if(offer.lidl_plus)saved.push({
   ...base,price_eur:offer.lidl_plus.price,regular_price_eur:offer.lidl_plus.previous_price??null,
   unit_price_eur:unitPrice(offer.lidl_plus.price),price_kind:"loyalty",price_status:"current",price_role:"promotion",
   regular_price_verified:false,discount_percent:offer.lidl_plus.percent,
   conditions:offer.lidl_plus.coupon_required?"Aktiviraj kupon Lidl Plus":"Lidl Plus",
   valid_from:notebookDate(offer.lidl_plus.from),valid_until:notebookDate(offer.lidl_plus.until)
  });
  return saved;
 });
}
function warehouseConnection(){
 const api=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!api||!key||!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(api))return null;
 return {rpc:api.replace(/\/$/,"")+"/rest/v1/rpc/",headers:{"Content-Type":"application/json",apikey:key,Authorization:"Bearer "+key}};
}
async function searchInboxRpc(name:string,body:Record<string,unknown>){
 const db=warehouseConnection();
 if(!db)throw new Error("Search inbox unavailable");
 const response=await fetch(db.rpc+name,{method:"POST",headers:db.headers,body:JSON.stringify(body),signal:AbortSignal.timeout(2500)});
 if(!response.ok)throw new Error("Search inbox HTTP "+response.status);
 return response;
}
async function approvedTerms(terms:string[]){
 try{
   const response=await searchInboxRpc("resolve_product_terms",{terms});
   const rows: {term:string;target:string}[]=await response.json();
   return new Map(rows.map(row=>[row.term,row.target]));
 }catch{return new Map<string,string>();}
}
async function noteMissingProduct(query:string){
 const response=await archiveResponse([query],true);
 if(!response.ok)return;
 const data=await response.json();
 if(!data.results[0]?.partial&&data.results[0]?.offers?.length===0)await searchInboxRpc("note_product_miss",{search_term:query});
}
async function storeNotebookOffers(rows:PriceOffer[]){
 const connection=warehouseConnection();
 if(!connection)return 0;
 const observations=notebookObservations(rows);
 let stored=0;
 for(let start=0;start<observations.length;start+=250){
  const response=await fetch(connection.rpc+"record_retailer_prices",{
   method:"POST",headers:connection.headers,
   body:JSON.stringify({observations:observations.slice(start,start+250)}),signal:AbortSignal.timeout(5000)
  });
  if(!response.ok)throw new Error("Price warehouse write failed: "+response.status);
  stored+=Number(await response.json());
 }
 return stored;
}

async function importLidlCatalogue(){
 const urls=await lidlCatalogueUrls();
 if(!urls.length)throw new Error("Lidl catalogue index is empty");
 const pages=await Promise.allSettled(urls.map(async url=>{
  const html=await lidlPage(url);
  return [...lidlGridOffers(html,url),...lidlGridOffers(html,url,undefined,true)];
 }));
 const offers=[...lidlPrintedMatches(),...pages.flatMap(page=>page.status==="fulfilled"?page.value:[])];
 if(!offers.length)throw new Error("Lidl catalogue has no readable prices");
 const stored=await storeNotebookOffers(offers);
 return {pages:pages.filter(page=>page.status==="fulfilled").length,observations:offers.length,stored};
}

type LeafletText={s:string;x:number;y:number;h:number};
function hoferPageOffers(lines:LeafletText[],source:string,editionDate:string){
 const today=slovenianDay.format(new Date());
 const headers=lines.filter(t=>t.h>=13&&t.y>=630).map(t=>t.s).join(" ");
 const dates=[...headers.matchAll(/(?:^|\s)(\d{1,2})\.\s*(\d{1,2})\.(?:\s|$)/g)].map(m=>{
  let year=Number(editionDate.slice(0,4));
  const month=Number(m[2]);
  if(editionDate.slice(5,7)==="12"&&month===1)year++;
  if(editionDate.slice(5,7)==="01"&&month===12)year--;
  return year+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0");
 });
 const from=dates[0]??editionDate,until=dates[1];
 if(dates.length>2||until&&(!/\bdo\b/i.test(headers)||until<from)||until&&until<today)return [];
 if(!dates.length&&!/STALNA|SEZONSKA/i.test(headers))return [];
 const titles=lines.filter(t=>Math.abs(t.h-11)<0.36&&/[A-ZČŠŽ]/.test(t.s)&&t.s===t.s.toUpperCase());
 const groups:LeafletText[][]=[];
 for(const title of titles.sort((a,b)=>b.y-a.y||a.x-b.x)){
  const group=groups.find(g=>Math.abs(g[0].x-title.x)<3&&Math.abs(g[g.length-1].y-title.y-11)<2);
  if(group)group.push(title);else groups.push([title]);
 }
 const rows:PriceOffer[]=[];
 const used=new Set<LeafletText[]>();
 for(const price of lines.filter(t=>t.h>=24&&/^(?:\d+|[-–]),\d{2}$/.test(t.s))){
  const unit=lines.find(t=>/^za (?:kos|kg|zavoj|par|\d)/i.test(t.s)&&Math.abs(t.x-price.x)<58&&Math.abs(t.y-price.y)<34);
  if(!unit)continue;
  const close=groups.filter(g=>price.x-g[0].x>=-3&&price.x-g[0].x<=38&&g[g.length-1].y>price.y&&g[g.length-1].y-price.y<285)
    .sort((a,b)=>a[0].y-b[0].y);
  const group=close[0];
  if(!group||used.has(group)||close[1]&&Math.abs(close[1][0].y-group[0].y)<15)continue;
  used.add(group);
  const title=group[0],bottom=group[group.length-1].y;
  const name=group.map(t=>t.s).join(" ");
  const brand=lines.find(t=>Math.abs(t.h-6)<0.5&&Math.abs(t.x-title.x)<4&&t.y>title.y&&t.y-title.y<16)?.s;
  const pack=lines.filter(t=>t.y<bottom&&t.y>price.y&&Math.abs(t.x-title.x)<5&&/^\d+(?:[.,]\d+)?\s*(?:[x×]\s*\d+(?:[.,]\d+)?\s*)?(?:kg|g|ml|cl|dl|l|kos(?:ov)?)$/i.test(t.s));
  const weight=/^za kg$/i.test(unit.s)?"1 kg":pack.length===1?pack[0].s:unit.s.replace(/^za /i,"");
  const badges=lines.filter(t=>Math.abs(t.x-price.x)<53&&t.y>price.y&&t.y-price.y<85);
  const discount=badges.find(t=>/^[-−–]\s*\d{1,2}\s*%$/.test(t.s));
  const regular=!discount&&badges.some(t=>/^NIZKA CENA$/i.test(t.s));
  const offer=makeOffer({store:"Hofer",name,brand,weight,price:Number(price.s.replace(/^[-–]/,"0").replace(",",".")),
   url:source,source,priceValidFrom:from,priceValidUntil:until,verifiedRegularPrice:regular,promotion:Boolean(discount)});
  if(offer)rows.push({...offer,...(discount?{lidl_discount_percent:Number(discount.s.replace(/\D/g,""))}:{}),
   ...(from>today?{available_from:from,available_until:until}:{})});
 }
 return rows;
}

async function hoferEdition(){
 const root="https://letaki.hofer.si/";
 const first=await fetchPublic(root,{},"manual");
 const location=new URL(first.headers.get("location")??root,root);
 if(location.origin!==new URL(root).origin)throw new Error("Neznan naslov letaka");
 const response=first.status>=300&&first.status<400?await fetchPublic(location.href):first;
 if(!response.ok)throw new Error("Hoferjev letak ni dosegljiv");
 const html=await response.text();
 const raw=html.match(/\bdata\s*=\s*(\{"id"[\s\S]*?\});\s*Reader\.Bootstrap/);
 if(!raw)throw new Error("Neznana oblika Hoferjevega letaka");
 const {config}=JSON.parse(raw[1]);
 const source=String(config.canonicalUrl).replace(/\/$/,"");
 const date=String(config.description).match(/od\s+(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/i);
 const pdfUrl=new URL(config.downloadPdfUrl);
 if(!/^https:\/\/letaki\.hofer\.si\/[a-z0-9_-]+$/i.test(source)||!date||pdfUrl.origin!=="https://view.publitas.com"||
    !/^\/96384\/\d+\/pdfs\/[\da-f-]+\.pdf$/.test(pdfUrl.pathname))throw new Error("Neznan vir ali datum letaka");
 const editionDate=date[3]+"-"+date[2].padStart(2,"0")+"-"+date[1].padStart(2,"0");
 return {source,pdf:pdfUrl.href,editionDate,pages:Number(JSON.parse(raw[1]).numPages)};
}
type HoferEdition=Awaited<ReturnType<typeof hoferEdition>>;
async function importHoferPages(edition:HoferEdition,start:number){
 const {source,editionDate}=edition;
 const document=await cataloguePdf(edition.pdf);
 const bounded=<T>(op:Promise<T>)=>"task" in document?Promise.race([op,document.rangeFailure]):op;
 try{
  const pdf="task" in document?await bounded(document.task.promise):document;
  if(pdf.numPages>120)throw new Error("Preveč strani v katalogu");
  const offers:PriceOffer[]=[];
  for(let n=start;n<=Math.min(start+1,pdf.numPages);n++){
   const page=await bounded(pdf.getPage(n)),content=await bounded(page.getTextContent());
   const lines=content.items.flatMap(t=>"str" in t&&t.str.trim()?[{s:t.str.trim(),x:t.transform[4],y:t.transform[5],h:t.height}]:[]);
   offers.push(...hoferPageOffers(lines,source+"/page/"+n,editionDate));
   page.cleanup();
  }

  return {source,pages:pdf.numPages,observations:offers.length,stored:await storeNotebookOffers(offers)};
 }finally{if("task" in document)await document.task.destroy();else await document.destroy();}
}

async function importHoferCatalogue(token:string){
 const edition=await hoferEdition();
 if(!Number.isInteger(edition.pages)||edition.pages<1||edition.pages>120)throw new Error("Neznano število strani");
 const url=Deno.env.get("SUPABASE_URL")+"/functions/v1/search-prices";
 const key=Deno.env.get("SUPABASE_ANON_KEY")!;
 let observations=0,stored=0;
 for(let n=1;n<=edition.pages;n+=8){
  let sparCoffeePages=0;
  const jobs=[];
  for(let start=n;start<n+8&&start<=edition.pages;start+=2){
   jobs.push(fetch(url,{method:"POST",headers:{"Content-Type":"application/json",apikey:key,Authorization:"Bearer "+key},
    body:JSON.stringify({action:"import-hofer-pages",token,edition,start}),signal:AbortSignal.timeout(45000)
   }).then(async response=>{
    if(!response.ok)throw new Error("Hofer page "+start+": HTTP "+response.status);
    const part=await response.json();observations+=part.observations;stored+=part.stored;
   }));
  }
  await Promise.all(jobs);
 }
 if(!observations)throw new Error("V letaku ni prepoznanih cen");
 return {source:edition.source,pages:edition.pages,observations,stored};
}
async function importSparCategory(){
 const base="https://online.spar.si";
 const sitemap=await fetchPublic(base+"/sitemap-categories.xml");
 if(!sitemap.ok)throw new Error("SPAR sitemap HTTP "+sitemap.status);
 const urls=[...new Set([...((await sitemap.text()).matchAll(/<loc>\s*(https:\/\/online\.spar\.si\/ca\/[a-zA-Z0-9/-]+)\s*<\/loc>/g))].map(match=>match[1]))].sort();
 const leaves=urls.filter(url=>!urls.some(other=>other!==url&&other.split("/").at(-1)?.startsWith(url.split("/").at(-1)+"-")));
 if(!leaves.length)throw new Error("SPAR: prazen seznam kategorij");
 const slot=Math.floor(Date.now()/300000);
 const source=leaves[slot%leaves.length];
 const response=await fetchPublic(source);
 if(!response.ok)throw new Error("SPAR category HTTP "+response.status);
 return saveSparPage(await response.text(),source);
}
async function saveSparPage(html:string,source:string){
 const offers=new Map<string,PriceOffer>();
 for(const p of sparProducts(html)){
   if(typeof p.price!=="number"||p.price<=0)continue;
   const url="https://online.spar.si/p/"+p.slug;
   const weight=p.unit==="KG"?"1 kg":String(p.description??"").match(/Neto količina<\/h3>\s*<p>([^<]*)<\/p>/i)?.[1];
   const offer=makeOffer({store:"Spar",name:p.name,brand:p.brand,price:p.price,weight,...sparPricing(p),
     image:Array.isArray(p.photosUrl)?p.photosUrl[0]:null,url,source:url});
   if(offer)offers.set(url,offer);
 }
 return {source,offers:offers.size,stored:await storeNotebookOffers([...offers.values()])};
}

type ShopCursor={shop:"spar"|"mercator"|"tus";page:number;category:number};
async function dailyShopPage({shop,page,category}:ShopCursor){
 if(!Number.isSafeInteger(page)||page<1||page>2000||!Number.isSafeInteger(category)||category<0||category>200)
   throw new Error("Neveljavna stran");
 let pages:number, categories=1, stored:number;
 if(shop==="spar"){
   const sitemap=await fetchPublic("https://online.spar.si/sitemap-categories.xml");
   if(!sitemap.ok)throw new Error("SPAR sitemap HTTP "+sitemap.status);
   const urls=[...new Set([...(await sitemap.text()).matchAll(/<loc>\s*(https:\/\/online\.spar\.si\/ca\/[a-z0-9-]+\/S\d+)\s*<\/loc>/g)].map(m=>m[1]))].sort();
   urls.push("https://online.spar.si/ca/aktualno/iz-letaka/S17/S17-1");
   categories=urls.length;
   if(!urls[category])throw new Error("SPAR: neznana kategorija");
   const response=await fetchPublic(urls[category]+"?currentPage="+page);
   if(!response.ok)throw new Error("SPAR HTTP "+response.status);
   const html=await response.text();
   const pagination=html.replaceAll('\\"','"').match(/"pagination":\{"page":(\d+),"pages":(\d+)/);
   if(!pagination||Number(pagination[1])!==page)throw new Error("SPAR: manjkajo strani");
   pages=Number(pagination[2]);
   stored=(await saveSparPage(html,urls[category])).stored;
 }else if(shop==="mercator"){
   const offset=(page-1)*100;
   const response=await fetchPublic(mercatorOnline+"/products/browseProducts/getProducts?limit=100&offset="+offset+"&from="+offset,{"X-Requested-With":"XMLHttpRequest"});
   if(!response.ok)throw new Error("Mercator HTTP "+response.status);
   const rows=(await response.json()).products;
   if(!Array.isArray(rows))throw new Error("Mercator: neveljaven seznam");
   const products=rows.filter(row=>row.type==="product");
   const total=Number(products[0]?.total);
   if(!(total>0))throw new Error("Mercator: manjka število izdelkov");
   pages=Math.ceil(total/100);
   stored=await storeNotebookOffers(products.flatMap(row=>mercatorGridOffer(row,"all")??[]));
 }else if(shop==="tus"){
   const response=await fetchPublic(SOURCES.tus.base+SOURCES.tus.endpoint+"?per_page=100&page="+page+"&orderby=id&order=asc");
   if(!response.ok)throw new Error("Tuš HTTP "+response.status);
   pages=Number(response.headers.get("x-wp-totalpages"));
   const rows=await response.json();
   if(!Array.isArray(rows)||pages<1)throw new Error("Tuš: neveljaven seznam");
   stored=await storeNotebookOffers(rows.flatMap(p=>{
     const prices=p.prices;
     if(!p.is_in_stock||!TUS_PRODUCT_URL.test(p.permalink)||!p.name||
         prices?.currency_code!=="EUR"||prices.currency_minor_unit!==2)return [];
     const price=Number(prices.regular_price)/100;
     if(!(price>0))return [];
     return makeOffer({store:"Tuš",name:plainText(p.name),price,regularPrice:price,verifiedRegularPrice:true,
       brand:brandName(p.brands),image:tusPhoto(p.images,p.permalink),url:p.permalink,source:p.permalink})??[];
   }));
 }else throw new Error("Neznana trgovina");
 return {stored,done:page>=pages&&category+1>=categories,page:page<pages?page+1:1,category:page<pages?category:category+1};
}

async function catalogueImportResponse(token:unknown,store:"Lidl"|"Hofer"|"Spar"|"Daily",part?:{edition:HoferEdition;start:number},cursor?:ShopCursor){
 const denied=()=>new Response(JSON.stringify({error:"Uvoz ni dovoljen."}),{status:403,headers:jsonHeaders});
 if(typeof token!=="string"||!/^[a-f0-9]{64}$/.test(token))return denied();
 const connection=warehouseConnection();
 if(!connection)return denied();
 const authorized=await fetch(connection.rpc+"catalogue_import_authorized",{
  method:"POST",headers:connection.headers,body:JSON.stringify({p_token:token}),signal:AbortSignal.timeout(4000)
 });
 if(!authorized.ok||await authorized.json()!==true)return denied();
 try{
  if(store==="Daily"&&cursor)return new Response(JSON.stringify(await dailyShopPage(cursor)),{headers:jsonHeaders});
  if(store==="Spar")return new Response(JSON.stringify(await importSparCategory()),{headers:jsonHeaders});
  if(part){
   const {edition,start}=part;
   if(!edition||!/^https:\/\/view\.publitas\.com\/96384\/\d+\/pdfs\/[\da-f-]+\.pdf(?:\?|$)/.test(edition.pdf)||
      !/^https:\/\/letaki\.hofer\.si\/[a-z0-9_-]+$/i.test(edition.source)||!/^\d{4}-\d\d-\d\d$/.test(edition.editionDate)||
      !Number.isInteger(start)||start<1||start>120) return denied();
   return new Response(JSON.stringify(await importHoferPages(edition,start)),{headers:jsonHeaders});
  }
  return new Response(JSON.stringify(store==="Hofer"?await importHoferCatalogue(token):await importLidlCatalogue()),{headers:jsonHeaders});
 }catch(error){
  console.warn(store+" catalogue import failed",error instanceof Error?error.message:"Error");
  return new Response(JSON.stringify({error:"Uvoz kataloga ni uspel."}),{status:502,headers:jsonHeaders});
 }
}

type NotebookPrice={retailer_id?:string;image_url?:string;product_name:string;brand:string|null;packaging:string;price_eur:number;
 price_kind:string;price_status:string;valid_from:string|null;valid_until:string|null;
 recorded_at:string;source_url:string|null};

type SharedPrice={retailer_id:string;product_name:string;packaging:string;price_eur:number;observed_on:string};
async function sharedPriceRows(queries:string[]):Promise<SharedPrice[]>{
 const names=[...new Set(queries.flatMap(q=>[q,...aliases.receiptSpellings(withoutPackaging(q))]))];
 const rows:SharedPrice[]=[];
 for(let i=0;i<names.length;i+=100){
   const response=await searchInboxRpc("list_manual_prices",{names:names.slice(i,i+100)});
   rows.push(...await response.json());
 }
 return rows.sort((a,b)=>b.observed_on.localeCompare(a.observed_on));
}
function sharedOffers(query:string,rows:SharedPrice[]){
 const name=withoutPackaging(query),requested=parseQuantity(query);
 return rows.flatMap(row=>{
   if(!aliases.receiptMatches(name,withoutPackaging(row.product_name)))return [];
   if(requested&&!sameQuantity(requested,packageQuantity(row.product_name,row.packaging)))return [];
   const store=Object.keys(notebookRetailers).find(name=>notebookRetailers[name]===row.retailer_id);
   if(!store||!(Number(row.price_eur)>0))return [];
   return [{store,name:row.product_name,unit:row.packaging,price:Number(row.price_eur),
     checked_at:row.observed_on,lastKnown:true,lastKnownForBasket:true,price_status:"unverified",eligible_for_basket:false}];
 });
}

async function archiveResponse(input:unknown,allStores:boolean){
 if(!Array.isArray(input)||input.length>20||input.some(query=>typeof query!=="string"||query.length<2||query.length>100)){
  return new Response(JSON.stringify({error:"Neveljavni iskalni nizi."}),{status:400,headers:jsonHeaders});
 }
 const connection=warehouseConnection();
 if(!connection)return new Response(JSON.stringify({error:"Beležnica ni na voljo."}),{status:503,headers:jsonHeaders});
 const endpoint=connection.rpc+(allStores?"retailer_archive_candidates":"hofer_archive_candidates");
 const headers=connection.headers;
 const today=slovenianDay.format(new Date());
 const lookups=new Map<string,Promise<NotebookPrice[]>>();
 function lookup(term:string){
  const search=norm(term);
  if(!search)return Promise.resolve([]);
  const existing=lookups.get(search);
  if(existing)return existing;
  const request=fetch(endpoint,{
   method:"POST",headers,
   body:JSON.stringify({p_search:search}),signal:AbortSignal.timeout(11000)
  }).then(async response=>{
   if(!response.ok)throw new Error("Notebook lookup failed: "+response.status);
   return await response.json() as NotebookPrice[];
  });
  lookups.set(search,request);
  return request;
 }
 function toOffer(row:NotebookPrice,query:string,rule:Substitution|null){
  const expired=Boolean(row.valid_until&&row.valid_until<today);
  if(!allStores&&(!["current","unverified"].includes(row.price_status)||expired))return [];
  if(row.price_kind!=="public"||(row.valid_from&&row.valid_from>today))return [];
  const store=allStores?Object.keys(notebookRetailers).find(name=>notebookRetailers[name]===row.retailer_id):"Hofer";
  const url=notebookSource(row.source_url);
  if(!store||!url||!notebookDate(row.recorded_at))return [];
  const offer=makeOffer({store,name:row.product_name,brand:row.brand,weight:row.packaging,price:row.price_eur,url,image:row.image_url});
  if(!offer||!queryMatches(rule?.query??query,offer.name,"",offer.unit??"",offer.brand??""))return [];
  if(rule&&!Number.isFinite(rule.rank(offer)))return [];
  return [{...offer,checked_at:row.recorded_at,lastKnown:true,
   lastKnownForBasket:store==="Hofer"&&!rule&&row.price_status==="current"&&!row.valid_from&&!row.valid_until&&
     (!allStores||row.recorded_at.slice(0,10)===today)&&
     (productType(query)!=="diapers"||Boolean(requestedDiaperSize(query))),
   ...(rule?{substitution_reason:rule.reason}:{})}];
 }
 const approved=await approvedTerms(input as string[]);
 const shared=allStores?sharedPriceRows((input as string[]).map(q=>approved.get(q)??q)).catch(()=>[] as SharedPrice[]):Promise.resolve([] as SharedPrice[]);
 const results=await Promise.all([...new Set(input as string[])].map(async query=>{
  const q=rollQuery(approved.get(query)??query).replace(/\bpračni(?=\s+praš)/gi,"pralni");
  const terms=discoveryTerms(q);
  const searches=productSpellings(terms.find(aliases.has)??terms[0]??"").map(term=>({term,rule:null as Substitution|null}));
  for(const rule of [hoferSubstitution(q),hoferLaundryAlternative(q),productSubstitution(q),brandSubstitution(q),packageSubstitution(q),...familyAlternatives(q)]){
   if(!rule)continue;
   if(nutellaQuery(q)&&hazelnutSpreadQuery(rule.query))searches.push({term:"nutoka",rule},{term:"namaz",rule});
   else searches.push({term:discoveryTerms(rule.query)[0]??"",rule});
  }
  // A broad first token can fill the per-store limit before the brand appears.
  // Keep the original lookup and validate both result sets against the full query.
  const specific=terms.filter(t=>t.length>=4).sort((a,b)=>b.length-a.length)[0];
  if(allStores&&specific&&terms.length>1&&!searches.some(s=>s.term===specific&&!s.rule)){
    searches.unshift({term:specific,rule:null});
  }
  let partial=false;
  const matches=await Promise.all(searches.map(async ({term,rule})=>{
    const rows=await lookup(term).catch(()=>{partial=true;return []});
    return rows.flatMap(row=>toOffer(row,q,rule));
  }));
  const offers=new Map<string,(typeof matches)[number][number]>();
  for(const offer of matches.flat()){
   const id=offer.url+"|"+offer.name+"|"+offer.unit;
   if(!offers.has(id))offers.set(id,offer);
  }
  return {query,partial,offers:allStores?[...sharedOffers(q,await shared),...offers.values()]:[...offers.values()].slice(0,16)};
 }));
 return new Response(JSON.stringify({results}),{headers:{...jsonHeaders,"Cache-Control":"no-store"}});
}

async function handleSearch(req:Request){
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  if(req.method!=="POST")return new Response(JSON.stringify({error:"POST required"}),{status:405,headers:jsonHeaders});
  const body=await req.json();
  if(body.action==="spar-coffee-page"){
    if(!Number.isSafeInteger(body.page)||body.page<1||body.page>100)throw new Error("Neveljavna stran");
    return new Response(JSON.stringify(await sparCoffeePage(body.page)),{headers:jsonHeaders});
  }
  if(body.action==="coupons")return await couponResponse();
  if(body.action==="daily-shop")return await catalogueImportResponse(body.token,"Daily",undefined,body.cursor);
  if(body.action==="import-spar-category")return await catalogueImportResponse(body.token,"Spar");
  if(body.action==="import-lidl-catalogue")return await catalogueImportResponse(body.token,"Lidl");
  if(body.action==="import-hofer-pages")return await catalogueImportResponse(body.token,"Hofer",{edition:body.edition,start:body.start});
  if(body.action==="import-hofer-catalogue")return await catalogueImportResponse(body.token,"Hofer");
  if(body.action==="hofer-notebook")return await archiveResponse(body.queries,false);
  if(body.action==="retailer-archive")return await archiveResponse(body.queries,true);
  const input=String(body.query||"").trim();
  if(input.length<2||input.length>100)throw new Error("Vnesi iskalni niz med 2 in 100 znaki.");
  const approved=await approvedTerms([input]);
  const corrected=rollQuery(approved.get(input)??input).replace(/\bpračni(?=\s+praš)/gi,"pralni");
  const q=/\bjajca\b/i.test(corrected)&&!parseQuantity(corrected)&&/\s[1-9]\d{0,2}$/.test(corrected)?corrected+" kos":corrected;
  const offers:any[]=[];
  const alternatives:any[]=[];
  const upcoming:any[]=[];
  const sources:Record<string,string>={};
  const substitute=substitutionFor(q),packaging=packageSubstitution(q),battery=batterySubstitution(q);
  const branded=brandSubstitution(q),product=productSubstitution(q);
  const eurospinPage=loadEurospinOffers();
  const eurospinMatch=(term:string,entry:Awaited<typeof eurospinPage>[number])=>{
    const row=entry.input;
    const title=norm(row.name);
    if(productType(term)==="poli"&&poliForm(term)==="sliced"&&
       /^(?:mortadela|suha sunka)\b/.test(title)&&/\brezine\b/.test(title))
      return "Drug mesni narezek";
    if(["jusna zelenjava","zelenjava za juho"].includes(norm(term))&&
       /\bzelenjav\w*/.test(title)&&/\b(?:minestro|juho)\b/.test(title))
      return "Zelenjavna mešanica za juho";
    return queryMatches(term,row.name,"",row.weight,row.brand)?"":null;
  };
  const searchEurospin=async(term:string)=>{
    const rows=await eurospinPage;
    const matches:PriceOffer[]=[];
    for(const entry of rows){
      if(entry.dates.future&&term!==q)continue;
      const reason=eurospinMatch(term,entry);
      if(reason===null)continue;
      const offer=makeOffer(entry.input);
      if(!offer)continue;
      const result=reason?{...offer,substitution_reason:reason}:offer;
      if(entry.dates.future)upcoming.push({...result,available_from:entry.dates.from,available_until:entry.dates.until});
      else matches.push(result);
    }
    return matches.slice(0,20);
  };
  let sparCoffeePages=0;
  const jobs=[["Tuš",searchTus],["Eurospin",searchEurospin],["Lidl",(term:string)=>searchSitemap("Lidl",term)],["Hofer",(term:string)=>searchSitemap("Hofer",term)],["Spar",(term:string)=>searchRetailer("Spar",term)],["Mercator",(term:string)=>searchRetailer("Mercator",term)]] as const;
  await Promise.all(jobs.map(async ([store,search])=>{
    try{
      if(store==="Spar"&&norm(q)==="kava"){
        const page=await sparCoffeePage(1);
        sparCoffeePages=page.pages;
        offers.push(...page.offers);
        sources.Spar=page.offers.length+" kav s prve strani spletne trgovine";
        return;
      }
      if(store==="Mercator"&&breadRoll(q)){
        const pages=await Promise.allSettled(["štručka","štručke"].map(term=>mercatorGrid(term,[],true)));
        const distinct=new Map(pages.flatMap(page=>page.status==="fulfilled"?page.value:[]).map(o=>[o.url,o]));
        if(distinct.size){
          let matched=0;
          for(const o of distinct.values()){
            if(queryMatches(q,o.name,"",o.unit??"",o.brand??"")){offers.push(applyBasketEligibility(o,q));matched++;}
            else alternatives.push({...o,eligible_for_basket:false,substitution_reason:"Druga vrsta ali pakiranje štručke",match_score:65});
          }
          sources[store]=matched+" ujemanj · "+(distinct.size-matched)+" podobnih ponudb";
          return;
        }
      }
      if(store==="Mercator"&&productType(q)==="laundry"){
        const [catalog,wider]=await Promise.all([
          searchMercatorLaundry(q).catch(()=>[]),
          branded?searchMercatorLaundry(branded.query).catch(()=>[]):Promise.resolve([])
        ]);
        if(catalog.length||wider.length){
          const seen=new Set(catalog.map(offer=>offer.url));
          for(const offer of catalog){
            if(queryMatches(q,offer.name,"",offer.unit??"",offer.brand??""))offers.push(applyBasketEligibility(offer,q));
            else alternatives.push(laundrySubstitute(q,offer));
          }
          const otherBrands=branded?wider.filter(offer=>!seen.has(offer.url)&&Number.isFinite(branded.rank(offer))):[];
          alternatives.push(...otherBrands.map(offer=>({...laundrySubstitute(q,offer),substitution_reason:"Druga znamka"})));
          sources[store]=(catalog.length+otherBrands.length)+" ponudb iz spletnega iskanja";
          return;
        }
      }
      const findAlternatives=async(rule:Substitution)=>{
        const result=(store==="Spar"||store==="Mercator")&&greekYogurt(q)
          ?await searchRetailer(store,rule.query,parseQuantity(q)):await search(rule.query);
        return result.flatMap(offer=>{
          const rank=rule.rank(offer);
          return Number.isFinite(rank)&&offer.price_status!=="expired"&&!offer.coupon_condition
            ?[{offer,rank,reason:rule.reason}]:[];
        });
      };
      const hoferLaundry=store==="Hofer"?hoferLaundryAlternative(q):null;
      const similarSearch=Promise.allSettled([
        packaging,branded,product,...familyAlternatives(q),typeSubstitution(q),...laundrySubstitutions(q),hoferLaundry,
        store==="Hofer"?hoferSubstitution(q):null,store==="Tuš"?battery:null
      ]
        .filter(rule=>rule!==null).map(findAlternatives));
      const [current]=await Promise.allSettled([search(q)]);
      const rows:PriceOffer[]=current.status==="fulfilled"?current.value.filter(row=>row.price_status!=="expired"):[];
      const matches=rows.filter(row=>!row.substitution_reason);
      offers.push(...matches.map(row=>applyBasketEligibility(row,q)));
      sources[store]=current.status==="fulfilled"?rows.length+" ustreznih ponudb":"ni podatka: "+String(current.reason).slice(0,150);
      const exact=matches.filter(row=>!row.coupon_condition);
      const [internal,other]=await Promise.all([
        similarSearch,
        Promise.allSettled(!exact.length&&substitute?[findAlternatives(substitute)]:[]),
      ]);
      const alternativesById=new Map<string,any>();
      const identity=(offer:any)=>offer.url+"|"+norm(offer.name)+"|"+(offer.unit??"");
      const exactIds=new Set(exact.map(identity));
      for(const offer of rows){
        if(offer.substitution_reason&&!exactIds.has(identity(offer))){
          alternativesById.set(identity(offer),{offer,rank:0.1,reason:offer.substitution_reason});
        }
      }
      for(const result of [...internal,...other])if(result.status==="fulfilled")for(const entry of result.value){
        const key=identity(entry.offer);
        if(exactIds.has(key))continue;
        const previous=alternativesById.get(key);
        if(!previous||previous.rank>entry.rank)alternativesById.set(key,entry);
      }
      const similar=[...alternativesById.values()].sort((a,b)=>a.rank-b.rank||a.offer.price-b.offer.price).slice(0,16);
      alternatives.push(...similar.map(({offer,rank,reason})=>({
        ...offer,eligible_for_basket:false,substitution_reason:reason,match_score:Math.round(Math.max(30,Math.min(95,100-rank*100)))
      })));
      const similarCount=similar.length;
      if(current.status==="fulfilled"&&(similarCount||productType(q)==="laundry")){
        sources[store]=matches.length+" ujemanj · "+similarCount+" podobnih ponudb";
      }
      if(exact.length)return;
      if(store==="Lidl"&&!similarCount){
        try{
          const exact=await searchLidlListings(q,true);
          if(exact.length)upcoming.push(...exact.slice(0,3));
          else if(branded||product||substitute||packaging){
            const rule=(branded??product??substitute??packaging)!;
            const similar=(await searchLidlListings(rule.query,true))
              .filter(offer=>Number.isFinite(rule.rank(offer)))
              .sort((a,b)=>rule.rank(a)-rule.rank(b));
            upcoming.push(...similar.slice(0,3).map(offer=>({...offer,substitution_reason:rule.reason})));
          }
        }catch{ /* The preview is optional when the live listing is unavailable. */ }
      }
    }catch(e){
      sources[store]="ni podatka: "+String(e).slice(0,150);
    }
  }));
  const record=storeNotebookOffers([...offers,...alternatives,...upcoming]).catch(error=>
    console.warn("Price notebook unavailable",error instanceof Error?error.name:"Error"));
  const runtime=(globalThis as typeof globalThis&{EdgeRuntime?:{waitUntil:(task:Promise<unknown>)=>void}}).EdgeRuntime;
  if(body.reportMiss===true&&!approved.has(input)&&!offers.length&&!alternatives.length&&!upcoming.length&&
    Object.values(sources).some(status=>!status.startsWith("ni podatka"))){
    const missing=noteMissingProduct(input).catch(()=>console.warn("Search miss unavailable"));
    if(runtime)runtime.waitUntil(missing);else await missing;
  }
  if(runtime)runtime.waitUntil(record);
  else await record;
  const summary={total:offers.length,eligible:offers.filter(x=>x.eligible_for_basket).length,unverified:offers.filter(x=>x.price_status==="unverified").length,expired:offers.filter(x=>x.price_status==="expired").length};
  return new Response(JSON.stringify({query:input,offers,alternatives,upcoming,sources,summary,sparCoffeePages,notice:"Brez dokazljive veljavnosti cene ponudba ostane nepotrjena. Pri mleku brez navedene vrste iščemo trajno mleko. Za sveže mleko dodaj sveže."}),{headers:jsonHeaders});
 }catch(e){return new Response(JSON.stringify({error:String(e)}),{status:400,headers:jsonHeaders});}
}

Deno.serve(handleSearch);
