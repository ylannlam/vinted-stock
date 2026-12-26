import test from 'node:test'
import assert from 'node:assert/strict'
import {readStockPhotos,saveStockPhotos,stockPhotosKey} from './stock-photos.js'

// Fausse base : une seule ligne de réglages, lue et réécrite.
function fakeDb(value){
  const state={value,writes:[]}
  return {state,from(table){
    assert.equal(table,'scalency_settings')
    return {select:()=>({eq:(column,id)=>({maybeSingle:async()=>{assert.equal(id,stockPhotosKey);return {data:state.value?{value:state.value}:null,error:null}}})}),
      upsert:async(row,options)=>{assert.deepEqual(options,{onConflict:'id'});assert.equal(row.id,stockPhotosKey);state.writes.push(row.value);state.value=row.value;return {error:null}}}
  }}
}
const a='https://img.ltwebstatic.com/images3_pi/2024/10/22/16/a_thumbnail_405x552.jpg',b='https://img.ltwebstatic.com/images3_pi/2025/01/02/b.webp'

test('photos SHEIN du Stock : enregistrées par numéro de fiche, ajoutées à celles déjà gardées',async()=>{
  const db=fakeDb(null)
  assert.deepEqual(await readStockPhotos(db),{photos:{}})
  assert.deepEqual(await saveStockPhotos(db,{photos:{'45578568':a}}),{saved:1,total:1})
  assert.deepEqual(await saveStockPhotos(db,{photos:{'97779316':b}}),{saved:1,total:2})
  assert.deepEqual(await readStockPhotos(db),{photos:{'45578568':a,'97779316':b}})
  // Une fiche relue remplace sa photo, sans toucher aux autres.
  await saveStockPhotos(db,{photos:{'45578568':b}})
  assert.deepEqual((await readStockPhotos(db)).photos,{'45578568':b,'97779316':b})
})

test('photos SHEIN du Stock : seule une image du serveur de SHEIN est acceptée, et rien n’est écrit si une entrée est mauvaise',async()=>{
  const db=fakeDb({photos:{'1':a}})
  const refused=photos=>assert.rejects(saveStockPhotos(db,{photos}),e=>e.status===400)
  await refused({'2':'https://ailleurs.example/p.jpg'})
  await refused({'2':'http://img.ltwebstatic.com/p.jpg'})
  await refused({'2':'https://img.ltwebstatic.com.evil.example/p.jpg'})
  await refused({'2':null})
  await refused({'robe':a})
  await refused({'2':a,'3':'javascript:alert(1)'})
  await refused({})
  await refused([a])
  await refused(Object.fromEntries(Array.from({length:201},(_,k)=>[String(k+10),a])))
  await assert.rejects(saveStockPhotos(db,null),e=>e.status===400)
  assert.deepEqual(db.state.writes,[],'aucune écriture')
  assert.deepEqual((await readStockPhotos(db)).photos,{'1':a})
})
