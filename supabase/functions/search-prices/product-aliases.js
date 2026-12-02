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
    ['ketchup', 'kečap', 'ketchup'],
    ['gres', 'pšenični zdrob', 'gres', 'griz', 'zdrob pšenični']
  ];
  const fold = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const keys = new Map(groups.flatMap(([key, ...names]) => names.map(name => [fold(name), key])));
  const variants = new Map(groups.map(([key, ...names]) => [key, names]));
  const pattern = new RegExp('\\b(?:' + [...keys.keys()].sort((a,b) => b.length-a.length).join('|') + ')\\b', 'g');
  function canonical(text) {
    return text.replace(pattern, match => {
      if ((match==='gres'||match==='griz') && /\b(?:koruzn|rizev|pirin|ajdov|ovsen)\w*\b/.test(text)) return 'zdrob';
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
  function receiptSpellings(text) {
    const key=receiptKey(text);
    const names=spellings(key);
    if (!/\bketchup\b/.test(key)) return [text,...names];
    return [text,...names,...names.flatMap(name=>
      ['paradi.','paradižnikov'].map(prefix=>name.replace(/\b(kečap|ketchup)\b/i,prefix+' $1')))];
  }
  return {canonical, spellings, receiptKey, receiptSpellings, has: word => variants.has(word)};
})();
