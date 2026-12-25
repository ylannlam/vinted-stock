import test from 'node:test'
import assert from 'node:assert/strict'
import {deviceAbilities,keyBytes,pushState,readPush,testPush,turnPushOff,turnPushOn} from './morningPush.js'

const key='BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
const other='BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
// Un navigateur de téléphone réduit à ce que le résumé utilise.
function device({permission='default',answer='granted',subscription=null}={}){
  const log=[]
  const manager={
    async getSubscription(){return subscription},
    async subscribe(options){log.push('subscribe');assert.equal(options.userVisibleOnly,true);subscription=sub('https://fcm.googleapis.com/send/neuf',options.applicationServerKey);return subscription}
  }
  const sub=(endpoint,serverKey)=>({endpoint,options:{applicationServerKey:serverKey.buffer},toJSON:()=>({endpoint,keys:{p256dh:'P',auth:'A'}}),async unsubscribe(){log.push('unsubscribe '+endpoint);subscription=null;return true}})
  const worker={pushManager:manager}
  let registered=false
  Object.defineProperty(globalThis,'navigator',{configurable:true,writable:true,value:{userAgent:'Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile',serviceWorker:{
    async getRegistration(scope){assert.equal(scope,'/');return registered?worker:undefined},
    async register(path){assert.equal(path,'/sw.js');log.push('register');registered=true;return worker},
    ready:Promise.resolve(worker)}}})
  globalThis.PushManager=function(){}
  globalThis.Notification={permission,async requestPermission(){log.push('ask');this.permission=answer;return answer}}
  return {log,sub,worker,known(){registered=true},set(value){subscription=value},get subscription(){return subscription}}
}
const server=(log,fail=false)=>async(method,body)=>{log.push(method+' '+(body?.action||''));if(fail&&method==='POST')throw new Error('panne');return method==='GET'?{publicKey:key,devices:0}:{on:body.action==='on',sent:1,body}}

test('ce que dit le bloc de l’accueil selon l’appareil',()=>{
  assert.equal(pushState({supported:false,apple:false,permission:'default'}),'none')
  assert.equal(pushState({supported:false,apple:true,permission:'default'}),'install')
  assert.equal(pushState({supported:true,permission:'denied',subscribed:true}),'blocked')
  assert.equal(pushState({supported:true,permission:'default',subscribed:false}),'off')
  assert.equal(pushState({supported:true,permission:'granted',subscribed:false}),'off')
  assert.equal(pushState({supported:true,permission:'granted',subscribed:true}),'on')
  assert.equal(pushState({supported:true,permission:'default',subscribed:true}),'off','autorisation retirée : à réactiver')
})

test('l’appareil est reconnu : téléphone prêt, iPhone à installer d’abord, vieux navigateur',()=>{
  const ready={navigator:{userAgent:'Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile',serviceWorker:{}},PushManager(){},Notification:{permission:'granted'}}
  assert.deepEqual(deviceAbilities(ready),{supported:true,apple:false,permission:'granted'})
  assert.deepEqual(deviceAbilities({navigator:{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1',serviceWorker:{}}}),{supported:false,apple:true,permission:'default'})
  assert.equal(deviceAbilities({navigator:{userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605',maxTouchPoints:5}}).apple,true,'iPad')
  assert.equal(deviceAbilities({navigator:{userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605',maxTouchPoints:0}}).apple,false,'Mac')
  assert.deepEqual(deviceAbilities({}),{supported:false,apple:false,permission:'default'})
})

test('la clé du serveur est remise en octets pour le navigateur',()=>{
  const bytes=keyBytes(key)
  assert.equal(bytes.length,65);assert.equal(bytes[0],4)
  assert.equal(Buffer.from(bytes).toString('base64url'),key)
  assert.equal(Buffer.from(keyBytes('-_-_')).toString('base64url'),'-_-_')
})

test('activer : demande au navigateur, abonne le téléphone, prévient le serveur',async()=>{
  const phone=device()
  assert.equal(await readPush(),'off')
  assert.equal(await turnPushOn(server(phone.log)),'on')
  assert.deepEqual(phone.log,['ask','register','GET ','subscribe','POST on'])
  assert.equal(Buffer.from(new Uint8Array(phone.subscription.options.applicationServerKey)).toString('base64url'),key)
  assert.equal(await readPush(),'on')
  // Refus : rien n'est demandé au serveur, aucun abonnement.
  const refused=device({answer:'denied'})
  assert.equal(await turnPushOn(server(refused.log)),'blocked')
  assert.deepEqual(refused.log,['ask'])
  const closed=device({answer:'default'})
  assert.equal(await turnPushOn(server(closed.log)),'off')
  assert.deepEqual(closed.log,['ask'])
})

test('un abonnement déjà pris est repris ; pris avec une autre clé, il est refait',async()=>{
  const same=device({permission:'granted'});same.known();same.set(same.sub('https://fcm.googleapis.com/send/ancien',keyBytes(key)))
  assert.equal(await turnPushOn(server(same.log)),'on')
  assert.deepEqual(same.log,['ask','GET ','POST on'])
  assert.equal(same.subscription.endpoint,'https://fcm.googleapis.com/send/ancien')
  const stale=device({permission:'granted'});stale.known();stale.set(stale.sub('https://fcm.googleapis.com/send/ancien',keyBytes(other)))
  assert.equal(await turnPushOn(server(stale.log)),'on')
  assert.deepEqual(stale.log,['ask','GET ','unsubscribe https://fcm.googleapis.com/send/ancien','subscribe','POST on'])
  assert.equal(stale.subscription.endpoint,'https://fcm.googleapis.com/send/neuf')
})

test('désactiver : le serveur oublie le téléphone, qui se désabonne même si le serveur ne répond pas',async()=>{
  const phone=device({permission:'granted'});phone.known();phone.set(phone.sub('https://fcm.googleapis.com/send/a',keyBytes(key)))
  const calls=[]
  assert.equal(await turnPushOff(async(method,body)=>{calls.push([method,body]);return {on:false}}),'off')
  assert.deepEqual(calls,[['POST',{action:'off',endpoint:'https://fcm.googleapis.com/send/a'}]])
  assert.deepEqual(phone.log,['unsubscribe https://fcm.googleapis.com/send/a'])
  assert.equal(await readPush(),'off')
  const down=device({permission:'granted'});down.known();down.set(down.sub('https://fcm.googleapis.com/send/b',keyBytes(key)))
  assert.equal(await turnPushOff(server(down.log,true)),'off')
  assert.deepEqual(down.log,['POST off','unsubscribe https://fcm.googleapis.com/send/b'])
  const none=device({permission:'granted'})
  assert.equal(await turnPushOff(server(none.log)),'off')
  assert.deepEqual(none.log,[])
  assert.deepEqual((await testPush(async(method,body)=>({method,body}))),{method:'POST',body:{action:'test'}})
})
