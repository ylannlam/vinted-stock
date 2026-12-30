// Note « drop » d'un vendeur Vinted, d'après son dressing public et ses évaluations datées. Réglée sur les réponses de
// l'utilisateur (étude du 28/12/2026) : que du drop pur, rien sous 25 €, pas de compte mélangé avec un vrai vide-dressing,
// et un compte qui vend ou dont les annonces plaisent. Elle ne voit pas les photos : un compte à vraies photos peut passer.
export const plain=t=>String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
export const stopWords=new Set('de du des la le les a en et avec pour sur style effet lot cm the un une d l au aux dans sans noir noire blanc blanche dore doree'.split(' '))
// Les mots qui comptent d'un titre, sans pluriel : deux annonces du même article partagent presque tous ces mots.
export const titleKey=t=>[...new Set((plain(t).match(/[a-z]{3,}/g)||[]).filter(w=>!stopWords.has(w)).map(w=>w.replace(/s+$/,'')))]
const same=(a,b)=>{const n=a.filter(w=>b.includes(w)).length;return a.length>=3&&b.length>=3&&n>=3&&n/Math.min(a.length,b.length)>=.75}

const generic=/^(tendance|vintage.*|noel|art|decoration|deco|sans marque|inconnu|maison|handmade|fait main|amazon|accessoire.*|bijoux|autre|made in.*)$/
const flea=/\bancien(ne)?s?\b|argent (massif|925)|\b925\b|signe\b|siecle|epoque|\bannees? \d|limoges|gien|sarreguemines|faience|porcelaine|\b19[0-8]\d\b|plaque or|chine de|collection/
const old=/porcelaine|limoges|bavaria|faience|vallauris|gien|\bancien(ne)?s?\b|argent massif|collection/
const families=['mural|lampe|vase|miroir|statue|figurine|coussin|tapis|plaid|abat|guirlande|cadre|tenture|suspension|plateau|bougeoir|horloge|rideau|statuette',
  'robe|pull|jean|manteau|top|blouse|corset|pantalon|cardigan|chemis|veste|gilet|jupe|combi','bottes|baskets|bottines|sandale|mocassin|escarpin','collier|boucle|bague|bracelet|bijou',
  '\\bsac\\b|pochette|trousse','\\bjeu\\b|jouet|puzzle|peluche|echec|cosplay|casque','mug|verre|tasse|savon|boite|coffret|pichet|assiette','drum|kalimba'].map(r=>new RegExp(r))
// Marques qu'on trouve dans la garde-robe ou la maison d'un particulier : un compte qui en a beaucoup n'est pas du drop pur.
const real=new Set(('zara|h&m|nike|adidas|shein|bershka|pull & bear|pull&bear|stradivarius|mango|kiabi|primark|levi\'s|levis|jules|celio|decathlon|quechua|domyos|puma|reebok|new balance|converse|vans|asos|lacoste|'+
  'ralph lauren|polo ralph lauren|tommy hilfiger|calvin klein|the north face|uniqlo|c&a|camaieu|promod|jennyfer|naf naf|etam|undiz|gemo|la halle|tex|okaidi|petit bateau|vertbaudet|orchestra|disney|sergent major|'+
  'jacadi|cyrillus|sezane|sandro|maje|ba&sh|the kooples|guess|michael kors|longchamp|lancaster|lancel|le tanneur|desigual|morgan|pimkie|cache cache|bonobo|only|vero moda|jack & jones|esprit|benetton|superdry|'+
  'carhartt|dickies|timberland|dr. martens|minelli|eram|andre|geox|clarks|birkenstock|crocs|new look|boohoo|hollister|abercrombie & fitch|gap|massimo dutti|oysho|intimissimi|calzedonia|ikea|sony|apple|samsung|'+
  'nintendo|playstation|microsoft|xbox|lego|playmobil|under armour|kappa|fila|ellesse|champion|umbro|le coq sportif|napapijri|diesel|armani|hugo boss|boss|burberry|gucci|louis vuitton|prada|dior|chanel|swarovski|'+
  'pandora|casio|fossil|rowenta|philips|tefal|seb|moulinex|babolat|wilson|artengo|kipsta|salomon|columbia|patagonia|helly hansen|comptoir des cotonniers|gerard darel|zadig & voltaire|isabel marant|ikks|kaporal|'+
  'teddy smith|redskins|schott|chevignon|oxbow|quiksilver|roxy|billabong|rip curl|volcom|element|woolmark|vallauris').split('|'))

export const brandOf=brand=>real.has(plain(brand).trim())

