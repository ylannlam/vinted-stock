import test from 'node:test'
import assert from 'node:assert/strict'
import {fillMissingColors} from './fill-colors.js'
import {coverColor} from './listing-gemini-free.js'

test('couleur complétée depuis la photo : « Couleur » retirée, brouillon prêt ; brouillon modifié entre-temps laissé',async()=>{
  const rows=[
    {id:'a',version:2,fields:{color_ids:[]},photos:[{path:'u/a'}],payload:{batch:{status:'review',missing:['Couleur']}}},
    {id:'b',version:5,fields:{color_ids:[]},photos:[{path:'u/b'}],payload:{batch:{status:'review',missing:['Couleur','Taille Vinted']}}},
    {id:'c',version:1,fields:{color_ids:[1]},photos:[{path:'u/c'}],payload:{}},
  ]
  const writes=[]
  const db={from:()=>{
    const filters={}
    const q={select:()=>q,eq:(k,v)=>{filters[k]=v;return q},or:()=>q,order:()=>q,limit:async()=>({data:rows,error:null}),
      update:value=>{const u={eq:(k,v)=>{filters[k]=v;return u},select:()=>u,maybeSingle:async()=>{
        if(filters.id==='b')return {data:null,error:null}   // version changée entre-temps
        writes.push({id:filters.id,value});return {data:{id:filters.id},error:null}}};return u}}
    return q
  }}
  const r=await fillMissingColors(db,{id:'u'},{color:async()=>({id:23,title:'Bordeaux'})})
  assert.deepEqual(r,{filled:1,left:['b'],remaining:1})
  assert.deepEqual(writes[0].value.fields.color_ids,[23])
  assert.deepEqual(writes[0].value.payload.batch,{status:'ready',missing:[]})
})

test('sans clé Gemini, aucune question sur la photo',async()=>{
  let read=false
  assert.equal(await coverColor({key:'',loadCover:async()=>{read=true;return 'data:image/webp;base64,QQ=='}}),null)
  assert.equal(read,false)
})
