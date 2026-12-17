'use strict';
// Broader reporting groups must never change shopping matches or saved receipt lines.
const spendingGroups=(()=>{
  const rules=[
    ['Plenice',/\b(?:plenic[aeo]?|plenick[ae]?|diapers|pampers|lupilu pants|baby pants|plenicne hlacke)\b/,/\b(?:robck\w*|wipes|podlog\w*|kos za|vreck\w*|krema|mazilo|za odrasle|inkontinen\w*)\b/],
    ['Vlažilni robčki',/\b(?:vlaz\w* robck\w*|otroski robcki|baby wipes|pampers wipes)\b/],
    ['Sadna kaša',/\b(?:sadnakasa|frutek .*kas\w*|kas(?:a|ica) (?:jab\w*|ban\w*|breskev|marelic\w*|hrusk\w*)|(?:sadna|otroska) kasica)\b/,/\b(?:ovsena|ajdova|prosena|rizeva)\b/],
    ['Kajzerice',/\bkaj[zs]eric[ae]\b/],
    ['Štručke',/\bstruck[ae]\b/],
    ['Rogljički',/\b(?:rogljic(?:ek|ki)?|croissant\w*)\b/],
    ['Kruh',/\bkruh\b/,/\b(?:za kruh|krusne|cmoki|drobtine|moka|mesanica)\b/],
    ['Zobna pasta',/\b(?:zobn\w* (?:past\w*|krem\w*)|pasta za zobe)\b/],
    ['Dezodorant',/\b(?:deodorant\w*|dezodorant\w*|deo (?:stick|sprej|spray|roll))\b/],
    ['Šampon',/\bsampon\w*\b/,/\b(?:avto\w*|pse|macke|zivali|preproge)\b/],
    ['Papirnate brisače',/\b(?:papirnatebrisace|(?:kuhinjske|papirnate) brisac\w*)\b/,/\b(?:bombaz\w*|tekstil\w*)\b/],
    ['Toaletni papir',/\btoaletnipapir\b/],
    ['Detergent za perilo',/\b(?:pralni prasek|(?:detergent|gel|prasek|kapsule) za (?:pranje )?peril\w*)\b/],
    ['Kava',/\b(?:kava|barcaffe|nescafe|kavne kapsule)\b/,/\b(?:filter\w*|filtr\w*|aparat\w*|skodel\w*|sladoled|cokolada|bonboni|piskot\w*|mleko|smetana|napitek|ledena)\b/],
    ['Mleko',/\bmleko\b/,/\b(?:za telo|cistil\w*|kokos\w*|ovseno|sojino|mandljevo|kozje|kislo|cokoladno|v prahu|kondenzirano|otrosko)\b/],
    ['Maslo',/\bmaslo\b/,/\b(?:arasid\w*|kakav\w*|mandljevo|za telo|karite\w*)\b/],
    ['Jajca',/\bjajc[ae]\b/,/\b(?:za jajca|cokolad\w*|kinder|testenine|majoneza)\b/],
    ['Banane',/\bbanan[ae]\b/,/\b(?:jog\w*|kas\w*|napitek|cips|sok|smoothie|cokolad\w*|susene)\b/],
    ['Jabolka',/\bjabolk[ao]\b/,/\b(?:jog\w*|kas\w*|napitek|cips|sok|smoothie|zavitek|pita|susena)\b/],
    ['Kečap',/\bketchup\b/,/\b(?:cips|prigrizek)\b/],
    ['Pšenični zdrob',/\bgres\b/],
    ['Nutella',/\bnutella\b/,/\b(?:biscuits|b ready|sladoled|piskot\w*|roglj\w*)\b/],
    ['Pivo',/\bpivo\b/,/\b(?:za pivo|kozarec|vrcek)\b/]
  ];
  function family(text){
    const value=listkAliases.receiptKey(text);
    return rules.find(([,match,exclude])=>match.test(value)&&!exclude?.test(value))?.[0];
  }
  function rank(receipts,{unit,grouped,knownFamilies,analyticsKey,analyticsName}){
    const groups=new Map();
    for(const receipt of receipts)for(const row of receipt.lines){
      if(unit&&(row.unit!==unit||row.qty==null))continue;
      const fallback=row.productFamily||knownFamilies.get(analyticsKey(row.name))||row.name;
      const name=grouped?(family(row.name)||family(fallback)||analyticsName(fallback)):row.name;
      const key=grouped?analyticsKey(name):name;
      if(!groups.has(key))groups.set(key,{name,total:0,entries:[]});
      const group=groups.get(key);
      const value=unit?row.qty:row.cents;
      group.total+=value;
      group.entries.push({date:receipt.date,store:receipt.store,name:row.name,value});
    }
    return [...groups.values()].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,'sl'))
      .map(g=>[g.name,g.total,g.entries]);
  }
  return {rank,family};
})();
