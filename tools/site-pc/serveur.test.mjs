import {test} from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createSite,directBase,morningDue} from './serveur.mjs'
import {createReducer,photoAddress} from './images.mjs'
import {createQueue} from '../../server/local-queue.js'

async function site(t,functions={},reduce){
  const root=await mkdtemp(path.join(tmpdir(),'site-pc-'))
  await mkdir(path.join(root,'dist','assets'),{recursive:true})
  await writeFile(path.join(root,'dist','index.html'),'<p>accueil</p>')
  await writeFile(path.join(root,'dist','ylavint.html'),'<p>ylavint</p>')
  await writeFile(path.join(root,'dist','assets','app-ABCDEFGH.js'),'x'.repeat(5000))
  await writeFile(path.join(root,'secret.txt'),'secret')
  const map=new Map(Object.entries(functions).map(([k,v])=>[k,typeof v==='function'?{run:v}:v]))
  const server=http.createServer(createSite({root,functions:map,...(reduce&&{reduce})}))
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const raw=target=>new Promise((ok,no)=>http.get({host:'127.0.0.1',port:server.address().port,path:target},r=>{let b='';r.on('data',c=>b+=c).on('end',()=>ok({status:r.statusCode,body:b}))}).on('error',no))
  return {base,raw}
}

test('pages : accueil par défaut, morceaux gardés un an, ancien morceau en 404, 304',async t=>{
  const {base}=await site(t)
  assert.equal(await (await fetch(base+'/nimporte/quoi')).text(),'<p>accueil</p>')
  assert.equal(await (await fetch(base+'/ylavint/x')).text(),'<p>ylavint</p>')
  const asset=await fetch(base+'/assets/app-ABCDEFGH.js')
  assert.match(asset.headers.get('cache-control'),/immutable/);assert.equal(asset.headers.get('content-encoding'),'gzip')
  assert.equal((await asset.text()).length,5000)
  assert.equal((await fetch(base+'/assets/vieux-ABCDEFGH.js')).status,404)
  assert.equal((await fetch(base+'/',{method:'POST'})).status,405)
  const first=await fetch(base+'/')
  assert.equal((await fetch(base+'/',{headers:{'if-none-match':first.headers.get('etag')}})).status,304)
})
test('pages : aucun fichier hors du site',async t=>{
  const {raw}=await site(t)
  for(const target of ['/../secret.txt','/%2e%2e/secret.txt','/..%2fsecret.txt','/..%5csecret.txt','/assets/..%2f..%2fsecret.txt'])
    assert.doesNotMatch((await raw(target)).body,/secret/,target)
})
test('fonctions : demande et réponse comme chez l’hébergeur',async t=>{
  const seen=[]
  const {base}=await site(t,{
    '/api/sales':(req,res)=>{seen.push([req.method,req.query,req.body]);res.setHeader('Cache-Control','no-store');return res.status(201).json({ok:'é'.repeat(2000)})},
    '/api/workspace':(req,res)=>res.json({q:req.query}),
    '/api/pdf':(req,res)=>{res.setHeader('Content-Type','application/pdf');res.send(Buffer.from('%PDF'))},
    '/api/vide':(req,res)=>res.status(204).end(),
    '/api/panne':async()=>{throw Error('détail interne')},
    '/api/brut':{raw:true,run:async(req,res)=>{let s='';for await(const c of req)s+=c;res.json({s,body:req.body===undefined})}},
    '/api/scalency-delivery':(req,res)=>res.json({ouvert:true}),
  })
  const answer=await fetch(base+'/api/sales?scope=a&id=1&id=2',{method:'POST',headers:{'content-type':'application/json'},body:'{"a":1}'})
  assert.equal(answer.status,201);assert.equal((await answer.json()).ok.length,2000);assert.equal(answer.headers.get('cache-control'),'no-store')
  assert.deepEqual(seen[0],['POST',{scope:'a',id:['1','2']},{a:1}])
  assert.deepEqual(await (await fetch(base+'/api/create-user',{method:'POST'})).json(),{q:{operation:'create-user'}})
  const pdf=await fetch(base+'/api/pdf');assert.equal(pdf.headers.get('content-type'),'application/pdf');assert.equal(await pdf.text(),'%PDF')
  assert.equal((await fetch(base+'/api/vide')).status,204)
  const broken=await fetch(base+'/api/panne');assert.equal(broken.status,500);assert.doesNotMatch(await broken.text(),/détail/)
  assert.deepEqual(await (await fetch(base+'/api/brut',{method:'POST',headers:{'content-type':'application/json'},body:'{"a": 1}'})).json(),{s:'{"a": 1}',body:true})
  assert.equal((await fetch(base+'/api/sales',{method:'POST',headers:{'content-type':'application/json'},body:'{cassé'})).status,400)
  assert.equal((await fetch(base+'/api/sales',{method:'POST',headers:{'content-type':'text/plain'},body:'x'.repeat(5e6)}).catch(()=>({status:413}))).status,413)
  assert.equal((await fetch(base+'/api/scalency-delivery',{method:'POST'})).status,404)
  assert.equal((await fetch(base+'/api/inconnue')).status,404)
  assert.equal(seen.length,1)
})
test('miniatures : seulement les photos Vinted, une seule lecture par photo',async t=>{
  for(const bad of ['http://images1.vinted.net/t/a','https://images1.vinted.net.evil.fr/t/a','https://images1.vinted.net/x/a','https://127.0.0.1/t/a','https://a@images1.vinted.net/t/a','https://images1.vinted.net:444/t/a','n’importe'])assert.equal(photoAddress(bad),null,bad)
  let reads=0
  const reduce=createReducer({get:async()=>{reads++;return new Response(Buffer.from('photo'),{headers:{'content-type':'image/jpeg'}})},make:async(b,w)=>Buffer.from(b+' '+w)})
  const {base}=await site(t,{},reduce),ask=(url,w=256)=>fetch(base+'/_vercel/image?'+new URLSearchParams({url,w:String(w),q:'75'}))
  const good='https://images1.vinted.net/t/01/a.jpeg'
  const both=await Promise.all([ask(good),ask(good)]);assert.equal(await both[0].text(),'photo 256');assert.equal(both[0].headers.get('content-type'),'image/webp')
  await ask(good);assert.equal(reads,1)
  assert.equal((await ask(good,999)).status,400);assert.equal((await ask('https://exemple.fr/a.jpg')).status,400);assert.equal(reads,1)
})
test('base : le serveur lit sur ce PC, les autres adresses ne changent pas',async()=>{
  const asked=[],get=directBase(async input=>{asked.push(input.url||input)},'https://relais.exemple.dev/','http://127.0.0.1:8000')
  await get('https://relais.exemple.dev/rest/v1/a?b=1');await get(new URL('https://relais.exemple.dev/auth/v1/user'));await get(new Request('https://relais.exemple.dev/storage/v1/x'))
  await get('https://relais.exemple.dev.pirate.fr/rest');await get('https://scalency.exemple/api')
  assert.deepEqual(asked.map(String),['http://127.0.0.1:8000/rest/v1/a?b=1','http://127.0.0.1:8000/auth/v1/user','http://127.0.0.1:8000/storage/v1/x','https://relais.exemple.dev.pirate.fr/rest','https://scalency.exemple/api'])
})
test('publications : gardées sur le disque, reprises après un arrêt, retardées après un échec, sept jours au plus',async()=>{
  const file=path.join(await mkdtemp(path.join(tmpdir(),'file-')),'d','publications.json');let clock=1e12
  const now=()=>clock,sent=[]
  await createQueue({file,now}).send({lot:'a'})
  const queue=createQueue({file,now});assert.equal(await queue.size(),1)
  await queue.tick(async()=>{throw Object.assign(Error('attente'),{afterSeconds:90})})
  await queue.tick(async m=>sent.push(m));assert.equal(sent.length,0)
  clock+=90000;await queue.tick(async m=>sent.push(m));assert.deepEqual(sent,[{lot:'a'}])
  assert.equal(await readFile(file,'utf8'),'[]')
  await queue.send({lot:'b'});clock+=8*86400000;await queue.tick(async m=>sent.push(m));assert.equal(sent.length,1);assert.equal(await queue.size(),0)
})
test('résumé du matin : une fois, entre 6 h et 9 h',()=>{
  const at=h=>Date.UTC(2026,11,29,h,10)
  assert.equal(morningDue(at(5),null),null);assert.equal(morningDue(at(6),null),'2026-12-29');assert.equal(morningDue(at(7),'2026-12-29'),null)
  assert.equal(morningDue(at(8),'2026-12-28'),'2026-12-29');assert.equal(morningDue(at(9),null),null)
})
