import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('entraînement : un compte à la fois, « Bon compte » ou « Pas bon », un seul envoi par clic, le compte remis à plus tard ne revient pas',async()=>{
  const file=fileURLToPath(import.meta.url),require=createRequire(file)
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const of=(id,more)=>({id,login:'v'+id,url:'https://www.vinted.fr/member/'+id,fresh:true,sales:8,online:null,sold_at:null,why:['presque tout est neuf'],photos:[{title:'Robe '+id,price:30,image:'https://images1.vinted.net/t/'+id+'.jpeg'}],...more})
  let pile=[of('1'),of('2',{fresh:false,sales:null,why:[],photos:[]}),of('3')],good=0,bad=0,fail='';const calls=[],reads=[]
  globalThis.rivalRequest=async(method,body,query)=>{
    if(method==='GET'){reads.push(query);const skip=(/skip=([\d,]+)/.exec(query)?.[1]||'').split(',');return {goal:10,good,bad,agree:0,ready:false,waiting:0,examples:0,left:pile.length,accounts:pile.filter(a=>!skip.includes(a.id))}}
    calls.push(structuredClone(body))
    await new Promise(r=>setTimeout(r,2))
    if(fail)throw Error(fail)
    if(body.action==='rival-train'){pile=pile.filter(a=>a.id!==body.id);body.good?good++:bad++;return {kept:1}}
    return {added:1,examples:1}
  }
  const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
  const wait=async()=>{for(let i=0;i<8;i++)await act(async()=>{await new Promise(r=>setTimeout(r,4))})}
  const text=()=>document.body.textContent,button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label))
  const click=async(el,times=1)=>{await act(async()=>{for(let k=0;k<times;k++)el.dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()}
  try{
    const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/RivalTrain.jsx',import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
      plugins:[{name:'api',setup(b){b.onResolve({filter:/\/api$/},()=>({path:'api',namespace:'f'}));b.onLoad({filter:/.*/,namespace:'f'},()=>({contents:'export const catalogRequest=globalThis.rivalRequest'}))}}]})
    const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
    const {trainLine,accountFacts}=mod.exports
    await act(async()=>root.render(createElement(mod.exports.default,{train:{goal:10,good:0,bad:0,agree:0,ready:false,left:3},onClose(){}})));await wait()
    assert.match(text(),/0 réponse sur 10/);assert.match(text(),/v1 ↗/);assert.match(text(),/8 ventes en 30 jours/);assert.match(text(),/Le robot a vu : presque tout est neuf/)
    await click(button('Bon compte'),2)
    assert.deepEqual(calls,[{action:'rival-train',id:'1',good:true}],'deux clics dans le même instant : un seul envoi')
    assert.match(text(),/1 réponse sur 10/);assert.match(text(),/v2 ↗/);assert.match(text(),/déjà suivi/);assert.match(text(),/Aucune photo en mémoire/)
    await click(button('Plus tard'));assert.match(text(),/v3 ↗/);assert.equal(calls.length,1)
    fail='Réseau coupé';await click(button('Pas bon'));assert.match(text(),/Réseau coupé/);assert.match(text(),/v3 ↗/,'l’échec garde le compte à l’écran')
    fail='';await click(button('Pas bon'));assert.deepEqual(calls.at(-1),{action:'rival-train',id:'3',good:false})
    assert.match(reads.at(-1),/skip=2$/);assert.match(text(),/2 réponses sur 10/);assert.match(text(),/Il ne reste que 1 compte remis à plus tard/)
    const input=document.querySelector('input');await act(async()=>{input[Object.keys(input).find(k=>k.startsWith('__reactProps'))].onChange({target:{value:'https://www.vinted.fr/member/9'}})})
    await act(async()=>{document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))});await wait()
    assert.deepEqual(calls.at(-1),{action:'rival-train-add',links:'https://www.vinted.fr/member/9'});assert.match(text(),/1 bon compte montré au robot/)
    // Ce qu'il dit à chaque étape.
    const line=more=>trainLine({goal:10,good:5,bad:5,agree:100,ready:false,...more})
    assert.match(line({ready:true}),/^Robot entraîné \(10 réponses\)/);assert.match(line({good:2,bad:9}),/au moins 3 bons/);assert.match(line({agree:60}),/60 % tout seul/)
    assert.match(line({good:1,bad:2}),/^3 réponses sur 10\. En attendant, le robot ne suit seul que les comptes drop qui vendent beaucoup\.$/)
    assert.equal(accountFacts({fresh:false,busy:true,sales:20,pace:100,online:40}),'suivi d’office : il vend beaucoup · environ 100 ventes en 30 jours, d’après ses évaluations · 40 annonces en ligne')
    assert.equal(accountFacts({fresh:true,sales:12,online:null}),'trouvé par le robot · 12 ventes en 30 jours');assert.match(accountFacts({fresh:false,sales:null,online:3}),/^déjà suivi · aucune vente vue · 3 annonces/)
  }finally{await act(async()=>root.unmount())}
})
