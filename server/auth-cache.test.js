import test from 'node:test'
import assert from 'node:assert/strict'
import {authorize,_resetAuthCache} from './auth.js'

const response=()=>{const r={status(c){r.code=c;return r},json(b){r.body=b;return r},setHeader(){}};return r}
const jwt=exp=>'h.'+Buffer.from(JSON.stringify({exp})).toString('base64url')+'.s'

test('une session vérifiée est réutilisée une minute, jamais au-delà de son expiration',async t=>{
  process.env.VITE_SUPABASE_URL='https://base.test';process.env.SUPABASE_SERVICE_ROLE_KEY='cle'
  _resetAuthCache();t.after(_resetAuthCache)
  let calls=0,role='admin'
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original})
  globalThis.fetch=async url=>{calls++
    if(String(url).includes('/auth/v1/user'))return Response.json({id:'u1',aud:'authenticated'})
    return Response.json({role})}
  let clock=1_000_000
  const now=()=>clock
  const token=jwt(Math.floor((clock+3600000)/1000))
  const req={headers:{authorization:'Bearer '+token}}
  assert.equal((await authorize(req,response(),['admin'],{now})).role,'admin')
  const first=calls
  assert.equal((await authorize(req,response(),['admin'],{now})).user.id,'u1')
  assert.equal(calls,first,'aucun aller-retour de plus pendant la minute')
  const refused=response();assert.equal(await authorize(req,refused,['stock'],{now}),null);assert.equal(refused.code,403)
  clock+=61000;role='stock'
  assert.equal((await authorize(req,response(),['stock'],{now})).role,'stock')
  assert.ok(calls>first,'revérifiée après une minute')
  // A token close to its expiry is not kept past it.
  const short=jwt(Math.floor((clock+5000)/1000)),r2={headers:{authorization:'Bearer '+short}}
  await authorize(r2,response(),['stock'],{now});const mark=calls
  clock+=6000
  await authorize(r2,response(),['stock'],{now})
  assert.ok(calls>mark)
})
