// Le type d'un article vendu par un concurrent (Bijoux, Meubles, Robes…), pour le filtre de l'onglet Concurrents.
// La rubrique Vinted décide d'abord. Trop vague (« Décoration », « Accessoires », « Maison »), elle est précisée par le titre :
// Vinted n'a pas de rayon pour les meubles d'adulte, une table basse y est donc rangée dans « Décoration ».
// Dans un titre, c'est le premier objet nommé qui compte : « nappe de table » est une nappe, « porte-bagues » un rangement.
// Ce qui reste inconnu va dans « Autres ».
const plain=value=>String(value||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/œ/g,'oe').replace(/[^a-z0-9]+/g,' ').trim()

// Écriture des mots : « | » sépare, le pluriel est compris, « _ » accepte les petits mots (boite_bijou : boîte à bijoux).
const link='(?: (?:de|d|du|des|a|au|aux|pour|la|le|les|l|en))* '
const source=words=>words.split('|').map(phrase=>phrase.split(/([ _])/).map(w=>w==='_'?link:w===' '?' ':w.length>2?w+'[sx]?':w).join('')).join('|')
const finder=(words,raw='')=>words||raw?new RegExp('\\b(?:'+[raw,words&&source(words)].filter(Boolean).join('|')+')\\b','g'):null
const animal='(?:chiens?|chats?|chiots?|chatons?|animal|animaux)'