// Les lignes de l'onglet « Évaluations » d'un profil : une date par évaluation, la ligne suivante dit si la vente a abouti.
// Vinted écrit « il y a 1 mois » de 30 à 60 jours : ces ventes-là ne sont plus dans les 30 derniers jours.
// pace : ventes par 30 jours, estimées. La page n'en montre qu'une vingtaine : quand toutes ont moins d'un mois, vingt ventes en
// six jours font cent par mois. « 1 semaine » va de 7 à 13 jours : l'âge le plus long est pris, pour ne pas surestimer.
export function readReviews(lines){
  const list=(Array.isArray(lines)?lines:[]).filter(l=>typeof l==='string').slice(0,200);let sales=0,done=0,failed=0,oldest=0
  list.forEach((line,k)=>{
    const m=line.trim().match(/^il y a (\d+|une?) (minute|heure|jour|semaine|mois|an)/i)
    if(!m)return
    if(/n['’]a pas abouti/i.test(list[k+1]||''))return void failed++
    done++
    const n=/^un/i.test(m[1])?1:Number(m[1]),unit=m[2].toLowerCase()
    if(n*{minute:0,heure:0,jour:1,semaine:7,mois:31,an:365}[unit]>30)return
    sales++
    oldest=Math.max(oldest,unit==='semaine'?n*7+6:unit==='jour'?n:1)
  })
  return {sales,done,failed,pace:sales>=5&&sales===done?Math.max(sales,Math.round(sales*30/oldest)):sales}
}

// Le texte d'une annonce : hashtags, émojis et tournures de fiche produit en nombre = description toute faite.
export const readyMade=text=>{const t=String(text||'');return (t.match(/#[\p{L}\d_]+/gu)||[]).length>=3||(t.match(/[\u{1F300}-\u{1FAFF}✨✅❤🌸⚡]/gu)||[]).length>=3||
  (t.match(/envoi (rapide|soigné)|expédition soignée|idée cadeau|idéal|parfait (pour|dans|en)|dimensions ?:|apporte|ambiance/gi)||[]).length>=2}

// items : les annonces lues (titre, marque, taille vide pour un objet, prix, favoris). reviews : les lignes des évaluations.
// ready : la description d'une de ses annonces est toute faite. known : les mots des titres d'articles de comptes drop déjà
// suivis. Rend la note, le verdict et les raisons en clair.
export function dropScore({items,reviews,ready},known=[]){
  const list=(Array.isArray(items)?items:[]).filter(i=>i&&typeof i.title==='string'),n=list.length||1,prices=list.map(i=>i.price).filter(p=>p>0),why=[]
  const part=test=>list.filter(test).length/n,percent=v=>Math.round(v*100)+' %'
  let note=0
  const add=(points,reason)=>{if(points){note+=points;if(points>0&&reason)why.push(reason)}}
  const dear=prices.length?prices.filter(p=>p>=25).length/prices.length:0
  add(dear>=.8?4:dear>=.4?1:-2,percent(dear)+' des articles à 25 € ou plus')
  const length=list.reduce((s,i)=>s+i.title.length,0)/n
  add(length>=45?2:length>=34?1:length<25?-2:0,'titres longs et détaillés')
  add(part(i=>!i.brand||generic.test(plain(i.brand).trim()))>=.7?1:0,'aucune marque ou fausse marque')
  add(prices.length&&prices.filter(p=>[.99,.49,.9,.5].includes(Math.round(p%1*100)/100)).length/prices.length>=.5?1:0,'prix en ,99')
  const groups=new Map()
  for(const i of list){const t=plain(i.title),k=families.findIndex(r=>r.test(t));if(k>=0)groups.set(k,(groups.get(k)||0)+1)}
  const mixed=[...groups.values()].filter(v=>v>=Math.max(2,.05*list.length)).length
  add(mixed>=3&&dear>=.4?1:0,mixed+' rayons sans rapport')
  add(ready?1:0,'description toute faite')
  const seen=readReviews(reviews),tries=seen.done+seen.failed
  add(tries>=8&&seen.failed/tries>=.12?1:0,'ventes souvent annulées')
  const fleaMarket=part(i=>flea.test(plain(i.title)))>=.2
  add(fleaMarket?-4:0)
  const keys=list.map(i=>titleKey(i.title)),copies=new Set(list.filter((i,k)=>known.some(w=>same(keys[k],w))).map(i=>i.title)).size
  add(copies>=3?3:copies,copies+' article'+(copies>1?'s':'')+' aussi chez des comptes drop suivis')
  const brands=new Map()
  for(const i of list){const b=(i.brand||'').trim();if(b)brands.set(b,(brands.get(b)||0)+1)}
  if(!fleaMarket){
    const invented=[...brands].filter(([b,c])=>c<=2&&!real.has(plain(b))&&!generic.test(plain(b))).length
    add(list.length>=2&&invented/n>=.5?2:0,'marques inventées ('+invented+' différentes)')
    const skip=new Set(['vintage','de','la','le','en'])
    const named=part(i=>{const b=plain(i.brand||'').split(/\s+/).filter(Boolean),t=plain(i.title).split(/\s+/).slice(0,4);return b.length>1&&b.some(w=>t.includes(w)&&!skip.has(w))})
    add(named>=.3?1:0,'le nom du produit sert de marque')
  }
  const twice=new Map()
  for(const i of list){const k=i.title+'|'+i.price;twice.set(k,(twice.get(k)||0)+1)}
  const doubles=[...twice.values()].reduce((s,v)=>s+v-1,0)
  add(list.length<=60&&doubles>=2?1:0,doubles+' annonces en double')
  const likes=list.reduce((s,i)=>s+(i.likes||0),0)/n,objects=part(i=>!i.size)
  const brandsShare=part(i=>real.has(plain(i.brand||'').trim())),oldShare=part(i=>old.test(plain(i.title+' '+(i.brand||''))))
  let verdict=dear<.3?'cheap':note>=7?'drop':note>=5?'doubt':'no'
  if(verdict!=='cheap'&&(brandsShare>=.2||oldShare>=.08))verdict='mixed'
  else if((verdict==='drop'||verdict==='doubt')&&seen.sales<5&&likes<5)verdict='dead'
  return {note,verdict,why,sales:seen.sales,likes:Math.round(likes*10)/10,objects:Math.round(objects*100)/100,dear:Math.round(dear*100)/100,count:list.length}
}
