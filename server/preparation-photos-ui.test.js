import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('déposer, choisir ou coller ajoutent au panier ; seul le bouton envoie la série',async()=>{
  const file=fileURLToPath(import.meta.url),require=createRequire(file),rootDir=fileURLToPath(new URL('..',import.meta.url))
  const {window}=parseHTML('<html><body><form id="root"></form></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const bundle=await build({entryPoints:[rootDir+'/src/components/PreparationPhotos.jsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external'})
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(rootDir);mod._compile(bundle.outputFiles[0].text,file)
  const React=require('react'),{act}=React,root=require('react-dom/client').createRoot(document.getElementById('root'))
  const items={current:[]},sent=[]
  let fail=null
  const change=next=>{items.current=next;render()}
  const render=()=>root.render(React.createElement(mod.exports.default,{items,change,disabled:false,onImporting(){},title:'Robe',destination:'Beta · Taille L',
    onBatchDrop:(entries,urls)=>{if(fail)throw Error(fail);sent.push([entries.map(e=>e.file.name),urls])}}))
  const photo=name=>new File([new Uint8Array(150)],name,{type:'image/jpeg'})
  const dispatch=async(type,fields)=>{const event=new window.Event(type,{bubbles:true,cancelable:true});Object.assign(event,fields);await act(async()=>window.dispatchEvent(event))}
  const names=()=>Array.from(document.querySelectorAll('.sh-film img'),img=>img.getAttribute('alt'))
  const send=()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Envoyer et passer au suivant')
  try{
    await act(async()=>render())
    assert.equal(send().disabled,true)
    assert.match(document.querySelector('.sh-drop').textContent,/Ajouter des photos/)
    await dispatch('drop',{dataTransfer:{types:['Files'],files:[photo('face.jpg'),photo('dos.jpg')]}})
    assert.deepEqual(names(),['face.jpg','dos.jpg'])
    assert.deepEqual(sent,[],'le dépôt n’envoie plus la série')
    await dispatch('paste',{clipboardData:{files:[photo('detail.jpg')]}})
    assert.deepEqual(names(),['face.jpg','dos.jpg','detail.jpg'])
    await act(async()=>document.querySelector('[aria-label="Mettre la photo 3 en couverture"]').click())
    assert.deepEqual(names(),['detail.jpg','face.jpg','dos.jpg'])
    assert.equal(document.querySelector('[aria-label="Mettre la photo 1 en couverture"]'),null)
    fail='Renseigne un prix de vente valide avant de déposer les photos.'
    await act(async()=>send().click())
    assert.match(document.querySelector('[role="alert"]').textContent,/prix de vente valide/)
    fail=null
    await act(async()=>send().click())
    assert.deepEqual(sent,[[['detail.jpg','face.jpg','dos.jpg'],[]]])
    assert.equal(send().type,'button')
  }finally{
    await act(async()=>root.unmount())
    delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
})
