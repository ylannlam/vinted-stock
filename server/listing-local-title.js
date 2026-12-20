// Search title written from the supplier data alone (no AI, no cost). Only details the supplier names are used;
// the more it names, the fuller the title. Built by parts, then read as one sentence:
// « Robe de soirée longue plissée vert sapin à col en V et fleurs 3D pour mariage ».
const fold=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[’']+/g,' ')
const enough=62,limit=80

// Colour names as buyers type them. « bases » : the Vinted colours the shade belongs to.
const shades=[
  [/\b(?:bordeaux|burgundy|rouge vin|lie de vin)\b/,'bordeaux',['bordeaux','rouge']],[/\brouge fonce\b/,'rouge foncé',['rouge','bordeaux']],
  [/\bvert (?:sapin|fonce)\b/,'vert sapin',['vert','vert fonce']],[/\bvert olive\b/,'vert olive',['vert','kaki']],[/\b(?:vert emeraude|emeraude)\b/,'vert émeraude',['vert','vert fonce']],
  [/\bvert sauge\b/,'vert sauge',['vert']],[/\bvert menthe\b/,'vert menthe',['vert','menthe']],[/\bvert clair\b/,'vert clair',['vert']],[/\b(?:militaire|armee|kaki)\b/,'vert kaki',['vert','kaki']],
  [/\b(?:bleu marine|bleu indigo)\b/,'bleu marine',['bleu','bleu marine']],[/\b(?:bleu nuit|bleu minuit|bleu fonce)\b/,'bleu nuit',['bleu','bleu marine']],[/\bbleu (?:roi|royal)\b/,'bleu roi',['bleu']],
  [/\bbleu canard\b/,'bleu canard',['bleu','turquoise']],[/\bbleu (?:ciel|azur)\b/,'bleu ciel',['bleu','bleu clair']],[/\bbleu (?:clair|brume)\b/,'bleu clair',['bleu','bleu clair']],[/\bbleu gris\b/,'bleu gris',['bleu','bleu clair','gris']],
  [/\b(?:rose poudre|vieux rose)\b/,'vieux rose',['rose','vieux rose']],[/\b(?:rose clair|rose pale)\b/,'rose clair',['rose']],[/\bfuch?sia\b/,'rose fuchsia',['rose']],
  [/\bprune\b/,'prune',['violet']],[/\b(?:lilas|parme|lavande)\b/,'lilas',['lilas','violet']],[/\bchampagne\b/,'champagne',['beige','dore','creme']],[/\b(?:ivoire|blanc creme)\b/,'ivoire',['blanc','creme','beige']],
  [/\bnude\b/,'nude',['beige','rose']],[/\bavoine\b/,'beige',['beige']],[/\b(?:tabac|acajou|cafe|chocolat)\b/,'marron',['marron']],[/\bjaune (?:clair|pale|citron)\b/,'jaune clair',['jaune']],[/\bgris (?:clair|pale)\b/,'gris clair',['gris']],[/\bgris fonce\b/,'gris foncé',['gris']],
]
// The Vinted colour behind a supplier shade without a usual name (« Prune », « Nude », « Champagne »).
export const shadeColor=value=>shades.find(([pattern])=>pattern.test(fold(value)))?.[2][0]||''
// known: Vinted colours chosen for the draft. The supplier colour decides; its free title only refines it.
function shadeOf(facts,known,text){
  const find=value=>shades.filter(([pattern])=>pattern.test(value))
  const bases=known.map(fold),fits=([, ,base])=>!bases.length||base.some(b=>bases.includes(b))
  const supplier=fold(facts?.color),own=find(supplier).find(fits)
  // SHEIN names almost every burgundy dress « Rouge foncé ».
  if(own?.[1]==='rouge foncé'&&shades[0][0].test(text))return 'bordeaux'
  if(own)return own[1]
  if(!bases.length||supplier&&known.length>1)return ''
  return find(text).find(([, ,base])=>base.some(b=>bases.includes(b)))?.[1]||''
}

// A more exact word than the category, with its gender.
const kinds={pull:[[/\bcardigans?\b/,'Cardigan'],[/\bgilets?\b/,'Gilet'],[/\bsweat/,'Sweat']],
  veste:[[/\btrench\b/,'Trench'],[/\bmanteaux?\b/,'Manteau'],[/\bblazers?\b/,'Blazer'],[/\bblousons?\b/,'Blouson'],[/\bdoudounes?\b/,'Doudoune',true]]}

export function localTitle({facts,source,name,category,feminine,ball,colors=[],colorText=''}){
  const raw=fold([source,...(facts?.details||[]).filter(d=>/coupe|longueur|manche|encolure|col\b|motif|d[eé]tail|style|taille/i.test(d.name)).map(d=>d.value)].join(' ; '))
  const kind=kinds[category]?.find(([pattern])=>pattern.test(fold(source)))
  if(kind){name=kind[1];feminine=!!kind[2]}
  if(ball&&category==='robe')name='Robe de bal'
  const text=(' '+raw+' ; '+fold(facts?.link)+' ').replace(/\b(?:sans|without|no) (?:dentelle|tulle|lace|sequins?|paillettes?|broderies?)\b/g,' ')
  const has=pattern=>pattern.test(text)
  const agree=(f,m)=>feminine?f:m
  const dress=category==='robe',trousers=category==='pantalon'||category==='jean'
  // « manches évasées », « ourlet plissé » or « col drapé » describe a part, not the garment.
  const garment=text.replace(/\bmanches?(?: [a-z]+)? (?:plissees?|evasees?|longues?|courtes?|drapees?|froncees?)(?: plissees?)?/g,' ').replace(/\b(?:long|short|flared?|pleated)[ -]sleeves?/g,' ')
    .replace(/\bcol(?: a l encolure)? (?:evase|drape)(?: plisse)?/g,' ').replace(/\btaille ajustee/g,'cintree').replace(/\bmi[- ]?longue?s?\b/g,'midi').replace(/\b(?:buste|poitrine) froncee?/g,'froncee')
  const is=pattern=>pattern.test(garment)

  const occasion=!dress||/\brobe (?:de |d )/.test(fold(name))?'':is(/\b(?:soirees?|galas?|cocktail|banquets?|formel(?:le|s|les)?|bal de promo|evening|formal|prom)\b/)?' de soirée'
    :is(/\b(?:mariages?|demoiselles?|ceremonies?|weddings?|bridesmaid)\b/)?' de cérémonie':''
  const lengths=[[/\b(?:longue?s?|long|maxi|jusqu au sol|floor[- ]length)\b/,agree('longue','long')],[/\bmidi\b/,'midi'],[/\b(?:courte?s?|mini)\b/,agree('courte','court')]]
    .map(([pattern,word])=>[garment.search(pattern),word]).filter(([at])=>at>=0).sort((a,b)=>a[0]-b[0])
  const length=category==='body'||category==='maillot'?'':lengths[0]?.[1]||''

  const mermaid=is(/\b(?:sirene|mermaid|queue de (?:poisson|sirene)|fishtail)\b/),tight=is(/\b(?:moulante?s?|bodycon|fourreau)\b/),waist=is(/\b(?:cintree?s?|cinched|taille affinante)\b/)
  const cuts=[
    mermaid&&'sirène',
    has(/\b(?:bustiers?|sans bretelles|strapless)\b/)&&!/bustier/i.test(name)&&'bustier',
    tight&&!mermaid&&agree('moulante','moulant'),
    trousers&&is(/\bcargo\b/)&&'cargo',trousers&&is(/\bparachute\b/)&&'parachute',trousers&&is(/\bpalazzo\b/)&&'palazzo',
    is(/\b(?:evasee?s?|trapeze|a[- ]line|ligne a)\b/)&&agree('évasée','évasé'),
    is(/\b(?:asymetriques?|asymmetric(?:al)?)\b/)&&'asymétrique',
    is(/\b(?:plissee?s?|pleated)\b/)&&agree('plissée','plissé'),
    is(/\b(?:drapee?s?|draped)\b/)&&agree('drapée','drapé'),
    is(/\b(?:fendue?s?|fentes?|slit)\b/)&&agree('fendue','fendu'),
    is(/\b(?:fronce(?:e|s|es)?|ruched)\b/)&&agree('froncée','froncé'),
    waist&&agree('cintrée','cintré'),
    !mermaid&&!tight&&!waist&&is(/\b(?:ajustee?s?|slim|fitted)\b/)&&agree('ajustée','ajusté'),
    !dress&&is(/\b(?:amples?|oversize|baggy|loose)\b/)&&'ample',
    is(/\b(?:matelassee?|doudoune)\b/)&&agree('matelassée','matelassé'),
  ].filter(Boolean)

  const flowers3d=has(/\b(?:(?:floral(?:e|es)?|floraux|fleurs?|flowers?)(?: [a-z]+){0,3} 3d|3d (?:floral|flowers?)|appliques? flora(?:l|ux))\b/)
  const prints=[
    has(/\bleopard\b/)&&'léopard',has(/\bserpent\b/)&&'imprimé serpent',has(/\b(?:rayee?s?|rayures|striped?)\b/)&&agree('rayée','rayé'),
    has(/\b(?:carreaux|plaid|checked)\b/)&&'à carreaux',has(/\b(?:a pois|polka dots?)\b/)&&'à pois',
    !flowers3d&&has(/\b(?:fleuri(?:e|es|s)?|a fleurs|(?:imprimee?|motifs?|decor) (?:a )?floral|floral print)\b/)&&agree('fleurie','fleuri'),
  ].filter(Boolean)

  const bare=has(/\b(?:epaules? (?:denudees?|nues?)|off[- ](?:the[- ])?shoulders?|bardot)\b/),one=has(/\b(?:une (?:seule )?epaule|one[- ]shoulder|epaule asymetrique)\b/)
  const straps=has(/\b(?:bretelles? (?:fines?|spaghetti)|fines bretelles|spaghetti|nuisette)\b/)
  const deepV=has(/\b(?:col|encolure|decollete)(?: [a-z]+){0,2} v\b|\bv[- ]neck\b/)
  const neck=deepV?'col en V'+(has(/\b(?:v croisee?|col croise en v|crossover)\b/)?' croisé':'')
    :has(/\b(?:(?:col|encolure) carree?|square[- ]neck)\b/)?'col carré':has(/\b(?:ras du cou|ras-du-cou)\b/)?'col ras du cou'
    :has(/\b(?:licou|halter)\b/)?'col licou':has(/\b(?:col montant|high[- ]neck)\b/)?'col montant':has(/\b(?:col drape|col benitier|cowl)\b/)?'col bénitier'
    :has(/\bcol rond\b/)?'col rond':''
  const long=has(/\b(?:manches (?:maxi|longues)|longues manches|long[- ]sleeves?)\b/),short=has(/\b(?:manches courtes|short[- ]sleeves?)\b/)
  const shape=has(/\bmanches? (?:[a-z]+ )?(?:bouffantes?|ballons?|lanternes?)\b|\b(?:puff|lantern)[- ]sleeves?\b/)?'bouffantes':has(/\bmanches evasees\b/)?'évasées'
    :has(/\bmanches (?:[a-z]+ )?a volants\b/)?'à volants':has(/\bmanches chauve[- ]souris\b/)?'chauve-souris':has(/\bmanches papillon\b/)?'papillon':''
  const sleeves=long||short||shape?['manches',long?'longues':short?'courtes':'',shape].filter(Boolean).join(' '):''
  const features=[
    bare&&'épaules dénudées',!bare&&one&&'une épaule',neck,
    trousers&&has(/\b(?:jambes? larges?|wide[- ]leg)\b/)&&'jambes larges',trousers&&has(/\btaille haute\b/)&&'taille haute',trousers&&!has(/\btaille haute\b/)&&has(/\btaille basse\b/)&&'taille basse',
    sleeves,straps&&'fines bretelles',has(/\b(?:dos (?:nue?|ouvert)|backless|open[- ]back)\b/)&&'dos nu',has(/\b(?:dos lace|lace[- ]up back)\b/)&&'dos lacé',
    flowers3d&&'fleurs 3D',has(/\b(?:sequins?|paillettes?|paillet)\b/)&&'paillettes',has(/\b(?:strass|rhinestones?)\b/)&&'strass',has(/\bperles\b/)&&'perles',
    has(/\b(?:broderies?|brodee?s?|embroider(?:ed|y))\b/)&&'broderies',!/volants/.test(sleeves)&&has(/\b(?:volants?|ruffles?|ruffled)\b/)&&'volants',
    has(/\b(?:(?<!teinture a )noeuds?(?! torsade)|bow(?:knot)?)\b/)&&'nœud',has(/\b(?:franges|fringes?)\b/)&&'franges',has(/\bcape\b/)&&'cape',
    trousers&&has(/\bpoches\b/)&&'poches',category==='combinaison'&&has(/\bceinture\b/)&&'ceinture',
    category==='combinaison'&&has(/\bjambes? larges?\b/)&&'jambes larges',category==='combinaison'&&has(/\bfermeture eclair\b/)&&'fermeture éclair',
  ].filter(Boolean)
  const lace=text.replace(/\b(?:dos|corset|bustier) lace\b|\blace[- ]up\b/g,' ')
  const fabrics=[
    /\b(?:dentelles?|lace)\b/.test(lace)&&'dentelle'+(/\bdentelle tricotee\b/.test(lace)?' tricotée':''),has(/\bsatin(?:ee?)?\b/)&&'satin',has(/\btulle\b/)&&'tulle',
    has(/\bvelours\b/)&&'velours',has(/\bjacquard\b/)&&'jacquard',has(/\bmousseline\b/)&&'mousseline',has(/\b(?:pu|similicuir|faux leather)\b/)&&'similicuir',
  ].filter(Boolean)
  const sleeveless=!sleeves&&!straps&&!cuts.includes('bustier')&&has(/\b(?:sans manches?|sleeveless)\b/)
  const event=!dress?'':has(/\b(?:mariages?|weddings?|demoiselles? d honneur|bridesmaid)\b/)?'pour mariage':has(/\bgalas?\b/)?'pour gala':has(/\bcocktail\b/)?'pour cocktail':''
  const styles=[
    has(/\belegante?s?\b|\belegant\b/)&&agree('élégante','élégant'),has(/\bvintage\b/)&&'vintage',has(/\b(?:boheme|boho)\b/)&&'bohème',has(/\bgothique\b/)&&'gothique',
    has(/\bstreetwear\b/)&&'streetwear',!dress&&has(/\bdecontractee?s?\b/)&&agree('décontractée','décontracté'),has(/\by2k\b/)&&'Y2K',has(/\bchic\b/)&&'chic',!/paillettes|strass/.test(features.join(' '))&&is(/\b(?:brillante?s?|scintillante?s?|glitter)\b/)&&agree('brillante','brillant'),
    has(/\bromantique\b/)&&'romantique',!prints.length&&has(/\bunie\b/)&&agree('unie','uni'),
  ].filter(Boolean)

  const shade=shadeOf(facts,colors,raw)||colorText
  const chosen={cuts:[],prints:[],features:[],fabrics:[],styles:[],sleeveless:false,event:''}
  const write=()=>{
    const list=chosen.features,listed=list.length>1?list.slice(0,-1).join(', ')+' et '+list.at(-1):list[0]
    return [name+occasion,length,...cuts.filter(c=>chosen.cuts.includes(c)),...chosen.styles,...chosen.prints.filter(p=>!/^à/.test(p)),shade,
      ...chosen.prints.filter(p=>/^à/.test(p)),chosen.sleeveless&&'sans manches',listed&&'à '+listed,chosen.fabrics.length&&'en '+chosen.fabrics.join(' et '),chosen.event].filter(Boolean).join(' ')
  }
  // The most searched details come first; each one must fit whole, and the filling stops once the title is full enough.
  const take=(key,value)=>{
    if(!value||write().length>=limit)return
    const before=chosen[key];chosen[key]=Array.isArray(before)?[...before,value]:value
    if(write().length>limit)chosen[key]=before
  }
  take('cuts',cuts[0]);take('prints',prints[0]);take('features',features[0]);take('fabrics',fabrics[0]);take('features',features[1]);take('cuts',cuts[1])
  if(write().length<enough+10)take('event',event)
  const more=[['features',features[2]],['sleeveless',sleeveless],['cuts',cuts[2]],['fabrics',fabrics[1]],['features',features[3]],['event',event],['styles',styles[0]],['styles',styles[1]],['styles',styles[2]],['cuts',cuts[3]]]
  for(const [key,value] of more){if(write().length>=enough)break;take(key,value)}
  return write()
}
