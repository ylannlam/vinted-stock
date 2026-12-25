import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import Module from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {receivePlan} from '../src/lib/receiveAll.js'

test('« Tout recevoir » montre chaque robe, sa vente ou le stock, sa place, et ce qui reste à faire à la main',async()=>{
  const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const source=fileURLToPath(new URL('../src/components/ParcelLogistics.jsx',import.meta.url))
  const stubs=['../lib/logisticsRequest','../lib/scalency','../lib/collectorBridge','../lib/useCachedState','./BatchLabelsDialog','./SheinReturns','./SmallPhoto','./ScanButton']
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external:stubs})
  const mod=new Module(source)
  mod.require=name=>stubs.includes(name)?{default:()=>null}:require(name)
  mod._compile(compiled.outputFiles[0].text,source)
  const article=(id,more={})=>({id,sku:'SK'+id,size:'M',color:'Noir',title:'Robe '+id,quantity:1,...more})
  const order={ref:'GSH1',parcel:{tracking_number:'TRK123456',skus:['ska','skb','skc']},parcel_count:2,legacy:[{id:'x',sku:'SKc',size:'M'}],articles:[article('a'),article('b'),article('c')]}
  const plan=receivePlan({orders:[order],choices:id=>id==='a'?[{key:'k',account:'acc',login:'lola',sale:'s1',sale_line:'1',quantity:1}]:[],suggested:{a:[{sale:'s1',sale_line:'1'}]},stock:[{emplacement:'C1',status:'en_stock'},{emplacement:'C3',status:'en_stock'}],today:'2026-12-25'})
  const html=renderToStaticMarkup(React.createElement(mod.exports.ReceiveAll,{plan,busy:false,onReceive(){}}))
  for(const text of [/Tout recevoir · 2 robes/,/1 déjà vendue : à emballer tout de suite/,/1 sans vente : au stock/,/Vente de lola : à emballer/,/Sans vente : au stock/,/value="C2"/,/value="J1"/,
    /j’ai vérifié que ces robes sont bien dans ce carton/,/Recevoir les 2 robes/,/Une autre robe est à recevoir à la main, plus bas : déjà notée dans le Stock/])assert.match(html,text)
})
