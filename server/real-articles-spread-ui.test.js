import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

test('Articles réels : un bouton répartit la réserve sur tous les comptes neufs, et un refus n’arrête pas les autres',async t=>{
  const rootPath=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[rootPath+'/src/components/RealArticles.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'api-fixture',setup(builder){
      builder.onResolve({filter:/^\.\.\/lib\/scalency$/},a=>({path:a.path,namespace:'fixture'}))
      builder.onResolve({filter:/(^|\/)supabase$/},a=>({path:a.path,namespace:'base'}))
      builder.onLoad({filter:/.*/,namespace:'base'},()=>({contents:'export const supabase={}'}))
      builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=(...a)=>globalThis.spreadQuery(...a);export const act=(...a)=>globalThis.spreadAct(...a);export const formatDate=v=>String(v||"");export const formatMoney=v=>String(v??"")'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>'),kept={}
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  globalThis.localStorage={getItem:k=>kept[k]??null,setItem:(k,v)=>{kept[k]=v}}
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const account=(id,more)=>({id,login:id,target:2,since:null,last:null,blocked:null,banned:false,sent:0,online:0,next:null,day:0,today:0,ready:false,...more})
  const article=(n,more)=>({id:'r'+n,version:n,state:'draft',ready:true,updated_at:'2026-12-0'+n,fields:{title:'Article '+n,price:5,real:{condition:'Bon état'}},...more})
  const state={accounts:[account('lea'),account('zoe'),account('ines'),account('perdu',{blocked:'Pause Vinted'}),account('fini',{sent:2})],
    articles:[1,2,3,4,5].map(n=>article(n)).concat(article(6,{ready:false}),article(7,{fields:{title:'Temu',price:5,drop:{sale:'1'},real:{condition:'Bon état'}}}))}
  const calls=[];let refuse=new Set(['zoe']),busy=0
  globalThis.spreadQuery=async(view,q)=>view==='real-article'?{version:q.id==='r2'?12:Number(q.id.slice(1))}:structuredClone({...state,retired:[],others:[]})
  globalThis.spreadAct=async(action,body)=>{
    calls.push([action,body.account,body.id,body.version]);assert.ok(Date.parse(body.schedule)>Date.now())
    if(busy>0){busy--;throw Object.assign(new Error('Limite de 10 écritures par minute atteinte.'),{status:429,retryAfterSeconds:.01})}
    if(refuse.has(body.account))throw new Error('Refus Scalency.')
    state.articles.find(a=>a.id===body.id).state='scheduled';state.accounts.find(a=>a.id===body.account).sent++
  }
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootPath);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{
    await React.act(async()=>root.unmount())
    for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','spreadQuery','spreadAct','localStorage'])delete globalThis[k]
  })
  const wait=async()=>{for(let i=0;i<10;i++)await React.act(async()=>{await new Promise(r=>setTimeout(r,5))})}
  const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label)
  const click=async b=>{assert.ok(b);await React.act(async()=>b.dispatchEvent(new window.Event('click',{bubbles:true})));await wait()}
  const text=()=>document.body.textContent
  await React.act(async()=>root.render(React.createElement(mod.exports.default)));await wait()
  await click(button('Répartir sur tous les comptes'))
  // Rien ne part avant la validation ; 5 articles prêts pour 6 places, sans l'article Temu ni celui à compléter.
  assert.deepEqual(calls,[]);assert.deepEqual([...document.querySelectorAll('.ra-group h3')].map(h=>h.textContent),['lea','zoe','ines'])
  assert.ok(text().includes('Il manque 1 article prêt pour finir tous les comptes.'))
  await click(button('Programmer 5 annonces sur 3 comptes'))
  // zoe refuse : sa deuxième annonce n'est pas tentée, lea et ines sont servies.
  assert.deepEqual(calls,[['real-send','lea','r1',1],['real-send','lea','r4',4],['real-send','zoe','r2',2],['real-send','ines','r3',3]])
  assert.match(document.querySelector('.ra-form [role=alert]').textContent,/^3 annonces déjà chez Scalency sur 2 comptes\. Refusé pour zoe\.$/)
  assert.equal(document.querySelector('.ra-why').textContent,'Refus Scalency.')
  // Nouvel essai : seules les annonces de zoe repartent, aucune en double.
  // Scalency demande une pause : l'envoi attend puis reprend la même annonce, avec sa version à jour, sans rien compter comme refusé.
  refuse=new Set();calls.length=0;busy=1
  await click(button('Programmer 2 annonces sur 1 compte'))
  assert.match(text(),/3 sur 5 · Scalency demande une pause, reprise dans \d s/)
  await React.act(async()=>{await new Promise(r=>setTimeout(r,1200))});await wait()
  assert.deepEqual(calls,[['real-send','zoe','r2',2],['real-send','zoe','r2',12],['real-send','zoe','r5',5]])
  assert.ok(text().includes('5 annonces programmées sur 3 comptes.'));assert.equal(document.querySelector('.ra-form'),null);assert.deepEqual(kept,{})
  assert.equal(button('Aucun article prêt à répartir').disabled,true)
})