// name : le bouton. path : les rubriques Vinted sûres. words : les objets du titre. raw : tournures écrites à la main.
// late : mots qui ne comptent que si aucun objet n'est reconnu. L'ordre est celui des boutons.
const articles=[
  {key:'jewelry',name:'Bijoux',path:/\bbijou/,words:'bijou|bague|collier|bracelet|boucle_oreille|puce_oreille|pendentif|creole|sautoir|chevaliere|broche|piercing|gourmette|jonc|charm|medaillon|chaine_cheville|chaine_cou|chaine_corps|manchette|parure|alliance|solitaire|ras_cou'},
  {key:'furniture',name:'Meubles',path:/\b(?:meubles?|ameublement|mobilier)\b/,words:'table|chaise|fauteuil|canape|sofa|tabouret|pouf|commode|buffet|meuble|console|banc|banquette|bibliotheque|gueridon|desserte|chevet|tete_lit|armoire|etagere|bureau|vitrine|lit|coiffeuse|paravent|repose pied|sellette|bout_canape|salon_jardin|meridienne|ottoman|portant|penderie'},
  {key:'light',name:'Luminaires',path:/\b(?:luminaires?|eclairages?|lampes?)\b/,words:'lampe|luminaire|suspension|lustre|applique|veilleuse|lampadaire|abat jour|ampoule|lanterne|spot|plafonnier|neon|projecteur|ruban led|bande led|bougie led|pied_lampe|lampion|baladeuse|boule lumineuse',
    raw:'guirlandes?(?: [a-z0-9]+){0,4} (?:lumineuses?|leds?|solaires?|electriques?|guinguettes?)',late:'lumineux|lumineuse|lumiere|led'},
  {key:'deco',name:'Déco',words:'vase|miroir|horloge|pendule|reveil|cadre|tableau|affiche|poster|toile|sculpture|statue|statuette|buste|bougeoir|bougie|photophore|chandelier|porte bougie|porte photo|porte plante|porte encens|cache pot|pot|plante|fleur|bouquet|couronne|attrape reve|macrame|sticker|papier peint|boule|demi boule|demi sphere|sphere|coupelle|vide poche|sablier|globe|mappemonde|dome|cloche|encens|brule parfum|bruleur|diffuseur|figurine|sapin|ornement|trophee|tete_cerf|centre_table|deco_table|decoration_table|serre livre|boite_musique|boite musicale|guirlande|fanion|carillon|masque|enseigne|panneau|plaque murale|plaque metal|arbre|nain_jardin|magnet|fontaine|bonsai|branche|pampa|soliflore|amphore|jarre|urne|suspension macrame|suspension_plante|support_plante|support_bougie',late:'deco|decoration|decoratif|decorative|mural|murale'},
  {key:'textile',name:'Textiles',path:/\b(?:textiles?|linge|tapis|rideaux|coussins?|couvertures?|plaids?|literie)\b/,words:'tapis|coussin|plaid|rideau|voilage|couverture|couvre lit|couvre canape|couette|housse|drap|taie|parure_lit|parure_drap|parure_couette|linge|nappe|chemin_table|serviette|torchon|jete_lit|jete_canape|tenture|tapisserie|oreiller|traversin|edredon|courtepointe|paillasson|descente_lit|moquette|toile ciree|anneau_rideau|bague_rideau|embrasse_rideau|tringle_rideau|gant_toilette|galette_chaise'},
  {key:'storage',name:'Rangement',path:/\b(?:rangements?|organisation)\b/,words:'rangement|organiseur|organisateur|boite|panier|corbeille|caisse|coffre|casier|bac|porte bijou|porte bague|porte collier|porte boucle_oreille|porte manteau|porte chaussure|porte revue|porte parapluie|porte document|presentoir|arbre_bijou|coffret_bijou|support|crochet|patere|cintre|range chaussure|range bijou|range document|sac_rangement|sac_linge|tiroir|separateur|malle|accroche|tour_maquillage|classeur|trieur'},
  {key:'kitchen',name:'Cuisine',path:/\b(?:cuisine|arts? de la table|vaisselle|ustensiles?|couverts)\b/,words:'assiette|bol|tasse|mug|verre_vin|verre_eau|verre_cocktail|verre_whisky|verre_pied|carafe|couvert|couteau|fourchette|cuillere|poele|casserole|marmite|cocotte|moule|theiere|cafetiere|bouilloire|planche_decouper|ustensile|saliere|poivrier|saladier|plateau|plat|service_table|service_the|service_cafe|set_table|vaisselle|gourde|bouteille|thermos|dessous_verre|dessous_plat|sous verre|sous plat|rond_serviette|porte couteau|egouttoir|pot_epice|etagere_epice|range epice|range couvert|sucrier|beurrier|coquetier|pichet|flute_champagne|coupe_champagne|coupe_glace|coupe_fruit|corbeille_fruit|corbeille_pain|boite_repas|boite_dejeuner|boite_the|lunch box|rape|mixeur|blender|robot_cuisine|grille pain|passoire|tablier|decapsuleur|tire bouchon|shaker|huilier|distributeur_boisson|bocal|bocaux|balance_cuisine|emporte piece|seau_glace|gant_cuisine|manique',raw:'verres'},
  {key:'bath',name:'Bain et beauté',path:/\b(?:beaute|parfums?|soins?|maquillage|salles? de bains?)\b/,words:'distributeur_savon|porte savon|porte brosse|porte serviette|derouleur|papier toilette|brosse|parfum|maquillage|rouge_levre|palette|pinceau_maquillage|miroir_maquillage|creme_visage|creme_main|masque_visage|serum|vernis|seche cheveux|lisseur|boucleur|rideau_douche|pommeau|savon|lunette_toilette|lunette_wc'},
  {key:'bags',name:'Sacs et accessoires',path:/\b(?:sacs?|bagagerie|bagages?)\b/,words:'sac|sacoche|pochette|cabas|tote bag|besace|valise|trousse|vanity|portefeuille|portemonnaie|porte monnaie|porte feuille|porte carte|porte cle|porte passeport|ceinture|echarpe|foulard|bonnet|chapeau|casquette|beret|gant|moufle|lunette|montre|parapluie|barrette|chouchou|serre tete|bandeau|pince_cheveu|chale|etole|cravate|noeud papillon|eventail|charm_sac|bijou_sac|bracelet_montre|cartable|chaussette|snood|cagoule'},
  {key:'shoes',name:'Chaussures',path:/\bchaussures?\b/,words:'chaussure|basket|sneaker|botte|bottine|sandale|escarpin|mule|chausson|pantoufle|claquette|mocassin|ballerine|tong|espadrille|sabot'},
  {key:'toys',name:'Jouets',path:/\b(?:jouets?|peluches?)\b/,words:'jouet|peluche|doudou|poupee|puzzle|lego|playmobil|barbie|hochet|toupie|jeu|montessori|maison_poupee|voiture telecommandee|voiture_enfant|dinette|cheval_bascule|tapis_jeu|tapis_eveil|mobile_bebe|circuit|squishy|fidget'},
  {key:'tech',name:'High-tech',path:/\b(?:electronique|informatique|jeux video|consoles?|telephon\w*|audio|electromenager)\b/,words:'telephone|smartphone|coque|ecouteur|casque|chargeur|cable|enceinte|clavier|souris|manette|console_jeu|jeu video|montre connectee|tapis_souris|support_telephone|support_tablette|support_ordinateur|support_pc|camera|appareil photo|drone|videoprojecteur|tablette tactile|tablette graphique|batterie externe|ordinateur|ecran|radio|tourne disque|micro|ventilateur|humidificateur|aspirateur|imprimante|housse_telephone|housse_ordinateur'},
  {key:'pets',name:'Animaux',path:/\banima(?:l|ux)\b/,words:'niche|griffoir|litiere|gamelle|laisse|harnais|aquarium',
    raw:'(?:arbre|panier|niche|collier|gamelle|laisse|harnais|fontaine|litiere)s?(?: (?:a|pour|de))? '+animal+'|(?:arbre|panier|lit|coussin|tapis|collier|fontaine|jouet|sac|caisse|cage|fauteuil|canape|maison|manteau|distributeur)s?(?: [a-z0-9]+){0,5} pour (?:petits? |grands? )?'+animal},
  {key:'car',name:'Auto',path:/\b(?:voitures?|autos?|motos?|vehicules?)\b/,words:'housse_volant|housse_siege|pare soleil|tableau_bord|plaque_immatriculation|retroviseur|accessoire_voiture',
    raw:'(?:organiseur|rangement|support|housse|tapis|coussin|poubelle|boite|crochet|chargeur)s?(?: [a-z0-9]+){0,4} (?:voiture|auto)'},
  {key:'garden',name:'Jardin',path:/\bjardin\b/,words:'arrosoir|parasol|transat|hamac|jardiniere|serre|tuyau|secateur|balancoire|barbecue|nichoir|mangeoire|outil_jardin|brise vue|tonnelle'},
  {key:'leisure',name:'Loisirs',path:/\b(?:loisirs?|sports?|livres?|divertissement|papeterie|fournitures de bureau|collections?|musique)\b/,words:'livre|carnet|agenda|stylo|roman|manga|cahier|velo|trottinette|ballon|raquette|haltere|yoga|tente|sac_couchage|guitare|tapis_yoga|tapis_sport|tapis_gym|dvd|vinyle|carte_postale|diamond painting|broderie|loisir creatif|panier_basket|flechette|tennis_table'},
]
const clothes=[
  {key:'dresses',name:'Robes',path:/\brobes?\b/,words:'robe|caftan|kaftan|abaya|djellaba'},
  {key:'skirts',name:'Jupes',path:/\bjupes?\b/,words:'jupe|minijupe|jupon'},
  {key:'tops',name:'Hauts',path:/\b(?:hauts?|t shirts?|tops?|chemises?|chemisiers?|blouses?|tuniques?|debardeurs?|bodies|bodys?|polos?)\b/,words:'haut|top|t shirt|tee shirt|tshirt|chemise|chemisier|blouse|tunique|debardeur|body|bodies|bustier|corset|caraco|polo|cache coeur'},
  {key:'knits',name:'Pulls et gilets',path:/\b(?:sweats?|pulls?|gilets?|cardigans?)\b/,words:'pull|pullover|gilet|cardigan|sweat|sweatshirt|hoodie|bolero|col roule|sous pull|polaire'},
  {key:'coats',name:'Manteaux et vestes',path:/\b(?:manteaux?|vestes?|blazers?|blousons?|doudounes?|vetements d exterieur)\b/,words:'manteau|veste|blouson|doudoune|parka|trench|blazer|cape|poncho|impermeable|caban|perfecto|bomber|kimono|k way|coupe vent|duffle coat|pardessus'},
  {key:'pants',name:'Pantalons et shorts',path:/\b(?:pantalons?|jeans?|shorts?|leggings?|pantacourts?|joggings?)\b/,words:'pantalon|jean|legging|jogging|short|bermuda|sarouel|pantacourt|chino|cargo|corsaire'},
  {key:'sets',name:'Ensembles',path:/\b(?:ensembles?|tailleurs?|combinaisons?|combishorts?|combi shorts?|costumes?)\b/,words:'ensemble|combinaison|combishort|combi|tailleur|deux pieces|2 pieces|co ord|salopette|costume'},
  {key:'night',name:'Lingerie et nuit',path:/\b(?:lingerie|sous vetements?|pyjamas?|nuit|chaussettes|collants|peignoirs?)\b/,words:'lingerie|soutien gorge|culotte|string|nuisette|pyjama|collant|chaussette|chemise_nuit|robe_chambre|peignoir|deshabille|porte jarretelle|boxer|brassiere|guepiere|gaine|calecon|grenouillere|tenue_nuit|ensemble_lingerie|ensemble_nuit|ensemble_pyjama|body_lingerie'},
  {key:'swim',name:'Bain',path:/\b(?:maillots?|plage)\b/,words:'maillot|maillot_bain|bikini|pareo|monokini|trikini|tankini|sarong'},
  {key:'sport',name:'Sport',path:/\bvetements de sport\b/,words:'survetement|tenue_sport|ensemble_sport|legging_sport|brassiere_sport|maillot_foot|maillot_football|maillot_cyclisme|combinaison_ski|pantalon_ski|veste_ski'},
  {key:'costume',name:'Déguisements',path:/\b(?:deguisements?|tenues particulieres)\b/,words:'deguisement|cosplay|costume_halloween|costume_carnaval'},
]
const other={key:'other',name:'Autres'}
// Une rubrique peut nommer deux types (« Vestes en jean », « Linge de cuisine ») : le premier de cet ordre l'emporte.
const order={articles:['pets','tech','car','jewelry','toys','furniture','light','textile','kitchen','storage','bath','shoes','bags','garden','leisure'],
  clothes:['sport','swim','night','costume','sets','coats','knits','dresses','skirts','tops','pants']}
