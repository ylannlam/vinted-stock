import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('écran Dressing : on coche plusieurs critères de tri à la fois, et il en reste toujours un',async()=>{
  const file=fileURLToPath(import.meta.url),require=createRequire(file)
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
  const source=fileURLToPath(new URL('../src/components/Wardrobe.jsx',import.meta.url))
  const stubs=['../lib/scalency','./useShopBoard','./ShopRanking','./ResourceDialog','./CopySkuButton','./HiddenListings']
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external:stubs})
  const mod=new Module(source);mod.require=name=>stubs.includes(name)?Object.assign(()=>null,{act(){}}):require(name);mod._compile(compiled.outputFiles[0].text,source)
  const ad=(id,favourites,views)=>({id,title:'Robe '+id,account:'lola',accountId:'a',status:'en ligne',price:20,currency:'EUR',size:'M',favourites,views,published:'2026-12-0'+id.length+'T10:00:00Z',seen:'2026-12-27T10:00:00Z'})
  // A : beaucoup de favoris, peu de vues. BB : deuxième sur les deux. CCC : beaucoup de vues, peu de favoris. DDDD : troisième sur les deux.
  const board={groups:[{sku:'SK1',listings:[ad('A',100,10),ad('BB',60,500),ad('CCC',5,900),ad('DDDD',50,400)],sales:[]}],drafts:[]}
  const order=()=>[...document.querySelectorAll('.shop-card-title')].map(b=>b.textContent.replace('Robe ','')).join(' ')
  const sorts=()=>[...document.querySelectorAll('.shop-sorts button')]
  const pressed=()=>sorts().filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.textContent).join(' + ')
  const click=async label=>{await act(async()=>{sorts().find(b=>b.textContent===label).dispatchEvent(new window.Event('click',{bubbles:true}))})}
  try{
    await act(async()=>{root.render(createElement(mod.exports.Gallery,{board,params:{},accounts:['lola'],admin:false,reread(){}}))})
    assert.deepEqual(sorts().map(b=>b.textContent),['Plus récentes','Plus de favoris','Plus de vues','Prix décroissant'])
    assert.equal(pressed(),'Plus récentes');assert.equal(order(),'DDDD CCC BB A')
    assert.doesNotMatch(document.body.textContent,/Tri sur/)
    await click('Plus de favoris')
    assert.equal(pressed(),'Plus récentes + Plus de favoris')
    await click('Plus récentes')
    assert.equal(pressed(),'Plus de favoris');assert.equal(order(),'A BB DDDD CCC')
    await click('Plus de vues')
    assert.equal(pressed(),'Plus de favoris + Plus de vues');assert.equal(order(),'BB CCC A DDDD','BB est deuxième sur les deux critères : elle passe devant les premières d’un seul')
    assert.match(document.body.textContent,/Tri sur 2 critères : les annonces bien placées sur chacun passent en premier\./)
    await click('Plus de favoris')
    assert.equal(pressed(),'Plus de vues');assert.equal(order(),'CCC BB DDDD A')
    await click('Plus de vues')
    assert.equal(pressed(),'Plus de vues','le dernier critère ne se décoche pas')
  }finally{await act(async()=>{root.unmount()});delete globalThis.window;delete globalThis.document}
})
