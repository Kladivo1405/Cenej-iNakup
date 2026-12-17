const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
// Run from the repository root with Playwright and its Chromium browser installed.
const contentTypes={html:'text/html',js:'text/javascript',css:'text/css',woff2:'font/woff2'};
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://local');
 if(!url.pathname.startsWith('/app/')||url.pathname.includes('//')){res.writeHead(404);res.end();return}
 const path=url.pathname.slice(5)||'index.html';
 try{const body=readFileSync(path);res.writeHead(200,{'Content-Type':contentTypes[path.split('.').at(-1)]||'application/octet-stream'});res.end(body)}
 catch{res.writeHead(404);res.end()}
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
 const page=await browser.newPage({viewport:{width:370,height:820}});
 page.setDefaultTimeout(4500);
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
 await page.clock.setFixedTime(new Date('2026-12-17T12:00:00Z'));
 await page.addInitScript(()=>{
 localStorage.setItem('cn_items_v04',JSON.stringify([{name:'Nutella',id:'nut',qty:1}]));
 localStorage.setItem('cn_info_mode_v06','true');
 localStorage.setItem('cn_retailer_favourites_v1',JSON.stringify([JSON.stringify(['spar','nutella','ferrero','400 g',''])]));
 for(const n of [1,8,16]){
 let item={name:'Nutella',pack:'400 g',unit:'kos',cents:449,savedCents:50,qty:1,category:'Shramba'};
 localStorage.setItem('listk_spending_v1:["default",null]:'+n,JSON.stringify({date:'2026-12-'+String(n).padStart(2,'0'),store:'Lidl',cents:549,hasTotal:true,lines:[item,{...item,name:'Kruh',cents:100,savedCents:null}]}));
 }
 });
 await page.route(/^https:/,route=>{
 const req=route.request(),u=req.url();
 if(u.includes('listk_series')){
   const row={term:'nutella',shop:'spar',product:'NUTELLA, FERRERO, 400G',pack:'400 g',maker:'Ferrero',price:4.39,day:'2026-12-16',variant:''};
   return route.fulfill({json:[row,{...row,shop:'mercator',price:4.49},{...row,pack:'1 kg',product:'Nutella 1 kg',price:1.99}]});
 }
 if(u.includes('listk_deals'))return route.fulfill({json:[{product:'Nutella',pack:'400 g',price:3.99,starts:'2026-12-10',ends:'2026-12-22'}]});
 if(u.includes('search-prices'))return route.fulfill({json:{results:[],offers:['Spar','Mercator'].map((store,i)=>({store,name:'Nutella',unit:'400 g',brand:'Ferrero',price:i?4.49:4.39,price_status:'unverified'}))}});
 return route.fulfill({json:[]});
 });
 const click=s=>page.locator(s).first().click(),text=s=>page.locator(s).innerText();
 await page.goto('http://127.0.0.1:'+server.address().port+'/app/');
 await page.locator('#saleAlerts summary').filter({hasText:'priljubljene · 1'}).waitFor();
 assert.match(await text('#pulse'),/1,50/);
 assert.match(await text('#pulse'),/priljubljene · 1/);
 await click('#analyticsTab');
 await page.fill('#budgetValue','200');await click('#budgetForm button');
 assert.match(await text('#budgetInfo'),/183,53/);
 await page.getByText('Računi v tem mesecu').click();await click('#spReceipts button');
 await page.locator('#toolsBody').filter({hasText:'4,39'}).waitFor();assert.doesNotMatch(await text('#toolsBody'),/1,99/);
 await click('#toolsClose');await click('#pricesTab');await page.locator('#storeNav .first-place').waitFor();
 assert.match(await text('#storeNav'),/0,10/);
 await page.locator('#storeNav button').filter({hasText:'Spar'}).click();
 await page.getByText('Gibanje cene').first().click();
 await page.locator('#toolsBody').filter({hasText:'4,39'}).waitFor();assert.doesNotMatch(await text('#toolsBody'),/1,99/);
 assert.equal(await page.locator('#toolsBody svg').count(),1);
 await click('#toolsClose');await click('#listTab');await click('#shopNow');await page.locator('.store-choice button').filter({hasText:'Spar'}).click();
 await click('.shop-check input');assert.match(await text('#toolsBody'),/4,39/);
 await page.getByText('Kartica Spar').click();assert(await page.locator('#walletDialog').isVisible());await click('#walletClose');await click('#toolsClose');
 await click('#weekly');await page.getByText('Dodaj označene').click();
 assert.equal(await page.evaluate(()=>pendingItems().length),2);
 await click('#quick');await page.locator('#toolsBody button').filter({hasText:'Naloži račun'}).click();
 assert(await page.locator('#receiptStore').isVisible());
 await click('#overviewTab');
 await click('#homeStars');
 assert.match(await text('.star-row'),/Nutella/);
 await page.fill('.star-filters input','mleko');
 assert.equal(await page.locator('.star-row').count(),0);
 await page.fill('.star-filters input','');
 await page.selectOption('.star-filters select','Spar');
 await click('.star-row .primary');
 assert.equal(await page.evaluate(()=>items.at(-1).name),'Nutella ferrero 400 g');
 await page.evaluate(()=>remove(items.at(-1).id));
 await click('#toolsClose');
 await click('#listTab');
 await page.evaluate(()=>{
   const mock={id:'shared',name:'Skupaj',change:async(action,args)=>{
     if(action==='check')items.find(i=>i.id===args.id).bought=args.bought;
     render();
   }};
   selectEditor(mock,[{id:'one',name:'Nutella',qty:1}]);
 });
 await click('#shopNow');await page.locator('.store-choice button').filter({hasText:'Spar'}).click();
 await click('.shop-check input');await page.locator('.shop-check.done').waitFor();
 assert.equal(await page.evaluate(()=>items[0].bought),true);
 assert.deepEqual(errors,[]);console.log('PASS');
 }finally{await browser.close();server.close()}
})()
