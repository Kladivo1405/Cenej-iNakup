const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function fixture(history = []) {
  const normalize = s => String(s || '').toLowerCase();
  const context = {
    normalize, productSearchKey: normalize, nameOf: o => o.name, brandOf: o => o.brand,
    notebookAccount: null, sharedEditor: null, manualRequest: null, publicPrices: [],
    $: () => ({open:false}), readProfile: () => history, writeProfile: () => {},
    spending: {
      scope: () => 'personal', analyticsKey: normalize,
      localRecords: () => [{store:'Spar', lines:[{name:'KAJZ 60G', productFamily:'Kajzerica'}]}]
    }
  };
  const src = fs.readFileSync(path.join(__dirname, '../insights.js'),'utf8');
  context.api = vm.runInNewContext(src + '\ninsights',context);
  context.api.load();
  return context;
}

test('repeated choices count once per click, scoped by store and list', () => {
  const pick = {store:'Spar',name:'Classic',brand:'Barcaffe',unit:'100 g'};
  const old = {store:pick.store,product:pick.name,brand:pick.brand,pack:pick.unit,term:'Kava'};
  const ctx = fixture([{...old,hits:2},{...old,hits:1}]);
  const score = () => ctx.api.preference('Kava','Spar',pick);
  assert.equal(score(),20);
  ctx.api.remember('Kava',pick);
  assert.equal(score(),30);
  ctx.api.remember('Kava',pick);
  assert.equal(score(),40);
  assert.equal(ctx.api.preference('Kava','Lidl',pick),0);
  ctx.sharedEditor={id:'shared'};
  ctx.api.load();
  assert.equal(score(),0);
});

test('receipt names are cleared when switching to a shared list', () => {
  const ctx = fixture();
  assert.equal(ctx.api.learned('kajzerica','kajz 60g','Spar'),true);
  assert.equal(ctx.api.learned('kajzerica','kajz 60g','Tuš'),false);
  assert.deepEqual([...ctx.api.aliases('Kajzerica')],['KAJZ 60G']);
  ctx.sharedEditor={id:'shared'};
  ctx.api.load();
  assert.equal(ctx.api.aliases('Kajzerica').length,0);
});
