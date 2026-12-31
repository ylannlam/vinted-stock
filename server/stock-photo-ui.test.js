import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

test('le stock privilégie sa photo puis le fournisseur exact et récupère une photo remplacée',async t=>{
  const rootPath=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[rootPath+'/src/components/Gallery.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'stock-db',setup(builder){
      builder.onResolve({filter:/^\.\.\/lib\/(supabase|scalency)$/},a=>({path:a.path,namespace:'fixture'}))
      builder.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:/scalency/.test(a.path)?'export const query=(...a)=>globalThis.stockPhotoQuery(...a)':'export const supabase=globalThis.stockPhotoDb'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window
  globalThis.document=window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const databaseCalls=[]
  const supplierUrl='https://img.ltwebstatic.com/card-22.webp'
  globalThis.stockPhotoDb={from(table){
    assert.equal(table,'catalog_products')
    return {select:()=>({in:async(column,ids)=>{
      assert.equal(column,'supplier_id')
      databaseCalls.push(ids)
      return {data:[{supplier_id:'22',photo_url:supplierUrl},{supplier_id:'11',photo_url:'https://old.supabase.co/missing'}]}
    }})}
  }}
  // Photos lues sur les fiches SHEIN pour les robes absentes du catalogue : lues une seule fois par visite.
  const keptUrl='https://img.ltwebstatic.com/kept-33.jpg',keptCalls=[]
  globalThis.stockPhotoQuery=async view=>{keptCalls.push(view);return {photos:{'33':keptUrl,'22':'https://img.ltwebstatic.com/kept-22.jpg','44':'https://ailleurs.example/x.jpg'}}}
  const mod=new Module(fileURLToPath(import.meta.url))
  mod.paths=Module._nodeModulePaths(rootPath)
  mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{
    await React.act(async()=>root.unmount())
    delete globalThis.window
    delete globalThis.document
    delete globalThis.stockPhotoQuery
    delete globalThis.stockPhotoDb
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })
  const item=Object.freeze({id:'item-a',status:'en_stock',size:'XL',emplacement:'A4',shein_url:'https://fr.shein.com/robe-p-22.html',photo_url:'https://old.supabase.co/photo'})
  let edited
  const render=async items=>React.act(async()=>root.render(React.createElement(mod.exports.default,{items,onEdit:r=>{edited=r}})))
  const image=()=>document.querySelector('img')
  const fail=async()=>React.act(async()=>image().dispatchEvent(new window.Event('error')))
  const buttons=()=>[...document.querySelectorAll('button')]
  await render([item])
  assert.deepEqual(databaseCalls,[['22']])
  assert.equal(image().getAttribute('src'),item.photo_url)
  await fail()
  assert.equal(image().getAttribute('src'),supplierUrl)
  assert.match(image().getAttribute('alt'),/Photo fournisseur.*A4/)
  await fail()
  assert.equal(image(),null)
  assert.match(document.body.textContent,/Photo indisponible/)
  buttons().find(b=>b.textContent==='Ajouter une photo').click()
  assert.equal(edited,item)
  await render([{...item,photo_url:'https://new.example/stock-user-photo'}])
  assert.equal(image().getAttribute('src'),'https://new.example/stock-user-photo')
  for(const source of ['https://fr.shein.com/robe-p-11.html','https://example.test/robe-p-22.html']){
    await render([{...item,shein_url:source}])
    await fail()
    assert.equal(image(),null,'les autres produits et anciens liens de stockage ne servent jamais de secours')
  }
  // Robe absente du catalogue : la photo lue sur sa fiche SHEIN prend le relais. Le catalogue garde la priorité (fiche 22 plus haut).
  await render([{...item,shein_url:'https://fr.shein.com/robe-p-33.html'}])
  await fail()
  assert.equal(image().getAttribute('src'),keptUrl)
  assert.match(image().getAttribute('alt'),/Photo fournisseur/)
  await render([{...item,shein_url:'https://fr.shein.com/robe-p-44.html'}])
  await fail()
  assert.equal(image(),null,'une image gardée qui ne vient pas de SHEIN ne s’affiche pas')
  assert.deepEqual(keptCalls,['stock-photos'],'une seule lecture des photos gardées pour toute la visite')
})

