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
 const page=await browser.newPage({isMobile:true,viewport:{width:320,height:740}});
 page.setDefaultTimeout(4000);
 const errors=[],calls=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 await page.route('**/shared-lists.js*',r=>r.fulfill({contentType:'text/javascript',body:
  'export async function connect(){return {auth:{getSession:async()=>({data:{session:window.signed?{access_token:"test"}:null}})}}}'}));
 await page.route(/^https:/,route=>{
   if(!route.request().url().endsWith('/read-recipe'))return route.fulfill({json:[]});
   calls.push(route.request().postDataBuffer());
   return route.fulfill({json:{title:'Palačinke',ingredients:[
     {name:'Moka',amount:'250 g'},{name:'Mleko',amount:'5 dl'},{name:'Sol',amount:'ščepec'},{name:'moka',amount:'10 g'}
   ]}});
 });
 await page.goto('http://127.0.0.1:'+server.address().port+'/app/');
 await page.click('#recipeTab');
 const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
   [...document.querySelectorAll('.app-nav a')].every(a=>a.scrollWidth<=a.clientWidth+1)));
 await fits();
 await page.selectOption('#recipeMode','url');
 await page.fill('#recipeUrl','https://okusno.je/recept/test');
 await page.click('#recipeSource button');
 await page.waitForFunction(()=>document.querySelector('#recipeStatus').innerText.includes('prijavi'));
 assert.equal(calls.length,0);
 await page.evaluate(()=>window.signed=true);
 await page.click('#recipeSource button');
 await page.waitForSelector('#recipeReview');
 assert.equal(JSON.parse(calls[0]).url,'https://okusno.je/recept/test');
 await fits();
 await page.click('#recipeBack');
 await page.selectOption('#recipeMode','image');
 await page.setInputFiles('#recipeImage',{name:'recipe.png',mimeType:'image/png',buffer:await page.screenshot()});
 await page.click('#recipeSource button');
 await page.waitForSelector('#recipeReview');
 assert.equal(calls[1].readUInt16BE(),0xffd8);
 await page.getByLabel('Vključi sestavino 3').uncheck();
 await page.getByLabel('Sestavina 2',{exact:true}).fill('Polnomastno mleko');
 await page.evaluate(()=>{window.queries=[];fetchItemPrice=async(u,k,item)=>{queries.push(item.name);return {offers:[]}}});
 await page.click('#recipeReview .primary');
 await page.waitForSelector('#pricesView');
 await page.waitForFunction(()=>queries.length===2);
 assert.deepEqual(await page.evaluate(()=>queries),['Moka','Polnomastno mleko']);
 await page.click('#listTab');
 await page.reload();
 await page.waitForSelector('#listView .check-item');
 assert.equal(await page.evaluate(()=>listState.lists.length),2);
 assert.deepEqual(await page.evaluate(()=>items.map(i=>[i.name,i.qty,i.recipeAmount])),[['Moka',1,'250 g + 10 g'],['Polnomastno mleko',1,'5 dl']]);
 assert.deepEqual(errors,[]);
 console.log('Recipe mobile PASS');
 }finally{await browser.close();server.close()}
})()
