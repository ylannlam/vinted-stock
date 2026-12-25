import test from 'node:test'
import assert from 'node:assert/strict'
import {retireOrderTwins,staleTwins} from './scalency-order-store.js'
import {refreshShopPage} from './shop-refresh.js'
import {salesStart} from '../src/lib/shopPeriod.js'

const HOUR=3600000,DAY=24*HOUR
const pass=Date.parse('2026-12-25T03:05:00Z'),iso=ms=>new Date(ms).toISOString()
const row=(id,tx,seen,more={})=>({account:'lila',remote_id:id,tx,seen_at:iso(seen),...more})

test('25/12/2026 : une vente renumérotée par Scalency → seule la copie qu’il ne renvoie plus est périmée',()=>{
  const ids=rows=>staleTwins(rows,iso(pass)).map(p=>p.stale.remote_id+'>'+p.live.remote_id)
  // Le cas réel : l'ancienne copie vue pour la dernière fois le 03/12, la nouvelle relue au dernier passage.
  assert.deepEqual(ids([row('ag-249',249,pass-22*DAY),row('ag-01a',249,pass-60000)]),['ag-249>ag-01a'])
  assert.deepEqual(ids([row('ag-01a',249,pass-60000),row('ag-249',249,pass-22*DAY)]),['ag-249>ag-01a'],'l’ordre de lecture ne change rien')
  assert.deepEqual(ids([row('a',1,pass-5*DAY),row('b',1,pass-3*DAY),row('c',1,pass+1000)]),['a>c','b>c'])
  // Rien de sûr : aucune copie ne bouge.
  assert.deepEqual(ids([row('a',1,pass-60000),row('b',1,pass-30000)]),[],'les deux copies viennent d’être relues')
  assert.deepEqual(ids([row('a',1,pass-22*DAY),row('b',1,pass-3*HOUR)]),[],'la jumelle n’a pas été relue au dernier passage')
  assert.deepEqual(ids([row('a',1,pass-20*HOUR),row('b',1,pass-60000)]),[],'vue il y a moins d’un jour : peut-être un simple retard')
  assert.deepEqual(ids([row('a',1,pass-22*DAY),row('b',2,pass-60000)]),[],'deux ventes différentes')
  assert.deepEqual(ids([row('a',1,pass-22*DAY),row('b',1,pass-60000,{account:'autre'})]),[],'même numéro Vinted sur un autre compte')
  assert.deepEqual(ids([row('a',null,pass-22*DAY),row('b','',pass-60000),row('c',undefined,pass)]),[],'sans numéro de transaction')
  assert.deepEqual(staleTwins([row('a',1,pass-22*DAY),row('b',1,pass)],undefined),[],'aucun passage complet connu')
})

// Fausse base : juste ce que lisent et écrivent le tri des copies et la lecture des ventes.
function database(records,settings={}){
  const log=[]
  const from=name=>{
    const filters=[];let change=null
    const run=()=>{
      if(name==='scalency_settings')return {data:Object.entries(settings).map(([id,value])=>({id,value})).filter(r=>filters.every(f=>f(r))),error:null}
      const hit=records.filter(r=>filters.every(f=>f(r)))
      if(change){
        if(db.failUpdate)return {data:null,error:new Error('base coupée')}
        for(const r of hit)Object.assign(r,change);log.push(...hit.map(r=>r.remote_id));return {data:hit,error:null}
      }
      return {data:hit.map(r=>({...r,tx:r.payload.vinted_transaction_id})),error:null}
    }
    const q={
      select(){return q},order(){return q},update(value){change=value;return q},
      eq(col,value){filters.push(r=>String(r[col])===String(value));return q},
      gte(col,value){filters.push(r=>r[col]!=null&&r[col]>=value);return q},
      in(col,list){filters.push(r=>list.map(String).includes(String(r[col])));return q},
      range(a,b){const r=run();return Promise.resolve({...r,data:r.data.slice(a,b+1)})},
      maybeSingle(){const r=run();return Promise.resolve({data:r.data[0]||null,error:null})},
      upsert(value){
        if(name==='scalency_settings'){settings[value.id]=value.value;return Promise.resolve({data:[],error:null})}
        for(const next of [].concat(value)){
          const old=records.find(r=>r.kind===next.kind&&r.account===next.account&&r.remote_id===next.remote_id)
          if(old)Object.assign(old,next);else records.push({...next})
        }
        return Promise.resolve({data:[],error:null})
      },
      then(ok,ko){return Promise.resolve(run()).then(ok,ko)}
    }
    return q
  }
  const db={from,log,records,settings,failUpdate:false}
  return db
}
const order=(id,tx,status,seen,more={})=>({kind:'orders',account:'lila',remote_id:id,sort_at:'2026-12-02T10:00:00+00:00',seen_at:iso(seen),
  payload:{id,account:'lila',vinted_transaction_id:tx,title:'Robe',normalized_status:status,state:status==='cancelled'?'cancelled':'to_order',
    status_fr:status==='cancelled'?'Annulée':'Étiquette envoyée',status_updated_at:status==='cancelled'?'2026-12-05T09:00:00Z':'2026-12-02T10:00:00Z',subtotal:'38.17',items:[{id:'l1',state:'to_order'}]},...more})

