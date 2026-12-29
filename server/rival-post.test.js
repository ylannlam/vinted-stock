import test from 'node:test'
import assert from 'node:assert/strict'
import {rivalImage,rivalText,temuPhoto,vintedPhoto} from './rival-post.js'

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
test('texte : l’IA réécrit l’annonce ; sans elle le site écrit le sien, jamais la description du concurrent',async()=>{
  const body={title:'Lampe champignon LED',description:'Texte du vendeur à ne pas recopier.',category:'Maison › Luminaires',color:'Blanc',condition:'Neuf avec étiquette'}
  let asked
  const ai=await rivalText(body,{rewrite:async facts=>{asked=facts;return {title:'  Lampe de chevet champignon  ',description:'Petite lampe d’ambiance.\n\n\n\nElle se pose sur une table de nuit.'}}})
  assert.deepEqual(ai,{title:'Lampe de chevet champignon',description:'Petite lampe d’ambiance.\n\nElle se pose sur une table de nuit.',condition:'Neuf avec étiquette',by:'ai'})
  assert.equal(asked.condition,'Neuf avec étiquette');assert.equal(asked.category,'Maison › Luminaires')
  for(const rewrite of [async()=>null,async()=>{throw Error('panne')},async()=>({title:'Ok',description:'trop court'})]){
    const own=await rivalText(body,{rewrite})
    assert.equal(own.by,'site');assert.equal(own.title,'Lampe champignon LED')
    assert.match(own.description,/^Lampe champignon LED\.\n\nCouleur : Blanc\nÉtat : Neuf avec étiquette/)
    assert.ok(!own.description.includes('vendeur'))
  }
  // Un état inconnu de Vinted devient « Neuf sans étiquette ».
  assert.equal((await rivalText({...body,condition:'Comme neuf'},{rewrite:async()=>null})).condition,'Neuf sans étiquette')
  await assert.rejects(rivalText({title:' a '},{rewrite:async()=>assert.fail('pas demandé')}),/pas de titre/)
})
