import test from 'node:test'
import assert from 'node:assert/strict'
import {settleUnread} from './scalency-workspace.js'

const field=(row,key)=>key.split('->>').reduce((v,k)=>v?.[k]??null,row)
function fakeDb(rows){
  return {from(){
    let list=[...rows]
    const q={select:()=>q,order:()=>q,limit:n=>{list=list.slice(0,n);return q},
      eq:(k,v)=>{list=list.filter(r=>String(field(r,k))===String(v));return q},
      upsert:async added=>{for(const a of added){const i=rows.findIndex(r=>r.account===a.account&&r.remote_id===a.remote_id);if(i<0)rows.push(a);else rows[i]={...rows[i],...a}}return {error:null}},
      then:(ok,ko)=>Promise.resolve({data:structuredClone(list),error:null}).then(ok,ko)}
    return q
  }}
}
const row=(id,unread=true,account='c1')=>({kind:'conversations',account,remote_id:id,sort_at:'2026-11-20T10:00:00Z',seen_at:'2026-11-28T10:00:00Z',payload:{id,account_id:account,buyer:'acheteur',title:'Robe',unread}})
const live=(id,account='c1')=>({id,account_id:account,buyer:'acheteur',title:'Robe',at:'2026-12-24T10:00:00Z',unread:true})
const unread=rows=>rows.filter(r=>r.payload.unread).map(r=>r.account+' '+r.remote_id).sort()

test('un message lu dans Scalency ne reste pas « non lu » sur le site, et un non lu inconnu est ajouté',async()=>{
  const rows=[row('1'),row('2'),row('3',false),row('1',true,'c2')],asked=[]
  const read=async(path,{query})=>{asked.push([path,query.view,query.cursor||null]);return query.cursor?{data:[live('9')],has_more:false,total:2}:{data:[live('2')],has_more:true,next_cursor:'suite',total:2}}
  assert.equal(await settleUnread(fakeDb(rows),read),2)
  assert.deepEqual(unread(rows),['c1 2','c1 9'],'même numéro sur un autre compte : traité à part')
  assert.deepEqual(asked,[['conversations','unread',null],['conversations','unread','suite']])
  const closed=rows.find(r=>r.account==='c1'&&r.remote_id==='1');assert.equal(closed.payload.buyer,'acheteur');assert.equal(closed.sort_at,'2026-11-20T10:00:00Z')
})
test('liste incomplète, illisible ou refusée : rien n’est marqué lu au hasard',async()=>{
  for(const page of [{data:[live('2')],has_more:false,total:5},{data:[live('2')],has_more:true,next_cursor:'encore',total:900},{error:'x'},{data:[],total:3}]){
    const rows=[row('1'),row('2')];assert.equal(await settleUnread(fakeDb(rows),async()=>page),0);assert.deepEqual(unread(rows),['c1 1','c1 2'])
  }
  const rows=[row('1')];await assert.rejects(settleUnread(fakeDb(rows),async()=>{throw Error('indisponible')}),/indisponible/);assert.deepEqual(unread(rows),['c1 1'])
  assert.equal(await settleUnread(fakeDb(rows),async()=>({data:[],has_more:false,total:0})),1,'plus aucun non lu : la liste se vide');assert.deepEqual(unread(rows),[])
})
