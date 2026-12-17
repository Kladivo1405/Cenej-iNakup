const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const src=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const {family,rank}=vm.runInNewContext(src('supabase/functions/search-prices/product-aliases.js')+'\n'+src('spending-groups.js')+'\nspendingGroups');

test('diaper brands, sizes and packs, including short names',()=>{
  for(const name of ['PREMIUM PLENICE 5','Lupilu plenice Maxi št.4','PLENIČKE 50/1','Pampers Pants 4','PLENICE, 7–14 kg'])
    assert.equal(family(name),'Plenice',name);
  for(const name of ['Pampers baby wipes','Koš za plenice','Vrečke za plenice','Plenice za odrasle','Pampers vlažilni robčki'])
    assert.notEqual(family(name),'Plenice',name);
});

test('common variants and false matches',()=>{
  for(const pair of [['SB KAJZERICA 60G','Kajzerice'],['FRUTEK KAŠA JAB.BANA','Sadna kaša'],['Kaša marelica-3 ž','Sadna kaša'],['Kava Barcaffè 100g','Kava'],['Deodorant stick','Dezodorant'],['KEČAP','Kečap'],['Pšenični zdrob BEBE','Pšenični zdrob']])
    assert.equal(family(pair[0]),pair[1]);
  for(const name of ['Mleko za telo','Arašidovo maslo','Sok jabolko','Rezalnik za jajca','Ovsena kaša','Nutella Biscuits'])
    assert.equal(family(name),undefined,name);
});

test('sum each line once and retain original quantity units and names',()=>{
  const receipts=['Premium plenice 5','PLENICE MAXI 4','Plenice'].map((name,i)=>({
    store:['Spar','Lidl','Tuš'][i],date:'2026-12-01',
    lines:[{name,productFamily:name,cents:[1290,749,899][i],qty:[1,2,null][i],unit:'kos'},
      {name:'Banane',qty:0.5,unit:'kg',cents:100}]
  }));
  const options={knownFamilies:new Map(),analyticsKey:x=>x.toLowerCase(),analyticsName:x=>x,grouped:true};
  const sums=rank(receipts,options);
  assert.equal(sums[0][1],2938);
  assert.equal(sums[0][2].length,3);
  assert.equal(sums[0][2][1].store,'Lidl');
  assert.equal(rank(receipts,{...options,unit:'kos'})[0][1],3);
  assert.equal(rank(receipts,{...options,unit:'kg'})[0][1],1.5);
  assert.equal(rank(receipts,{...options,grouped:false}).length,4);
  assert.equal(receipts[0].lines[0].name,'Premium plenice 5');
});
