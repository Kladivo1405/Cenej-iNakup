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
 const page=await browser.newPage({isMobile:true,viewport:{width:360,height:740}});
 page.setDefaultTimeout(4000);
 await page.route(/^https:/,route=>route.fulfill({json:[]}));
 await page.goto('http://127.0.0.1:'+server.address().port+'/app/#cene');
 await page.evaluate(()=>{
   const item={id:'a',name:'Šampon',qty:1};
   sharedEditor={name:'Skupaj',id:'trial',reload:async()=>{}};
   items=[item];
   offers.a=['KAMILICE','KOPRIVE','KOKOSA','LIMONE','JABOLKA','ZELENEGA ČAJA'].map((s,i)=>({
    store:'Spar',name:'ŠAMPON ZA LASE Z VONJEM '+s+', S-BUDGET, 1L',unit:'1 l',price:1.49+i/10,
    brand:'S-Budget',url:'https://online.spar.si/p/'+i,price_status:'unverified'
   }));
   couponInfo={Spar:{available:true,coupons:[{id:'spar-item',kind:'item',dates:[couponDay.format(new Date())],minimum:0,rate:.25}]}};
   openStore='Spar';render();
 });
 await page.locator('.offer-open').first().click();
 for(const width of [360,320,390,430,768]){
   await page.setViewportSize({width,height:740});
   const data=await page.evaluate(()=>{
     const d=document.querySelector('#offerDialog');
     return [innerWidth,document.documentElement.scrollWidth,d.offsetWidth,d.scrollWidth,d.getBoundingClientRect().left,document.querySelector('.product-photo').offsetWidth,document.querySelectorAll('.coupon-choice select').length];
   });
   const [viewport,documentWidth,dialogWidth,contentWidth,left,photoWidth,coupons]=data;
   assert.equal(coupons,1);
   assert.equal(viewport,width);
   assert.equal(documentWidth,width);
   assert(contentWidth<=dialogWidth);
   assert(left>=0&&left+dialogWidth<=width);
   if(width<600)assert(photoWidth<=88);
 }
 await page.setViewportSize({width:360,height:740});
 await page.selectOption('#offerSort','price');
 await page.locator('#offerGroups summary').first().click();
 await page.locator('#offerGroups .favourite-star').first().click();
 assert.equal(await page.locator('#offerGroups .favourite-star[aria-pressed=true]').count(),1);
 await page.click('#offerClose');
 assert.equal(await page.locator('#offerDialog').isVisible(),false);
 await page.locator('#listTab').click();
 await page.evaluate(()=>{sharedEditor.change=async(op,{name})=>{
   if(op==='add')items.push({id:'b',name,qty:1});
 }});
 await page.locator('#listStars').click();
 const saved=page.locator('.star-row');
 assert.equal(await saved.count(),1);
 assert.match(await saved.innerText(),/ŠAMPON/);
 await saved.locator('.primary').click();
 assert.match(await saved.innerText(),/Na listku/);
 assert.equal(await page.evaluate(()=>items.length),2);
 await page.locator('#toolsClose').click();
 await page.reload();
 await page.locator('#listStars').click();
 assert.match(await saved.innerText(),/ŠAMPON/);
 await saved.locator('button').first().click();
 assert.equal(await saved.count(),0);
 await page.getByText('Razveljavi').click();
 assert.equal(await saved.count(),1);
 await page.locator('#toolsClose').click();
 console.log('Mobile comparison PASS');
 }finally{await browser.close();server.close()}
})()