test('stock : chaque bouton porte son nom et un geste qui change l’article demande une confirmation',async t=>{
  const rootPath=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[rootPath+'/src/components/ItemCard.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},external:['../lib/bordereaux']})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  Object.assign(globalThis,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true})
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootPath)
  mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root')),calls=[]
  t.after(async()=>{await React.act(async()=>root.unmount());delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT})
  const on=name=>value=>calls.push([name,value?.id??value])
  const show=item=>React.act(async()=>root.render(React.createElement(mod.exports.default,{key:item.status,item:{id:'a',size:'S',emplacement:'A1',...item},onEdit:on('modifier'),onMarkSold:on('vendu'),onMarkSent:on('envoyé'),
    onMarkUnsent:on('à envoyer'),onRemettreEnStock:on('en stock'),onRemettreEnVente:on('refusé'),onDelete:on('corbeille'),onMarkReceived:on('reçu'),onToggleLot:on('lot')})))
  const press=async text=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent===text);assert.ok(b,'bouton « '+text+' »');await React.act(async()=>b.click())}
  // Sans photo, le bouton de la carte est « Ajouter une photo » ; avec une photo, « Marquer vendu ». Un seul bouton hors du menu « ⋯ ».
  const seen=()=>[...document.querySelectorAll('.st-body button')].filter(b=>!b.closest('details')&&!b.classList.contains('st-place')).map(b=>b.textContent)
  await show({status:'en_stock',photo_url:'https://exemple.test/robe.jpg',id:'b'})
  assert.deepEqual(seen(),['Marquer vendu'])
  await React.act(async()=>document.querySelector('.st-photo img').dispatchEvent(new window.Event('error')))
  assert.deepEqual(seen(),['Ajouter une photo'],'photo illisible : la carte propose d’en mettre une')
  await React.act(async()=>root.render(null))
  await show({status:'en_stock'})
  assert.deepEqual(seen(),['Ajouter une photo'])
  assert.equal([...document.querySelectorAll('button')].some(b=>!b.textContent.trim()),false,'aucun bouton sans texte')
  await press('Marquer vendu');await press('Modifier')
  await press('Supprimer');assert.deepEqual(calls,[['vendu','a'],['modifier','a']],'rien avant la confirmation')
  await press('Annuler');assert.equal(document.querySelector('[role=alertdialog]'),null)
  await press('Supprimer');await press('Corbeille');assert.deepEqual(calls.pop(),['corbeille','a'])
  await press('Ajouter à un lot');assert.deepEqual(calls.pop(),['lot','a'])
  await show({status:'vendu',bordereau_url:'x.pdf',sold_at:'2026-12-29T10:00:00Z'})
  assert.deepEqual(seen(),['Marquer envoyé']);assert.match(document.body.textContent,/Vendue le 29 déc\./);assert.match(document.body.textContent,/Imprimer le bordereau/)
  await press('Marquer envoyé');await press('Oui, envoyé');assert.deepEqual(calls.pop(),['envoyé','a'])
  await press('Remettre en stock');assert.equal(calls.length,2);await React.act(async()=>document.querySelector('[role=alertdialog] .st-main').click());assert.deepEqual(calls.pop(),['en stock','a'])
  await show({status:'envoye',sent_at:'2026-12-30T10:00:00Z'})
  assert.deepEqual(seen(),[]);assert.match(document.body.textContent,/Envoyée le 30 déc\./)
  await press('Remettre à envoyer');assert.deepEqual(calls.pop(),['à envoyer','a'])
  await press('Colis refusé');await press('Remettre en stock');assert.deepEqual(calls.pop(),['refusé','a'])
  await show({status:'a_recevoir'})
  await press('Marquer reçu');await press('Oui, reçu');assert.deepEqual(calls.pop(),['reçu','a'])
})
