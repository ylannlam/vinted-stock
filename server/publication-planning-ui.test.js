import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {dayTitle} from '../src/lib/publicationPlan.js'

test('titre du jour en toutes lettres',()=>assert.equal(dayTitle('2026-12-21'),'Lundi 21 décembre'))

test('planning : une ligne par compte, un compte bloqué ne compte pas ses places libres',async()=>{
  const cwd=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[cwd+'/src/components/PublicationPlanning.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'api',setup(b){b.onResolve({filter:/lib\/scalency$/},()=>({path:'api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=(...a)=>globalThis.readPlanning(...a);export const act=()=>{}'}))}}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  Object.assign(globalThis,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true})
  globalThis.readPlanning=async()=>({rows:[],total:0,pageSize:20,accounts:[
    {account:'a',login:'Alice',ready:3,queued:2,posted:6,capacity:{remaining:4,day_limit:10}},
    {account:'b',login:'Béa',ready:1,queued:null,posted:10,capacity:{remaining:0,day_limit:10}},
    {account:'c',login:'Chloé',ready:5,queued:0,posted:1,capacity:{remaining:9,day_limit:10}}]})
  const health={error:'',report:{accounts:[{id:'a',login:'Alice',linked:true},{id:'b',login:'Béa',linked:true},{id:'c',login:'Chloé',linked:true,block:{kind:'restricted',label:'Compte limité'}}]}}
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(cwd);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  try{
    await React.act(async()=>root.render(React.createElement(mod.exports.default,{account:'',health,revision:0})))
    const rows=[...document.querySelectorAll('.plan-table tbody tr')]
    assert.deepEqual(rows.map(r=>r.querySelector('th').textContent),['Alice','Béa','ChloéCompte limité'])
    assert.match(document.querySelector('.plan-heading').textContent,/Sur 3 comptes : 17 publiées, 4 places libres, 9 fiches prêtes/)
    assert.match(rows[0].textContent,/6 \/ 10/)
    assert.match(rows[0].querySelector('a').getAttribute('href'),/^#annonces\?account=a&programmer=1&jour=/)
    assert.equal(rows[0].querySelector('a').textContent,'Programmer les 3 prêtes')
    assert.match(rows[1].textContent,/Complet/);assert.match(rows[1].textContent,/Indisponible/)
    assert.equal(rows[2].querySelector('a'),null);assert.match(rows[2].textContent,/Programmation suspendue/)
  }finally{
    await React.act(async()=>root.unmount())
    for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','readPlanning'])delete globalThis[k]
  }
})
