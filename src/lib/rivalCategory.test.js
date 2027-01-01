import test from 'node:test'
import assert from 'node:assert/strict'
import {groupType,rivalType,savedTypes,typeCounts,typeName} from './rivalCategory.js'
import {womensClothingCatalog} from '../../server/womens-clothing-catalog.js'

const name=(title,kind='articles',category,category_id)=>typeName(rivalType({title,category,category_id},kind),kind)
const check=(list,kind)=>{const wrong=Object.entries(list).flatMap(([type,titles])=>titles.map(t=>[t,name(t,kind),type])).filter(([,got,want])=>got!==want);assert.deepEqual(wrong,[])}

test('articles sans rubrique : le premier objet nommé dans le titre décide, pluriels et accents compris',()=>{
  check({
    Bijoux:['Bague dorée ajustable','BAGUES acier inoxydable lot de 5','Collier perles','Boucles d’oreilles créoles','Lot de 3 bracelets joncs','Paire de boucles d’oreilles fleur','Parure bijoux mariage','Pendentif cœur','Coffret collier et bracelet','Chaîne de cheville','Bijou de tête'],
    Meubles:['Table basse gigogne noire','Table d’appoint pliante en bambou, pieds en X','Tables de chevet x2','Étagère d’angle murale','Étagères murales acrylique','Ensemble de 4 chaises scandinaves','Set de 2 tables gigognes','Petit meuble à chaussures','Tête de lit capitonnée','Console d’entrée','Chevet industriel','Bureau pliant','Pouf coffre velours','Salon de jardin'],
    Luminaires:['Lampe champignon chromée rechargeable','Lampes de chevet lot de 2','Abat-jour pour lampe','Abat-jours bauhaus','Lampe de table rechargeable','Lampe de bureau','Suspension rotin','Veilleuse ronde de chevet, forme champignon','Guirlande lumineuse décorative','Guirlande boules coton LED','Pied de lampe laiton','Lampe en forme de vase','Petit champignon lumineux blanc','Lot de 2 appliques murales'],
    Déco:['Lot de 8 demi-boules disco murales argentées','Miroir soleil doré bohème','Vase bulle verre vert','Vase forme sac à main','Guirlande boules coton rose','Bougeoir laiton torsadé','Photophore verre fumé gris','Tête de cerf murale résine','Statuette en forme de table','Cadre photo mural lot','Centre de table mariage','Décoration de table noël','Boîte à musique vintage','Porte-plante macramé','Fleurs séchées','Déco murale métal','Suspension macramé pour plante','Horloges murales','Tableau lampe Van Gogh'],
    Textiles:['Nappe de table','Nappes rondes','Chemin de table lin','Housse de coussin','Housses de chaise extensibles','Plaid grosse maille crème','Tapis de couloir bordeaux','Tapis de bain original','Rideaux occultants','Parure de lit 2 personnes','Bagues de rideaux dorées','Toile cirée','Linge de lit','Serviettes de table'],
    Rangement:['Porte-bagues en velours','Porte-bijoux arbre doré','Boîte à bijoux','Boites bijoux cuir','Présentoir à bagues','Organiseur de bureau 3 étages effet cuir camel','Porte manteau mural doré','Panier à linge','Sac de rangement sous lit','Support mural','Coffret à bijoux','Corbeilles tressées'],
    Cuisine:['Assiettes creuses','Lot de 6 verres à vin','Verres colorés','Set de table rond','Sets de table x4','Plateau décoratif','Théière japonaise','Planche à découper','Dessous de verre','Ronds de serviette','Service de table 12 pièces','Tasses à café','Étagère à épices','Bocaux hermétiques'],
    'Bain et beauté':['Distributeur savon doré','Dérouleur papier toilette original','Porte-serviettes mural','Rideau de douche','Palette maquillage'],
    'Sacs et accessoires':['Sac noir pendentif cerises','Sacs à main','Porte-clés ourson','Porte-monnaie cuir','Montre femme dorée','Bracelet de montre','Lunettes de soleil','Écharpe douce','Pince à cheveux'],
    Chaussures:['Baskets blanches','Bottines cuir','Paire de sandales dorées','Chaussures de ville'],
    Jouets:['Peluche géante','Maison de poupée bois','Puzzle 1000 pièces','Jeux de société','Voiture télécommandée','Tapis d’éveil'],
    'High-tech':['Écouteurs sans fil','Coque téléphone','Support téléphone','Tapis de souris','Montre connectée','Console de jeux'],
    Animaux:['Arbre à chat design','Panier pour chien','Lit orthopédique gris pour petit chien','Collier chien cuir','Gamelles inox','Coussin moelleux pour chats'],
    Auto:['Organiseur voiture','Support téléphone voiture','Housse de volant','Rangement coffre voiture'],
    Jardin:['Arrosoir métal','Jardinière suspendue'],
    Loisirs:['Carnet cuir','Tapis de yoga','Livre recettes'],
    Autres:['Objet 1','Vu n°100','','Protection transparente pour table','Notice du rétable'],
  })
  assert.equal(name(undefined),'Autres');assert.equal(typeName(rivalType(null)),'Autres')
})