const side=(list,kind)=>({list:[...list,other],paths:order[kind].map(k=>list.find(t=>t.key===k)),
  words:list.map(t=>[t.key,finder(t.words,t.raw)]),late:list.filter(t=>t.late).map(t=>[t.key,finder(t.late)])})
const sides={articles:side(articles,'articles'),clothes:side(clothes,'clothes')}
const sideOf=kind=>sides[kind==='clothes'?'clothes':'articles']

// Les rubriques trop vagues : le titre ne peut choisir que parmi « within », et « key » sert quand il ne dit rien.
const home=['furniture','light','deco','textile','storage','kitchen','bath','garden']
const vague=[{test:/\bdecorations?\b/,key:'deco',within:home},{test:/^accessoires?\b/,key:'bags',within:['jewelry','bags']},{test:/^maison\b/,key:'other',within:home}]
// L'identifiant seul, sans le nom : les rubriques connues du site.
const ids={1918:'Maison',1934:'Décoration',1960:'Luminaires',1499:'Jeux et jouets',1037:'Manteaux et vestes',13:'Sweats et sweats à capuche',8:'Blazers',10:'Robes',11:'Jupes',12:'Hauts et t-shirts',183:'Jeans',9:'Pantalons et leggings',15:'Shorts',1035:'Combinaisons et combishorts',28:'Maillots de bain',29:'Lingerie et pyjamas',73:'Vêtements de sport',1782:'Costumes et tenues particulières'}

