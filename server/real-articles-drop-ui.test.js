import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

// Les annonces préparées avec « Poster » (articles Temu) : absentes de la réserve des articles réels, et relues avec leur colis.
const rootPath=fileURLToPath(new URL('..',import.meta.url)),file=fileURLToPath(import.meta.url)
async function load(){
  const bundle=await build({entryPoints:[rootPath+'/src/components/RealArticles.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'api-fixture',setup(b){
      b.onResolve({filter:/^\.\.\/lib\/scalency$/},a=>({path:a.path,namespace:'fixture'}))
      b.onResolve({filter:/(^|\/)supabase$/},a=>({path:a.path,namespace:'base'}))
      b.onLoad({filter:/.*/,namespace:'base'},()=>({contents:'export const supabase={}'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=(...a)=>globalThis.dropQuery(...a);export const act=(...a)=>globalThis.dropAct(...a);export const formatDate=v=>String(v||"");export const formatMoney=v=>String(v??"")'}))
    }}]})
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(rootPath);mod._compile(bundle.outputFiles[0].text,mod.id)
  return mod.exports
}
const real={what:'Lampe',brand:'',condition:'Neuf sans étiquette',parcel:'Petit',notes:'',location:''}
const article=(id,title,more={},fields={})=>({id,version:1,state:'draft',fields:{account_id:'',sku:'X-'+id,real,title,description:'Jolie pièce.',price:'30',catalog_id:1960,status_id:6,package_size_id:2,color_ids:[12],item_attributes:[],...fields},
  photo:null,count:0,message:null,published_at:null,scheduled_at:null,updated_at:'2026-12-29T10:00:00Z',vinted_id:null,missing:[],category:'Luminaires',ready:true,login:'',...more})
const lamp={catalog:{id:1960,title:'Luminaires'},conditions:[{id:6,title:'Neuf sans étiquette'}],package_sizes:[{id:1,title:'Petit'},{id:2,title:'Moyen'},{id:3,title:'Grand'}],size_groups:[],attributes:[]}

test('Articles réels : une annonce des Concurrents n’y paraît jamais, ni en réserve ni une fois partie ; à la relecture son colis se choisit et elle s’enregistre sans photo',async t=>{
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const drop=article('d1','Lampe Temu préparée',{missing:['Photos'],ready:false},{drop:{sale:'9'}}),own=article('r1','Vase réel',{count:1,photo:'https://stock.example/v.jpg'})
  const bare=article('r2','Bol réel sans photo',{missing:['Photos'],ready:false}),sent=article('d2','Tapis Temu parti',{state:'published',login:'clea',count:3},{drop:{sale:'8'}})
  // Parties : une annonce des Concurrents en file sur un compte bloqué, et un vrai article déjà en ligne.
  const queued=article('d3','Miroir Temu en file',{state:'scheduled',login:'ex',count:3,lost:true,movable:true},{account_id:'c9',drop:{sale:'7'}}),gone=article('r3','Pull réel parti',{state:'published',login:'neuf',count:1},{account_id:'c1'})
  const calls=[]
  globalThis.dropQuery=async(view,fields)=>{
    if(view==='real-articles')return {accounts:[],retired:[],others:[],articles:[drop,own,bare,sent,queued,gone].map(a=>structuredClone(a))}
    if(view==='real-article'){const a=[drop,own,bare].find(x=>x.id===fields.id);return {...structuredClone(a),urls:Array(a.count).fill('https://stock.example/v.jpg'),paths:Array.from({length:a.count},(_,i)=>'moi/p'+i+'.jpg')}}
    if(view==='catalog-tree')return {data:[{id:1960,title:'Luminaires',parent_id:null}]}
    if(view==='category')return lamp
    throw Error('vue inattendue : '+view)
  }
  globalThis.dropAct=async(action,body)=>{calls.push([action,structuredClone(body)]);return {...structuredClone(drop),fields:body.fields,version:2,missing:['Photos']}}
  const {default:RealArticles,Review}=await load()
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{await React.act(async()=>root.unmount());for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','dropQuery','dropAct'])delete globalThis[k]})
  const wait=async()=>{for(let i=0;i<10;i++)await React.act(async()=>{await new Promise(r=>setTimeout(r,5))})}
  const field=label=>[...document.querySelectorAll('label')].find(l=>l.querySelector('span')?.textContent===label)?.querySelector('select,input')
  const save=()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Enregistrer')
  // La page est réservée aux articles réels : une annonce des Concurrents, même partie, se suit dans l'onglet Concurrents.
  await React.act(async()=>root.render(React.createElement(RealArticles)));await wait()
  const reserve=[...document.querySelectorAll('section')].find(s=>s.querySelector('h2')?.textContent.startsWith('Réserve'))
  assert.match(reserve.querySelector('h2').textContent,/^Réserve · 1 prêt, 1 à compléter$/)
  assert.match(reserve.textContent,/Vase réel/);assert.match(reserve.textContent,/Bol réel sans photo/);assert.doesNotMatch(reserve.textContent,/Lampe Temu préparée/)
  const gonePanel=[...document.querySelectorAll('section')].find(s=>s.querySelector('h2')?.textContent==='Déjà partis')
  assert.match(gonePanel.textContent,/Pull réel parti/);assert.doesNotMatch(document.body.textContent,/Tapis Temu parti|Miroir Temu en file/)
  // Son retour après blocage du compte se fait dans l'onglet Concurrents : ici, rien n'est envoyé pour elle.
  assert.deepEqual(calls,[])
  // Relecture d'une annonce « Poster » sans photo : le colis se choisit, et la correction s'enregistre sans toucher aux photos.
  await React.act(async()=>root.render(React.createElement(Review,{id:'d1',onDone:text=>calls.push(['fini',text]),onClose(){}})));await wait()
  const parcel=field('Format du colis')
  assert.deepEqual([...parcel.querySelectorAll('option')].map(o=>o.textContent),['Choisir','Petit','Moyen','Grand']);assert.equal(parcel.getAttribute('value')??String(drop.fields.package_size_id),'2')
  assert.ok(!save().disabled,'enregistrable avant l’arrivée des photos')
  await React.act(async()=>{parcel[Object.keys(parcel).find(k=>k.startsWith('__reactProps'))].onChange({target:{value:'3'}})})
  await React.act(async()=>{save().dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()
  assert.equal(calls[0][0],'real-save');assert.deepEqual(Object.keys(calls[0][1]).sort(),['fields','id','version']);assert.equal(calls[0][1].fields.package_size_id,3);assert.deepEqual(calls[0][1].fields.drop,{sale:'9'})
  assert.deepEqual(calls[1],['fini','Enregistré. Il manque encore : Photos.'])
  // Un article réel : pas de choix de colis (toujours petit), et jamais d'enregistrement sans photo.
  await React.act(async()=>root.render(React.createElement(Review,{key:'r2',id:'r2',onDone(){},onClose(){}})));await wait()
  assert.equal(field('Format du colis'),undefined);assert.ok(save().disabled)
  await React.act(async()=>root.render(React.createElement(Review,{key:'r1',id:'r1',onDone(){},onClose(){}})));await wait()
  assert.equal(field('Format du colis'),undefined);assert.ok(!save().disabled)
})
