// Notification envoyée au téléphone (Web Push) : message chiffré pour l'appareil (RFC 8291, aes128gcm) et serveur
// identifié par sa clé (RFC 8292, VAPID). Écrit avec node:crypto : aucune dépendance, aucun compte chez un tiers.
// Le service de notification du navigateur (Google, Apple, Mozilla, Microsoft) transporte le message sans pouvoir le lire.
import {createCipheriv,createECDH,createPrivateKey,hkdfSync,randomBytes,sign} from 'node:crypto'

const b64=value=>Buffer.from(value).toString('base64url'),raw=value=>Buffer.from(String(value??''),'base64url')
// L'adresse d'envoi vient du navigateur : le serveur n'écrit que chez les services de notification connus.
const hosts=[/^fcm\.googleapis\.com$/,/^[a-z0-9.-]+\.push\.services\.mozilla\.com$/,/^[a-z0-9.-]+\.push\.apple\.com$/,/^[a-z0-9.-]+\.notify\.windows\.com$/]
export function pushEndpoint(value){
  try{
    const url=new URL(String(value))
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&String(value).length<=1000&&hosts.some(host=>host.test(url.hostname))?url:null
  }catch{return null}
}
export function validSubscription(subscription){
  const point=raw(subscription?.keys?.p256dh),auth=raw(subscription?.keys?.auth)
  return !!pushEndpoint(subscription?.endpoint)&&point.length===65&&point[0]===4&&auth.length===16
}
export function newVapidKeys(){
  const pair=createECDH('prime256v1')
  pair.generateKeys()
  return {publicKey:b64(pair.getPublicKey()),privateKey:b64(pair.getPrivateKey())}
}
// Jeton signé (ES256) : dit au service de notification quel serveur envoie, pour douze heures.
export function vapidHeader(endpoint,keys,subject,now=Date.now()){
  const point=raw(keys.publicKey)
  const head=b64(JSON.stringify({typ:'JWT',alg:'ES256'}))
  const body=b64(JSON.stringify({aud:new URL(endpoint).origin,exp:Math.floor(now/1000)+12*3600,sub:subject}))
  const key=createPrivateKey({format:'jwk',key:{kty:'EC',crv:'P-256',d:keys.privateKey,x:b64(point.subarray(1,33)),y:b64(point.subarray(33,65))}})
  return 'vapid t='+head+'.'+body+'.'+b64(sign('sha256',Buffer.from(head+'.'+body),{key,dsaEncoding:'ieee-p1363'}))+', k='+keys.publicKey
}
// Un seul bloc chiffré (4096 octets au plus) : le texte tient largement dedans.
export function encryptPush(text,keys,{salt=randomBytes(16),pair=null}={}){
  const plain=Buffer.from(String(text))
  if(plain.length>3900)throw new Error('Notification trop longue.')
  const local=pair||createECDH('prime256v1')
  if(!pair)local.generateKeys()
  const device=raw(keys.p256dh),server=local.getPublicKey(),shared=local.computeSecret(device)
  const secret=Buffer.from(hkdfSync('sha256',shared,raw(keys.auth),Buffer.concat([Buffer.from('WebPush: info\0'),device,server]),32))
  const key=Buffer.from(hkdfSync('sha256',secret,salt,Buffer.from('Content-Encoding: aes128gcm\0'),16))
  const nonce=Buffer.from(hkdfSync('sha256',secret,salt,Buffer.from('Content-Encoding: nonce\0'),12))
  const cipher=createCipheriv('aes-128-gcm',key,nonce)
  const sealed=Buffer.concat([cipher.update(Buffer.concat([plain,Buffer.from([2])])),cipher.final(),cipher.getAuthTag()])
  const head=Buffer.alloc(21)
  salt.copy(head,0);head.writeUInt32BE(4096,16);head[20]=server.length
  return Buffer.concat([head,server,sealed])
}
// `gone` : l'appareil n'est plus abonné (application désinstallée, autorisation retirée) : son inscription peut être oubliée.
export async function sendPush(subscription,payload,vapid,{subject,ttl=43200,fetcher=fetch,now=Date.now()}={}){
  const url=pushEndpoint(subscription?.endpoint)
  if(!url||!validSubscription(subscription))return {ok:false,gone:true,status:0}
  const response=await fetcher(url.href,{method:'POST',body:encryptPush(JSON.stringify(payload),subscription.keys),signal:AbortSignal.timeout(10000),
    headers:{'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:String(ttl),Urgency:'normal',Authorization:vapidHeader(url.href,vapid,subject,now)}})
  return {ok:response.status>=200&&response.status<300,gone:[404,410].includes(response.status),status:response.status}
}