// Un mot placé après « pour », « de », « en forme de »… décrit l'objet, il ne le nomme pas. Sauf après une quantité : « lot de 3 lampes ».
const after=/(?:^| )(?:(?:pour|de|d|du|des)(?: (?:la|le|les|l|un|une|votre|ton|\d+))*|(?:a|au|aux|en|sur|sans|avec|facon|effet|forme|motif|style|imprime|theme|type)(?: (?:la|le|les|l|un|une))*) $/
const amount=/(?:^| )(?:lot|paire|set|ensemble|duo|trio|kit|serie|pack|collection|assortiment|coffret|piece|modele|x?\d+)s?(?: x?\d+)?$/
const named=(text,index)=>{const before=text.slice(0,index),found=after.exec(before);return !found||amount.test(before.slice(0,found.index))}
function inText(finders,text,within,strict=true){
  let best=null
  for(const [key,find] of finders){
    if(within&&!within.includes(key))continue
    for(const m of text.matchAll(find)){
      if(strict&&!named(text,m.index))continue
      // Le premier objet nommé ; au même endroit, le nom le plus long : « table » cède devant « table de jeu ».
      if(!best||m.index<best.at||m.index===best.at&&m[0].length>best.size)best={key,at:m.index,size:m[0].length}
      break
    }
  }
  return best?.key||''
}

