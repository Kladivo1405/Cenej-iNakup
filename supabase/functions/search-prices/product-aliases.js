// Both the browser and the Edge Function load this dictionary.
globalThis.listkAliases = (() => {
  const groups = [
    ['sladkorvprahu', 'sladkor v prahu', 'mleti sladkor', 'putrni cuker'],
    ['paradiznik', 'paradižnik', 'paradajz'],
    ['maslo', 'maslo', 'puter'],
    ['sladkor', 'sladkor', 'cuker'],
    ['drobtine', 'krušne drobtine', 'drobtine', 'prezle'],
    ['ovsenikosmici', 'ovseni kosmiči', 'rolled oats'],
    ['toaletnipapir', 'toaletni papir', 'wc papir', 'straniščni papir'],
    ['papirnatebrisace', 'papirnate brisače', 'kuhinjske papirnate brisače', 'kuhinjske brisačke'],
    ['selotejp', 'prozorni lepilni trak', 'selotejp'],
    ['baterijeaa', 'baterije AA', 'AA baterije', 'baterije LR6', 'baterije HR6', 'LR6', 'HR6'],
    ['sadnakasa', 'sadna kaša', 'sadna kašica', 'sadni žepek', 'žepek'],
    ['ketchup', 'kečap', 'ketchup'],
    ['gres', 'pšenični zdrob', 'gres', 'griz', 'zdrob pšenični']
  ];
  const fold = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const keys = new Map(groups.flatMap(([key, ...names]) => names.map(name => [fold(name), key])));
  const variants = new Map(groups.map(([key, ...names]) => [key, names]));
  const pattern = new RegExp('\\b(?:' + [...keys.keys()].sort((a,b) => b.length-a.length).join('|') + ')\\b', 'g');
  const pouchReceipts = new Map([
    ['KAŠA MARELICA-3 Ž','marelica 3 zita'],
    ['KAŠA MARELICA-3 ŽIT','marelica 3 zita'],
    ['KAŠA BRESKEV-JOGU','breskev jogurt'],
    ['KAŠA JAB.-BAN.-JA','jabolko banana ja']
  ]);
  const plain = text => fold(text).replace(/[^a-z0-9]+/g,' ').trim();
  const receiptFlavours = new Map([...pouchReceipts].map(([label,flavour]) => [plain(label),flavour]));
  function canonical(text) {
    const flavour=receiptFlavours.get(plain(text));
    if(flavour)return 'sadnakasa '+flavour;
    text=text.replace(/\bmarelicna (?:kasa|kasica)\b/g,'sadnakasa marelica')
      .replace(/\bmarelicni zepek\b/g,'sadnakasa marelica')
      .replace(/\b3 (?:ziti|zit)\b/g,'3 zita');

    return text.replace(pattern, match => {
      if ((match==='gres'||match==='griz') && /\b(?:koruzn|rizev|pirin|ajdov|ovsen)\w*\b/.test(text)) return 'zdrob';
      if(match==='zepek'&&/\b(?:listnat\w*|peciv\w*|pecen\w*|sir\w*|sunko|pica|mesni|paniran\w*|jabolcni)\b/.test(text))return match;
      return keys.get(match);
    });
  }
  function spellings(text) {
    const words = text.split(' ');
    const index = words.findIndex(word => variants.has(word));
    if (index < 0) return [text];
    return variants.get(words[index]).map(name => [...words.slice(0,index),name,...words.slice(index+1)].join(' '));
  }
  function receiptKey(text) {
    return canonical(fold(text).replace(/[^a-z0-9]+/g,' ').trim())
      .replace(/\b(?:paradi|paradiznikov|paradiznikov[aio]) ketchup\b/g,'ketchup');
  }
  // A general list item can match a more specific receipt label. Keep the
  // original label for display and keep specific variants distinct.
  const receiptFamilies = [
    [['papirnate brisače'], ['kuhinjske brisače']],
    [['paradižnik'], ['češnjev parad.', 'češnjev paradižnik']],
    [['žvečilni gumi', 'žvečilni gumiji'], ['Orbit Spear.', 'Orbit Spearmint']],
    [['salama', 'poli salama', 'narezek poli'], ['Poli narezek']],
    [['jajca'], ['jajca izpod kamniški']],
    [['banane'], ['bio banane']],
    [['džem'], ['bio ekstra džem']],
    [['solata'], ['solata kristalka']],
    [['losos', 'file lososa'], ['sveži file lososa']],
    [['štručka'], ['pšenična štručka']],
    [['pivo', 'svetlo pivo'], ['svetlo pivo Laško']],
    [['smetana za kuhanje'], ['smetana za kuh.']]
  ];
  const receiptVariants = new Map();
  for(const [queries,labels] of receiptFamilies){
    for(const query of queries)receiptVariants.set(receiptKey(query),labels);
  }
  // Also recognize fully spelled versions of abbreviated receipt labels.
  for(const [query,label] of [['češnjev paradižnik','češnjev parad.'],['Orbit Spearmint','Orbit Spear.']]){
    receiptVariants.set(receiptKey(query),[label]);
  }
  function receiptSpellings(text) {
    const key=receiptKey(text);
    const names=[...spellings(key),...(receiptVariants.get(key)||[])];
    if(key.split(' ').includes('sadnakasa'))return [text,...names,...pouchReceipts.keys()];
    if (!/\bketchup\b/.test(key)) return [text,...names];
    return [text,...names,...names.flatMap(name=>
      ['paradi.','paradižnikov'].map(prefix=>name.replace(/\b(kečap|ketchup)\b/i,prefix+' $1')))];
  }
  function receiptMatches(query,name) {
    const wanted=receiptKey(query),actual=receiptKey(name);
    if(wanted===actual||receiptVariants.get(wanted)?.some(label=>receiptKey(label)===actual))return true;
    if(wanted==='gres')return actual.startsWith('gres ');
    const tokens=wanted.split(' ');
    const words=actual.split(' ');
    return tokens.includes('sadnakasa') && tokens.filter(word=>word!=='s'&&word!=='z').every(word=>words.includes(word));
  }
  return {canonical, spellings, receiptKey, receiptMatches, receiptSpellings, has: word => variants.has(word)};
})();
