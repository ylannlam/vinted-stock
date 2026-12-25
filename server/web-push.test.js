import test from 'node:test'
import assert from 'node:assert/strict'
import {createDecipheriv,createECDH,createHmac,createPublicKey,verify} from 'node:crypto'
import {encryptPush,newVapidKeys,pushEndpoint,sendPush,validSubscription,vapidHeader} from './web-push.js'

const raw=value=>Buffer.from(value,'base64url'),b64=value=>Buffer.from(value).toString('base64url')
// Déchiffrement écrit à part, avec HMAC à la main (RFC 5869), comme le fait le navigateur du téléphone.
const hmac=(key,data)=>createHmac('sha256',key).update(data).digest()
function open(body,devicePair,auth){
  const salt=body.subarray(0,16),size=body.readUInt32BE(16),length=body[20],server=body.subarray(21,21+length),sealed=body.subarray(21+length)
  const device=devicePair.getPublicKey(),shared=devicePair.computeSecret(server)
  const secret=hmac(hmac(auth,shared),Buffer.concat([Buffer.from('WebPush: info\0'),device,server,Buffer.from([1])]))
  const prk=hmac(salt,secret)
  const key=hmac(prk,Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'),Buffer.from([1])])).subarray(0,16)
  const nonce=hmac(prk,Buffer.concat([Buffer.from('Content-Encoding: nonce\0'),Buffer.from([1])])).subarray(0,12)
  const decipher=createDecipheriv('aes-128-gcm',key,nonce)
  decipher.setAuthTag(sealed.subarray(sealed.length-16))
  const plain=Buffer.concat([decipher.update(sealed.subarray(0,sealed.length-16)),decipher.final()])
  return {size,text:plain.subarray(0,plain.length-1).toString(),last:plain[plain.length-1]}
}

// Clés, sel et texte de l'exemple de la norme (RFC 8291, annexe A — relus sur rfc-editor.org le 25/12/2026). Le message
// obtenu fait 192 caractères comme celui de la norme ; il est gardé ici pour qu'aucun changement ne passe inaperçu.
test('avec les valeurs de l’exemple de la norme (RFC 8291), le message chiffré ne change jamais',()=>{
  const pair=createECDH('prime256v1')
  pair.setPrivateKey(raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'))
  assert.equal(b64(pair.getPublicKey()),'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8')
  const sealed=encryptPush('When I grow up, I want to be a watermelon',
    {p256dh:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',auth:'BTBZMqHH6r4Tts7J_aSIgg'},
    {salt:raw('DGv6ra1nlYgDCS1FRnbzlw'),pair})
  assert.equal(b64(sealed),'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
  assert.equal(b64(sealed).length,192)
  const device=createECDH('prime256v1');device.setPrivateKey(raw('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94'))
  assert.equal(open(sealed,device,raw('BTBZMqHH6r4Tts7J_aSIgg')).text,'When I grow up, I want to be a watermelon','la clé privée de l’appareil donnée par la norme rouvre le message')
})

test('un téléphone déchiffre le message avec sa clé, et seulement lui',()=>{
  const device=createECDH('prime256v1');device.generateKeys()
  const auth=Buffer.from('0123456789abcdef'),keys={p256dh:b64(device.getPublicKey()),auth:b64(auth)}
  const text=JSON.stringify({title:'3 choses à faire ce matin',body:'1 colis à emballer\n2 robes à payer\n9 messages non lus'})
  const sealed=encryptPush(text,keys)
  assert.deepEqual(open(sealed,device,auth),{size:4096,text,last:2})
  assert.notEqual(b64(encryptPush(text,keys)),b64(sealed),'sel et clé neufs à chaque envoi')
  const other=createECDH('prime256v1');other.generateKeys()
  assert.throws(()=>open(sealed,other,auth))
  assert.throws(()=>open(sealed,device,Buffer.from('fedcba9876543210')))
  assert.throws(()=>encryptPush('x'.repeat(4000),keys),/trop longue/)
})

test('le jeton du serveur est signé par sa clé, pour le bon service et douze heures',()=>{
  const keys=newVapidKeys(),now=Date.parse('2026-12-25T06:00:00Z')
  assert.equal(raw(keys.publicKey).length,65);assert.equal(raw(keys.privateKey).length,32)
  const header=vapidHeader('https://fcm.googleapis.com/fcm/send/abc',keys,'https://exemple.test',now)
  const [,token,key]=header.match(/^vapid t=([^,]+), k=(.+)$/)
  assert.equal(key,keys.publicKey)
  const [head,body,signature]=token.split('.')
  assert.deepEqual(JSON.parse(raw(head)),{typ:'JWT',alg:'ES256'})
  assert.deepEqual(JSON.parse(raw(body)),{aud:'https://fcm.googleapis.com',exp:now/1000+43200,sub:'https://exemple.test'})
  const point=raw(keys.publicKey),publicKey=createPublicKey({format:'jwk',key:{kty:'EC',crv:'P-256',x:b64(point.subarray(1,33)),y:b64(point.subarray(33,65))}})
  assert.equal(verify('sha256',Buffer.from(head+'.'+body),{key:publicKey,dsaEncoding:'ieee-p1363'},raw(signature)),true)
  assert.equal(verify('sha256',Buffer.from(head+'.'+body+'x'),{key:publicKey,dsaEncoding:'ieee-p1363'},raw(signature)),false)
})

test('le serveur n’écrit que chez un service de notification connu',()=>{
  for(const ok of ['https://fcm.googleapis.com/fcm/send/abc','https://updates.push.services.mozilla.com/wpush/v2/abc','https://web.push.apple.com/abc','https://wns2-par02p.notify.windows.com/w/?token=abc'])assert.ok(pushEndpoint(ok),ok)
  for(const bad of ['http://fcm.googleapis.com/x','https://fcm.googleapis.com.evil.test/x','https://evil.test/fcm.googleapis.com','https://localhost/x','https://192.168.1.1/x','https://user@fcm.googleapis.com/x','https://fcm.googleapis.com:8443/x','https://notify.windows.com.evil.test/x','','rien',null,'https://fcm.googleapis.com/'+'a'.repeat(1000)])assert.equal(pushEndpoint(bad),null,String(bad))
  const device=createECDH('prime256v1');device.generateKeys()
  const good={endpoint:'https://fcm.googleapis.com/fcm/send/abc',keys:{p256dh:b64(device.getPublicKey()),auth:b64(Buffer.alloc(16,1))}}
  assert.equal(validSubscription(good),true)
  assert.equal(validSubscription({...good,endpoint:'https://evil.test/x'}),false)
  assert.equal(validSubscription({...good,keys:{...good.keys,auth:b64(Buffer.alloc(8))}}),false)
  assert.equal(validSubscription({...good,keys:{...good.keys,p256dh:b64(Buffer.alloc(65))}}),false)
  assert.equal(validSubscription(null),false);assert.equal(validSubscription({endpoint:good.endpoint}),false)
})

test('l’envoi part chiffré, signé, et dit quand l’appareil n’est plus abonné',async()=>{
  const device=createECDH('prime256v1');device.generateKeys()
  const auth=Buffer.alloc(16,7),subscription={endpoint:'https://fcm.googleapis.com/fcm/send/abc',keys:{p256dh:b64(device.getPublicKey()),auth:b64(auth)}}
  const vapid=newVapidKeys(),calls=[]
  const fetcher=status=>async(url,options)=>{calls.push({url,options});return {status}}
  assert.deepEqual(await sendPush(subscription,{title:'Bonjour'},vapid,{subject:'https://exemple.test',fetcher:fetcher(201)}),{ok:true,gone:false,status:201})
  const {url,options}=calls[0]
  assert.equal(url,subscription.endpoint);assert.equal(options.method,'POST')
  assert.equal(options.headers['Content-Encoding'],'aes128gcm');assert.equal(options.headers.TTL,'43200');assert.match(options.headers.Authorization,/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/)
  assert.deepEqual(JSON.parse(open(options.body,device,auth).text),{title:'Bonjour'})
  assert.equal(options.body.includes(Buffer.from('Bonjour')),false,'le texte ne voyage jamais en clair')
  assert.deepEqual(await sendPush(subscription,{},vapid,{subject:'s',fetcher:fetcher(410)}),{ok:false,gone:true,status:410})
  assert.deepEqual(await sendPush(subscription,{},vapid,{subject:'s',fetcher:fetcher(429)}),{ok:false,gone:false,status:429})
  const before=calls.length
  assert.deepEqual(await sendPush({...subscription,endpoint:'https://evil.test/x'},{},vapid,{subject:'s',fetcher:fetcher(201)}),{ok:false,gone:true,status:0})
  assert.equal(calls.length,before,'aucun envoi vers une adresse inconnue')
})