// Le type d'une vente : { category, category_id, title }, côté « articles » ou « clothes ».
export function rivalType(item,kind='articles'){
  const s=sideOf(kind),named=(Array.isArray(item?.category)?item.category:[]).map(plain).filter(Boolean)
  const path=named.length?named:ids[item?.category_id]?[plain(ids[item.category_id])]:[]
  for(const [k,crumb] of path.entries()){
    // « Blazers et tailleurs » mêle vestes et ensembles : la rubrique du dessous le dit.
    if(crumb==='blazers et tailleurs'&&path[k+1])continue
    const sure=s.paths.find(t=>t.path.test(crumb));if(sure)return sure.key
  }
  const loose=s===sides.articles?vague.find(v=>path.some(c=>v.test.test(c))):null,last=path.at(-1)
  // « Décoration › Vases » : la dernière rubrique nomme l'objet. « Décoration › Autres » ne dit rien : le titre tranche.
  const sub=last?inText(s.words,last,loose?.within):''
  if(sub)return sub
  const title=plain(item?.title)
  return inText(s.words,title,loose?.within)||inText(s.late,title,loose?.within,false)||loose?.key||other.key
}
export const typeName=(key,kind='articles')=>sideOf(kind).list.find(t=>t.key===key)?.name||other.name
// Plusieurs ventes du même article : le type de celle qui est montrée, sinon celui d'une autre du groupe.
export const groupType=(items,first=items[0])=>[first,...items].map(i=>i.type).find(t=>t&&t!==other.key)||other.key
// Les boutons : les types présents, avec leur nombre. Un type choisi reste visible même vide, pour pouvoir le retirer.
export function typeCounts(types,kind='articles',chosen=[]){
  const count=new Map()
  for(const t of types)count.set(t,(count.get(t)||0)+1)
  return sideOf(kind).list.filter(t=>count.has(t.key)||chosen.includes(t.key)).map(t=>({key:t.key,name:t.name,n:count.get(t.key)||0}))
}
// Le choix gardé dans le navigateur, un par côté. Illisible ou ancien : aucun filtre.
export function savedTypes(text){
  let saved;try{saved=JSON.parse(text)}catch{}
  const keep=kind=>(Array.isArray(saved?.[kind])?saved[kind]:[]).filter((k,i,all)=>all.indexOf(k)===i&&sideOf(kind).list.some(t=>t.key===k))
  return {articles:keep('articles'),clothes:keep('clothes')}
}

// Le type « Sacs et accessoires » mêle les sacs aux ceintures, montres et foulards : seul un vrai sac est concerné. La rubrique
// Vinted le dit ; sinon le titre, quand le sac y est nommé avant tout autre accessoire (« bijou de sac » reste un bijou de sac).
const bagWord=/\b(?:sacs?|sacoches?|pochettes?|cabas|tote bags?|besaces?|cartables?|valises?|bagages?|bagagerie)\b/
const otherWord=/\b(?:ceintures?|echarpes?|foulards?|bonnets?|chapeaux?|casquettes?|berets?|gants?|moufles?|lunettes?|montres?|parapluies?|barrettes?|chouchous?|serre tetes?|bandeaux?|pinces?|chales?|etoles?|cravates?|noeuds? papillons?|eventails?|chaussettes?|snoods?|cagoules?|portefeuilles?|porte ?monnaies?|porte ?feuilles?|porte cartes?|porte cles?|porte passeports?|trousses?|vanity|charms?|bijoux?)\b/
export function isBag(item){
  if(rivalType(item,'articles')!=='bags')return false
  if((Array.isArray(item?.category)?item.category:[]).map(plain).some(c=>bagWord.test(c)))return true
  const title=plain(item?.title),at=title.search(bagWord),other=title.search(otherWord)
  return at>=0&&(other<0||at<other)
}
