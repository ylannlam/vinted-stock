import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('menu « Masquées par Vinted » : cocher des annonces puis « Démasquer la sélection » les envoie une par une ; refus, arrêt et trois refus de suite sont dits',async()=>{
  const file=fileURLToPath(import.meta.url),require=createRequire(file)
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
  const source=fileURLToPath(new URL('../src/components/HiddenListings.jsx',import.meta.url))
  const day=n=>new Date(Date.parse('2026-12-01T10:00:00Z')+n*86400000).toISOString()
  // Huit annonces masquées, de la mieux regardée (21) à la moins regardée (28). La 27 est déjà « faite » : rien à cocher.
  const ids=['21','22','23','24','25','26','27','28']
  const board={groups:[{sku:'SK1',listings:ids.map((id,k)=>({id,title:'Robe '+id,account:'compte'+(k%3),accountId:'a',status:'inactive',price:20,views:700-k*100,favourites:70-k*10,published:day(20)})),sales:[]}],drafts:[]}
  const cases=ids.map((item,k)=>({id:500+k,status:item==='27'?'done':'to_validate',account:'compte'+(k%3),item,title:'Robe '+item,reason:'',note:'',created:day(26),updated:day(26)}))
  globalThis.hiddenQuery=async()=>({cases,limits:{day:5,account:1},watching:true,checkedAt:day(26)})
  const calls=[];let flying=0,most=0,answer=async()=>({message:'Demande prise.'})
  globalThis.hiddenAct=async(action,fields)=>{calls.push([action,fields.id]);flying++;most=Math.max(most,flying);try{return await answer(fields.id)}finally{flying--}}
  const wait=async(n=6)=>{for(let i=0;i<n;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5))})}
  const text=()=>document.body.textContent
  const titles=()=>[...document.querySelectorAll('.shop-card-title')].map(b=>b.textContent.replace('Robe ','')).join(' ')
  const box=id=>[...document.querySelectorAll('.shop-card')].find(c=>c.querySelector('.shop-card-title').textContent==='Robe '+id).querySelector('input[type=checkbox]')
  const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label))
  const click=async el=>{await act(async()=>{if(el.type==='checkbox')el.checked=!el.checked;el.dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()}
  const tab=name=>[...document.querySelectorAll('.shop-statuses button')].find(b=>b.textContent.startsWith(name)).textContent
  try{
    const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
      external:['./ResourceDialog'],plugins:[{name:'scalency-fixture',setup(b){
        b.onResolve({filter:/lib\/scalency$/},()=>({path:'scalency',namespace:'fixture'}))
        b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=(...a)=>globalThis.hiddenQuery(...a);export const act=(...a)=>globalThis.hiddenAct(...a)'}))
      }}]})
    const mod=new Module(source);mod.require=name=>name==='./ResourceDialog'?()=>null:require(name);mod._compile(compiled.outputFiles[0].text,source)
    await act(async()=>{root.render(createElement(mod.exports.default,{board}))});await wait()
    assert.equal(titles(),'21 22 23 24 25 26 28');assert.equal(tab('À décider'),'À décider7')
    assert.equal(button('Démasquer la sélection').textContent,'Démasquer la sélection');assert.equal(button('Démasquer la sélection').disabled,true,'rien de coché : bouton éteint')

    // 1. Deux annonces cochées (la moins bonne d'abord) : envoyées dans l'ordre affiché, une seule à la fois.
    await click(box('23'));await click(box('21'))
    assert.match(text(),/2 annonces cochées/);assert.equal(button('Démasquer la sélection').textContent,'Démasquer la sélection (2)')
    await click(button('Démasquer la sélection'))
    assert.deepEqual(calls,[['listing-unmask',500],['listing-unmask',502]]);assert.equal(most,1,'jamais deux demandes en même temps')
    assert.equal(titles(),'22 24 25 26 28');assert.equal(tab('À décider'),'À décider5');assert.equal(tab('En file'),'En file2')
    assert.match(text(),/2 demandes envoyées à Scalency\./);assert.doesNotMatch(text(),/annonces? cochées?/,'plus rien de coché')

    // 2. « Cocher la page » puis trois refus qui ne se suivent pas : l'envoi va jusqu'au bout, les refusées restent cochées.
    calls.length=0;answer=async id=>{if([501,504,505].includes(id))throw new Error('Ce compte est en pause.');return {message:''}}
    await click(document.querySelector('.shop-selectbar input'))
    assert.equal(button('Démasquer la sélection').textContent,'Démasquer la sélection (5)')
    await click(button('Démasquer la sélection'))
    assert.deepEqual(calls.map(c=>c[1]),[501,503,504,505,507],'une réussite entre deux refus remet le compte des refus à zéro')
    assert.equal(titles(),'22 25 26');assert.equal(button('Démasquer la sélection').textContent,'Démasquer la sélection (3)')
    assert.match(text(),/2 demandes envoyées à Scalency\./)
    assert.match(text(),/Scalency a refusé 3 annonces : « Robe 22 » \(compte1\) : Ce compte est en pause ; « Robe 25 » \(compte1\) : Ce compte est en pause ; « Robe 26 » \(compte2\) : Ce compte est en pause\. Elles restent cochées\./)

    // 3. Nouvel essai sur les trois restées cochées : une seule refusée, dite au singulier.
    calls.length=0;answer=async id=>{if(id===504)throw new Error('Ce compte est en pause.');return {message:''}}
    await click(button('Démasquer la sélection'))
    assert.deepEqual(calls.map(c=>c[1]),[501,504,505])
    assert.equal(titles(),'25');assert.equal(box('25').checked,true)
    assert.match(text(),/Scalency a refusé 1 annonce : « Robe 25 » \(compte1\) : Ce compte est en pause\. Elle reste cochée\./)

    // 4. Scalency relu avant d'avoir noté les demandes : les annonces reviennent, mais seule la refusée est encore cochée.
    await click(button('Relire chez Scalency'))
    assert.equal(titles(),'21 22 23 24 25 26 28');assert.equal(button('Démasquer la sélection').textContent,'Démasquer la sélection (1)')

    // 5. Une annonce déjà traitée n'a pas de case à cocher.
    await click([...document.querySelectorAll('.shop-statuses button')].find(b=>b.textContent.startsWith('Faites')))
    assert.equal(titles(),'27');assert.equal(document.querySelector('.shop-card input[type=checkbox]'),null)
  }finally{await act(async()=>{root.unmount()});delete globalThis.window;delete globalThis.document;delete globalThis.hiddenQuery;delete globalThis.hiddenAct}
})
test('menu « Masquées par Vinted » : trois refus de suite arrêtent l’envoi ; « Arrêter » aussi ; une seule cochée donne le singulier',async()=>{
  const file=fileURLToPath(import.meta.url),require=createRequire(file)
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
  const source=fileURLToPath(new URL('../src/components/HiddenListings.jsx',import.meta.url))
  const day=n=>new Date(Date.parse('2026-12-01T10:00:00Z')+n*86400000).toISOString()
  const ids=['31','32','33','34','35']
  const board={groups:[{sku:'SK1',listings:ids.map((id,k)=>({id,title:'Robe '+id,account:'lola',accountId:'a',status:'inactive',price:20,views:700-k*100,favourites:70-k*10,published:day(20)})),sales:[]}],drafts:[]}
  const cases=ids.map((item,k)=>({id:600+k,status:'to_validate',account:'lola',item,title:'Robe '+item,reason:'',note:'',created:day(26),updated:day(26)}))
  globalThis.hiddenQuery=async()=>({cases,limits:{day:5,account:1},watching:true,checkedAt:day(26)})
  const calls=[];let answer=async()=>{throw new Error('Limite du jour atteinte.')}
  globalThis.hiddenAct=async(_action,fields)=>{calls.push(fields.id);return answer(fields.id)}
  const wait=async(n=6)=>{for(let i=0;i<n;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5))})}
  const text=()=>document.body.textContent
  const titles=()=>[...document.querySelectorAll('.shop-card-title')].map(b=>b.textContent.replace('Robe ','')).join(' ')
  const box=id=>[...document.querySelectorAll('.shop-card')].find(c=>c.querySelector('.shop-card-title').textContent==='Robe '+id).querySelector('input[type=checkbox]')
  const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label))
  const click=async el=>{await act(async()=>{if(el.type==='checkbox')el.checked=!el.checked;el.dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()}
  try{
    const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
      external:['./ResourceDialog'],plugins:[{name:'scalency-fixture',setup(b){
        b.onResolve({filter:/lib\/scalency$/},()=>({path:'scalency',namespace:'fixture'}))
        b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=(...a)=>globalThis.hiddenQuery(...a);export const act=(...a)=>globalThis.hiddenAct(...a)'}))
      }}]})
    const mod=new Module(source);mod.require=name=>name==='./ResourceDialog'?()=>null:require(name);mod._compile(compiled.outputFiles[0].text,source)
    await act(async()=>{root.render(createElement(mod.exports.default,{board}))});await wait()
    // 1. Tout coché, Scalency refuse tout : trois essais, pas cinq.
    await click(document.querySelector('.shop-selectbar input'));await click(button('Démasquer la sélection'))
    assert.deepEqual(calls,[600,601,602])
    assert.equal(titles(),'31 32 33 34 35')
    assert.match(text(),/Scalency a refusé 3 annonces : « Robe 31 » \(lola\) : Limite du jour atteinte ; « Robe 32 » \(lola\) : Limite du jour atteinte ; « Robe 33 » \(lola\) : Limite du jour atteinte\. 2 annonces/)
    assert.match(text(),/2 annonces cochées n’ont pas été envoyées \(trois refus de suite\)\. Elles restent cochées\./)
    assert.equal(button('Démasquer la sélection').textContent,'Démasquer la sélection (5)')

    // 2. « Arrêter » pendant l'envoi : la demande en cours finit, les suivantes ne partent pas.
    calls.length=0;let release;answer=()=>new Promise(done=>{release=()=>done({message:''})})
    await click(button('Démasquer la sélection'))
    assert.deepEqual(calls,[600]);assert.match(text(),/Envoi à Scalency : 1 sur 5…/)
    assert.equal(box('32').disabled,true,'pendant l’envoi, les cases sont figées')
    assert.equal([...document.querySelectorAll('.shop-unmask')].every(b=>b.disabled),true,'et les boutons « Démasquer » aussi')
    await click(button('Arrêter'));release();await wait()
    assert.deepEqual(calls,[600]);assert.equal(titles(),'32 33 34 35')
    assert.match(text(),/1 demande envoyée à Scalency\./)
    assert.match(text(),/4 annonces cochées n’ont pas été envoyées \(tu as arrêté l’envoi\)\. Elles restent cochées\./)

    // 3. Changer de filtre efface les coches ; une seule cochée : singulier.
    const tab=name=>[...document.querySelectorAll('.shop-statuses button')].find(b=>b.textContent.startsWith(name))
    await click(tab('En file'));assert.equal(titles(),'31');assert.equal(document.querySelector('.shop-selectbar'),null,'rien à démasquer dans « En file » : pas de barre de sélection')
    await click(tab('À décider'))
    assert.equal(button('Démasquer la sélection').textContent,'Démasquer la sélection','les coches sont effacées')
    await click(box('35'))
    assert.match(text(),/1 annonce cochée/);assert.equal(button('Démasquer la sélection').textContent,'Démasquer la sélection (1)')
  }finally{await act(async()=>{root.unmount()});delete globalThis.window;delete globalThis.document;delete globalThis.hiddenQuery;delete globalThis.hiddenAct}
})
