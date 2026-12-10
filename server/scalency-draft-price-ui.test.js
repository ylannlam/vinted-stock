import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

const stubs={
  '../lib/scalency':'export const act=(...a)=>globalThis.draftFixture.act(...a);export const query=(...a)=>globalThis.draftFixture.query(...a)',
  '../lib/api':'export const listingStudioRequest=(...a)=>globalThis.draftFixture.studio(...a);export const uploadListingPhoto=async()=>{throw Error("upload")}',
  '../lib/listingPhotoUpload':'export async function uploadListingGroups(){}',
  './ScalencyAccountHealth':'export const AccountHealthNotice=()=>null,excludedPublicationAccount=()=>false,preparationBlock=()=>"",publicationProfiles=p=>p,useAccountHealth=()=>({report:{},error:""})',
  './ScalencyRelations':'export default ()=>null',
  './ScalencyQuickAccount':'export default ()=>null',
  './ListingCategoryPicker':'export default ()=>null',
  './ListingSeoOutput':'export default ()=>null',
}
const pause=ms=>new Promise(r=>setTimeout(r,ms))

test('« Créer une annonce » reprend le prix de grille de la taille et respecte la saisie ; la couverture se déplace',async()=>{
  const file=fileURLToPath(import.meta.url),require=createRequire(file),rootDir=fileURLToPath(new URL('..',import.meta.url))
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const lookups=[]
  globalThis.draftFixture={
    act:async()=>{throw Error('aucune écriture attendue')},
    async query(view,q){
      if(view==='draft-source'){assert.equal(q.sku,'SKU-1');return {product:{id:'p1',supplier_sku:'SKU-1',sale_price:globalThis.draftFixture.manual??null},stock:null}}
      if(view==='quick-profiles')return {accounts:[],owner:'o'}
      if(view==='catalog-tree')return {data:[]}
      if(view==='draft')return {fields:{sku:'SKU-1',price:'30'},version:4,state:'draft',photos:[{path:'a.jpg'},{path:'b.jpg'},{path:'c.jpg'}],urls:['ua','ub','uc']}
      throw Error('vue inattendue '+view)
    },
    async studio(method,body){
      assert.equal(method,'POST');assert.equal(body.action,'shein');assert.equal(body.queue,undefined)
      lookups.push(body.size||'')
      return {status:'found',product:{id:'p1'},sale_price:{'':35,S:39,L:45}[body.size||'']??null}
    }
  }
  const bundle=await build({entryPoints:[rootDir+'/src/components/ScalencyDraft.jsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',
    plugins:[{name:'stubs',setup(b){
      b.onResolve({filter:/.*/},args=>stubs[args.path]?{path:args.path,namespace:'stub'}:undefined)
      b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path]}))
    }}]})
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(rootDir);mod._compile(bundle.outputFiles[0].text,file)
  const React=require('react'),{act}=React,root=require('react-dom/client').createRoot(document.getElementById('root'))
  const props=e=>e[Object.keys(e).find(k=>k.startsWith('__reactProps$'))]
  const field=label=>[...document.querySelectorAll('label.sc-field')].find(l=>l.querySelector('span')?.textContent===label)
  const price=()=>field('Prix (€)').querySelector('input').value
  const origin=()=>field('Prix (€)').querySelector('small')?.textContent||''
  const type=async(label,value)=>{await act(async()=>props(field(label).querySelector('input')).onChange({target:{value}}));await act(async()=>pause(350))}
  const open=async extra=>{await act(async()=>root.render(React.createElement(mod.exports.default,{key:JSON.stringify(extra),detailed:true,onClose(){},...extra})));await act(async()=>pause(350))}
  try{
    await open({sku:'SKU-1'})
    assert.equal(price(),'35');assert.equal(origin(),'Prix de grille')
    await type('Taille sur l’étiquette','L')
    assert.equal(price(),'45');assert.equal(origin(),'Prix de grille')
    await type('Taille sur l’étiquette','XXL')
    assert.equal(price(),'',"une taille hors grille n'affiche pas un prix périmé")
    await type('Prix (€)','50')
    assert.equal(origin(),'')
    const before=lookups.length
    await type('Taille sur l’étiquette','S')
    assert.equal(price(),'50','la saisie manuelle n’est jamais écrasée')
    assert.equal(lookups.length,before)
    globalThis.draftFixture.manual=32
    await open({sku:'SKU-1',manual:true})
    assert.equal(price(),'32');assert.equal(origin(),'Prix manuel')
    await type('Taille sur l’étiquette','L')
    assert.equal(price(),'32')
    await open({id:'d1'})
    assert.equal(price(),'30');assert.equal(origin(),'')
    const photos=()=>[...document.querySelectorAll('.sc-photos img')].map(i=>i.getAttribute('src'))
    assert.deepEqual(photos(),['ua','ub','uc'])
    await act(async()=>document.querySelector('[aria-label="Mettre la photo 3 en couverture"]').click())
    assert.deepEqual(photos(),['uc','ua','ub'])
    assert.match(document.querySelector('.sc-photos div').textContent,/Couverture/)
    await act(async()=>document.querySelector('[aria-label="Retirer la photo 1"]').click())
    assert.deepEqual(photos(),['ua','ub'])
  }finally{
    await act(async()=>root.unmount())
    delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT;delete globalThis.draftFixture
  }
})