test('articles avec rubrique : elle décide quand elle est précise, le titre précise une rubrique vague',()=>{
  const at=(path,title='')=>name(title,'articles',path)
  assert.equal(at(['Maison','Décoration','Luminaires'],'Table champignon'),'Luminaires')
  assert.equal(at(['Femmes','Accessoires','Bijoux','Colliers'],'Chaîne'),'Bijoux');assert.equal(at(['Hommes','Accessoires','Bijoux'],'Porte-clés'),'Bijoux')
  assert.equal(at(['Femmes','Sacs','Sacs à main'],'Collier'),'Sacs et accessoires');assert.equal(at(['Femmes','Chaussures','Bottes']),'Chaussures')
  assert.equal(at(['Maison','Textiles','Tapis']),'Textiles');assert.equal(at(['Maison','Arts de la table','Verres']),'Cuisine')
  assert.equal(at(['Enfants','Jeux et jouets','Figurines et accessoires'],'Lampe dinosaure'),'Jouets');assert.equal(at(['Animaux','Chiens','Colliers'],'Collier'),'Animaux')
  assert.equal(at(['Enfants','Ameublement enfants']),'Meubles');assert.equal(at(['Électronique','Jeux vidéo et consoles']),'High-tech')
  // Vinted n'a pas de rayon pour les meubles d'adulte : ils sont dans « Décoration ».
  assert.equal(at(['Maison','Décoration'],'Table basse gigogne'),'Meubles');assert.equal(at(['Maison','Décoration','Autres décorations'],'Lampe champignon'),'Luminaires')
  assert.equal(at(['Maison','Décoration','Vases'],'Lampe vase'),'Déco','la dernière rubrique nomme l’objet')
  assert.equal(at(['Maison','Décoration'],'Collier de fleurs géant'),'Déco','un bijou n’est pas rangé dans « Décoration »')
  assert.equal(at(['Maison','Décoration'],'Jolie pièce'),'Déco');assert.equal(at(['Maison'],'Jolie pièce'),'Autres');assert.equal(at(['Maison'],'Plaid'),'Textiles')
  assert.equal(at(['Femmes','Accessoires'],'Bague'),'Bijoux');assert.equal(at(['Femmes','Accessoires','Ceintures'],'Collier ceinture'),'Sacs et accessoires');assert.equal(at(['Femmes','Accessoires'],'Truc'),'Sacs et accessoires')
  assert.equal(at(['Rayon inconnu'],'Lampe'),'Luminaires');assert.equal(at(['Rayon inconnu'],'Truc'),'Autres');assert.equal(at([7,null,''],'Lampe'),'Luminaires')
  // L'identifiant seul sert quand le nom manque ; inconnu, le titre décide.
  assert.equal(name('Truc','articles',[],'1960'),'Luminaires');assert.equal(name('Bague','articles',undefined,'99999999'),'Bijoux')
})

