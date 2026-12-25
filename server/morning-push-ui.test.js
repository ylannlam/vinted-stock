import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

const rootDir=fileURLToPath(new URL('..',import.meta.url))

test('accueil : le bloc « Résumé du matin » suit l’état de l’appareil',async()=>{
  const result=await build({entryPoints:[rootDir+'/src/components/MorningPush.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{
    name:'test-push',setup(b){
      b.onResolve({filter:/^\.\.\/lib\/(scalency|morningPush)$/},args=>({path:args.path.split('/').pop(),namespace:'mock'}))
      b.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:path==='scalency'?'export const query=(...a)=>globalThis.pushApi.query(...a)'
        :'const f=name=>(...a)=>globalThis.pushApi[name](...a);export const readPush=f("readPush"),turnPushOn=f("turnPushOn"),turnPushOff=f("turnPushOff"),testPush=f("testPush")'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{act}=React,{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootDir);mod._compile(result.outputFiles[0].text,fileURLToPath(import.meta.url))
  const calls=[]
  let state='none',sent=1
  globalThis.pushApi={
    async query(view,fields,body){calls.push(body?['POST',body.action]:['GET',view]);return {}},
    async readPush(){return state},
    async turnPushOn(request){await request('GET');return 'on'},
    async turnPushOff(request){await request('POST',{action:'off'});return 'off'},
    async testPush(request){await request('POST',{action:'test'});return {sent}}
  }
  const show=async()=>{
    const host=document.createElement('div');document.body.append(host)
    const root=createRoot(host)
    await act(async()=>root.render(React.createElement(mod.exports.default)))
    return {host,root}
  }
  const buttons=host=>[...host.querySelectorAll('button')].map(b=>b.textContent)
  const press=async(host,label)=>act(async()=>{[...host.querySelectorAll('button')].find(b=>b.textContent===label).dispatchEvent(new window.Event('click',{bubbles:true}));await new Promise(r=>setTimeout(r,5))})
  try{
    // Ordinateur sans notifications : rien n'encombre l'accueil.
    let view=await show()
    assert.equal(view.host.innerHTML,'')
    view.root.unmount()
    state='install';view=await show()
    assert.match(view.host.textContent,/Sur iPhone : ajoute d’abord le site à l’écran d’accueil/)
    assert.deepEqual(buttons(view.host),[])
    view.root.unmount()
    state='blocked';view=await show()
    assert.match(view.host.textContent,/bloquées dans ce navigateur/)
    assert.deepEqual(buttons(view.host),[])
    view.root.unmount()
    state='off';view=await show()
    assert.equal(view.host.querySelector('section').getAttribute('aria-label'),'Résumé du matin')
    assert.deepEqual(buttons(view.host),['Activer sur cet appareil'])
    assert.deepEqual(calls,[],'rien n’est demandé au serveur ni au navigateur avant l’appui')
    await press(view.host,'Activer sur cet appareil')
    assert.deepEqual(buttons(view.host),['Envoyer un essai','Désactiver'])
    assert.match(view.host.querySelector('[role=status]').textContent,/C’est activé/)
    assert.deepEqual(calls,[['GET','push']])
    await press(view.host,'Envoyer un essai')
    assert.match(view.host.querySelector('[role=status]').textContent,/Essai envoyé/)
    assert.deepEqual(calls[1],['POST','push-test'])
    sent=0
    await press(view.host,'Envoyer un essai')
    assert.match(view.host.querySelector('[role=status]').textContent,/L’essai n’est pas parti/)
    globalThis.pushApi.testPush=async()=>{throw new Error('Le serveur met trop de temps à répondre.')}
    await press(view.host,'Envoyer un essai')
    assert.equal(view.host.querySelector('[role=status]').textContent,'Le serveur met trop de temps à répondre.')
    assert.deepEqual(buttons(view.host),['Envoyer un essai','Désactiver'],'une panne ne bloque pas les boutons')
    await press(view.host,'Désactiver')
    assert.deepEqual(calls.at(-1),['POST','push-off'])
    assert.deepEqual(buttons(view.host),['Activer sur cet appareil'])
    assert.equal(view.host.querySelector('[role=status]'),null)
    view.root.unmount()
  }finally{delete globalThis.pushApi}
})

// public/sw.js chargé tel quel, avec un faux téléphone autour. Ses objets viennent d'un autre contexte : ils sont
// recopiés (plain) avant d'être comparés.
const plain=value=>JSON.parse(JSON.stringify(value))
function worker(open=[]){
  const listeners={},shown=[],opened=[],waits=[]
  const self={location:{origin:'https://vinted-stock.vercel.app'},addEventListener:(name,fn)=>{listeners[name]=fn},skipWaiting(){},
    registration:{async showNotification(title,options){shown.push(plain({title,...options}))}},
    clients:{async matchAll(options){assert.deepEqual(plain(options),{type:'window',includeUncontrolled:true});return open},async openWindow(url){opened.push(url)},async claim(){}}}
  vm.runInNewContext(readFileSync(rootDir+'/public/sw.js','utf8'),{self,URL,caches:{},fetch(){},Response:class{}})
  const fire=async(name,event)=>{listeners[name]({waitUntil:p=>waits.push(p),...event});await Promise.all(waits.splice(0))}
  return {listeners,shown,opened,fire}
}
const message=value=>({data:{json(){if(value===undefined)throw new Error('illisible');return value}}})

test('le téléphone affiche le résumé reçu, et seulement du texte court',async()=>{
  const sw=worker()
  assert.deepEqual(Object.keys(sw.listeners).sort(),['activate','fetch','install','notificationclick','push'],'le cache des photos reste en place')
  await sw.fire('push',message({title:'2 choses à faire ce matin',body:'1 colis à emballer\n9 messages non lus',url:'/#accueil',tag:'matin'}))
  assert.deepEqual(sw.shown[0],{title:'2 choses à faire ce matin',body:'1 colis à emballer\n9 messages non lus',tag:'matin',icon:'/app-192.png',badge:'/app-badge.png',data:{url:'/#accueil'}})
  // Message vide, illisible ou bizarre : une notification neutre (le navigateur exige d'en montrer une), jamais d'erreur.
  await sw.fire('push',{data:null})
  await sw.fire('push',message(undefined))
  await sw.fire('push',message({title:42,body:{},url:'https://ailleurs.test/x',tag:null}))
  await sw.fire('push',message({title:'t'.repeat(500),body:'b'.repeat(2000),url:'//ailleurs.test/x'}))
  assert.deepEqual(sw.shown.slice(1,4).map(n=>[n.title,n.body,n.tag,n.data.url]),[['Stock Vinted','','stock-vinted','/'],['Stock Vinted','','stock-vinted','/'],['Stock Vinted','','stock-vinted','/']])
  assert.equal(sw.shown[4].title.length,80);assert.equal(sw.shown[4].body.length,400);assert.equal(sw.shown[4].data.url,'/')
})

test('un appui sur la notification ouvre le site, jamais une autre adresse',async()=>{
  const closed=[],note=url=>({notification:{close(){closed.push(url)},data:url===undefined?undefined:{url}}})
  const empty=worker()
  await empty.fire('notificationclick',note('/#accueil'))
  assert.deepEqual(empty.opened,['https://vinted-stock.vercel.app/#accueil'])
  await empty.fire('notificationclick',note(undefined))
  assert.equal(empty.opened[1],'https://vinted-stock.vercel.app/')
  await empty.fire('notificationclick',note('https://ailleurs.test/x'))
  assert.equal(empty.opened.length,2,'adresse étrangère : rien ne s’ouvre')
  assert.equal(closed.length,3,'la notification se ferme toujours')
  // Le site est déjà ouvert : son onglet revient devant, sans en ouvrir un second.
  const moves=[],tab={url:'https://vinted-stock.vercel.app/#ventes',async focus(){moves.push('focus')},async navigate(url){moves.push(url)}}
  const busy=worker([{url:'https://autre.test/',async focus(){moves.push('mauvais onglet')}},tab])
  await busy.fire('notificationclick',note('/#accueil'))
  assert.deepEqual(moves,['focus','https://vinted-stock.vercel.app/#accueil'])
  assert.deepEqual(busy.opened,[])
})
