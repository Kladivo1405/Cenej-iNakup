'use strict';
(() => {
  const dialog=$('walletDialog'), canvas=$('walletCode'), status=$('walletStatus'), fileInput=$('walletFile');
  let account=null, store=null, generation=0, decoder=null;
  const scope=()=>JSON.stringify([activeProfile,account]);
  const key=retailer=>'listk_card_v1:'+scope()+':'+retailer;
  let currentScope=scope();
  function loadDecoder(){
    if(!decoder)decoder=import('./vendor/zxing/full/index.js').then(module=>{
      module.prepareZXingModule({overrides:{locateFile:()=>new URL('./vendor/zxing/full/zxing_full.wasm',document.baseURI).href}});
      return module;
    }).catch(error=>{decoder=null;throw error});
    return decoder;
  }
  function draw(target,code,scale=3){
    const bits=atob(code.bits), margin=12;
    target.width=(code.width+2*margin)*scale;
    target.height=(code.height+2*margin)*scale;
    const ctx=target.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,target.width,target.height);
    ctx.fillStyle='black';
    for(let y=0;y<code.height;y++){
      for(let x=0;x<code.width;x++){
        const i=y*code.width+x;
        if(bits.charCodeAt(i>>3)&(1<<(i%8)))ctx.fillRect((margin+x)*scale,(margin+y)*scale,scale,scale);
      }
    }
  }
  async function extractCode(zx,result){
    let symbol=result.symbol;
    if(!symbol?.data.length)symbol=(await zx.writeBarcode(result.bytes,{format:result.format})).symbol;
    if(!symbol?.width||!symbol.height||symbol.width*symbol.height>300000)throw Error('symbol');
    const packed=new Uint8Array(Math.ceil(symbol.data.length/8));
    for(let i=0;i<symbol.data.length;i++)if(symbol.data[i]===0)packed[i>>3]|=1<<(i%8);
    const code={width:symbol.width,height:symbol.height,bits:btoa(Array.from(packed,x=>String.fromCharCode(x)).join(''))};
    // Verify that the exact black-and-white symbol saved for checkout still decodes identically.
    const preview=document.createElement('canvas');
    draw(preview,code);
    const decoded=await zx.readBarcodes(preview.getContext('2d').getImageData(0,0,preview.width,preview.height));
    if(!decoded.some(r=>r.format===result.format&&r.symbologyIdentifier===result.symbologyIdentifier&&
      r.bytes.length===result.bytes.length&&r.bytes.every((b,i)=>b===result.bytes[i])))throw Error('round trip');
    return code;
  }
  function renderStores(){
    const root=$('walletStores');root.replaceChildren();
    for(const retailer of STORES){
      const button=document.createElement('button'),logo=document.createElement('img'),name=document.createElement('strong'),note=document.createElement('small');
      button.type='button';button.className='store-tile';name.textContent=retailer;
      logo.alt='';logo.referrerPolicy='no-referrer';logo.src=storeLogos[retailer];logo.onerror=()=>logo.hidden=true;
      note.textContent=read(key(retailer),null)?'Odpri kartico':'Dodaj kartico';
      button.append(logo,name,note);button.onclick=()=>open(retailer);root.append(button);
    }
  }
  function showSaved(){
    generation++;
    const saved=read(key(store),null);
    $('walletChoices').replaceChildren();fileInput.value='';status.textContent='';
    canvas.hidden=!saved;
    if(saved)draw(canvas,saved);
    $('walletImport').textContent=saved?'Zamenjaj sliko':'Dodaj sliko kartice';
    $('walletRemove').hidden=!saved;
  }
  function open(retailer){
    store=retailer;$('walletName').textContent=retailer;showSaved();dialog.showModal();
  }
  function reset(){
    generation++;store=null;canvas.width=canvas.height=0;canvas.hidden=true;
    $('walletChoices').replaceChildren();fileInput.value='';status.textContent='';
  }
  function update(){
    if(currentScope!==scope()||$('cardsView').hidden){
      if(dialog.open)dialog.close();
      reset();currentScope=scope();
    }
    if(!$('cardsView').hidden)renderStores();
  }
  window.addEventListener('wallet-account',event=>{account=event.detail;update()});
  window.addEventListener('wallet-view',update);
  document.body.append(dialog);
  window.addEventListener('shopping-card',event=>{if(STORES.includes(event.detail))open(event.detail)});
  $('walletClose').onclick=()=>dialog.close();
  dialog.addEventListener('close',reset);
  $('walletImport').onclick=()=>fileInput.click();
  $('walletRemove').onclick=()=>{
    if(!confirm('Odstrani kartico za '+store+' s te naprave?'))return;
    localStorage.removeItem(key(store));showSaved();renderStores();
  };
  fileInput.onchange=async()=>{
    const file=fileInput.files[0];if(!file)return;
    const request=++generation, active=()=>request===generation&&dialog.open;
    const choices=$('walletChoices');choices.replaceChildren();canvas.hidden=true;
    status.textContent='Berem kodo …';
    let bitmap;
    try{
      bitmap=await createImageBitmap(file);
      const ratio=Math.min(1,2400/Math.max(bitmap.width,bitmap.height));
      const image=document.createElement('canvas');
      image.width=Math.max(1,Math.round(bitmap.width*ratio));image.height=Math.max(1,Math.round(bitmap.height*ratio));
      const ctx=image.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,image.width,image.height);
      ctx.drawImage(bitmap,0,0,image.width,image.height);
      const zx=await loadDecoder();
      if(!active())return;
      const results=await zx.readBarcodes(ctx.getImageData(0,0,image.width,image.height),{maxNumberOfSymbols:12});
      const codes=[];
      for(const result of results){
        if(!active())return;
        try{
          const code=await extractCode(zx,result);
          if(!codes.some(c=>c.code.bits===code.bits&&c.code.width===code.width))codes.push({code,format:result.format});
        }catch{/* Skip symbols that cannot be reproduced for checkout. */}
      }
      if(!active())return;
      if(!codes.length)throw Error('no code');
      const save=document.createElement('button');
      save.type='button';save.className='primary';save.textContent='Shrani kodo';
      let selected=codes[0].code;
      if(codes.length>1){
        const label=document.createElement('label'),select=document.createElement('select');
        label.textContent='Izberi kodo kartice ';
        codes.forEach(({format},i)=>select.add(new Option((i+1)+'. '+format,String(i))));
        select.onchange=()=>{selected=codes[select.selectedIndex].code;draw(canvas,selected)};
        label.append(select);choices.append(label);
      }
      draw(canvas,selected);canvas.hidden=false;status.textContent='Preveri kodo in potrdi shranjevanje.';
      choices.append(save);
      save.onclick=()=>{
        if(!active())return;
        try{localStorage.setItem(key(store),JSON.stringify(selected));showSaved();status.textContent='Kartica je shranjena.';renderStores();}
        catch{status.textContent='Shranjevanje ni uspelo. Preveri prostor na napravi.'}
      };
    }catch{
      if(active()){showSaved();status.textContent='Kode ni bilo mogoče prebrati. Izberi ostrejšo sliko s celotno kodo.'}
    }finally{bitmap?.close();if(active())fileInput.value=''}
  };
  update();
})();
