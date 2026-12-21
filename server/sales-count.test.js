import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {onViewWrite,readViewCache,viewCacheEpoch,writeViewCache} from '../src/lib/viewCache.js'

test('compteur du menu : seulement les ventes à emballer, en rouge s’il y a un retard',async()=>{
  const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/lib/useSalesCount.js',import.meta.url))],bundle:true,write:false,format:'esm',platform:'node',
    plugins:[{name:'fixture',setup(b){
      b.onResolve({filter:/^\.\/scalency$|^react$/},a=>({path:a.path,namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=()=>{},useEffect=()=>{},useState=()=>[]'}))
    }}]})
  const {salesToPack}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'))
  const sale=(id,extra)=>({id,status:'label_sent',state:'pending',hasLabel:true,deadline:new Date(Date.now()+5*864e5).toISOString(),lines:[{id:'l'}],...extra})
  assert.equal(salesToPack(null),null) // rien en mémoire : aucun chiffre inventé
  const sales=[sale('a'),sale('b',{localPacked:'x'}),sale('c',{packed:'x'}),sale('d',{hasLabel:false})]
  assert.deepEqual(salesToPack({sales}),{n:1,hot:false,title:'À emballer'})
  const late=salesToPack({sales:[...sales,sale('e',{deadline:'2026-01-01T10:00:00Z'})]})
  assert.deepEqual([late.n,late.hot],[2,true]);assert.match(late.title,/1 en retard/)
})
test('le menu est prévenu quand le tableau des ventes est relu, puis plus après son départ',()=>{
  const owner=()=>{},heard=[],stop=onViewWrite((o,key)=>heard.push([o===owner,key]))
  writeViewCache(owner,'shop-board',{sales:[]},viewCacheEpoch())
  assert.deepEqual(heard,[[true,'shop-board']]);assert.deepEqual(readViewCache(owner,'shop-board'),{sales:[]})
  stop();writeViewCache(owner,'shop-board',{sales:[1]},viewCacheEpoch())
  assert.equal(heard.length,1)
})
