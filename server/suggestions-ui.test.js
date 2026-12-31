import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('onglet Suggestions : cocher puis « Ajouter au Catalogue » envoie les robes choisies ; refuser les retire ; la pause SHEIN se voit et se reprend',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const robe=(id,more={})=>({id:String(id),title:'Robe longue '+id,url:'https://fr.shein.com/Robe-p-'+id+'.html',image:'https://img.ltwebstatic.com/r'+id+'.jpg',price:18.5,rating:4.7,reviews:1001,
   category:'Robes longues pour femmes',sizes:['S','M','L'],from:{kind:'popular',label:'robe longue'},found_at:'2026-12-27T08:00:00.000Z',...more})
 const data={items:[robe(1),robe(2,{reviews:320,from:{kind:'similar',label:'Robe satin dos nu'}}),robe(3,{image:'',from:null})],waiting:2,
   config:{on:true,words:['robe de soirée','robe longue']},criteria:{minRating:4.5,minReviews:100,minSizes:3,sizes:['S','M','L','XL'],ceiling:25},
   robot:{pages:7,found:5,daily:40,last_at:'2026-12-27T09:30:00.000Z',paused_until:null,reason:null,full:false,last_list:{at:'2026-12-27T09:31:00.000Z',read:20,added:2,why:{max_price:9,rating:5,known:1,reviews:3}}}}
 const calls=[];let fail=false
 globalThis.suggestionRequest=async(method,body,query)=>{
   if(method==='GET'){assert.equal(query,'?view=suggestions');return structuredClone(data)}
   calls.push(structuredClone(body))
   if(fail)throw new Error('Le catalogue est indisponible. Réessayez.')
   if(body.action==='suggestion-decide'){data.items=data.items.filter(i=>!body.ids.includes(i.id));return {decision:body.decision,count:body.ids.length}}
   if(body.resume)Object.assign(data.robot,{paused_until:null,reason:null})
   Object.assign(data.config,body.on===undefined?{}:{on:body.on},body.words===undefined?{}:{words:body.words.split(',').map(w=>w.trim())})
   return structuredClone(data.config)
 }
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 const wait=async()=>{for(let i=0;i<10;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5))})}
 const text=()=>document.body.textContent
 const cards=()=>[...document.querySelectorAll('article')]
 const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label))
 const click=async el=>{await act(async()=>{if(el.type==='checkbox')el.checked=!el.checked;el.dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()}
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/Suggestions.jsx',import.meta.url))],
     bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'api-fixture',setup(b){
       b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.suggestionRequest'}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   await act(async()=>root.render(createElement(mod.exports.default)))
   await wait()
   assert.equal(cards().length,3)
   assert.match(cards()[0].textContent,/Robe longue 1.*18,50 €.*★ 4,7 · 1 000\+ avis.*Tailles disponibles : S · M · L.*Populaire sur SHEIN : robe longue/)
   assert.match(cards()[1].textContent,/320 avis.*Ressemble à ta robe : Robe satin dos nu/)
   assert.match(cards()[2].textContent,/Sans photo.*Trouvée sur SHEIN/)
   assert.equal(cards()[0].querySelector('a').getAttribute('href'),'https://fr.shein.com/Robe-p-1.html')
   assert.equal(cards()[0].querySelector('a').getAttribute('rel'),'noreferrer')
   assert.match(text(),/Aujourd’hui : 7 pages ouvertes sur 40 au plus, 5 robes retenues\..*2 robes attendent la vérification de leurs tailles\./)
   assert.match(text(),/Dernière page de résultats : 20 robes lues, 2 gardées \(9 trop chères, 5 note trop basse, 3 pas assez d’avis, 1 déjà connue\)\./)
   assert.match(text(),/Critères : robe à 25,00 € au plus · note de 4,5 ou plus avec au moins 100 avis · au moins 3 tailles disponibles parmi S, M, L, XL/)
   // Refonte épurée : chaque robe a son bouton « Garder » et sa croix ; plus de cases à cocher.
   const keep=n=>[...cards()[n].querySelectorAll('button')].find(e=>e.textContent==='Garder'),cross=n=>cards()[n].querySelector('button[aria-label^="Refuser "]')
   assert.equal(document.querySelectorAll('.shop-card input').length,0)
   assert.match(text(),/3 robes à trier/)
   // Échec : la robe reste à l'écran, avec le message.
   fail=true
   await click(keep(0))
   assert.match([...document.querySelectorAll('[role=alert]')].map(e=>e.textContent).join(' | '),/indisponible/)
   assert.equal(cards().length,3)
   fail=false
   await click(keep(0))
   assert.deepEqual(calls.at(-1),{action:'suggestion-decide',ids:['1'],decision:'accept'})
   assert.deepEqual(cards().map(c=>c.querySelector('.shop-card-title').textContent),['Robe longue 2','Robe longue 3'])
   assert.match(text(),/1 robe ajoutée au Catalogue\. Le robot SHEIN lit sa fiche/)
   // La croix refuse une robe.
   assert.equal(cross(0).getAttribute('aria-label'),'Refuser Robe longue 2')
   await click(cross(0))
   assert.deepEqual(calls.at(-1),{action:'suggestion-decide',ids:['2'],decision:'reject'})
   assert.equal(cards().length,1)
   assert.match(text(),/1 robe refusée : elle ne sera plus proposée\./)
   // « Refuser tout le reste » demande d'abord une confirmation dans la page.
   const before=calls.length
   await click(button('Refuser tout le reste (1)'))
   assert.equal(calls.length,before,'rien ne part avant le oui')
   await click(button('Oui, refuser cette robe'))
   assert.deepEqual(calls.at(-1),{action:'suggestion-decide',ids:['3'],decision:'reject'})
   assert.equal(cards().length,0)
   assert.match(text(),/Aucune suggestion à trier pour l’instant/)
   // Vérification SHEIN : quoi faire est écrit, sans pause ni bouton. Une pause (page refusée) garde son bouton.
   Object.assign(data.robot,{waiting:'2026-12-28T10:00:00.000Z'})
   await click(button('Actualiser'))
   assert.match(text(),/SHEIN demande une vérification depuis le .+ : fais-la dans la fenêtre SHEIN du robot, sur le PC portable\. La recherche reprend aussitôt\./)
   assert.ok(!text().includes('en pause')&&!button('Reprendre la recherche maintenant'))
   Object.assign(data.robot,{waiting:null,paused_until:'2026-12-28T10:00:00.000Z',reason:'refused'})
   await click(button('Actualiser'))
   assert.match(text(),/SHEIN a refusé une page au robot : la recherche est en pause jusqu’à/)
   await click(button('Reprendre la recherche maintenant'))
   assert.deepEqual(calls.at(-1),{action:'suggestion-config',resume:true})
   assert.ok(!text().includes('en pause'))
   // Éteindre la recherche.
   const power=[...document.querySelectorAll('input[type=checkbox]')].find(e=>e.closest('label')?.textContent.includes('Recherche allumée'))
   assert.equal(power.checked,true)
   await click(power)
   assert.deepEqual(calls.at(-1),{action:'suggestion-config',on:false})
   assert.match(text(),/Recherche éteinte : le robot ne cherche plus de robes\./)
 }finally{
   await act(async()=>root.unmount())
   delete globalThis.window;delete globalThis.document;delete globalThis.suggestionRequest;delete globalThis.IS_REACT_ACT_ENVIRONMENT
 }
})