test('25/12/2026 : la copie périmée prend l’état de la vente d’aujourd’hui et sort des listes, sans être supprimée',async()=>{
  const db=database([
    order('ag-249',249,'label_sent',pass-22*DAY),order('ag-01a',249,'cancelled',pass-60000),
    order('ag-300',300,'label_sent',pass-60000),
    order('ag-hors',249,'label_sent',pass-22*DAY,{sort_at:'2026-09-01T10:00:00+00:00'})
  ])
  assert.equal(await retireOrderTwins(db,iso(pass),salesStart,'2026-12-25T03:06:00.000Z'),1)
  assert.deepEqual(db.log,['ag-249'])
  assert.equal(db.records.length,4,'aucune ligne supprimée')
  const old=db.records.find(r=>r.remote_id==='ag-249')
  assert.equal(old.sort_at,null,'hors des listes de la période : plus comptée au Budget ni affichée')
  assert.deepEqual([old.payload.normalized_status,old.payload.state,old.payload.status_fr,old.payload.status_updated_at],['cancelled','cancelled','Annulée','2026-12-05T09:00:00Z'])
  assert.deepEqual([old.payload.replaced_by,old.payload.replaced_at],['ag-01a','2026-12-25T03:06:00.000Z'])
  assert.equal(old.payload.subtotal,'38.17');assert.equal(old.seen_at,iso(pass-22*DAY),'le reste de la fiche ne bouge pas')
  assert.equal(db.records.find(r=>r.remote_id==='ag-01a').sort_at,'2026-12-02T10:00:00+00:00','la vente d’aujourd’hui reste en place')
  // Deuxième tri : la copie est déjà sortie de la période, plus rien à faire.
  assert.equal(await retireOrderTwins(db,iso(pass),salesStart),0)
})

test('25/12/2026 : le tri des copies périmées passe une fois par jour, au début d’un passage des ventes',async()=>{
  const now=Date.now(),key='dressing-read-v1:ventes'
  const live=order('ag-01a',249,'cancelled',now-120000,{sort_at:iso(now-DAY)})
  const db=database([order('ag-249',249,'label_sent',now-22*DAY,{sort_at:iso(now-DAY)}),live],{[key]:{at:iso(now-120000)}})
  const page={data:[{...live.payload,order_date:iso(now-DAY)}],has_more:false}
  const read=()=>refreshShopPage(db,'ventes','',false,async()=>page)
  assert.equal((await read()).summary.read,1)
  assert.deepEqual(db.log,['ag-249'])
  assert.equal(db.settings['orders-twins-v1'].retired,1)
  assert.equal(db.records.find(r=>r.remote_id==='ag-249').payload.normalized_status,'cancelled')
  // Une autre copie périmée apparaît le même jour : elle attendra le tri du lendemain (une seule lecture de plus par jour).
  db.records.push(order('ag-250',250,'label_sent',now-22*DAY,{sort_at:iso(now-DAY)}),order('ag-01b',250,'cancelled',now-120000,{sort_at:iso(now-DAY)}))
  db.settings[key]={at:iso(now-120000)}
  await read()
  assert.deepEqual(db.log,['ag-249'])
  // Le lendemain, le tri repasse.
  db.settings['orders-twins-v1'].at=iso(now-25*HOUR);db.settings[key]={at:iso(now-120000)}
  await read()
  assert.deepEqual(db.log,['ag-249','ag-250'])
  // Pendant un passage (page suivante) ou sur « Actualiser », aucun tri.
  db.settings['orders-twins-v1'].at=iso(now-25*HOUR)
  db.records.push(order('ag-251',251,'label_sent',now-22*DAY,{sort_at:iso(now-DAY)}),order('ag-01c',251,'cancelled',now-120000,{sort_at:iso(now-DAY)}))
  await refreshShopPage(db,'ventes','suite',false,async()=>page);await refreshShopPage(db,'ventes','',true,async()=>page)
  assert.deepEqual(db.log,['ag-249','ag-250'])
})

test('25/12/2026 : un tri des copies qui échoue n’empêche jamais la lecture des ventes',async()=>{
  const now=Date.now(),live=order('ag-01a',249,'cancelled',now-120000,{sort_at:iso(now-DAY)})
  const db=database([order('ag-249',249,'label_sent',now-22*DAY,{sort_at:iso(now-DAY)}),live],{'dressing-read-v1:ventes':{at:iso(now-120000)}})
  db.failUpdate=true
  const error=console.error;console.error=()=>{}
  try{assert.equal((await refreshShopPage(db,'ventes','',false,async()=>({data:[{...live.payload,order_date:iso(now-DAY)}],has_more:false}))).summary.read,1)}
  finally{console.error=error}
  assert.equal(db.settings['orders-twins-v1'],undefined,'le tri sera retenté au passage suivant')
})
