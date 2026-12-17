'use strict';
(()=>{
 const source=$('recipeSource'),review=$('recipeReview'),rows=$('recipeRows'),status=$('recipeStatus');
 const mode=$('recipeMode'),title=$('recipeTitle');
 let generation=0,account=notebookAccount;
 function switchMode(){
   for(const input of $('recipeInputs').querySelectorAll('input,textarea')){
     input.disabled=input.id.toLowerCase()!=='recipe'+mode.value;
     input.parentElement.hidden=input.disabled;
   }
   status.textContent='';
 }
 mode.onchange=switchMode;
 function setBusy(state){
   for(const input of source.elements)input.disabled=state;
   if(!state)switchMode();
 }
 function reset(){
   generation++;
   source.reset();
   setBusy(false);
   source.hidden=false;
   review.hidden=true;
   title.value='';
   rows.replaceChildren();
 }
 window.addEventListener('cn-profile-changed',reset);
 window.addEventListener('wallet-account',event=>{
   if(account!==event.detail)reset();
   account=event.detail;
 });
 $('recipeBack').onclick=()=>{
   source.hidden=false;
   review.hidden=true;
   status.textContent='';
   mode.focus();
 };
 function showReview(result){
   rows.replaceChildren();
   title.value=(result.title||'').trim().slice(0,80)||'Recept';
   for(const entry of result.ingredients){
     const row=document.createElement('div');
     row.className='recipe-row';
     const field=(label,value,type='text')=>{
       const input=document.createElement('input');
       input.type=type;
       input.setAttribute('aria-label',label+' '+(rows.childElementCount+1));
       input.maxLength=100;
       input.value=String(value||'').slice(0,100);
       row.append(input);
       return input;
     };
     const check=field('Vključi sestavino','','checkbox');
     check.checked=true;
     field('Sestavina',entry.name);
     field('Količina',entry.amount).placeholder='Količina';
     rows.append(row);
   }
   source.hidden=true;
   review.hidden=false;
   status.textContent='Prepoznane sestavine ('+rows.childElementCount+')';
   if(!$('recipeView').hidden)$('recipeHeading').scrollIntoView();
 }
 source.onsubmit=async event=>{
   event.preventDefault();
   const token=++generation;
   setBusy(true);
   status.textContent='Berem recept …';
   try{
     const {connect}=await import('./shared-lists.js?v=0.39');
     const {data:{session}}=await (await connect()).auth.getSession();
     if(!session)throw new Error('Najprej se prijavi pod Seznami → Moj račun.');
     if(token!==generation)return;
     let body;
     if(mode.value==='image'){
       const canvas=await prepareReceiptImage($('recipeImage').files[0],false);
       body=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.86));
       if(!body||body.size>3145728)throw new Error('Poskusi z manjšo sliko sestavin.');
     }else{
       body=JSON.stringify(mode.value==='url'?{url:$('recipeUrl').value.trim()}:{text:$('recipeText').value.trim()});
     }
     if(token!==generation)return;
     const response=await fetch(accountProject+'/functions/v1/read-recipe',{
       method:'POST',body,signal:AbortSignal.timeout(65000),
       headers:{Authorization:'Bearer '+session.access_token,apikey:accountPublicKey,
         'Content-Type':mode.value==='image'?'image/jpeg':'application/json'}
     });
     const result=await response.json();
     if(token!==generation)return;
     setBusy(false);
     if(!response.ok||!result.ingredients?.length)throw new Error(result.error||'Sestavin ni bilo mogoče prebrati.');
     showReview(result);
   }catch(error){
     if(token!==generation)return;
     setBusy(false);
     status.textContent=error.constructor===Error?error.message:'Branje ni uspelo. Poskusi znova ali prilepi besedilo.';
   }
 };
 review.onsubmit=event=>{
   event.preventDefault();
   if(review.hidden)return;
   const byName=new Map();
   for(const row of rows.children){
     const [check,input,amount]=row.children;
     if(!check.checked)continue;
     const name=input.value.trim(),key=normalize(name);
     if(key.length<2){status.textContent='Popravi ime sestavine ali jo odkljukaj.';input.focus();return}
     if(!byName.has(key))byName.set(key,{id:crypto.randomUUID(),name,qty:1,bought:false,recipeAmount:''});
     const item=byName.get(key);
     item.recipeAmount=[item.recipeAmount,amount.value.trim()].filter(Boolean).join(' + ');
   }
   if(!byName.size){status.textContent='Izberi vsaj eno sestavino.';return}
   const list={id:crypto.randomUUID(),name:title.value.trim()||'Recept',items:[...byName.values()]};
   const next={...listState,activeId:list.id,lists:[...listState.lists,list]};
   try{
     if(notebookAccount)writeProfile('lastSharedList:'+notebookAccount,null);
     writeProfile(listsKey,next);
   }catch{status.textContent='Listka ni mogoče shraniti. Preveri prostor na napravi.';return}
   listState=next;
   selectEditor(null,list.items);
   reset();
   void search();
 };
 switchMode();
})();