test('vêtements : chaque rubrique du catalogue Vinted tombe dans le bon type, et le titre prend le relais sans rubrique',()=>{
  check({
    Robes:['Robe longue fleurie bohème','Robe pull col roulé','Robe en jean','ROBES été','Petite robe noire'],
    Jupes:['Jupe plissée','Jupe longue tulle','Jupe en jean','Jupe-short'],
    Hauts:['Top asymétrique drapé','T-shirt blanc','Lot de 3 t-shirts','Chemisier dentelle vintage','Corset bustier baleiné','Body dentelle manches longues','Chemise en jean','Haut col montant'],
    'Pulls et gilets':['Pull torsadé oversize','Gilet torsadé','Cardigan long grosse maille','Sweat à capuche ailes'],
    'Manteaux et vestes':['Manteau long fausse fourrure','Veste en jean','Blouson bomber brodé','Kimono long fleuri','Manteaux laine'],
    'Pantalons et shorts':['Pantalon large palazzo','Jean taille haute','Short en cuir','Legging noir'],
    Ensembles:['Ensemble tailleur femme blazer pantalon','Combinaison pantalon élégante','Ensemble jupe et top'],
    'Lingerie et nuit':['Chemise de nuit','Robe de chambre','Ensemble lingerie dentelle','Pyjama satin','Nuisettes'],
    Bain:['Maillot de bain 2 pièces','Bikini'],Sport:['Survêtement','Ensemble de sport'],Déguisements:['Déguisement sorcière'],
    Autres:['Chapeau loup','Truc taille M',''],
  },'clothes')
  const at=(path,title='')=>name(title,'clothes',path)
  assert.equal(at(['Femmes','Vêtements','Robes','Robes en jean'],'Pull'),'Robes');assert.equal(at(['Femmes','Vêtements'],'Jupe plissée'),'Jupes');assert.equal(at(['Femmes','Vêtements','Autres'],'Veste'),'Manteaux et vestes')
  assert.equal(at(['Enfants','Vêtements pour filles','Robes']),'Robes');assert.equal(at(['Hommes','Vêtements','Costumes et blazers']),'Ensembles')
  // Toutes les vraies rubriques : aucune ne finit dans « Autres », sauf celle qui s'appelle « Autres ».
  const by=new Map(womensClothingCatalog.map(c=>[c.id,c])),path=c=>{const p=[];for(let x=c;x;x=by.get(x.parent_id))p.unshift(x.title);return ['Femmes','Vêtements',...p]}
  const got=Object.fromEntries(womensClothingCatalog.map(c=>[path(c).slice(2).join(' › '),at(path(c))]))
  assert.deepEqual(Object.keys(got).filter(k=>got[k]==='Autres'),['Maternité','Autres'])
  const expected={'Manteaux et vestes › Vestes › Vestes en jean':'Manteaux et vestes','Sweats et sweats à capuche › Cardigans':'Pulls et gilets','Blazers et tailleurs › Ensembles tailleur/pantalon':'Ensembles','Blazers et tailleurs › Blazers':'Manteaux et vestes','Robes › Robes en jean':'Robes','Jupes › Jupes-shorts':'Jupes',
    'Hauts et t-shirts › Bodies':'Hauts','Jeans › Jeans taille haute':'Pantalons et shorts','Shorts › Shorts en jean':'Pantalons et shorts','Combinaisons et combishorts':'Ensembles','Lingerie et pyjamas › Ensembles':'Lingerie et nuit','Maillots de bain › Une pièce':'Bain',
    'Maternité › Robes maternité':'Robes','Maternité › Manteaux & vestes maternité':'Manteaux et vestes','Vêtements de sport › Shorts':'Sport','Costumes et tenues particulières':'Déguisements'}
  for(const [k,v] of Object.entries(expected))assert.equal(got[k],v,k)
})

test('boutons : seuls les types présents, leur somme fait le total, et un type choisi reste visible même vide',()=>{
  const types=['light','jewelry','other','light']
  assert.deepEqual(typeCounts(types),[{key:'jewelry',name:'Bijoux',n:1},{key:'light',name:'Luminaires',n:2},{key:'other',name:'Autres',n:1}])
  assert.deepEqual(typeCounts(types,'articles',['furniture']).map(t=>t.name+' '+t.n),['Bijoux 1','Meubles 0','Luminaires 2','Autres 1'])
  assert.deepEqual(typeCounts([]),[]);assert.deepEqual(typeCounts(['dresses'],'clothes').map(t=>t.name),['Robes'])
  // Un groupe prend le type de la vente montrée ; si elle est inconnue, celui d'une autre vente.
  assert.equal(groupType([{type:'deco'},{type:'light'}],{type:'light'}),'light');assert.equal(groupType([{type:'other'},{type:'light'}]),'light');assert.equal(groupType([{type:'other'}]),'other')
})

test('choix gardé : un par côté ; illisible, inconnu ou en double, il est nettoyé',()=>{
  const none={articles:[],clothes:[]}
  assert.deepEqual(savedTypes('{"articles":["jewelry","jewelry","ancien"],"clothes":["dresses","jewelry"]}'),{articles:['jewelry'],clothes:['dresses']})
  for(const bad of [null,undefined,'','{','7','null','[]','{"articles":"jewelry"}'])assert.deepEqual(savedTypes(bad),none)
})
