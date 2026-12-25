// Résumé du matin : abonnement de cet appareil aux notifications du site.
// Le navigateur demande lui-même l'autorisation ; rien n'est demandé tant que le bouton n'a pas été pressé.
// `request(method,body)` parle au serveur : il est donné par l'écran.
// Ce que le bloc de l'accueil doit dire, d'après ce que sait faire l'appareil.
export function pushState({supported,apple,permission,subscribed}){
  if(!supported)return apple?'install':'none'
  if(permission==='denied')return 'blocked'
  return subscribed&&permission==='granted'?'on':'off'
}
export const keyBytes=key=>{
  const text=atob((key+'='.repeat((4-key.length%4)%4)).replace(/-/g,'+').replace(/_/g,'/'))
  return Uint8Array.from(text,c=>c.charCodeAt(0))
}
const sameKey=(buffer,key)=>{
  if(!buffer)return false
  const have=new Uint8Array(buffer),want=keyBytes(key)
  return have.length===want.length&&have.every((byte,i)=>byte===want[i])
}
export function deviceAbilities(w=globalThis){
  const nav=w.navigator||{},ua=String(nav.userAgent||'')
  return {supported:!!nav.serviceWorker&&'PushManager' in w&&'Notification' in w,
    apple:/iPhone|iPad|iPod/.test(ua)||(/Macintosh/.test(ua)&&nav.maxTouchPoints>1),
    permission:w.Notification?.permission||'default'}
}
async function registration(){
  const known=await navigator.serviceWorker.getRegistration('/')
  return known||navigator.serviceWorker.register('/sw.js')
}
export async function readPush(){
  const abilities=deviceAbilities()
  if(!abilities.supported)return pushState(abilities)
  const known=await navigator.serviceWorker.getRegistration('/').catch(()=>null)
  const subscription=known?await known.pushManager.getSubscription().catch(()=>null):null
  return pushState({...abilities,subscribed:!!subscription})
}
export async function turnPushOn(request){
  const permission=await Notification.requestPermission()
  if(permission!=='granted')return permission==='denied'?'blocked':'off'
  const worker=await registration()
  await navigator.serviceWorker.ready
  const {publicKey}=await request('GET')
  let subscription=await worker.pushManager.getSubscription()
  // Abonnement pris avec une autre clé : il ne recevrait jamais rien, il est refait.
  if(subscription&&!sameKey(subscription.options?.applicationServerKey,publicKey)){await subscription.unsubscribe();subscription=null}
  subscription||=await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(publicKey)})
  await request('POST',{action:'on',subscription:subscription.toJSON()})
  return 'on'
}
export async function turnPushOff(request){
  const known=await navigator.serviceWorker.getRegistration('/')
  const subscription=known?await known.pushManager.getSubscription():null
  if(subscription){
    // Le serveur oublie l'appareil d'abord ; même s'il ne répond pas, l'appareil se désabonne.
    await request('POST',{action:'off',endpoint:subscription.endpoint}).catch(()=>{})
    await subscription.unsubscribe()
  }
  return 'off'
}
export const testPush=request=>request('POST',{action:'test'})
