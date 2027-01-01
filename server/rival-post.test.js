import test from 'node:test'
import assert from 'node:assert/strict'
import {rivalImage,rivalText,temuPhoto,vintedPhoto} from './rival-post.js'
import {copiedTitle,siteTitle} from '../src/lib/soldText.js'

const sold='https://images1.vinted.net/t/1/f800/a.webp?s=abc',temu='https://img.kwcdn.com/product/fancy/abc-123_def.jpg'
const jpeg=Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,4,176,4,176,3,1,0x22,0,2,0x11,1,3,0x11,1])
const webp=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WEBPVP8 '),Buffer.alloc(900,7)])
function network(reply=()=>new Response(jpeg,{headers:{'content-type':'image/jpeg'}})){
  const calls=[]
  return {calls,request:async(url,options={})=>{calls.push({url,options});return reply(url)}}
}

test('photo Temu : seulement une photo de produit de Temu, sans ses réglages ; toute autre adresse est refusée',()=>{
  assert.equal(temuPhoto(temu+'?imageMogr2/thumbnail/300x'),temu)
  assert.equal(temuPhoto('  '+temu+' '),temu)
  for(const bad of ['http://img.kwcdn.com/product/a/abcdef.jpg','https://img.kwcdn.com.evil.fr/product/a/abcdef.jpg','https://img.kwcdn.com/autre/abcdef.jpg','https://img.kwcdn.com/product/abcdef.svg',
    'https://user@img.kwcdn.com/product/a/abcdef.jpg','https://img.kwcdn.com:8443/product/a/abcdef.jpg',sold,'file:///c:/x.jpg','',null])assert.equal(temuPhoto(bad),'',String(bad))
})
test('photo Vinted : seulement une photo servie par Vinted en https',()=>{
  assert.equal(vintedPhoto(sold),sold);assert.equal(vintedPhoto('https://vinted.net/a.jpg'),'https://vinted.net/a.jpg')
  for(const bad of ['http://images1.vinted.net/a.jpg','https://images1.vinted.net.evil.fr/a.jpg','https://evilvinted.net/a.jpg','https://user@images1.vinted.net/a.jpg','https://images1.vinted.net:444/a.jpg',
    'https://www.vinted.fr/items/1',temu,'javascript:alert(1)','',undefined])assert.equal(vintedPhoto(bad),'',String(bad))
})
test('relais des photos : la photo vendue et la photo Temu sont rendues telles quelles ; rien d’autre n’est ouvert',async()=>{
  const net=network()
  const fromVinted=await rivalImage(sold,{request:net.request})
  assert.equal(fromVinted.type,'image/jpeg');assert.ok(fromVinted.data.equals(jpeg))
  const fromTemu=await rivalImage(temu+'?imageView2/2/w/300',{request:network(()=>new Response(webp)).request})
  assert.equal(fromTemu.type,'image/webp')
  // La photo Temu est demandée sans ses réglages de taille, jamais suivie ailleurs.
  const plain=network();await rivalImage(temu+'?imageView2/2/w/300',{request:plain.request})
  assert.deepEqual(plain.calls.map(c=>[c.url,c.options.redirect]),[[temu,'error']])
  const before=net.calls.length
  for(const bad of ['https://exemple.fr/a.jpg','http://images1.vinted.net/a.jpg','https://img.kwcdn.com/autre/a.jpg','https://169.254.169.254/latest','file:///etc/passwd','',undefined,['x']])
    await assert.rejects(rivalImage(bad,{request:net.request}),e=>e.status===400&&/Photo refusée/.test(e.message))
  assert.equal(net.calls.length,before,'aucune adresse refusée n’est ouverte')
})
test('relais des photos : photo absente, trop lourde ou qui n’est pas une image → message clair, jamais un fichier quelconque',async()=>{
  const gone=()=>new Response('',{status:404}),page=()=>new Response('<html>connexion</html>',{headers:{'content-type':'text/html'}})
  const heavy=()=>new Response(jpeg,{headers:{'content-length':String(9*1024*1024)}}),down=()=>{throw Error('réseau')}
  for(const reply of [gone,page,heavy,down]){
    await assert.rejects(rivalImage(sold,{request:network(reply).request}),e=>e.status===502&&/n’est plus disponible sur Vinted/.test(e.message))
    await assert.rejects(rivalImage(temu,{request:network(reply).request}),e=>e.status===502&&/photo du produit est inaccessible/.test(e.message))
  }
})
test('texte : l’IA réécrit l’annonce ; le titre du concurrent n’est jamais repris, même quand l’IA est en panne',async()=>{
  const body={title:'Lampe champignon LED',description:'Texte du vendeur à ne pas recopier.\n📏 Dimensions : 20 x 15 cm\nEnvoi sous 24h',category:'Maison › Luminaires',color:'Blanc',condition:'Neuf avec étiquette',size:'Taille unique',sale:'12'}
  const text='Petite lampe d’ambiance.\n\n\n\nElle se pose sur une table de nuit.'
  let asked
  const ai=await rivalText(body,{rewrite:async facts=>{asked=facts;return {title:'  Veilleuse ronde de chevet, forme champignon  ',description:text}}})
  // La taille et les mesures oubliées par l'IA sont ajoutées, jamais la promesse d'envoi.
  assert.deepEqual(ai,{title:'Veilleuse ronde de chevet, forme champignon',description:'Petite lampe d’ambiance.\n\nElle se pose sur une table de nuit.\n\nTaille : Taille unique\nDimensions : 20 x 15 cm',condition:'Neuf avec étiquette',by:'ai'})
  assert.equal(asked.condition,'Neuf avec étiquette');assert.equal(asked.category,'Maison › Luminaires');assert.deepEqual(asked.facts,['Taille : Taille unique','Dimensions : 20 x 15 cm'])
  // Phrase recopiée, mesure inventée, réponse vide : deux essais, puis rien n'est créé. 422 : la place va à l'article suivant.
  const good='Veilleuse ronde de chevet'
  for(const copy of [{title:good,description:'Belle pièce. Elle mesure 45 cm de haut.'},{title:'Ok',description:'trop court'}]){
    let turns=0
    await assert.rejects(rivalText(body,{rewrite:async()=>{turns++;return copy}}),e=>e.status===422&&/pas créée/.test(e.message));assert.equal(turns,2)
  }
  const long='voici une phrase assez longue du vendeur que personne ne doit jamais retrouver telle quelle chez nous'
  await assert.rejects(rivalText({...body,description:long},{rewrite:async()=>({title:good,description:'Bonjour, '+long+'.'})}),/pas créée/)
  // Un premier essai trop proche, le second est bon.
  let n=0;assert.equal((await rivalText(body,{rewrite:async()=>({title:n++?good:body.title,description:text})})).title,good)
  // Quota atteint : dit clairement, et un seul essai.
  let calls=0
  await assert.rejects(rivalText(body,{rewrite:async()=>{calls++;throw Object.assign(Error('quota'),{status:429})}}),e=>e.status===503&&/Quota gratuit/.test(e.message));assert.equal(calls,1)
  await assert.rejects(rivalText(body,{rewrite:async()=>null}),/pas créée/)
  assert.equal((await rivalText({...body,condition:'Comme neuf'},{rewrite:async()=>({title:good,description:text})})).condition,'Neuf sans étiquette')
  await assert.rejects(rivalText({title:' a '},{rewrite:async()=>assert.fail('pas demandé')}),/pas de titre/)
})
test('titre refusé : le second essai sait quels mots éviter ; encore trop proche, le site écrit le titre, jamais celui du concurrent',async()=>{
  const body={title:'Lampe champignon LED',description:'Jolie lampe.\nMatière : verre\nDimensions : 20 x 15 cm',category:'Maison › Décoration › Luminaires',color:'Blanc',sale:'12'}
  const text='Petite lumière d’ambiance, douce et facile à poser sur un meuble.'
  for(const title of ['LAMPE champignon led','Champignon lampe à LED']){
    const asked=[],made=await rivalText(body,{rewrite:async facts=>{asked.push(facts);return {title,description:text}}})
    assert.equal(asked.length,2);assert.equal(asked[0].refused,undefined)
    // L'IA apprend son titre refusé et les mots repris au concurrent.
    assert.deepEqual(asked[1].refused.titles,[title]);assert.deepEqual(asked[1].refused.words,['champignon','led'])
    assert.equal(made.title,'Lampe en verre, coloris blanc, 20 x 15 cm');assert.equal(made.by,'site')
    assert.equal(copiedTitle(made.title,body.title),false);assert.match(made.description,/^Petite lumière/);assert.match(made.description,/Dimensions : 20 x 15 cm/)
  }
  // Un bon titre au premier essai, une bonne description au second : les deux sont gardés.
  let n=0;const both=await rivalText(body,{rewrite:async()=>n++?{title:body.title,description:text}:{title:'Veilleuse ronde de chevet',description:'Elle mesure 45 cm de haut, très jolie.'}})
  assert.deepEqual([both.title,both.by],['Veilleuse ronde de chevet','ai']);assert.match(both.description,/^Petite lumière/)
  // L'IA a pris tout le temps de la page : pas de second essai, le titre du site sert tout de suite.
  let calls=0,at=0;const slow=await rivalText(body,{clock:()=>at,rewrite:async()=>{calls++;at+=30000;return {title:body.title,description:text}}})
  assert.deepEqual([calls,slow.by],[1,'site'])
  // Le même article sur un second compte : un autre titre encore.
  const second=await rivalText({...body,avoid:['Lampe en verre, coloris blanc, 20 x 15 cm']},{rewrite:async()=>({title:body.title,description:text})})
  assert.equal(second.by,'site');for(const t of [body.title,'Lampe en verre, coloris blanc, 20 x 15 cm'])assert.equal(copiedTitle(second.title,t),false)
})
test('titre du site : seulement des faits de l’annonce, jamais la composition d’un vêtement ; rien à dire de plus que le nom, pas de titre',()=>{
  const of=(title,more={})=>siteTitle({title,description:'',category:'',color:'',size:'',...more})
  assert.equal(of('Superbe vase strié vintage',{color:'Bleu',category:'Maison › Décoration › Vases',description:'Posé sur une table en bois'}),'Vase coloris bleu')
  assert.equal(of('Lot de 3 bougies parfumées vanille',{color:'Beige'}),'Bougies coloris beige, lot de 3')
  assert.equal(of('Horloge murale effet bois',{description:'Diamètre : 30 cm',color:'Marron'}),'Horloge coloris marron, diamètre 30 cm')
  assert.equal(of('Robe longue fleurie',{category:'Femmes › Vêtements › Robes',size:'M',color:'Noir, Blanc',description:'Matière : coton. Boutons en bois. Longueur 120 cm'}),'Robe coloris noir et blanc, taille M')
  assert.equal(of('Miroir soleil'),null)
  // Le nom garde ce qui en change le sens.
  assert.equal(of('Porte manteau mural arbre',{color:'Noir'}),'Porte manteau coloris noir');assert.equal(of('Porte-clés ourson peluche',{color:'Rose'}),'Porte-clés coloris rose')
  assert.equal(of('Jolies boucles d’oreilles papillon',{color:'Doré'}),'Boucles d’oreilles coloris doré');assert.equal(of('T-shirt oversize',{category:'Hommes › Vêtements',size:'XL'}),'T-shirt, taille XL')
  // Jamais une copie : mêmes mots que le concurrent, le titre est refusé aussi.
  const same=of('Tapis coloris rouge',{color:'Rouge'});assert.ok(same===null||!copiedTitle(same,'Tapis coloris rouge'))
})
test('texte : le même article sur deux comptes reçoit deux titres différents',async()=>{
  const seen=[],db={from:()=>{const q={select:()=>q,eq:(...a)=>{seen.push(a);return q},then:ok=>ok({data:[{fields:{title:'Veilleuse ronde de chevet'}}],error:null})};return q}}
  const text={description:'Petite lampe d’ambiance toute douce.'},body={title:'Lampe champignon LED',sale:'12',avoid:['Luminaire de table rétro']}
  for(const title of ['Veilleuse ronde de chevet','Luminaire de table rétro'])await assert.rejects(rivalText(body,{db,user:{id:'moi'},rewrite:async()=>({title,...text})}),e=>e.status===422&&/pas créée/.test(e.message))
  assert.deepEqual(seen.slice(0,2),[['owner_id','moi'],['fields->drop->>sale','12']])
  let avoid;assert.equal((await rivalText(body,{db,user:{id:'moi'},rewrite:async f=>{avoid=f.avoid;return {title:'Petit champignon lumineux blanc',...text}}})).by,'ai')
  assert.deepEqual(avoid,['Veilleuse ronde de chevet','Luminaire de table rétro'])
})
