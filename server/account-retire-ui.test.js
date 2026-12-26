import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

test('Articles réels : un compte neuf banni se retire de partout en un clic, puis se remet',async t=>{
  const rootPath=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[rootPath+'/src/components/RealArticles.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'api-fixture',setup(builder){
      builder.onResolve({filter:/^\.\.\/lib\/scalency$/},a=>({path:a.path,namespace:'fixture'}))
      builder.onResolve({filter:/(^|\/)supabase$/},a=>({path:a.path,namespace:'base'}))
      builder.onLoad({filter:/.*/,namespace:'base'},()=>({contents:'export const supabase={}'}))
      builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=(...a)=>globalThis.retireQuery(...a);export const act=(...a)=>globalThis.retireAct(...a);export const formatDate=v=>String(v||"");export const formatMoney=v=>String(v??"")'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const account=(id,login,more)=>({id,login,target:3,since:null,last:null,blocked:null,banned:false,sent:0,online:0,next:null,day:0,today:0,ready:false,...more})
  const state={accounts:[account('a1','caladrileg',{blocked:'Compte banni',banned:true,sent:3,online:3,day:2}),account('a2','neuf')],retired:[]}
  const calls=[]
  let answer=false,fail=false
  window.confirm=text=>{calls.push(['confirm',/Retirer caladrileg de partout/.test(text)&&/rien n’est touché chez Scalency ni sur Vinted/.test(text)]);return answer}
  globalThis.retireQuery=async view=>{assert.equal(view,'real-articles');return {accounts:state.accounts.map(a=>({...a})),retired:state.retired.map(a=>({...a})),others:[],articles:[]}}
  globalThis.retireAct=async(action,body)=>{
    calls.push([action,body])
    if(fail)throw new Error('Retrait impossible pour l’instant.')
    const from=body.retired?'accounts':'retired',to=body.retired?'retired':'accounts',found=state[from].find(a=>a.id===body.account)
    state[from]=state[from].filter(a=>a!==found);state[to]=[...state[to],found]
    return {account:body.account,login:found.login,retired:body.retired,...(body.retired?{removed:2}:{})}
  }
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootPath);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{
    await React.act(async()=>root.unmount())
    delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT;delete globalThis.retireQuery;delete globalThis.retireAct
  })
  const wait=async()=>{for(let i=0;i<10;i++)await React.act(async()=>{await new Promise(r=>setTimeout(r,5))})}
  const buttons=label=>[...document.querySelectorAll('button')].filter(b=>b.textContent===label)
  const click=async b=>{await React.act(async()=>b.dispatchEvent(new window.Event('click',{bubbles:true})));await wait()}
  const text=()=>document.body.textContent
  await React.act(async()=>root.render(React.createElement(mod.exports.default)))
  await wait()
  // Le bouton n'existe que sur le compte banni.
  assert.equal(buttons('Retirer de partout').length,1);assert.ok(text().includes('Compte banni'));assert.ok(!text().includes('retiré de partout'))
  // Refusé dans la fenêtre de confirmation : rien ne part.
  await click(buttons('Retirer de partout')[0])
  assert.deepEqual(calls,[['confirm',true]])
  // Échec du serveur : le compte reste là, l'erreur est affichée.
  answer=true;fail=true
  await click(buttons('Retirer de partout')[0])
  assert.deepEqual(calls.at(-1),['account-retire',{account:'a1',retired:true}])
  assert.match(document.querySelector('[role=alert]')?.textContent||'',/Retrait impossible/);assert.equal(buttons('Retirer de partout').length,1)
  // Accepté : un seul envoi, le compte quitte la liste et passe dans « retiré de partout ».
  fail=false
  await click(buttons('Retirer de partout')[0])
  assert.deepEqual(calls.at(-1),['account-retire',{account:'a1',retired:true}])
  assert.equal(buttons('Retirer de partout').length,0)
  assert.match(document.querySelector('[role=status]')?.textContent||'',/caladrileg est retiré de partout\. 2 robes en attente sont sorties de la préparation\./)
  assert.ok(text().includes('Compte retiré de partout : caladrileg'));assert.ok(text().includes('neuf'))
  // « Remettre » le ramène.
  await click(buttons('Remettre')[0])
  assert.deepEqual(calls.at(-1),['account-retire',{account:'a1',retired:false}])
  assert.equal(buttons('Retirer de partout').length,1);assert.equal(buttons('Remettre').length,0)
  assert.match(document.querySelector('[role=status]')?.textContent||'',/caladrileg est de retour dans les listes\./)
})
