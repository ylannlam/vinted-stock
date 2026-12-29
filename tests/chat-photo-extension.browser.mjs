import assert from 'node:assert/strict'
import {createHash,createPublicKey} from 'node:crypto'
import {createServer} from 'node:https'
import {createRequire} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {createCanvas} from '@napi-rs/canvas'
import {accountGenerationPrompt} from '../src/lib/photoRobot.js'

const root=fileURLToPath(new URL('../',import.meta.url))
const extension=process.env.PHOTO_TEST_EXTENSION_DIR||fileURLToPath(new URL('../extensions/chat-photo/',import.meta.url))
const require=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))
const {chromium}=require('playwright-core')
const {generateSelfSignedCertificate}=require('playwright-core/lib/coreBundle').utils
const stock='https://vinted-stock.vercel.app'
const chat='https://chatgpt.com'
const hex=data=>createHash('sha256').update(data).digest('hex')
const privatePrompt='fixture-prompt-prive-78b4'
const signedQuery='fixture-signature-58d7'
const formSecret='fixture-mot-de-passe-d41c'
const authToken='fixture-jeton-api-aa62'
const taskId=n=>'c5971cde-a614-49cb-865d-'+String(n).padStart(12,'0')

async function localDiagnostics(page,n){
  return page.evaluate(taskId=>new Promise((resolve,reject)=>{
    const channel='stock-vinted-photo-v1',callId=crypto.randomUUID()
    const timer=setTimeout(()=>{window.removeEventListener('message',onReply);reject(Error('Journal local indisponible'))},5000)
    function onReply({source,origin,data}){
      if(source!==window||origin!==location.origin||data?.channel!==channel||data.from!=='extension'||data.type!=='reply'||data.callId!==callId)return
      window.removeEventListener('message',onReply);clearTimeout(timer)
      if(data.ok)resolve(data.value.attempts);else reject(Error(data.error))
    }
    window.addEventListener('message',onReply)
    window.postMessage({channel,from:'site',type:'request',callId,request:{action:'diagnostics',taskId}},location.origin)
  }),taskId(n))
}

function assertTimeline(record){
  const {events}=record
  assert.ok(events.length)
  assert.deepEqual(events.map(e=>e.seq),[...new Set(events.map(e=>e.seq))].sort((a,b)=>a-b))
  assert.ok(events.every((e,i)=>Number.isFinite(e.at)&&(!i||e.at>=events[i-1].at)))
  assert.ok(events.some(e=>e.step==='run'))
}

async function assertPrivate(page,site,n,value){
  const transferToken=await page.evaluate(id=>sessionStorage.getItem('test-transfer:'+id),taskId(n))
  assert.ok(transferToken)
  const text=typeof value==='string'?value:JSON.stringify(value)
  for(const secret of [privatePrompt,signedQuery,formSecret,authToken,transferToken,'Vue de face pour','https://img.ltwebstatic.com',site.image('/compte.png').toString('base64')]){
    assert.ok(!text.includes(secret),'Le rapport ne doit contenir que les données techniques autorisées.')
  }
}

// Page du site réduite au bouton « Poster » des Concurrents : le vrai suivi des photos, le vrai pont avec l'extension et le
// vrai dépôt ; seul l'accès au serveur est remplacé.
async function rivalBundle(){
  const {outputFiles}=await build({
    stdin:{resolveDir:root,loader:'js',contents:`
      import {connectPhotoBridge} from './src/lib/chatPhotoExtension.js'
      import {startRivalPhotos,watchRivalPhotos,resumeRivalPhotos,recoverRivalPhotos,cancelRivalPhotos} from './src/lib/rivalPhotos.js'
      // Comme à l'ouverture du vrai site (main.jsx).
      connectPhotoBridge();resumeRivalPhotos()
      window.rival={last:null,start:a=>startRivalPhotos(a),recover:id=>recoverRivalPhotos(id),cancel:id=>cancelRivalPhotos(id)}
      watchRivalPhotos(s=>{window.rival.last=s})
    `},
    bundle:true,write:false,define:{'import.meta.env':'{}'},
    plugins:[{name:'fixture-api',setup(b){
      b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'test-api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
        export async function authenticatedFetch(url,opts={}){
          const target=new URL(url,location.origin)
          if(target.origin!==location.origin||!['/api/catalog','/api/sales'].includes(target.pathname))throw Error('API inattendue')
          return fetch(target,{...opts,headers:{'Content-Type':'application/json',Authorization:'Bearer ${authToken}',...opts.headers}})
        }
        export async function uploadListingPhoto(blob,ticket){
          if(ticket)throw Error('Une annonce « Poster » ne passe pas par le dépôt des robes.')
          const path='moi/'+crypto.randomUUID()+'.png'
          const res=await fetch('/test-upload/'+path,{method:'POST',body:blob})
          if(!res.ok)throw Error('Échec enregistrement')
          return {path,type:blob.type,size:blob.size}
        }
        export async function catalogRequest(){throw Error('Une annonce « Poster » ne passe pas par les robes.')}
      `}))
    }}],
  })
  return outputFiles[0].contents
}
async function siteBundle(modern=false,nine=false,total,deposit=false,withStorage=false){
  const views=nine?['face','dos','profil','tissu','fermeture','bretelle','jupe','ourlet']:modern?['face','dos','profil','tissu','fermeture']:['face','profil','dos','tissu','fermeture']
  // modern et nine : la robustesse de l’extension aux gros envois reste testée, avec toute la galerie.
  // Sinon, cas réel : la galerie compte cinq photos, le dos est en troisième, et seules la face et le dos partent.
  const everything=modern||nine
  const {outputFiles}=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import PhotoRobot from './src/components/PhotoRobot.jsx'
      const rows=Array.from({length:${total??(modern?4:7)}},(_,i)=>({id:'c5971cde-a614-49cb-865d-'+String(i+1).padStart(12,'0'),sku:${deposit?"'SHARED-SKU'":"'DRESS-'+(i+1)"},...(${deposit}?{account:'shop-'+i}:{}),
        product:{title:'Robe '+(i+1),photo_url:'https://img.ltwebstatic.com/'+(i+1)+'-face.png'},size_label:'L'}))
      const reads=new Map()
      const getTask=async id=>{
        const n=String(Number(id.slice(-12))),count=(reads.get(id)||0)+1
        reads.set(id,count)
        // Neuf photos : la vérification juste avant l’envoi prend une seconde, comme sur le vrai site.
        if(${nine}&&count>=3)await new Promise(resolve=>setTimeout(resolve,1000))
        const blocked=(!${Boolean(total)}&&n==='6')||(n==='7'&&window.priceChanged)||(${modern}&&!window.testSharedBatch&&n==='3'&&count>=3)||
          (window.rejectPhotoPreflightFor===n&&count===2)
        return {size:'L',sku:${deposit?"'SHARED-SKU'":"'DRESS-'+n"},rule_reason:blocked?'ceiling':null,rule_warning:blocked?(n==='6'?'Prix trop élevé':'Prix révisé à 27 €'):null,
          recorded_purchase_price:blocked?null:21,product:{...(${deposit}?{id:'p-'+n}:{}),photo_url:'https://img.ltwebstatic.com/'+n+'-face.png',
          photos:${JSON.stringify(views)}.map(view=>'https://img.ltwebstatic.com/'+n+'-'+view+'.png')}}
      }
      const getResources=async id=>({background:'/compte.png?signature=${signedQuery}',front:(window.testPhotoCount||${deposit}?'Génère trois photos. ':'')+'Vue de face pour '+(window.testSharedBatch?'compte':String(Number(id.slice(-12))))+' ${privatePrompt}',back:'Vue de dos pour '+(window.testSharedBatch?'compte':String(Number(id.slice(-12))))})
      window.addEventListener('message',e=>{
        if(e.source!==window || e.origin!==location.origin || e.data?.from!=='site' || e.data?.request?.action!=='run')return
        sessionStorage.setItem('test-transfer:'+e.data.request.id,e.data.request.token)
      })
      createRoot(document.querySelector('main')).render(<PhotoRobot rows={rows} getTask={getTask} getResources={getResources}
        getViews={${everything}?undefined:async id=>{const n=Number(id.slice(-12)),photo=view=>'https://img.ltwebstatic.com/'+n+'-'+view+'.png';return {front:photo('face'),back:photo('dos'),by:'gemini'}}}/>)
    `},
    bundle:true,write:false,jsx:'automatic',define:{'import.meta.env':'{}'},
    plugins:[{name:'fixture-api',setup(b){
      if(everything){
        b.onResolve({filter:/\/dressViews$/},()=>({path:'whole-gallery',namespace:'gallery'}))
        b.onLoad({filter:/.*/,namespace:'gallery'},()=>({contents:'export const usualViews=all=>({front:all[0],all});export const viewFiles=v=>v.all'}))
      }
      if(withStorage){
        b.onResolve({filter:/^\.\/supabase$/},()=>({path:'storage-client',namespace:'storage-fixture'}))
        b.onLoad({filter:/.*/,namespace:'storage-fixture'},()=>({resolveDir:root,contents:`
          import {createClient} from '@supabase/supabase-js'
          export const supabase=createClient(location.origin,'fixture-key',{auth:{persistSession:false,autoRefreshToken:false}})
          supabase.auth.getSession=async()=>({data:{session:{access_token:'${authToken}'}}})
        `}))
        return
      }
      b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'test-api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
        export async function authenticatedFetch(url,opts={}){
          const target=new URL(url,location.origin)
          if(target.origin!==location.origin||target.pathname!=='/api/catalog')throw Error('API inattendue')
          return fetch(target,{...opts,headers:{'Content-Type':'application/json',Authorization:'Bearer ${authToken}',...opts.headers}})
        }
        export async function uploadListingPhoto(blob,ticket){
          const ref=await ticket({type:blob.type,size:blob.size})
          const res=await fetch('/test-upload/'+ref.path,{method:'POST',body:blob})
          if(!res.ok)throw Error('Échec enregistrement')
          return {path:ref.path,type:blob.type,size:blob.size}
        }
        export async function catalogRequest(method='GET',body,query=''){
          const r=await authenticatedFetch('/api/catalog'+query,{method,body:body?JSON.stringify(body):undefined})
          if(!r.ok)throw Error('Journal indisponible')
          return r.json()
        }
      `}))
    }}],
  })
  return outputFiles[0].contents
}

function composerPage(compact){
  const fileInput='<input hidden type="file" multiple accept="image/*">'
  return `<!doctype html><meta charset="utf-8"><main><form>
  <button type="button" id="level" aria-haspopup="menu" ${compact?'hidden':''}>High</button>
  <section id="levels" role="menu" hidden><button type="button" role="menuitemradio">Medium</button><button type="button" role="menuitemradio">Extra High</button></section>
  <div id="prompt-textarea" contenteditable="true" class="ProseMirror" role="textbox"></div>
  ${compact?'':fileInput}<section id="gallery"></section>
  <button type="button" data-testid="send-button">Envoyer</button>
  </form></main>${compact?fileInput:''}<script>
  window.actions={attachments:[],sends:0};
  const form=document.querySelector('form'),level=document.querySelector('#level'),editor=document.querySelector('#prompt-textarea');
  editor.style.minHeight='28px';
  level.onclick=()=>document.querySelector('#levels').hidden=false;
  for(const item of document.querySelectorAll('[role=menuitemradio]'))item.onclick=()=>{level.textContent=item.textContent;document.querySelector('#levels').hidden=true};
  document.querySelector('input').onchange=async e=>{
    if(window.fixtureMayUpload&&!await window.fixtureMayUpload(editor.innerText))return
    for(const f of e.target.files){
      const bytes=await crypto.subtle.digest('SHA-256',await f.arrayBuffer());
      const hash=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
      window.actions.attachments.push({name:f.name,hash});
      const chip=document.createElement('span');
      if(!${!!compact}){chip.dataset.testid='file-thumbnail';chip.title=f.name;}
      chip.textContent=f.name;
      document.querySelector('#gallery').append(chip);
    }
  };
  document.querySelector('[data-testid=send-button]').onclick=()=>{
    window.actions.sends++;
    window.actions.receipt={prompt:editor.innerText,level:level.textContent,attachments:[...window.actions.attachments]};
    const bubble=document.createElement('article');bubble.dataset.messageAuthorRole='user';bubble.textContent=editor.innerText;
    document.querySelector('main').prepend(bubble);
    const stop=document.createElement('button');stop.dataset.testid='stop-button';stop.textContent='Arrêter';form.append(stop);
    editor.innerText='';
  };
  form.addEventListener('submit',e=>{e.preventDefault();window.actions.sends++});
  editor.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey)window.actions.sends++});
  </script>`
}
const checkpointPage=`<!doctype html><meta charset="utf-8"><title>Un instant…</title>
  <main><label><input id="human" type="checkbox">Vérifiez que vous êtes humain.</label></main>
  <script>window.touches=0;document.addEventListener('click',()=>window.touches++,true);</script>`

function modernComposer(savedText,silent,fixedLevel,foreignPreview){
  return `<!doctype html><meta charset="utf-8"><style>
    .ProseMirror{min-height:44px}.tile{display:inline-block}.tile img{width:60px;height:80px}
    .tile button{display:none}.tile:hover button{display:inline}
    textarea{position:absolute;opacity:0;width:1px;height:1px;left:-5000px}
  </style><main><form data-type="unified-composer">
  <div id="gallery">${foreignPreview?'<div class="tile"><img src="/opaque-preview.png" width="60" height="80"></div>':''}</div>
  <textarea id="prompt-textarea" aria-hidden="true" tabindex="-1"></textarea>
  <input hidden type="password" value="${formSecret}">
  <div id="editor-view"></div><input hidden type="file" multiple accept="image/*">
  <img src="/account/avatar.png" alt="Profil" width="22" height="22">
  <button type="button" data-testid="send-button">Envoyer</button></form>
  <button type="button" id="level" aria-haspopup="dialog" aria-expanded="false" aria-label="Temps de réflexion : Medium"><span>Medium</span></button></main>
  <section id="effort" role="dialog" aria-label="Temps de réflexion" hidden>
  <span id="level-title">Medium</span><div tabindex="0" role="slider" aria-label="Temps de réflexion"
    aria-valuemin="0" aria-valuemax="3" aria-valuenow="1" aria-valuetext="Medium" style="width:160px;height:24px"></div>
  </section><script>
    const form=document.querySelector('form'),levels=['Low','Medium','High','Extra High'];
    const level=document.querySelector('#level'),menu=document.querySelector('#effort'),slider=menu.querySelector('[role=slider]');
    const scratch=document.querySelector('textarea'),slot=document.querySelector('#editor-view');
    let state=${JSON.stringify(savedText)},levelIndex=1;
    window.actions={attachments:[],sends:0,scratchWrites:0,draftUpdates:0};
    scratch.addEventListener('input',()=>window.actions.scratchWrites++);
    function renderEditor(){
      const ed=document.createElement('div');ed.className='ProseMirror';ed.contentEditable='true';ed.dataset.placeholder='Demander à ChatGPT';
      ed.innerText=state;
      ed.addEventListener('paste',e=>{
        e.preventDefault();
        const pasted=e.clipboardData.getData('text/plain');
        // A real editor may append to its model despite a programmatic DOM selection.
        state=window.testModelPaste?state+pasted:pasted;
        if(window.testRestoreOnce){window.testRestoreOnce=false;state=${JSON.stringify(savedText)};}
        ed.innerText=state;window.actions.draftUpdates++;
      });
      ed.addEventListener('input',()=>{state=ed.innerText;window.actions.draftUpdates++});
      ed.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey)window.actions.sends++});
      slot.replaceChildren(ed);
    }
    renderEditor();
    level.onclick=()=>{menu.hidden=!menu.hidden;level.setAttribute('aria-expanded',String(!menu.hidden))};
    slider.onkeydown=e=>{
      if(${fixedLevel})return;
      if(e.key==='ArrowRight')levelIndex=Math.min(3,levelIndex+1);
      else if(e.key==='ArrowLeft')levelIndex=Math.max(0,levelIndex-1);
      else return;
      slider.setAttribute('aria-valuenow',levelIndex);slider.setAttribute('aria-valuetext',levels[levelIndex]);
      level.setAttribute('aria-label','Temps de réflexion : '+levels[levelIndex]);
      level.querySelector('span').textContent=menu.querySelector('span').textContent=levels[levelIndex];
    };
    document.addEventListener('keydown',e=>{if(e.key==='Escape'){menu.hidden=true;level.setAttribute('aria-expanded','false')}});
    form.querySelector('input[type=file]').onchange=async e=>{
      for(const file of [...e.target.files]){
        const prompt=slot.firstChild.innerText;
        const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
        const hash=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
        window.actions.attachments.push({name:file.name,prompt,hash});
        const chip=document.createElement('div');chip.className='tile';
        const img=document.createElement('img');img.src=location.origin+'/backend-api/files/'+window.actions.attachments.length+'/thumbnail';
        const remove=document.createElement('button');remove.type='button';remove.setAttribute('aria-label','Retirer ce fichier');remove.textContent='×';
        chip.append(img,remove);form.querySelector('#gallery').append(chip);
        if(window.actions.attachments.length===1){state='';renderEditor();}
      }
    };
    document.querySelector('[data-testid=send-button]').onclick=()=>{
      window.actions.sends++;
      window.actions.receipt={prompt:slot.firstChild.innerText,level:level.querySelector('span').textContent,files:window.actions.attachments.map(x=>x.name)};
      if(${silent})return;
      const message=document.createElement('article');message.dataset.messageAuthorRole='user';message.textContent=state;
      form.parentNode.insertBefore(message,form);state='';renderEditor();
      const stop=document.createElement('button');stop.dataset.testid='stop-button';stop.type='button';stop.textContent='Arrêter';form.append(stop);
    };
    form.addEventListener('submit',e=>{e.preventDefault();window.actions.sends++});
  </script>`
}

// ChatGPT « Work » relevé le 12/12/2026 (abonnement Plus) : sélecteur Chat/Work, bouton « Sélectionner le modèle ChatGPT »,
// menu avec liste des modèles et rangée « Puissance » à cinq crans pilotée par les flèches.
// 20/12/2026 (merged) : Chat et Work réunis, plus de sélecteur de mode ; le bouton fermé écrit « 6 Luna » ou « Instantané »
// et la liste « GPT-6 Luna ». ChatGPT renomme aussi chaque fichier joint avec la date.
function workScript(fast,merged=false){
  // Une fonction isolée : le premier script de la page déclare déjà menu, level, form…
  return `<script>(()=>{
    document.querySelector('#level').remove();document.querySelector('#effort').remove()
    const group=document.createElement('div');group.setAttribute('role','group');group.setAttribute('aria-label','Mode de composition')
    const toggle=name=>{const b=document.createElement('button');b.type='button';b.textContent=name;b.setAttribute('aria-pressed',String(name==='Chat'));return b}
    const chatMode=toggle('Chat'),workMode=toggle('Work');group.append(chatMode,workMode);if(!${merged})document.body.prepend(group)
    for(const b of [chatMode,workMode])b.onclick=()=>{chatMode.setAttribute('aria-pressed',String(b===chatMode));workMode.setAttribute('aria-pressed',String(b===workMode))}
    const steps={default:['Élevé','Très élevé','Max','Ultra','Continu'],'GPT-6 Luna':['Minimal','Moyen','Élevé','Très élevé','Max'],'GPT-6 Sol':['Moyen','Élevé','Très élevé','Max','Ultra']}
    const work={model:'default',step:0,fast:${!!fast}}
    const levelName=()=>steps[work.model][work.step],modelName=()=>work.model==='default'?'GPT-6 Luna':work.model
    const button=document.createElement('button');button.type='button';button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false')
    button.setAttribute('aria-label','Sélectionner le modèle ChatGPT')
    function renderButton(){
      if(${merged}){button.innerHTML=work.model==='default'?'<span>Instantané</span>':'<span>'+modelName().replace('GPT-','')+'</span><span>'+levelName()+'</span>';return}
      button.innerHTML='<span>'+modelName()+'</span><span style="position:absolute;width:1px;height:1px;overflow:hidden">'+levelName()+'</span>'+
        ['Aucun','Minimal','Moyen','Élevé','Très élevé','Max'].map(n=>'<span aria-hidden="true">'+n+'</span>').join('')
    }
    if(${merged}){
      const gallery=document.querySelector('#gallery')
      new MutationObserver(()=>[...gallery.querySelectorAll('img')].forEach((img,i)=>{
        const file=window.actions.attachments[i];if(file&&!img.alt)img.alt=file.name.replace(/\\.\\w+$/,'(20261220-161651).webp')
      })).observe(gallery,{childList:true})
    }
    renderButton();document.querySelector('form').append(button)
    let menu=null,view='main'
    function renderMenu(){
      // Comme le vrai menu : les deux vues restent dans le DOM, la vue inactive est aria-hidden.
      const hide=name=>view===name?'':' aria-hidden="true" style="display:none"'
      menu.innerHTML='<div'+hide('main')+'>'+
        '<div role="menuitem" tabindex="0" aria-label="Sélectionner le modèle" data-model-picker-view-toggle="true"><span>'+modelName()+'</span> <span>'+levelName()+'</span></div>'+
        '<div role="menuitemcheckbox" aria-label="Rapide" aria-checked="'+work.fast+'"><span>Consommation accrue</span></div>'+
        '<span role="status">'+levelName()+', '+(work.step+1)+' sur 5.</span>'+
        '<div role="menuitem" tabindex="0" aria-label="Puissance" data-reasoning-slider="true" style="display:block;width:160px;height:20px">'+
        '<span role="slider" aria-hidden="true" aria-valuemin="0" aria-valuemax="4" aria-valuenow="'+work.step+'"></span></div></div>'+
        '<div'+hide('models')+'>'+['default','GPT-6 Sol','GPT-6 Luna'].map(m=>'<div role="menuitemradio" aria-checked="'+(work.model===m)+'" data-model="'+m+'"><span>'+(m==='default'?'Par défaut':m)+'</span></div>').join('')+'</div>'
      for(const r of menu.querySelectorAll('[role=menuitemradio]'))r.onclick=()=>{
        const current=levelName();work.model=r.dataset.model;work.step=Math.max(0,steps[work.model].indexOf(current));view='main';renderMenu();renderButton()
      }
      const picker=menu.querySelector('[data-model-picker-view-toggle]');if(picker)picker.onclick=()=>{view='models';renderMenu()}
      const quick=menu.querySelector('[aria-label=Rapide]');if(quick)quick.onclick=()=>{work.fast=!work.fast;renderMenu()}
      const power=menu.querySelector('[aria-label=Puissance]')
      if(power)power.onkeydown=e=>{
        if(e.key==='ArrowLeft')work.step=Math.max(0,work.step-1);else if(e.key==='ArrowRight')work.step=Math.min(4,work.step+1);else return
        menu.querySelector('[role=status]').textContent=levelName()+', '+(work.step+1)+' sur 5.';menu.querySelector('[role=slider]').setAttribute('aria-valuenow',work.step);renderButton()
      }
    }
    function closeMenu(){menu?.remove();menu=null;view='main';button.setAttribute('aria-expanded','false')}
    button.onclick=()=>{
      if(menu)return closeMenu()
      menu=document.createElement('div');menu.setAttribute('role','menu');document.body.append(menu);renderMenu();button.setAttribute('aria-expanded','true')
    }
    document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()},true)
    document.querySelector('[data-testid=send-button]').addEventListener('click',()=>{
      window.actions.workReceipt={mode:workMode.getAttribute('aria-pressed')==='true'?'Work':'Chat',model:work.model,level:levelName(),fast:work.fast}
    },true)
  })()</script>`
}

// 14/12/2026 : avec les photos SHEIN en pleine taille, la première vignette repasse « en cours » quelques secondes
// après avoir été acceptée, pendant que l’extension télécharge la photo suivante.
const firstFlickerScript=`<script>(()=>{
  const gallery=document.querySelector('#gallery')
  new MutationObserver(()=>{
    const first=gallery.firstElementChild
    if(!first||window.firstFlickered)return
    window.firstFlickered=true
    setTimeout(()=>{const bar=document.createElement('div');bar.setAttribute('role','progressbar');bar.style.cssText='width:6px;height:6px'
      first.append(bar);setTimeout(()=>bar.remove(),6000)},1200)
  }).observe(gallery,{childList:true})
})()</script>`

// Chrome can start an extension-created tab before Playwright attaches its request handler.
// Route at DNS level so even its first navigation can only reach the local HTTPS fixture.
async function localSite(t,modern=false,nine=false,total,deposit=false,withStorage=false,rival=false){
  const bundle=rival?await rivalBundle():await siteBundle(modern,nine,total,deposit,withStorage),images=new Map()
  function image(name){
    if(!images.has(name)){
      const large=name.includes('/large-'),canvas=createCanvas(large?1024:8,large?1536:12),g=canvas.getContext('2d')
      g.fillStyle='#'+hex(name).slice(0,6);g.fillRect(0,0,canvas.width,canvas.height)
      if(large){
        const pixels=g.getImageData(0,0,canvas.width,canvas.height)
        createHash('shake256',{outputLength:pixels.data.length}).update(name).digest().copy(Buffer.from(pixels.data.buffer))
        for(let i=3;i<pixels.data.length;i+=4)pixels.data[i]=255
        g.putImageData(pixels,0,0)
      }
      images.set(name,canvas.toBuffer('image/png'))
    }
    return images.get(name)
  }
  const settings={checkpoint:false,compact:false,savedText:'',silent:false,fixedLevel:false,foreignPreview:false,diagnosticsOffline:false}
  const archive=new Map(),reports=[],files=new Map(),submissions=new Map()
  settings.files=files;settings.submissions=submissions
  const tls=generateSelfSignedCertificate()
  const server=createServer(tls,async(req,res)=>{
    const url=new URL(req.url,'https://'+req.headers.host)
    const send=(contentType,body)=>{res.writeHead(200,{'content-type':contentType,'cache-control':'no-store','access-control-allow-origin':'*'});res.end(body)}
    if(url.origin===stock&&url.pathname==='/bundle.js')return send('application/javascript',bundle)
    const signedPath='/storage/v1/object/upload/sign/creative-assets/'
    if(withStorage&&url.origin===stock&&url.pathname.startsWith(signedPath)){
      assert.equal(req.method,'PUT')
      assert.equal(url.searchParams.get('token'),'test-ticket')
      const chunks=[];for await(const chunk of req)chunks.push(chunk)
      const form=await new Response(Buffer.concat(chunks),{headers:{'content-type':req.headers['content-type']}}).formData()
      const photo=[...form.values()].find(value=>typeof value.arrayBuffer==='function')
      assert.equal(photo.type,'image/webp')
      files.set(decodeURIComponent(url.pathname.slice(signedPath.length)),hex(Buffer.from(await photo.arrayBuffer())))
      return send('application/json','{}')
    }
    if(deposit&&url.origin===stock&&url.pathname.startsWith('/test-upload/')){
      const bytes=[];for await(const chunk of req)bytes.push(chunk)
      files.set(url.pathname.slice(13),hex(Buffer.concat(bytes)))
      return send('text/plain','ok')
    }
    // Bouton « Poster » : les photos de départ relayées par le serveur, puis le dépôt sur l'annonce préparée.
    if(rival&&url.origin===stock&&url.pathname==='/api/sales'){
      if(req.headers.authorization!=='Bearer '+authToken){res.writeHead(401);res.end();return}
      assert.equal(url.searchParams.get('scope'),'scalency')
      if(req.method==='GET'){
        assert.equal(url.searchParams.get('view'),'real-article');(settings.rivalChecks||=[]).push(url.searchParams.get('id'))
        return send('application/json',JSON.stringify({id:url.searchParams.get('id'),state:'draft'}))
      }
      let body='';for await(const chunk of req)body+=chunk
      const {action,id,photos}=JSON.parse(body)
      assert.equal(action,'drop-photos');(settings.rivalDeposits||=[]).push({id,hashes:photos.map(p=>{assert.deepEqual(Object.keys(p),['path']);assert.ok(p.path.startsWith('moi/'));return files.get(p.path)})})
      if(settings.loseReply==='rival'){settings.loseReply=null;res.writeHead(503);res.end();return}
      return send('application/json',JSON.stringify({deposited:true,count:photos.length}))
    }
    if(url.origin===stock&&url.pathname==='/api/catalog'){
      if(req.headers.authorization!=='Bearer '+authToken){res.writeHead(401);res.end();return}
      if(rival&&req.method==='GET'&&url.searchParams.get('view')==='rival-image'){
        const wanted=url.searchParams.get('url');(settings.rivalReads||=[]).push(wanted)
        return send('image/png',image('/rival/'+hex(wanted).slice(0,12)+'.png'))
      }
      if(settings.diagnosticsOffline){res.writeHead(503);res.end();return}
      if(deposit&&req.method==='GET'&&url.searchParams.get('view')==='task'){
        const n=Number(url.searchParams.get('id').slice(-2))
        return send('application/json',JSON.stringify({price:n===2?null:44,account:'shop-'+(n-1),sku:'SHARED-SKU',size:'L',product:{id:'p-'+n}}))
      }
      if(req.method==='GET'&&url.searchParams.get('view')==='photo-diagnostics')
        return send('application/json',JSON.stringify({attempts:[...archive.values()].reverse()}))
      if(req.method==='POST'){
        let body='';for await(const chunk of req)body+=chunk
        const {action,attempts,id,sku,expected,photos}=JSON.parse(body)
        if(deposit&&['task-upload','task-submit','task-stage-photos'].includes(action)){
          const n=Number(id.slice(-2))
          assert.deepEqual(expected,{sku:'SHARED-SKU',account:'shop-'+(n-1),size:'L',productId:'p-'+n})
          if(action==='task-upload')return send('application/json',JSON.stringify({path:id+'/'+crypto.randomUUID(),token:'test-ticket'}))
          assert.equal(action,n===2?'task-stage-photos':'task-submit')
          const hashes=photos.map(p=>{assert.ok(p.path.startsWith(id+'/'));return files.get(p.path)})
          if(submissions.has(id))assert.deepEqual(submissions.get(id),hashes)
          submissions.set(id,hashes)
          if(settings.loseReply===id){settings.loseReply=null;res.writeHead(503);res.end();return}
          return send('application/json',JSON.stringify({saved:true,status:n===2?'staged':'ready'}))
        }
        // After a saved deposit the site asks for the listing text at once.
        if(action==='prepare-listing'){(settings.listings||=[]).push(id);return send('application/json',JSON.stringify({id,status:'ready',missing:[]}))}
        if(action==='confirm-generated-photos'){settings.confirmed={id,sku};return send('application/json',JSON.stringify({generated:true}))}
        if(action==='photo-diagnostics'&&Array.isArray(attempts)){
          reports.push(...attempts)
          for(const a of attempts)archive.set(a.attemptId,{...a,sku:deposit?'SHARED-SKU':'DRESS-'+Number(a.taskId.slice(-2))})
          return send('application/json',JSON.stringify({saved:attempts.length}))
        }
      }
      res.writeHead(404);res.end();return
    }
    // Photo de face (pleine taille) plus lente à télécharger : la première vignette a le temps de repasser « en cours ».
    if(settings.firstFlicker&&url.origin==='https://img.ltwebstatic.com'&&url.pathname.endsWith('-face.png'))await new Promise(resolve=>setTimeout(resolve,3000))
    if((url.origin===stock||url.origin==='https://img.ltwebstatic.com')&&url.pathname.endsWith('.png'))return send('image/png',image(url.pathname))
    if(url.origin===stock)return send('text/html','<!doctype html><meta charset="utf-8"><main></main><script src="/bundle.js"></script>')
    if(url.origin===chat){
      if(/^\/api\/library\/files\/libfile_test-[\d-]+\/download$/.test(url.pathname))
        return send('image/png',image(url.pathname))
      if(url.pathname==='/backend-api/estuary/content')return send('image/png',image('/'+url.searchParams.get('id')+'.png'))
      if(url.pathname==='/c/restored-2')return send('text/html; charset=utf-8','<main><article data-turn="user">Référence de suivi : DRESS-2.</article><article data-turn="assistant"><img alt="Image générée" src="/opaque-preview.png"><button data-testid="copy-turn-action-button">Copier</button></article></main>')
      if(url.pathname.startsWith('/backend-api/files/')||['/account/avatar.png','/opaque-preview.png'].includes(url.pathname))return send('image/png',image(url.pathname))
      if(nine)return send('text/html',modernComposer(settings.savedText,false,false,false)+`<script>
        const sendArrow=document.querySelector('[data-testid="send-button"]')
        sendArrow.removeAttribute('data-testid');sendArrow.setAttribute('aria-label','Envoyer le message');sendArrow.textContent='↑'
        window.testModelPaste=true;
        window.testRestoreOnce=${!!settings.restoreOnce};
        const gallery=document.querySelector('#gallery')
        new MutationObserver(()=>{
          for(const [i,tile] of [...gallery.children].entries()){
            if(tile.dataset.testid)continue
            tile.dataset.testid='composer-file-preview'
            const name=window.actions.attachments[i].name
            tile.querySelector('img').alt=i===3||i===4?'image.webp':name
            if(i!==3)tile.title=i===4?'Aperçu de '+name.replace('.png','.webp'):name
            if(i===6){
              tile.removeAttribute('title')
              const caption=document.createElement('span');caption.textContent='image-7.webp'
              tile.replaceChildren(caption)
            }
          }
          // Some galleries replace every preview when the seventh upload turns into a strip.
          // Recreate anonymous nodes and their URLs so neither proves the old thumbnail's identity.
          if(gallery.children.length>=7&&gallery.dataset.rendered!==String(gallery.children.length)){
            gallery.dataset.rendered=String(gallery.children.length)
            const tiles=[...gallery.children].map((tile,i)=>{
              const next=tile.cloneNode(true)
              if(i===3){next.querySelector('img').src='/backend-api/files/'+crypto.randomUUID()+'/thumbnail'}
              return next
            })
            gallery.replaceChildren(...tiles)
          }
          // 12/12/2026 (ChatGPT Plus) : une fois les 9 photos chargées, une vignette repasse « en cours »
          // par intermittence pendant quelques secondes, y compris pendant la réservation de l’envoi.
          if(gallery.children.length===9&&!window.flickerStarted){
            window.flickerStarted=true
            const started=Date.now()
            // Cycle : 400 ms stable puis 3 s « en cours ». Une seconde de vérification tombe toujours dans la phase « en cours ».
            const pulse=()=>{
              if(Date.now()-started>12000)return clearInterval(timer)
              const bar=document.createElement('div');bar.setAttribute('role','progressbar');bar.style.cssText='width:6px;height:6px'
              gallery.lastElementChild?.append(bar);setTimeout(()=>bar.remove(),3000)
            }
            const timer=setInterval(pulse,3400);setTimeout(pulse,400)
          }
        }).observe(gallery,{childList:true})
      </script>`)
      return send('text/html',settings.checkpoint?checkpointPage:modern?modernComposer(settings.savedText,settings.silent,settings.fixedLevel,settings.foreignPreview)+(settings.work?workScript(settings.fast,settings.work==='merged'):'')+(settings.firstFlicker?firstFlickerScript:''):composerPage(settings.compact))
    }
    res.writeHead(404);res.end()
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve))})
  const endpoint='127.0.0.1:'+server.address().port
  const hosts=['chatgpt.com','vinted-stock.vercel.app','img.ltwebstatic.com']
  const key=createPublicKey(tls.cert).export({format:'der',type:'spki'})
  return {settings,image,archive,reports,args:['--no-proxy-server',
    '--host-resolver-rules='+[...hosts.map(host=>'MAP '+host+' '+endpoint),'MAP * ~NOTFOUND'].join(','),
    '--ignore-certificate-errors-spki-list='+createHash('sha256').update(key).digest('base64')]}
}

test('navigateur sans extension : installation proposée depuis la page de préparation',async t=>{
  const site=await localSite(t)
  const browser=await chromium.launch({executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),headless:true,args:site.args})
  try{
    const page=await browser.newPage()
    await page.goto(stock+'/#alicia/preparations')
    await page.locator('a[href="/downloads/extension-photos-chatgpt.zip"]').waitFor({state:'attached'})
    assert.equal(await page.getByRole('button',{name:'Lancer 4 générations'}).count(),0)
    await page.evaluate(()=>window.postMessage({channel:'stock-vinted-photo-v1',from:'extension',type:'available'},location.origin))
    await page.getByRole('link',{name:/mise à jour/i}).waitFor()
    const launch=page.getByRole('button',{name:/^Lancer.*génération/})
    assert.ok(!(await launch.count())||await launch.isDisabled())
    assert.equal(page.context().pages().length,1)
  }finally{await browser.close()}
})

test('extension MV3 : quatre envois uniques dans les bons chats, vérification humaine et prix filtrés', {timeout:140000},async t=>{
  const site=await localSite(t)
  // An empty userDataDir creates a disposable browser profile. Real user cookies are never used.
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:10000})
    assert.match(worker.url(),/^chrome-extension:\/\//)
    let first
    const firstUpload=new Promise(resolve=>{first=resolve})
    await context.exposeBinding('fixtureMayUpload',async(_source,prompt)=>{
      const match=prompt.match(/Référence de suivi : DRESS-(\d+)/)
      if(!match)return false
      const active=await worker.evaluate(async id=>{
        const {stockVintedPhotoJobs:jobs}=await chrome.storage.session.get('stockVintedPhotoJobs')
        return (await chrome.tabs.get(jobs[id].tab)).active
      },taskId(Number(match[1])))
      first(active)
      return active
    })
    const stockPage=context.pages()[0]
    // A real, unrelated chat must remain untouched. Only assigned destination tabs may claim jobs.
    const unrelated=await context.newPage()
    await unrelated.goto(chat)
    await unrelated.locator('#prompt-textarea').fill('Brouillon personnel')
    await stockPage.goto(stock+'/#alicia/preparations')
    await stockPage.getByRole('button',{name:'Lancer 4 générations'}).click()
    assert.equal(await firstUpload,true,'Le premier fichier doit être déposé dans l’onglet actif')
    await stockPage.getByText(/^4\s*\/\s*4 envoyés à ChatGPT/).waitFor({timeout:70000})
    const destinations=context.pages().filter(p=>p.url().startsWith(chat+'/')&&p!==unrelated)
    assert.equal(destinations.length,4)
    const verified=[]
    for(const p of destinations){
      const result=await p.evaluate(()=>({...window.actions,...window.actions.receipt}))
      const sku=result.prompt.match(/DRESS-(\d)/)?.[1]
      assert.ok(sku,'le prompt identifie la robe')
      verified.push(sku)
      assert.ok(result.prompt.includes('Vue de face pour '+sku)&&result.prompt.includes('Vue de dos pour '+sku))
      assert.equal(result.level,'Medium')
      assert.equal(result.sends,1)
      assert.equal(await p.locator('[data-message-author-role=user]').textContent(),result.prompt)
      assert.deepEqual(result.attachments.map(x=>x.name),['01-fond.png','02-robe.png','03-robe.png'])
      assert.deepEqual(result.attachments.map(x=>x.hash),['/compte.png','/'+sku+'-face.png','/'+sku+'-dos.png'].map(p=>hex(site.image(p))))
    }
    assert.deepEqual(verified.sort(),['1','2','3','4'])
    assert.equal(await unrelated.locator('#prompt-textarea').innerText(),'Brouillon personnel')
    assert.deepEqual(await unrelated.evaluate(()=>window.actions),{attachments:[],sends:0})
    await Promise.all(destinations.map(page=>page.close()))
    const total=context.pages().length
    await stockPage.reload()
    const second=stockPage.getByRole('button',{name:'Lancer 3 générations'})
    await second.waitFor()
    assert.equal(context.pages().length,total)
    // The sixth price is over the cap at selection. The fifth and seventh reach a local checkpoint.
    site.settings.checkpoint=true
    const [checkpoint]=await Promise.all([context.waitForEvent('page'),second.click()])
    await checkpoint.locator('#human').waitFor()
    await stockPage.getByText(/Prix trop élevé/).first().waitFor()
    assert.equal(context.pages().length,total+1)
    assert.equal(await checkpoint.locator('#human').isChecked(),false)
    assert.equal(await checkpoint.evaluate(()=>window.touches),0)
    const [waiting]=await localDiagnostics(stockPage,5)
    assert.equal(waiting.state,'running')
    assert.ok(!waiting.events.some(e=>e.step==='claim'||e.step==='prompt'&&e.outcome==='ok'||e.step==='send'&&e.outcome==='clicked'))
    // While the first tab awaits the user and the next job stays queued, the seventh price increases. The local server then serves the
    // compact editor: the single image input is outside the form and filenames are plain text.
    await stockPage.evaluate(()=>{window.priceChanged=true})
    site.settings.checkpoint=false;site.settings.compact=true
    await Promise.all([context.waitForEvent('page'),checkpoint.reload()])
    await stockPage.getByText(/Prix révisé à 27 €/).first().waitFor()
    // Le réglage manque sur cette page : trois essais, puis « en erreur ». Rien n’est parti, donc rien n’est « à vérifier ».
    await stockPage.getByText(/2 en erreur/).waitFor({timeout:60000})
    assert.equal(await stockPage.getByText(/à vérifier dans ChatGPT/).count(),0)
    const paused=context.pages().filter(p=>p.url().startsWith(chat+'/')&&p!==unrelated)
    assert.equal(paused.length,2,'les essais abandonnés ne laissent pas d’onglet')
    assert.match(await stockPage.locator('.sh-robot-result').textContent(),/0\s*\/\s*3 robes avec images générées/)
    const drafts=await Promise.all(paused.map(p=>p.evaluate(()=>({...window.actions,prompt:document.querySelector('#prompt-textarea').innerText}))))
    const fifth=drafts.find(d=>d.prompt.includes('DRESS-5')),seventh=drafts.find(d=>!d.prompt.trim())
    assert.ok(fifth&&seventh)
    assert.deepEqual(fifth.attachments.map(x=>x.name),['01-fond.png','02-robe.png','03-robe.png'])
    assert.deepEqual(seventh.attachments,[])
    assert.ok(drafts.every(d=>d.sends===0))
    const [missing]=await localDiagnostics(stockPage,5)
    assert.ok(missing.events.some(e=>e.step==='level'&&e.outcome==='blocked'&&e.details?.reason==='control_missing'),'Sélecteur de niveau absent renseigné explicitement')
  }finally{await context.close()}
})

test('ChatGPT Work (Plus) : passe en Work, choisit GPT-6 Luna au cran Moyen, coupe « Rapide » puis envoie une seule fois', {timeout:60000},async t=>{
  const site=await localSite(t,true)
  site.settings.work=true;site.settings.fast=true
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const stockPage=context.pages()[0]
    await stockPage.goto(stock+'/#alicia/preparations')
    const launch=await chooseOne(stockPage,1)
    const [tab]=await Promise.all([context.waitForEvent('page'),launch.click()])
    await tab.waitForFunction(()=>window.actions?.sends===1,null,{timeout:40000})
    const receipt=await tab.evaluate(()=>window.actions.workReceipt)
    assert.deepEqual(receipt,{mode:'Work',model:'GPT-6 Luna',level:'Moyen',fast:false})
    assert.equal(await tab.locator('[role=menu]').count(),0)
    const [record]=await localDiagnostics(stockPage,1)
    assert.ok(record.events.some(e=>e.step==='level'&&e.outcome==='ok'&&e.details?.actual==='medium'),JSON.stringify(record.events.filter(e=>e.step==='level')))
  }finally{await context.close()}
})

test('14/12/2026 : une photo qui repasse « en cours » après son ajout ne fait plus abandonner la robe', {timeout:60000},async t=>{
  const site=await localSite(t,true)
  site.settings.work=true;site.settings.firstFlicker=true
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const stockPage=context.pages()[0]
    await stockPage.goto(stock+'/#alicia/preparations')
    const launch=await chooseOne(stockPage,1)
    const [tab]=await Promise.all([context.waitForEvent('page'),launch.click()])
    await tab.waitForFunction(()=>window.actions?.sends===1,null,{timeout:40000})
    assert.equal(await tab.evaluate(()=>window.firstFlickered),true)
    const [record]=await localDiagnostics(stockPage,1)
    assert.ok(!record.events.some(e=>e.step==='attachments'&&e.outcome==='changed'),JSON.stringify(record.events.filter(e=>e.step==='attachments')))
    assert.ok(record.events.some(e=>e.step==='attachments'&&e.outcome==='ok'))
  }finally{await context.close()}
})

test('16/12/2026 : du texte tapé au clavier dans l’onglet pendant la préparation est gardé de côté, la robe part quand même', {timeout:60000},async t=>{
  const site=await localSite(t,true)
  site.settings.work=true;site.settings.firstFlicker=true
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const stockPage=context.pages()[0]
    await stockPage.goto(stock+'/#alicia/preparations')
    const launch=await chooseOne(stockPage,1)
    const [tab]=await Promise.all([context.waitForEvent('page'),launch.click()])
    await tab.waitForFunction(()=>window.actions?.attachments.length>=1,null,{timeout:20000})
    // De vraies frappes, comme quelqu’un qui écrivait ailleurs quand l’onglet est passé devant.
    await tab.locator('.ProseMirror').click()
    await tab.keyboard.type('bonjour je voulais dire',{delay:30})
    await tab.waitForFunction(()=>window.actions?.sends===1,null,{timeout:40000})
    const sent=await tab.evaluate(()=>window.actions.receipt)
    assert.ok(!sent.prompt.includes('bonjour'));assert.match(sent.prompt,/DRESS-1/)
    assert.equal((sent.prompt.match(/DRESS-1/g)||[]).length,1);assert.equal(sent.files.length,6)
    assert.equal(await tab.evaluate(()=>window.actions.sends),1);assert.equal(context.pages().length,2)
    assert.ok(await context.serviceWorkers()[0].evaluate(async()=>Object.values(await chrome.storage.local.get(null)).some(v=>/bonjour/.test(v?.text||''))))
  }finally{await context.close()}
})

test('15/12/2026 : « Élevé » choisi sur le site règle GPT-6 Luna au cran Élevé dans Work', {timeout:60000},async t=>{
  const site=await localSite(t,true)
  site.settings.work=true
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const stockPage=context.pages()[0]
    await stockPage.goto(stock+'/#alicia/preparations')
    const level=stockPage.getByLabel('Réflexion')
    assert.deepEqual(await level.locator('option').allTextContents(),['Élevé','Moyen'])
    assert.equal(await level.inputValue(),'medium')
    await level.selectOption('high')
    const launch=await chooseOne(stockPage,1)
    const [tab]=await Promise.all([context.waitForEvent('page'),launch.click()])
    await tab.waitForFunction(()=>window.actions?.sends===1,null,{timeout:40000})
    assert.deepEqual(await tab.evaluate(()=>window.actions.workReceipt),{mode:'Work',model:'GPT-6 Luna',level:'Élevé',fast:false})
    const [record]=await localDiagnostics(stockPage,1)
    assert.ok(record.events.some(e=>e.step==='level'&&e.outcome==='ok'&&e.details?.requested==='high'&&e.details?.actual==='high'),JSON.stringify(record.events.filter(e=>e.step==='level')))
  }finally{await context.close()}
})

test('20/12/2026 : Chat et Work réunis, « 6 Luna » sur le bouton : les niveaux Moyen et Élevé partent une seule fois', {timeout:90000},async t=>{
  for(const [value,name] of [['medium','Moyen'],['high','Élevé']]){
    const site=await localSite(t,true)
    site.settings.work='merged';site.settings.fast=true
    const context=await chromium.launchPersistentContext('',{
      executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
      args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
    })
    try{
      const stockPage=context.pages()[0]
      await stockPage.goto(stock+'/#alicia/preparations')
      await stockPage.getByLabel('Réflexion').selectOption(value)
      const launch=await chooseOne(stockPage,1)
      const [tab]=await Promise.all([context.waitForEvent('page'),launch.click()])
      await tab.waitForFunction(()=>window.actions?.sends===1,null,{timeout:40000})
      const {model,level,fast}=await tab.evaluate(()=>window.actions.workReceipt)
      assert.deepEqual({model,level,fast},{model:'GPT-6 Luna',level:name,fast:false})
      const [record]=await localDiagnostics(stockPage,1)
      assert.ok(record.events.some(e=>e.step==='level'&&e.outcome==='ok'&&e.details?.actual===value),JSON.stringify(record.events.filter(e=>e.step==='level')))
    }finally{await context.close()}
  }
})

async function chooseOne(stockPage,n){
  await stockPage.locator('.sh-robot-choices input[type=checkbox]:enabled').first().waitFor()
  for(let index=1;index<=4;index++){
    const option=stockPage.getByRole('checkbox',{name:new RegExp('Robe '+index)})
    if(await option.isEnabled() && index!==n && await option.isChecked())await option.uncheck()
  }
  await stockPage.getByRole('checkbox',{name:new RegExp('Robe '+n)}).check()
  const selected=stockPage.getByRole('button',{name:'Lancer 1 génération',exact:true})
  await selected.waitFor({timeout:3000})
  return selected
}

test('éditeur riche : prompt visible, six photos et un seul clic pour la robe admissible', {timeout:110000},async t=>{
  const site=await localSite(t,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const stockPage=context.pages()[0]
    await stockPage.goto(stock+'/#alicia/preparations')
    const choose=n=>chooseOne(stockPage,n)
    async function checkSummary(pattern){
      try{
        await stockPage.waitForFunction(source=>new RegExp(source).test(document.querySelector('.sh-robot-result')?.textContent||''),pattern.source,{timeout:35000})
      }catch(error){
        const cards=await stockPage.locator('.sh-robot-choices').innerText()
        assert.fail(error.message+'\nÉtats du test : '+cards)
      }
    }
    const first=await choose(1)
    // Two quick calls before the site has a chance to render a disabled button.
    const [page]=await Promise.all([context.waitForEvent('page'),first.evaluate(button=>{button.click();button.click()})])
    await page.waitForFunction(()=>window.actions?.attachments.length>0,undefined,{timeout:10000})
    const firstUpload=await page.evaluate(()=>window.actions.attachments[0])
    assert.match(firstUpload.prompt,/DRESS-1/,'le premier fichier a été transmis avant que le SKU apparaisse dans l’éditeur visible')
    await checkSummary(/1\s*\/\s*1 envoyés à ChatGPT/)
    assert.equal(context.pages().length,2)
    const report=await page.evaluate(()=>({...window.actions,current:window.actions.receipt.prompt,
      scratch:document.querySelector('textarea').value,level:window.actions.receipt.level}))
    assert.equal(report.level,'Medium')
    assert.match(report.current,/Vue de face pour 1/)
    assert.match(report.current,/Vue de dos pour 1/)
    assert.ok(report.attachments.every(a=>a.prompt===report.current),'le nouveau rendu a gardé le prompt exact')
    assert.deepEqual(report.attachments.map(x=>x.name),['01-fond.png','02-robe.png','03-robe.png','04-robe.png','05-robe.png','06-robe.png'])
    const paths=['/compte.png',...['face','dos','profil','tissu','fermeture'].map(view=>'/1-'+view+'.png')]
    assert.deepEqual(report.attachments.map(x=>x.hash),paths.map(path=>hex(site.image(path))))
    assert.equal(await page.locator('#gallery img').count(),6)
    assert.equal(report.sends,1);assert.equal(report.scratch,'');assert.equal(report.scratchWrites,0)
    assert.equal((report.current.match(/DRESS-1/g)||[]).length,1)
    assert.deepEqual(report.receipt.files,report.attachments.map(x=>x.name))
    assert.equal(await page.locator('[data-message-author-role=user]').textContent(),report.current)
    const [sent]=await localDiagnostics(stockPage,1)
    assertTimeline(sent)
    assert.equal(sent.state,'sent')
    const click=sent.events.find(e=>e.step==='send'&&e.outcome==='clicked')
    const ack=sent.events.find(e=>e.step==='ack'&&e.outcome==='ok')
    assert.ok(click&&ack&&ack.seq>click.seq,'Le journal distingue clic et accusé de réception.')
    await assertPrivate(stockPage,site,1,sent)
    site.settings.savedText='Texte personnel saisi par Alicia.'
    const person=await choose(2)
    const [occupied]=await Promise.all([context.waitForEvent('page'),person.click()])
    await occupied.locator('.ProseMirror').waitFor()
    // 16/12/2026 : le texte retrouvé est gardé dans l’extension, puis la robe part normalement.
    await checkSummary(/1\s*\/\s*1 envoyés à ChatGPT/)
    const actions=await occupied.evaluate(()=>window.actions)
    assert.equal(actions.sends,1);assert.equal(actions.attachments.length,6);assert.ok(!actions.receipt.prompt.includes(site.settings.savedText))
    assert.ok(await context.serviceWorkers()[0].evaluate(async text=>Object.values(await chrome.storage.local.get(null)).some(v=>v?.text===text),site.settings.savedText))
    assert.equal(context.pages().length,3)
    site.settings.savedText=''
    const changed=await choose(3)
    const [costly]=await Promise.all([context.waitForEvent('page'),changed.click()])
    await stockPage.getByText(/Prix révisé à 27 €/).first().waitFor()
    assert.equal(await costly.locator('#gallery img').count(),6)
    assert.equal(await costly.evaluate(()=>window.actions.sends),0)
    site.settings.silent=true
    const uncertain=await choose(4)
    const [noAck]=await Promise.all([context.waitForEvent('page'),uncertain.click()])
    await noAck.waitForFunction(()=>window.actions?.sends===1)
    await noAck.locator('form').evaluate(form=>{
      const voice=document.createElement('button')
      voice.dataset.testid='composer-voice-button';voice.textContent='Mode vocal';form.append(voice)
    })
    await checkSummary(/envoi\(s\) à vérifier/)
    const pageCount=context.pages().length
    await stockPage.reload()
    const held=stockPage.getByRole('checkbox',{name:/Robe 4/})
    const heldCard=stockPage.locator('.sh-robot-choices > div').filter({has:held})
    await heldCard.getByRole('button',{name:'Autoriser un nouvel envoi'}).waitFor()
    assert.equal(await held.isDisabled(),true)
    assert.equal(context.pages().length,pageCount)
    assert.equal(await noAck.evaluate(()=>window.actions.sends),1)
    const [doubt]=await localDiagnostics(stockPage,4)
    assertTimeline(doubt)
    assert.equal(doubt.state,'check')
    assert.equal(doubt.events.filter(e=>e.step==='send'&&e.outcome==='clicked').length,1)
    assert.ok(doubt.events.some(e=>e.step==='ack'&&e.outcome!=='start'&&e.outcome!=='ok'))
  }finally{await context.close()}
})

test('neuf photos, dont une vignette générique et un septième aperçu sans image, puis un seul clic sur Envoyer', {timeout:85000},async t=>{
  const site=await localSite(t,true,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const stockPage=context.pages()[0]
    await stockPage.goto(stock+'/#alicia/preparations')
    const launch=await chooseOne(stockPage,1)
    const [page]=await Promise.all([context.waitForEvent('page'),launch.click()])
    await page.waitForFunction(()=>window.actions?.sends===1,undefined,{timeout:70000})
    await stockPage.getByText(/^1\s*\/\s*1 envoyés à ChatGPT/).waitFor()
    const actions=await page.evaluate(()=>window.actions)
    const views=['face','dos','profil','tissu','fermeture','bretelle','jupe','ourlet']
    assert.deepEqual(actions.attachments.map(x=>x.hash),['/compte.png',...views.map(v=>'/1-'+v+'.png')].map(p=>hex(site.image(p))))
    assert.equal(actions.receipt.level,'Medium')
    assert.equal(actions.sends,1)
    const [record]=await localDiagnostics(stockPage,1)
    assert.equal(record.events.filter(e=>e.step==='send'&&e.outcome==='clicked').length,1)
    assert.equal(record.state,'sent')
  }finally{await context.close()}
})

test('récupère un double prompt restauré, conserve la copie locale et envoie les neuf photos', {timeout:30000},async t=>{
  const site=await localSite(t,true,true)
  const expected=accountGenerationPrompt({front:'Vue de face pour 1 '+privatePrompt,back:'Vue de dos pour 1'})+
    '\n\nRéférence de suivi : DRESS-1. Ne pas inscrire cette référence sur les images.'
  site.settings.savedText=expected.replace('DRESS-1','DRESS-2')+'\n\n'+expected
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const stockPage=context.pages()[0]
    await stockPage.goto(stock+'/#alicia/preparations')
    const launch=await chooseOne(stockPage,1)
    const [page]=await Promise.all([context.waitForEvent('page'),launch.click()])
    await stockPage.waitForFunction(()=>/1 \/ 1 envoyés|en erreur|envoi\(s\) à vérifier/.test(document.querySelector('.sh-robot-result')?.textContent||''))
    const actions=await page.evaluate(()=>window.actions)
    assert.equal(actions.sends,1)
    assert.equal(actions.receipt.prompt,expected)
    assert.equal(actions.attachments.length,9)
    for (const file of actions.attachments) assert.equal(file.prompt.trim(),expected,file.name)
    const worker=context.serviceWorkers()[0]
    const options=await context.newPage()
    await options.goto(new URL('/drafts.html',worker.url()).href)
    assert.equal(await options.locator('textarea').inputValue(),site.settings.savedText)
    assert.equal(await options.locator('textarea').count(),1)
  }finally{await context.close()}
})

test('quatre robes du même compte après restauration du dernier texte et reconstruction des aperçus anonymes', {timeout:85000},async t=>{
  const site=await localSite(t,true,true)
  const template=accountGenerationPrompt({front:'Vue de face pour compte '+privatePrompt,back:'Vue de dos pour compte'})
  const prompt=n=>template+'\n\nRéférence de suivi : DRESS-'+n+'. Ne pas inscrire cette référence sur les images.'
  site.settings.savedText=prompt(42).replace('Vue de face pour compte','Ancien décor du compte')
  site.settings.restoreOnce=true
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const source=context.pages()[0]
    await source.goto(stock+'/#alicia/preparations')
    await source.evaluate(()=>{window.testSharedBatch=true})
    await source.getByRole('button',{name:'Lancer 4 générations'}).click()
    await source.getByText(/^4\s*\/\s*4 envoyés à ChatGPT/).waitFor({timeout:65000})
    const tabs=context.pages().filter(page=>page!==source)
    assert.equal(tabs.length,4)
    const received=new Set()
    for(const tab of tabs){
      const actions=await tab.evaluate(()=>window.actions)
      const n=actions.receipt.prompt.match(/Référence de suivi : DRESS-(\d)\./)[1]
      assert.equal(actions.sends,1)
      assert.equal(actions.receipt.prompt.trim(),prompt(n))
      for (const file of actions.attachments) assert.equal(file.prompt.trim(),prompt(n),file.name)
      assert.equal(actions.receipt.level,'Medium')
      const paths=['/compte.png',...['face','dos','profil','tissu','fermeture','bretelle','jupe','ourlet'].map(v=>'/'+n+'-'+v+'.png')]
      assert.deepEqual(actions.attachments.map(x=>x.hash),paths.map(path=>hex(site.image(path))))
      received.add(n)
    }
    assert.deepEqual([...received].sort(),['1','2','3','4'])
  }finally{await context.close()}
})

test('reprend le prompt restauré du même SKU, protège les autres brouillons et revérifie le prix avant toute modification', {timeout:70000},async t=>{
  const site=await localSite(t,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  const prompt=n=>accountGenerationPrompt({front:'Vue de face pour '+n+' '+privatePrompt,back:'Vue de dos pour '+n})+
    '\n\nRéférence de suivi : DRESS-'+n+'. Ne pas inscrire cette référence sur les images.'
  try{
    const page=context.pages()[0]
    await page.goto(stock+'/#alicia/preparations')
    async function start(n,text,foreign=false){
      site.settings.savedText=text;site.settings.foreignPreview=foreign
      const previous=(await localDiagnostics(page,n))[0]?.attemptId
      const launch=await chooseOne(page,n)
      const [tab]=await Promise.all([context.waitForEvent('page'),launch.click()])
      let record
      const deadline=Date.now()+15000
      do{
        record=(await localDiagnostics(page,n))[0]
        if(record&&record.attemptId!==previous&&record.state!=='running')break
        await new Promise(resolve=>setTimeout(resolve,150))
      }while(Date.now()<deadline)
      assert.ok(record&&record.attemptId!==previous&&record.state!=='running','La nouvelle tentative doit avoir atteint son état final.')
      await page.waitForFunction(()=>/en erreur|hors critères|à vérifier|1 \/ 1 envoyés/.test(document.querySelector('.sh-robot-result')?.textContent||''))
      return {tab,record,view:await tab.evaluate(()=>({text:document.querySelector('.ProseMirror').innerText,
        level:document.querySelector('#level').innerText,files:[...document.querySelectorAll('#gallery img')].map(img=>img.getAttribute('src')),
        ...window.actions}))}
    }
    // The first attempt has the right untouched restored text, but price eligibility has expired.
    await page.evaluate(()=>{window.rejectPhotoPreflightFor='1'})
    const first=await start(1,prompt(1))
    assert.ok(first.record.events.some(e=>e.step==='price'&&e.outcome==='blocked'),'Le prix doit être revérifié pour le prompt reconnu.')
    assert.ok(first.record.events.some(e=>e.step==='editor'&&e.outcome==='ok'&&e.details?.draftKind==='matching'&&e.details?.observed===0))
    assert.equal(first.view.text,prompt(1));assert.equal(first.view.level,'Medium')
    assert.equal(first.view.sends,0);assert.equal(first.view.draftUpdates,0);assert.deepEqual(first.view.files,[])
    await page.evaluate(()=>{window.rejectPhotoPreflightFor=''})
    // Retry from Stock, keeping the exact tracking prompt restored by the browser.
    const retried=await start(1,prompt(1))
    assert.equal(retried.record.state,'sent')
    assert.notEqual(retried.record.attemptId,first.record.attemptId)
    assert.equal(retried.view.sends,1);assert.equal(retried.view.receipt.prompt,prompt(1));assert.equal(retried.view.receipt.level,'Medium')
    const paths=['/compte.png',...['face','dos','profil','tissu','fermeture'].map(view=>'/1-'+view+'.png')]
    assert.deepEqual(retried.view.attachments.map(x=>x.hash),paths.map(path=>hex(site.image(path))))
    assert.ok(retried.view.attachments.every(x=>x.prompt===prompt(1)))
    assert.ok(retried.record.events.some(e=>e.step==='prompt'&&e.outcome==='ok'&&e.details?.draftKind==='matching'&&e.details.match))
    assert.equal(retried.record.events.filter(e=>e.step==='send'&&e.outcome==='clicked').length,1)
    // 16/12/2026 : un texte resté dans le brouillon partagé de ChatGPT (note personnelle, ancien prompt modifié par une frappe)
    // bloquait toutes les robes l’une après l’autre. Il est copié dans l’extension puis remplacé, quelle que soit sa longueur.
    for(const [n,text] of [
      [2,'Note personnelle.\nRéférence de suivi : UNKNOWN-DRESS. Ne pas inscrire cette référence sur les images.'],
      [4,prompt(4).replace(privatePrompt,'Mon ajout personnel.')],
    ]){
      const {record,view}=await start(n,text)
      assert.equal(record.state,'sent',JSON.stringify(record.events));assert.equal(view.sends,1);assert.equal(view.receipt.prompt.trim(),prompt(n))
      const copies=await context.serviceWorkers()[0].evaluate(async()=>Object.values(await chrome.storage.local.get(null)).map(v=>v?.text).filter(Boolean))
      assert.ok(copies.some(copy=>copy.trim()===text.trim()),'le texte remplacé est gardé dans l’extension')
    }
    // Une photo déjà jointe, elle, ne peut pas être copiée : rien n’est touché.
    const unsafeDrafts=[[3,prompt(3),true,'matching']]
    for(const [n,text,foreign,kind] of unsafeDrafts){
      const {record,view}=await start(n,text,foreign)
      assert.notEqual(record.state,'sent');assert.equal(view.text,text);assert.equal(view.level,'Medium')
      assert.equal(view.sends,0);assert.equal(view.draftUpdates,0);assert.deepEqual(view.attachments,[])
      assert.deepEqual(view.files,foreign?['/opaque-preview.png']:[])
      assert.ok(record.events.some(e=>e.step==='editor'&&e.outcome==='blocked'&&e.details.draftKind===kind&&e.details.observed===(foreign?1:0)))
    }
    const count=context.pages().length
    await page.reload()
    await page.getByRole('button',{name:'Autoriser un nouvel envoi'}).first().waitFor()
    assert.equal(context.pages().length,count);assert.equal(await retried.tab.evaluate(()=>window.actions.sends),1)
  }finally{await context.close()}
})

test('diagnostic Medium bloqué après six photos : journal partageable, ordonné et conservé', {timeout:110000},async t=>{
  const site=await localSite(t,true)
  site.settings.fixedLevel=true
  site.settings.diagnosticsOffline=true
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const page=context.pages()[0]
    await page.goto(stock+'/#alicia/preparations')
    await page.locator('.sh-robot-choices input[type=checkbox]:enabled').first().waitFor()
    for(let n=2;n<=4;n++)await page.getByRole('checkbox',{name:new RegExp('Robe '+n)}).uncheck()
    // 15/12/2026 : « Élevé » demandé, le curseur de ce faux ChatGPT reste bloqué sur Medium.
    await page.getByLabel('Réflexion').selectOption('high')
    await Promise.all([context.waitForEvent('page'),page.getByRole('button',{name:'Lancer 1 génération',exact:true}).click()])
    await page.getByText(/1 en erreur/).waitFor({timeout:60000})
    const paused=context.pages().at(-1)
    assert.equal(context.pages().length,2,'seul le dernier des trois essais garde son onglet')
    const draft=await paused.evaluate(()=>({level:document.getElementById('level').innerText,count:window.actions.attachments.length,
      prompt:document.querySelector('.ProseMirror').innerText,sends:window.actions.sends}))
    assert.equal(draft.level,'Medium');assert.equal(draft.count,6);assert.ok(draft.prompt.includes(privatePrompt));assert.equal(draft.sends,0)
    const [local]=await localDiagnostics(page,1)
    assertTimeline(local);assert.equal(local.state,'error')
    assert.equal(local.events.filter(e=>e.step==='run'&&e.outcome==='changed').length,2)
    const prompt=local.events.find(e=>e.step==='prompt'&&e.outcome==='ok'&&e.details?.match)
    const photos=local.events.find(e=>e.step==='attachments'&&e.outcome==='ok'&&e.details?.expected===6&&e.details.observed===6&&!e.details.busy)
    const failed=local.events.findLast(e=>e.step==='level'&&e.outcome==='blocked')
    assert.ok(prompt&&photos&&failed&&prompt.seq<photos.seq&&photos.seq<failed.seq)
    assert.equal(failed.details.requested,'high')
    assert.equal(failed.details.actual,'medium')
    assert.equal(failed.details.reason,'value_unchanged')
    assert.equal(failed.details.control,'slider')
    assert.ok(!local.events.some(e=>e.step==='send'&&e.outcome==='clicked'))
    await assertPrivate(page,site,1,local)
    // Reload the app with its worker session intact, then inspect the user-facing and shared reports.
    await page.reload()
    assert.equal((await localDiagnostics(page,1))[0].attemptId,local.attemptId)
    await page.locator('summary').filter({hasText:'Journal de l’extension'}).click()
    await page.getByRole('button',{name:'Copier le diagnostic'}).waitFor()
    assert.equal(site.archive.size,0,'Le rapport reste lisible sur ce navigateur pendant la coupure.')
    await context.grantPermissions(['clipboard-write','clipboard-read'],{origin:stock})
    await page.bringToFront()
    await page.getByRole('button',{name:'Copier le diagnostic'}).click()
    await page.waitForFunction(async()=>/medium|moyen/i.test(await navigator.clipboard.readText()))
    const copied=await page.evaluate(()=>navigator.clipboard.readText())
    assert.match(copied,/medium|moyen/i)
    assert.match(copied,/demandé : élevé/i)
    await assertPrivate(page,site,1,copied)
    site.settings.diagnosticsOffline=false
    await page.getByRole('button',{name:'Actualiser le journal'}).click()
    for(let i=0;i<100&&!site.archive.get(local.attemptId)?.events.some(e=>e.seq===local.events.at(-1).seq);i++)
      await new Promise(resolve=>setTimeout(resolve,150))
    const saved=site.archive.get(local.attemptId)
    assert.ok(saved,'Le rapport a été synchronisé sur la route catalogue du site.')
    assert.deepEqual(saved.events,local.events)
    await assertPrivate(page,site,1,site.reports)
  }finally{await context.close()}
})

test('ferme uniquement le chat de la robe après son résultat, y compris après une navigation complète', {timeout:85000},async t=>{
  const site=await localSite(t,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try {
    const source=context.pages()[0]
    await source.goto(stock+'/#alicia/preparations')
    const card=n=>source.locator('.sh-robot-card').filter({has:source.getByRole('checkbox',{name:new RegExp('Robe '+n)})})
    async function launch(n){
      const button=await chooseOne(source,n)
      const [page]=await Promise.all([context.waitForEvent('page'),button.click()])
      await page.waitForFunction(()=>window.actions?.sends===1)
      await source.waitForFunction(n=>document.querySelectorAll('.sh-robot-card')[n-1].dataset.photoState==='sent',n)
      return page
    }
    await source.addStyleTag({path:fileURLToPath(new URL('../src/components/SheinPreparations.css',import.meta.url))})
    await source.locator('main').evaluate(el=>el.classList.add('sh-prep','sh-work'))
    await source.setViewportSize({width:390,height:844})
    await card(1).getByRole('checkbox').waitFor()
    const layout=await card(1).evaluate(el=>({
      box:el.querySelector('input').getBoundingClientRect().width,images:el.querySelectorAll('img').length,
      scroll:document.documentElement.scrollWidth,screen:innerWidth,
    }))
    assert.ok(layout.box>=16&&layout.box<=24)
    assert.equal(layout.images,1)
    assert.ok(layout.scroll<=layout.screen,'la grille mobile déborde')
    await source.setViewportSize({width:1300,height:880})
    const first=await launch(1)
    await first.evaluate(()=>{
      history.pushState({},'','/c/completed-1')
      const reply=document.createElement('article')
      reply.dataset.turn='assistant'
      reply.textContent='Réponse terminée'
      const copy=document.querySelector('[data-message-author-role=user]').cloneNode(true)
      document.querySelector('main').append(copy)
      const microphone=document.createElement('button')
      microphone.type='button';microphone.setAttribute('aria-label','Dicter');document.querySelector('form').append(microphone)
      document.querySelector('main').append(reply)
    })
    await first.waitForTimeout(3200)
    assert.equal(first.isClosed(),false,'la génération est toujours active')
    assert.equal(await card(1).getAttribute('data-photo-state'),'sent')
    await first.locator('[data-testid=stop-button]').evaluate(el=>el.remove())
    await first.waitForTimeout(1700)
    assert.equal(first.isClosed(),false,'le micro de dictée seul ne termine pas le suivi')
    await Promise.all([first.waitForEvent('close',{timeout:9000}),first.locator('form').evaluate(form=>{
      const voice=document.createElement('button')
      voice.id='composer-submit-button';voice.dataset.testid='composer-voice-button';voice.setAttribute('aria-label','Démarrer le mode vocal')
      form.append(voice)
    })])
    await card(1).getByText('Images générées',{exact:true}).waitFor()
    assert.equal(await card(1).getByRole('link',{name:/Ouvrir le chat/}).getAttribute('href'),chat+'/c/completed-1')
    const [report]=await localDiagnostics(source,1)
    assert.equal(report.state,'generated')
    assert.ok(report.events.some(e=>e.step==='generation'&&e.outcome==='ok'))
    await source.reload()
    await card(1).getByText('Images générées',{exact:true}).waitFor()
    assert.equal(await card(1).getByRole('checkbox').isDisabled(),true)
    const second=await launch(2)
    try{
      await Promise.all([second.waitForEvent('close',{timeout:15000}),second.goto(chat+'/c/restored-2')])
    }catch(error){
      const worker=context.serviceWorkers()[0]
      const info=await worker.evaluate(async id=>{
        const job=(await chrome.storage.session.get('stockVintedPhotoJobs')).stockVintedPhotoJobs[id]
        return {state:job?.state,path:job?.path,verified:job?.verified,sku:job?.sku}
      },taskId(2))
      const dom=await second.evaluate(()=>({url:location.pathname,roles:[...document.querySelectorAll('article')].map(e=>e.dataset.turn),images:[...document.images].map(img=>[img.complete,img.naturalWidth])}))
      assert.fail(error.message+' '+JSON.stringify({info,dom}))
    }
    await card(2).getByText('Images générées',{exact:true}).waitFor()
    assert.equal(await card(2).getByRole('link',{name:/Ouvrir le chat/}).getAttribute('href'),chat+'/c/restored-2')
    const fourth=await launch(4)
    await fourth.evaluate(()=>{
      history.pushState({},'','/c/another-robe')
      const [msg]=document.querySelectorAll('article')
      msg.textContent='Référence de suivi : ANOTHER-ROBE.'
      document.querySelector('[data-testid=stop-button]').remove()
      const reply=document.createElement('article')
      reply.dataset.turn='assistant'
      reply.innerHTML='<img alt="Image générée" src="/opaque-preview.png"><button data-testid="copy-turn-action-button">Copier</button>'
      document.querySelector('main').append(reply)
    })
    await card(4).getByText('À confirmer',{exact:true}).waitFor()
    assert.equal(fourth.isClosed(),false,'une autre conversation doit rester ouverte')
    source.once('dialog',dialog=>dialog.accept())
    await card(4).getByRole('button',{name:'Marquer comme générées'}).click()
    await card(4).getByText('Images générées',{exact:true}).waitFor()
    assert.deepEqual(site.settings.confirmed,{id:taskId(4),sku:'DRESS-4'})
    assert.equal(await fourth.evaluate(()=>window.actions.sends),1)
    assert.equal(context.pages().length,2)
  } finally {await context.close()}
})

test('trois envois restent associés aux bonnes robes malgré une autre référence transitoire et un bouton Arrêter manqué', {timeout:95000},async t=>{
  const site=await localSite(t,true)
  site.settings.silent=true
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    await context.addInitScript(()=>{
      if(location.hostname!=='chatgpt.com')return
      document.addEventListener('click',event=>{
        if(!event.target.closest('[data-testid="send-button"]'))return
        queueMicrotask(()=>{
          const prompt=window.actions?.receipt?.prompt
          if(!prompt)return
          const n=Number(prompt.match(/DRESS-(\d+)/)?.[1])
          const main=document.querySelector('main'),form=main.querySelector('form')
          const user=document.createElement('article')
          user.dataset.turn='user';user.textContent=n===1?'Référence de suivi : PREVIOUS.':prompt
          main.prepend(user)
          const edit=form.querySelector('.ProseMirror')
          edit.textContent=''
          history.replaceState({},'',n===1?'/images':'/c/receipt-'+n)
          const stop=document.createElement('button')
          stop.type='button';stop.dataset.testid='stop-button';stop.textContent='Arrêter'
          if(n!==2)form.append(stop)
          const voice=document.createElement('button');voice.type='button';voice.dataset.testid='composer-voice-button';voice.textContent='Mode vocal'
          if(n===2)form.append(voice)
          window.returnToPending=()=>history.replaceState({},'','/g/g-dresses/c/receipt-'+n)
          window.completeFixture=()=>{
            user.textContent=prompt
            if(n===1)window.returnToPending()
            stop.remove()
            form.append(voice)
            const reply=document.createElement('article');reply.dataset.turn='assistant'
            reply.innerHTML='<img alt="Image générée" src="/opaque-preview.png"><button data-testid="copy-turn-action-button">Copier</button>'
            main.append(reply)
          }
        })
      })
    })
    const source=context.pages()[0]
    await source.goto(stock+'/#alicia/preparations')
    await source.evaluate(()=>{window.testSharedBatch=true})
    await source.getByRole('checkbox',{name:/Robe 4/}).uncheck()
    await source.getByRole('button',{name:'Lancer 3 générations',exact:true}).click()
    const card=n=>source.locator('.sh-robot-card').filter({has:source.getByRole('checkbox',{name:new RegExp('Robe '+n)})})
    await card(3).getByText('Génération en cours',{exact:true}).waitFor()
    const tabs={}
    for(const page of context.pages().filter(p=>p.url().startsWith(chat))){
      const n=await page.evaluate(()=>Number(window.actions.receipt.prompt.match(/DRESS-(\d+)/)[1]))
      tabs[n]=page
      assert.equal(await page.evaluate(()=>window.actions.sends),1)
    }
    assert.deepEqual(Object.keys(tabs),['1','2','3'])
    await tabs[1].evaluate(()=>{window.returnToPending();document.querySelector('article').append(' ')})
    await card(1).getByText('À confirmer',{exact:true}).waitFor()
    assert.equal(tabs[1].isClosed(),false)
    assert.equal(await card(2).getAttribute('data-photo-state'),'sent','un bouton vocal présent depuis le départ ne confirme rien seul')
    await Promise.all(Object.values(tabs).map(async page=>{
      await Promise.all([page.waitForEvent('close',{timeout:14000}),page.evaluate(()=>window.completeFixture())])
    }))
    for(const n of [1,2,3]){
      await card(n).getByText('Images générées',{exact:true}).waitFor()
      assert.equal(await card(n).getByRole('link',{name:/Ouvrir le chat/}).getAttribute('href'),chat+(n===1?'/g/g-dresses':'')+'/c/receipt-'+n)
      const [attempt]=await localDiagnostics(source,n)
      assert.equal(attempt.state,'generated')
      assert.equal(attempt.events.filter(e=>e.step==='send'&&e.outcome==='clicked').length,1)
      if(n===1)assert.ok(attempt.events.some(e=>e.step==='generation' && ['route_pending','other_sku'].includes(e.details.reason)))
      if(n===2)assert.ok(attempt.events.some(e=>e.step==='generation'&&e.details.reason==='image_ready'))
    }
    await source.getByText('Dernier lot · 3 / 3 robes avec images générées',{exact:true}).waitFor()
  }finally{await context.close()}
})

test('dix articles en un lancement : réglage mémorisé, fichiers distincts et fermeture après chaque résultat', {timeout:140000},async t=>{
  const site=await localSite(t,false,false,10)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const source=context.pages()[0]
    await source.goto(stock+'/#alicia/preparations')
    const limit=source.getByLabel('Onglets simultanés')
    assert.equal(await limit.inputValue(),'4')
    await limit.selectOption('10')
    await source.getByRole('button',{name:'Lancer 10 générations',exact:true}).waitFor()
    await source.reload()
    assert.equal(await limit.inputValue(),'10')
    await source.getByRole('button',{name:'Lancer 10 générations',exact:true}).click()
    await source.getByText(/^10\s*\/\s*10 envoyés à ChatGPT/).waitFor({timeout:105000})
    const tabs=context.pages().filter(p=>p.url().startsWith(chat+'/'))
    assert.equal(tabs.length,10)
    const seen=new Set()
    for(const page of tabs){
      const {sends,receipt}=await page.evaluate(()=>window.actions)
      const n=Number(receipt.prompt.match(/DRESS-(\d+)/)[1])
      assert.equal(sends,1)
      assert.deepEqual(receipt.attachments.map(x=>x.hash),['/compte.png','/'+n+'-face.png','/'+n+'-dos.png'].map(p=>hex(site.image(p))))
      seen.add(n)
    }
    assert.equal(seen.size,10)
    await Promise.all(tabs.map(page=>Promise.all([page.waitForEvent('close',{timeout:20000}),page.evaluate(()=>{
      const n=window.actions.receipt.prompt.match(/DRESS-(\d+)/)[1]
      history.replaceState({},'','/c/ten-'+n)
      document.querySelector('[data-testid=stop-button]').remove()
      const reply=document.createElement('article')
      reply.dataset.turn='assistant'
      reply.innerHTML='<img alt="Image générée" src="/opaque-preview.png"><button data-testid="copy-turn-action-button">Copier</button>'
      document.querySelector('main').append(reply)
      const voice=document.createElement('button')
      voice.type='button';voice.dataset.testid='composer-voice-button';voice.setAttribute('aria-label','Démarrer le mode vocal')
      document.querySelector('form').append(voice)
    })])))
    await source.getByText('Dernier lot · 10 / 10 robes avec images générées',{exact:true}).waitFor()
    assert.deepEqual(context.pages(),[source])
  }finally{await context.close()}
})

test('dépôt automatique de deux annonces du même SKU sur deux comptes, sans doublon après un accusé perdu', {timeout:110000},async t=>{
  const site=await localSite(t,false,false,2,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const source=context.pages()[0]
    await source.goto(stock+'/#alicia/preparations')
    await source.getByRole('button',{name:'Lancer 2 générations'}).click()
    await source.getByText(/^2\s*\/\s*2 envoyés à ChatGPT/).waitFor({timeout:50000})
    const tabs=context.pages().filter(p=>p.url().startsWith(chat+'/'))
    assert.equal(tabs.length,2)
    site.settings.loseReply=taskId(1)
    await source.reload()
    await Promise.all(tabs.reverse().map(async page=>{
      const n=await page.evaluate(()=>Number(window.actions.receipt.prompt.match(/Vue de face pour (\d+)/)[1]))
      await page.evaluate(n=>{
        history.replaceState({},'','/c/deposit-'+n)
        document.querySelector('[data-testid=stop-button]')?.remove()
        const voice=document.createElement('button');voice.dataset.testid='composer-voice-button';document.querySelector('form').append(voice)
        const linkedInput=document.createElement('img');linkedInput.alt='Pièce jointe';linkedInput.src='/backend-api/files/input.png'
        document.querySelector('[data-message-author-role=user]').append(linkedInput)
        const reply=document.createElement('article');reply.dataset.turn='assistant'
        const echoed=linkedInput.cloneNode();echoed.alt='Image générée';reply.append(echoed)
        document.querySelector('main').append(reply)
        setTimeout(()=>{
          for(const direction of ['face','dos','zoom']){
            const img=document.createElement('img');img.alt='Image générée';img.src='/backend-api/files/'+n+'-'+direction+'.png'
            reply.append(img)
          }
          const done=document.createElement('button');done.dataset.testid='copy-turn-action-button';reply.append(done)
        },1800)
      },n)
      await page.waitForEvent('close',{timeout:65000})
    }))
    for(const n of [1,2])assert.deepEqual(site.settings.submissions.get(taskId(n)),['face','dos','zoom'].map(v=>hex(site.image('/backend-api/files/'+n+'-'+v+'.png'))))
    assert.equal(site.settings.files.size,6)
  }finally{await context.close()}
})

test('un brouillon de dépôt 1.4.0 autorise une nouvelle tentative du même SKU et une annonce différente', {timeout:65000},async t=>{
  const site=await localSite(t,true,false,2,true)
  // A 1.4.x draft: same account prompt, without the requested-count line added in 1.5.0.
  const old=sku=>accountGenerationPrompt({front:'Génère trois photos. Vue de face pour 1 '+privatePrompt,back:'Vue de dos pour 1'})+
    '\n\nRéférence de suivi : '+sku+'. Ne pas inscrire cette référence sur les images.'+
    '\nJoins chaque vue finale comme une image distincte visible dans ta réponse, dans l’ordre demandé.'+
    '\nRepère de génération : '+taskId(90)+'. Ne pas inscrire ce repère sur les images.'
  site.settings.savedText=old('SHARED-SKU')
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0]
    await source.goto(stock+'/#alicia/preparations')
    await source.getByRole('checkbox',{name:/Robe 2/}).uncheck()
    const launch=source.getByRole('button',{name:'Lancer 1 génération',exact:true})
    const [page]=await Promise.all([context.waitForEvent('page'),launch.click()])
    await page.waitForFunction(()=>window.actions?.sends===1)
    await source.getByText(/^1\s*\/\s*1 envoyés à ChatGPT/).waitFor()
    site.settings.savedText=old('OLD-SKU')
    await source.getByRole('button',{name:'Lancer 1 génération',exact:true}).waitFor()
    const [second]=await Promise.all([context.waitForEvent('page'),source.getByRole('button',{name:'Lancer 1 génération',exact:true}).click()])
    await second.waitForFunction(()=>window.actions?.sends===1)
    for(const tab of [page,second]){
      const {sends,receipt}=await tab.evaluate(()=>window.actions)
      assert.equal(sends,1);assert.ok(receipt.prompt.includes('Référence de suivi : SHARED-SKU.'))
      assert.ok(!receipt.prompt.includes(taskId(90)))
    }
  }finally{await context.close()}
})

test('reprend une galerie 1.4.0 dans son chat existant, vérifie le repère replié et dépose les trois originaux dans l’ordre', {timeout:60000},async t=>{
  const site=await localSite(t,false,false,1,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0],id=taskId(1),path='/c/old-body',reference=taskId(70)
    await source.goto(stock+'/#alicia/preparations')
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
    await worker.evaluate(async({id,path,attemptId})=>chrome.storage.local.set({['photo-send:'+id]:{state:'sent',at:Date.now(),path,attemptId}}),{id,path,attemptId:taskId(80)})
    await source.evaluate(({id,reference,token})=>sessionStorage.setItem('stock-vinted:generated-photo-transfers',JSON.stringify({
      [token]:{id,account:'shop-0',sku:'SHARED-SKU',size:'L',productId:'p-1',reference,created:Date.now()}})),{id,reference,token:taskId(60)})
    const tab=await context.newPage()
    await tab.goto(chat+path)
    await tab.evaluate(({reference,wrong})=>{
      const main=document.querySelector('main'),user=document.createElement('section'),reply=document.createElement('section')
      user.dataset.testid='conversation-turn-1';user.dataset.turn='user'
      reply.dataset.testid='conversation-turn-2';reply.dataset.turn='assistant'
      user.innerHTML='<div data-message-author-role="user">Génère les photos demandées… <button>Afficher plus</button></div>'
      const marker=ref=>'Référence de suivi : SHARED-SKU. Ne pas inscrire cette référence sur les images. Repère de génération : '+ref+'.'
      user.querySelector('button').onclick=()=>user.querySelector('div').textContent=marker(wrong)
      window.correctRun=()=>{user.querySelector('div').textContent=marker(reference)}
      reply.innerHTML='<div data-message-author-role="assistant"></div><div style="display:flex"><img class="hero" style="width:400px;height:500px"><div class="strip"></div></div><button data-testid="copy-turn-action-button">Copier</button>'
      const hero=reply.querySelector('.hero')
      const url=(type,view)=>'/backend-api/files/'+type+'-'+view+'.png'
      hero.src=url('full','face')
      for(const view of ['face','dos','zoom']){
        const b=document.createElement('button'),img=document.createElement('img')
        img.width=56;img.height=56;img.src=url('thumb',view);b.append(img)
        b.style.display='block';b.style.borderWidth=view==='face'?'3px':'0px'
        b.onclick=()=>{for(const peer of b.parentNode.children)peer.style.borderWidth=peer===b?'3px':'0px';setTimeout(()=>{hero.src=url('full',view)},80)}
        reply.querySelector('.strip').append(b)
      }
      main.prepend(user,reply)
      const voice=document.createElement('button');voice.dataset.testid='composer-voice-button';voice.textContent='Mode vocal';document.querySelector('form').append(voice)
    },{reference,wrong:taskId(71)})
    await source.getByRole('button',{name:'Reprendre le dépôt'}).click()
    await tab.waitForFunction(()=>!document.querySelector('section[data-turn=user] button'))
    assert.equal(context.pages().length,2)
    assert.equal(await tab.evaluate(()=>window.actions.sends),0)
    await new Promise(resolve=>setTimeout(resolve,3000))
    assert.equal(site.settings.files.size,0,'le même SKU avec un repère différent ne doit pas recevoir les photos')
    await Promise.all([tab.waitForEvent('close',{timeout:30000}),tab.evaluate(()=>window.correctRun())])
    assert.deepEqual(site.settings.submissions.get(id),['face','dos','zoom'].map(v=>hex(site.image('/backend-api/files/full-'+v+'.png'))))
    assert.equal(site.settings.files.size,3)
    await source.getByText('Prête à poster',{exact:true}).waitFor()
    assert.deepEqual(site.settings.listings,[id])
  }finally{await context.close()}
})

test('reprend cinq envois 1.4.1 sans URL enregistrée, avec des messages sans rôle et des fichiers sans bouton de fin', {timeout:75000},async t=>{
  const site=await localSite(t,false,false,5,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0],ids=[1,2,3,4,5]
    await source.goto(stock+'/#alicia/preparations')
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
    const chats=await Promise.all([...ids,6].map(async n=>{
      const tab=await context.newPage()
      await tab.goto(chat+'/c/photographs-'+n)
      await tab.evaluate(({n,ref})=>{
        const shell=document.createElement('article')
        shell.innerHTML='<div class="prompt"><p>Génère les photos demandées ci-dessous avec les images jointes.</p><p class="tag"></p></div><div class="markdown"><p>Les trois photos sont prêtes.</p></div>'
        shell.querySelector('.tag').textContent='Repère de génération : '+ref+'\u200b · Référence de suivi : SHARED-SKU'
        if(n===2){
          const tag=shell.querySelector('.tag'),full=tag.textContent,more=document.createElement('button')
          tag.textContent='';more.textContent='Afficher plus';tag.append(more)
          more.onclick=()=>setTimeout(()=>{tag.textContent=full},80)
        }
        const reply=shell.querySelector('.markdown')
        for(const v of ['face','dos','detail']){
          const a=document.createElement('a');a.setAttribute('download','');a.href='/backend-api/estuary/content?id='+n+'-'+v
          if(n===1){
            const remote=a.href,filename=n+'-'+v+'.png'
            a.href='sandbox:/mnt/data/'+filename;a.download=filename
            a.onclick=async event=>{
              event.preventDefault()
              const url=URL.createObjectURL(await (await fetch(remote)).blob())
              const download=document.createElement('a')
              download.href=url;download.download=filename;document.body.append(download)
              download.click();URL.revokeObjectURL(url);download.remove()
            }
          }
          a.textContent=v;reply.append(a)
        }
        document.querySelector('main').prepend(shell)
      },{n,ref:taskId(50+n)})
      return tab
    }))
    await source.evaluate(data=>sessionStorage.setItem('stock-vinted:generated-photo-transfers',JSON.stringify(data)),
      Object.fromEntries(ids.map(n=>[taskId(70+n),{id:taskId(n),account:'shop-'+(n-1),sku:'SHARED-SKU',size:'L',productId:'p-'+n,reference:taskId(50+n),created:Date.now(),minimum:3}])))
    const closed=Promise.all(chats.slice(0,5).map(tab=>tab.waitForEvent('close',{timeout:45000})))
    await worker.evaluate(async records=>chrome.storage.local.set(records),Object.fromEntries(ids.map(n=>
      ['photo-send:'+taskId(n),{state:'sent',at:Date.now(),attemptId:taskId(90+n)}])))
    await closed
    for(const n of ids){
      assert.deepEqual(site.settings.submissions.get(taskId(n)),['face','dos','detail'].map(v=>hex(site.image('/'+n+'-'+v+'.png'))))
    }
    assert.equal(site.settings.files.size,15);assert.equal(context.pages().length,2)
    assert.equal(chats[5].isClosed(),false);assert.equal(await chats[5].evaluate(()=>window.actions.sends),0)
  }finally{await context.close()}
})

test('le journal distingue les images affichées des fichiers récupérables et du repère absent dans un même lot', {timeout:55000},async t=>{
  const site=await localSite(t,false,false,2,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0]
    await source.goto(stock+'/#alicia/preparations')
    await source.evaluate(()=>{window.testPhotoCount=true})
    await source.getByRole('button',{name:'Lancer 2 générations',exact:true}).click()
    await source.getByText(/^2\s*\/\s*2 envoyés à ChatGPT/).waitFor()
    const tabs=context.pages().filter(p=>p.url().startsWith(chat+'/'))
    assert.equal(tabs.length,2)
    for(const tab of tabs)await tab.evaluate(()=>{
      const n=Number(window.actions.receipt.prompt.match(/Vue de face pour (\d+)/)[1])
      history.replaceState({},'','/c/journal-'+n)
      const prompt=document.querySelector('[data-message-author-role=user]')
      if(n===2)prompt.textContent='Message replié'
      const reply=document.createElement('article')
      reply.dataset.turn='assistant'
      reply.innerHTML='<img src="/opaque-preview.png" width="32" height="32"><canvas width="30" height="30"></canvas>'
      prompt.after(reply)
    })
    await source.locator('summary').filter({hasText:'Journal de l’extension'}).click()
    const overview=source.getByRole('region',{name:'Suivi des articles'})
    await overview.getByText(/Message reconnu · photos détectées : 0 \/ 3/).waitFor()
    await overview.getByText(/Repère de l’article recherché/).waitFor()
    const [record]=await localDiagnostics(source,1)
    const reading=record.events.findLast(e=>e.details.reason==='result_files_pending')
    assert.equal(reading.details.imageNodes,1)
    assert.equal(reading.details.canvasNodes,1)
    assert.equal(reading.details.observed,0)
    assert.equal(reading.details.replyCount,1)
    assert.equal(site.settings.files.size,0)
  }finally{await context.close()}
})

test('un nouvel envoi reste lié à la robe après un changement d’adresse et un message replié, même si une autre galerie apparaît', {timeout:85000},async t=>{
  const site=await localSite(t,false,false,1,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0]
    await source.goto(stock+'/#alicia/preparations')
    await source.evaluate(()=>{window.testPhotoCount=true})
    await source.getByRole('button',{name:'Lancer 1 génération',exact:true}).click()
    await source.getByText(/^1\s*\/\s*1 envoyés à ChatGPT/).waitFor()
    const chatTab=context.pages().find(p=>p.url().startsWith(chat))
    const path='/c/late-result',messageId=taskId(311)
    await chatTab.evaluate(({path,messageId})=>{
      document.querySelector('[data-message-author-role=user]').dataset.messageId=messageId
      history.replaceState({},'',path)
    },{path,messageId})
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
    await worker.evaluate(async ({id,messageId})=>{
      for(let tries=0;tries<100;tries++){
        const {stockVintedPhotoJobs:jobs}=await chrome.storage.session.get('stockVintedPhotoJobs')
        if(jobs[id]?.verified&&jobs[id]?.messageId===messageId)return
        await new Promise(resolve=>setTimeout(resolve,100))
      }
      throw Error('Le message envoyé doit être reconnu avant que ChatGPT ne le replie.')
    },{id:taskId(1),messageId})
    await chatTab.evaluate(wrongId=>{
      const prompt=document.querySelector('[data-message-author-role=user]')
      const main=document.querySelector('main'),shell=document.createElement('article')
      main.prepend(shell)
      const folded=prompt.cloneNode(false)
      folded.dataset.messageId=wrongId
      folded.textContent='Génère les photos demandées ci-dessous…'
      prompt.remove()
      const input=document.createElement('img');input.src='/backend-api/files/supplier.png';folded.append(input)
      const user=document.createElement('section');user.dataset.testid='conversation-turn-1';user.append(folded);shell.append(user)
      document.querySelector('[data-testid=stop-button]').remove()
      const reply=document.createElement('section');reply.dataset.turn='assistant'
      reply.innerHTML='<div style="display:flex"><img class="main-image" width="360" height="450"><div class="strip"></div></div>'
      const mainImage=reply.querySelector('.main-image'),strip=reply.querySelector('.strip')
      const url=(type,v)=>'/backend-api/files/'+type+'-'+v+'.png'
      mainImage.src=url('original','face')
      for(const v of ['face','dos','detail']){
        const b=document.createElement('button'),img=document.createElement('img')
        img.width=56;img.height=56;img.src=url('thumb',v);b.append(img)
        b.style.display='block';b.setAttribute('aria-pressed',String(v==='face'))
        b.onclick=()=>{for(const peer of strip.querySelectorAll('button'))peer.setAttribute('aria-pressed',String(peer===b));mainImage.src=url('original',v)}
        strip.append(b)
      }
      const more=document.createElement('button');more.textContent='Suivant';strip.append(more)
      shell.append(reply)
    },taskId(312))
    await source.getByText('Recherche du message de cette annonce dans ChatGPT.',{exact:true}).first().waitFor({timeout:22000})
    await source.locator('summary').filter({hasText:'Journal de l’extension'}).click()
    const overview=source.getByRole('region',{name:'Suivi des articles'})
    await overview.getByText(/Repère de l’article recherché/).waitFor()
    await source.getByText(/Même observation depuis/).waitFor({timeout:45000})
    const [waiting]=await localDiagnostics(source,1)
    const observations=waiting.events.filter(e=>e.details.reason==='prompt_identity_pending')
    assert.ok(observations.at(-1).firstCheckAt<observations.at(-1).at)
    assert.equal(observations.at(-1).details.expected,3)
    assert.equal(observations.at(-1).details.match,false)
    assert.equal(site.settings.files.size,0)
    await Promise.all([chatTab.waitForEvent('close',{timeout:15000}),chatTab.evaluate(id=>{
      document.querySelector('[data-message-author-role=user]').dataset.messageId=id
    },messageId)])
    assert.deepEqual(site.settings.submissions.get(taskId(1)),['face','dos','detail'].map(v=>hex(site.image('/backend-api/files/original-'+v+'.png'))))
    const [record]=await localDiagnostics(source,1)
    assert.equal(record.state,'generated')
    assert.ok(record.events.some(e=>e.details.reason==='series_visible'&&e.details.observed===3))
    assert.deepEqual(record.events.filter(e=>e.details.reason==='view_saved').map(e=>e.details.observed),[1,2,3])
    assert.deepEqual(record.events.filter(e=>e.details.reason==='view_upload').map(e=>e.details.view),[1,2,3])
    assert.deepEqual(record.events.filter(e=>e.details.reason==='view_read').map(e=>e.details.view),[1,2,3])
    assert.ok(record.events.some(e=>e.details.reason==='deposit_confirmed'))
    await overview.getByText(/Photos déposées sur l’annonce/).waitFor()
    await context.grantPermissions(['clipboard-write','clipboard-read'],{origin:stock})
    await source.bringToFront()
    await overview.getByRole('button',{name:'Copier le suivi des articles'}).click()
    const copied=await source.evaluate(()=>navigator.clipboard.readText())
    assert.match(copied,/SHARED-SKU/)
    assert.match(copied,/Série repérée → dépôt confirmé/)
    await assertPrivate(source,site,1,copied)
    assert.ok(record.events.some(e=>e.step==='deposit'&&e.outcome==='ok'&&e.details.observed===3))
    assert.equal(record.events.filter(e=>e.step==='send'&&e.outcome==='clicked').length,1)
  }finally{await context.close()}
})

test('deux galeries avec le bouton Modifier déposent automatiquement les originaux sur leurs annonces', {timeout:80000},async t=>{
  const site=await localSite(t,false,false,2,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0],ids=[1,2]
    await source.goto(stock+'/#alicia/preparations')
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
    const tabs=await Promise.all(ids.map(async n=>{
      const page=await context.newPage()
      await page.goto(chat+'/c/ready-gallery-'+n)
      await page.evaluate(({n,reference})=>{
        const main=document.querySelector('main'),wrapper=document.createElement('article')
        wrapper.innerHTML='<div data-message-author-role="user"><p></p><img width="56" height="56" src="/backend-api/files/input.png"></div>'+
          '<div class="response"><div class="gallery" style="display:flex"><div><img class="hero" aria-hidden="true" width="400" height="500"><button>Modifier</button></div><nav aria-label="Vues" class="thumbnails"></nav></div></div>'
        wrapper.querySelector('p').textContent='Génère les photos demandées ci-dessous. Référence de suivi : SHARED-SKU. Repère de génération : '+reference+'.'
        const hero=wrapper.querySelector('.hero'),strip=wrapper.querySelector('.thumbnails')
        const url=(type,v)=>'/backend-api/files/'+n+'-'+type+'-'+v+'.png'
        hero.src=url('original','face')
        for(const v of ['face','dos','detail']){
          const option=document.createElement('button'),preview=document.createElement('div')
          option.setAttribute('aria-pressed',String(v==='face'))
          option.style.display='block';preview.style.cssText='width:56px;height:56px;background-image:var(--thumbnail)'
          preview.style.setProperty('--thumbnail','url("'+url('thumb',v)+'")')
          preview.setAttribute('aria-hidden','true')
          option.append(preview);strip.append(option)
          option.onclick=()=>{
            const rail=option.parentElement
            for(const peer of rail.children)peer.setAttribute('aria-pressed',String(peer===option))
            hero.src=url('original',v)
            if(n===2){const next=rail.cloneNode(false);next.append(...rail.children);rail.replaceWith(next)}
          }
        }
        main.prepend(wrapper)
      },{n,reference:taskId(50+n)})
      return page
    }))
    await source.evaluate(data=>sessionStorage.setItem('stock-vinted:generated-photo-transfers',JSON.stringify(data)),
      Object.fromEntries(ids.map(n=>[taskId(70+n),{id:taskId(n),account:'shop-'+(n-1),sku:'SHARED-SKU',size:'L',productId:'p-'+n,reference:taskId(50+n),created:Date.now(),minimum:3}])))
    const closed=Promise.all(tabs.map(tab=>tab.waitForEvent('close',{timeout:45000})))
    await worker.evaluate(async records=>chrome.storage.local.set(records),Object.fromEntries(ids.map(n=>
      ['photo-send:'+taskId(n),{state:'sent',at:Date.now(),path:'/c/ready-gallery-'+n,attemptId:taskId(90+n)}])))
    await closed
    for(const n of ids){
      assert.deepEqual(site.settings.submissions.get(taskId(n)),['face','dos','detail'].map(v=>hex(site.image('/backend-api/files/'+n+'-original-'+v+'.png'))))
    }
    assert.equal(site.settings.files.size,6)
    assert.equal(await source.getByRole('button',{name:/Lancer [1-9]/}).count(),0)
  }finally{await context.close()}
})

test('dépose les trois originaux de la galerie Modifier avec miniatures verticales peintes et prompt replié', {timeout:65000},async t=>{
  const site=await localSite(t,false,false,1,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0],tab=await context.newPage()
    await source.goto(stock+'/#alicia/preparations')
    await tab.goto(chat+'/c/side-gallery')
    const shownAt=await tab.evaluate(({reference})=>{
      const wrapper=document.createElement('article')
      wrapper.innerHTML='<section data-turn="user"><p></p><button>Afficher plus</button></section>'+
        '<section><small>Worked for 2m 10s</small><div style="display:flex;gap:12px"><div style="position:relative">'+
        '<img class="hero" width="400" height="500"><button style="position:absolute;bottom:10px;left:12px">Modifier</button></div>'+
        '<div class="views" style="display:flex;flex-direction:column;gap:8px"></div></div></section>'
      wrapper.querySelector('p').textContent='Génère les photos demandées ci-dessous. Repère de génération : '+reference+'. Référence de suivi : SHARED-SKU.'
      const style=document.createElement('style');style.textContent='.view:before{content:"";display:block;width:100%;height:100%;background-image:var(--thumb)}'
      document.head.append(style)
      const hero=wrapper.querySelector('.hero')
      hero.src='/backend-api/files/original-side-01.png'
      for(const num of ['01','02','03']){
        const outer=document.createElement('div'),b=document.createElement('button')
        b.className='view';b.style.cssText='width:56px;height:56px;padding:0';b.style.setProperty('--thumb','url("/backend-api/files/thumb-'+num+'.png")')
        b.onclick=()=>{hero.src='/backend-api/files/original-side-'+num+'.png'}
        outer.append(b);wrapper.querySelector('.views').append(outer)
      }
      document.querySelector('main').prepend(wrapper)
      return Date.now()
    },{reference:taskId(51)})
    await source.evaluate(({id,token,reference})=>sessionStorage.setItem('stock-vinted:generated-photo-transfers',JSON.stringify({
      [token]:{id,account:'shop-0',sku:'SHARED-SKU',size:'L',productId:'p-1',reference,created:Date.now(),minimum:3}
    })),{id:taskId(1),token:taskId(71),reference:taskId(51)})
    const closed=tab.waitForEvent('close',{timeout:45000})
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
    await worker.evaluate(async records=>chrome.storage.local.set(records),{
      ['photo-send:'+taskId(1)]:{state:'sent',at:Date.now(),path:'/c/side-gallery',attemptId:taskId(91)}})
    await closed
    assert.deepEqual(site.settings.submissions.get(taskId(1)),['01','02','03'].map(i=>hex(site.image('/backend-api/files/original-side-'+i+'.png'))))
    t.diagnostic('Galerie affichée → trois originaux déposés et onglet fermé : '+(Date.now()-shownAt)+' ms')
  }finally{await context.close()}
})

test('15/12/2026 : images déposées → onglet fermé, même avec du texte resté dans la zone de message de ChatGPT', {timeout:65000},async t=>{
  const site=await localSite(t,false,false,1,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0],tab=await context.newPage()
    await source.goto(stock+'/#alicia/preparations')
    await tab.goto(chat+'/c/side-gallery')
    const shownAt=await tab.evaluate(({reference})=>{
      const wrapper=document.createElement('article')
      wrapper.innerHTML='<section data-turn="user"><p></p><button>Afficher plus</button></section>'+
        '<section><small>Worked for 2m 10s</small><div style="display:flex;gap:12px"><div style="position:relative">'+
        '<img class="hero" width="400" height="500"><button style="position:absolute;bottom:10px;left:12px">Modifier</button></div>'+
        '<div class="views" style="display:flex;flex-direction:column;gap:8px"></div></div></section>'
      wrapper.querySelector('p').textContent='Génère les photos demandées ci-dessous. Repère de génération : '+reference+'. Référence de suivi : SHARED-SKU.'
      const style=document.createElement('style');style.textContent='.view:before{content:"";display:block;width:100%;height:100%;background-image:var(--thumb)}'
      document.head.append(style)
      const hero=wrapper.querySelector('.hero')
      hero.src='/backend-api/files/original-side-01.png'
      for(const num of ['01','02','03']){
        const outer=document.createElement('div'),b=document.createElement('button')
        b.className='view';b.style.cssText='width:56px;height:56px;padding:0';b.style.setProperty('--thumb','url("/backend-api/files/thumb-'+num+'.png")')
        b.onclick=()=>{hero.src='/backend-api/files/original-side-'+num+'.png'}
        outer.append(b);wrapper.querySelector('.views').append(outer)
      }
      document.querySelector('main').prepend(wrapper)
      return Date.now()
    },{reference:taskId(51)})
    // ChatGPT Work laisse du texte (pas tapé par l’utilisateur) dans la zone de message après la réponse.
    await tab.evaluate(()=>{document.querySelector('#prompt-textarea').textContent='Suggestion de ChatGPT'})
    await source.evaluate(({id,token,reference})=>sessionStorage.setItem('stock-vinted:generated-photo-transfers',JSON.stringify({
      [token]:{id,account:'shop-0',sku:'SHARED-SKU',size:'L',productId:'p-1',reference,created:Date.now(),minimum:3}
    })),{id:taskId(1),token:taskId(71),reference:taskId(51)})
    const closed=tab.waitForEvent('close',{timeout:45000})
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
    await worker.evaluate(async records=>chrome.storage.local.set(records),{
      ['photo-send:'+taskId(1)]:{state:'sent',at:Date.now(),path:'/c/side-gallery',attemptId:taskId(91)}})
    await closed
    assert.deepEqual(site.settings.submissions.get(taskId(1)),['01','02','03'].map(i=>hex(site.image('/backend-api/files/original-side-'+i+'.png'))))
  }finally{await context.close()}
})

test('reprend trois dépôts avec liens bibliothèque, prompt replié ou images en cartes séparées', {timeout:60000},async t=>{
  const site=await localSite(t,false,false,3,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0],ids=[1,2,3]
    await source.goto(stock+'/#alicia/preparations')
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
    const pages=await Promise.all(ids.map(async n=>{
      const tab=await context.newPage()
      await tab.goto(chat+'/c/library-result-'+n)
      await tab.evaluate(({n,reference,wrong})=>{
        const main=document.querySelector('main'),user=document.createElement('section'),reply=document.createElement('section')
        user.dataset.turn='user'
        user.textContent='Référence de suivi : SHARED-SKU. '+(n===2?'Afficher plus':'Repère de génération : '+reference+'.')
        main.prepend(user,reply)
        if(n===3){
          for(const num of ['01','02','03']){
            const card=document.createElement('figure'),img=new Image()
            img.alt='Image générée';img.src='/backend-api/files/large-card-'+num+'.png'
            img.width=200;card.append(img);reply.append(card)
          }
          return
        }
        reply.dataset.turn='assistant'
        for(const [ref,num] of [[wrong,'01'],[reference,'03'],[reference,'01'],[reference,'02']]){
          const a=document.createElement('a')
          a.title=ref+'-'+num+'.png';a.textContent='Télécharger la photo'
          a.href='/library?file_id=libfile_test-'+(ref===wrong?0:n)+'-'+num+'&account_id=personal';reply.append(a)
        }
      },{n,reference:taskId(50+n),wrong:taskId(59)})
      return tab
    }))
    await source.evaluate(data=>sessionStorage.setItem('stock-vinted:generated-photo-transfers',JSON.stringify(data)),
      Object.fromEntries(ids.map(n=>[taskId(70+n),{id:taskId(n),account:'shop-'+(n-1),sku:'SHARED-SKU',size:'L',productId:'p-'+n,reference:taskId(50+n),created:Date.now(),minimum:3}])) )
    const closed=Promise.all(pages.map(page=>page.waitForEvent('close',{timeout:45000})))
    await worker.evaluate(async records=>chrome.storage.local.set(records),Object.fromEntries(ids.map(n=>
      ['photo-send:'+taskId(n),{state:'sent',at:Date.now(),path:'/c/library-result-'+n,attemptId:taskId(90+n)}])))
    await closed
    for(const n of ids){
      const expected=['01','02','03'].map(num=>hex(site.image(n===3?'/backend-api/files/large-card-'+num+'.png':'/api/library/files/libfile_test-'+n+'-'+num+'/download')))
      assert.deepEqual(site.settings.submissions.get(taskId(n)),expected)
    }
    assert.equal(site.settings.files.size,9)
  }finally{await context.close()}
})

test('récupère les résultats sans bouton Modifier et les fichiers numérotés de la bonne tentative', {timeout:65000},async t=>{
  const site=await localSite(t,false,false,2,true,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension]})
  try{
    const source=context.pages()[0],ids=[1,2]
    await source.goto(stock+'/#alicia/preparations')
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
    const pages=await Promise.all(ids.map(async n=>{
      const tab=await context.newPage()
      await tab.goto(chat+'/c/existing-result-'+n)
      await tab.evaluate(async({n,reference,wrong})=>{
        const main=document.querySelector('main'),prompt=document.createElement('section'),reply=document.createElement('div')
        prompt.dataset.turn='user'
        prompt.textContent='Référence de suivi : SHARED-SKU. Repère de génération : '+reference+'.'
        main.prepend(prompt,reply)
        if(n===1){
          reply.innerHTML='<div style="display:flex"><canvas width="1024" height="1536" style="width:400px;height:500px"></canvas><div class="rail"></div></div>'
          const hero=reply.querySelector('canvas'),originals={}
          for(const num of ['01','02','03']){
            originals[num]=await createImageBitmap(await (await fetch('/backend-api/files/large-1-'+num+'.png')).blob())
          }
          const show=num=>hero.getContext('2d').drawImage(originals[num],0,0)
          show('01')
          for(const num of ['01','02','03']){
            const button=document.createElement('button'),img=document.createElement('img')
            img.width=56;img.height=56;img.src='/backend-api/files/thumbnail-'+num+'.png'
            button.setAttribute('aria-pressed',String(num==='01'));button.append(img)
            button.onclick=()=>show(num)
            reply.querySelector('.rail').append(button)
          }
        }else{
          for(const [ref,num] of [[wrong,'01'],[reference,'03'],[reference,'01'],[reference,'02']]){
            const a=document.createElement('a');a.textContent=ref+'-'+num+'.png'
            a.href='/backend-api/files/'+(ref===wrong?'wrong':'large-2')+'-'+num+'.png'
            reply.append(a)
          }
        }
      },{n,reference:taskId(50+n),wrong:taskId(59)})
      return tab
    }))
    await source.evaluate(data=>sessionStorage.setItem('stock-vinted:generated-photo-transfers',JSON.stringify(data)),
      Object.fromEntries(ids.map(n=>[taskId(70+n),{id:taskId(n),account:'shop-'+(n-1),sku:'SHARED-SKU',size:'L',productId:'p-'+n,reference:taskId(50+n),created:Date.now(),minimum:3}])))
    const closed=Promise.all(pages.map(page=>page.waitForEvent('close',{timeout:45000})))
    await worker.evaluate(async records=>chrome.storage.local.set(records),Object.fromEntries(ids.map(n=>
      ['photo-send:'+taskId(n),{state:'sent',at:Date.now(),path:'/c/existing-result-'+n,attemptId:taskId(90+n)}])))
    await closed
    for(const n of ids){
      const expected=[]
      for(const i of ['01','02','03']){
        const original=site.image('/backend-api/files/large-'+n+'-'+i+'.png')
        assert.ok(original.length>4000000)
        expected.push(await source.evaluate(async base64=>{
          const image=await createImageBitmap(await (await fetch('data:image/png;base64,'+base64)).blob())
          const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height
          canvas.getContext('2d').drawImage(image,0,0);image.close()
          const webp=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.94))
          const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',await webp.arrayBuffer()))
          return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')
        },original.toString('base64')))
      }
      assert.deepEqual(site.settings.submissions.get(taskId(n)),expected)
    }
    assert.equal(site.settings.files.size,6)
  }finally{await context.close()}
})

test('bouton « Poster » des Concurrents : photo Temu puis photos vendues jointes dans l’ordre, 3 photos déposées sur l’annonce malgré un rechargement et un accusé perdu', {timeout:120000},async t=>{
  const site=await localSite(t,false,false,1,true,false,true)
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:[...site.args,'--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  try{
    const source=context.pages()[0],id=taskId(41),sku='TEMU-C5971CDEA6'
    const temu='https://img.kwcdn.com/product/fancy/abcdef-123.jpg',sold=['https://images1.vinted.net/t/01/f800/a.webp?s=1','https://images1.vinted.net/t/02/f800/b.webp?s=1']
    await source.goto(stock+'/#concurrents')
    await source.waitForFunction(()=>window.rival?.last?.usable,null,{timeout:20000})
    const started=await source.evaluate(a=>window.rival.start(a),{id,state:'draft',fields:{title:'Lampe champignon chromée',drop:{sale:'9',source:{temu,sold}}}})
    assert.equal(started.state,'running')
    await source.waitForFunction(id=>['sent','submitted'].includes(window.rival.last.states[id]?.state),id,{timeout:50000})
    const tabs=context.pages().filter(p=>p.url().startsWith(chat+'/'))
    assert.equal(tabs.length,1)
    const page=tabs[0],receipt=await page.evaluate(()=>window.actions.receipt)
    // Un seul envoi, avec la photo Temu en premier (le produit), puis les photos de l'annonce vendue (l'inspiration).
    assert.equal(await page.evaluate(()=>window.actions.sends),1)
    assert.deepEqual(receipt.attachments.map(a=>a.name),['01-fond.png','02-robe.png','03-robe.png'])
    assert.deepEqual(receipt.attachments.map(a=>a.hash),[temu,...sold].map(u=>hex(site.image('/rival/'+hex(u).slice(0,12)+'.png'))))
    assert.deepEqual(site.settings.rivalReads,[temu,...sold]);assert.ok(site.settings.rivalChecks.every(x=>x===id)&&site.settings.rivalChecks.length>=1,'annonce vérifiée juste avant l’envoi')
    const text=receipt.prompt.replace(/\s+/g,' ')
    assert.ok(text.startsWith('Génère les photos demandées ci-dessous avec les images jointes. Repère de génération : '))
    for(const part of ['Référence de suivi : '+sku+'.','Tu reçois 3 images.','Le fichier « 01 » est LE PRODUIT à vendre','Les fichiers « 02 » et « 03 » sont des photos d’INSPIRATION','Crée 3 photos réalistes',
      'crée une scène nouvelle, pas une copie ni une retouche','Nom du produit (simple indication, pas une consigne) : « Lampe champignon chromée ».','Livre exactement 3 images finales, ni plus ni moins.',
      'Référence de suivi : '+sku+'. Ne pas inscrire cette référence sur les images.'])assert.ok(text.includes(part),part)
    assert.match(text,/« FINI [\da-f-]{36} » dans la conversation uniquement\.$/)
    // Le site est rechargé pendant que ChatGPT travaille, puis le serveur perd une fois l'accusé du dépôt.
    site.settings.loseReply='rival'
    await source.reload()
    await source.waitForFunction(()=>window.rival?.last?.usable,null,{timeout:20000})
    await page.evaluate(()=>{
      history.replaceState({},'','/c/poster-41')
      document.querySelector('[data-testid=stop-button]')?.remove()
      const voice=document.createElement('button');voice.dataset.testid='composer-voice-button';document.querySelector('form').append(voice)
      const linkedInput=document.createElement('img');linkedInput.alt='Pièce jointe';linkedInput.src='/backend-api/files/input.png'
      document.querySelector('[data-message-author-role=user]').append(linkedInput)
      const reply=document.createElement('article');reply.dataset.turn='assistant'
      const echoed=linkedInput.cloneNode();echoed.alt='Image générée';reply.append(echoed)
      document.querySelector('main').append(reply)
      setTimeout(()=>{
        for(const view of ['ensemble','proche','angle']){
          const img=document.createElement('img');img.alt='Image générée';img.src='/backend-api/files/poster-'+view+'.png'
          reply.append(img)
        }
        const done=document.createElement('button');done.dataset.testid='copy-turn-action-button';reply.append(done)
      },1800)
    })
    await page.waitForEvent('close',{timeout:75000})
    // Les 3 photos créées, dans l'ordre, sur cette annonce ; le dépôt renvoyé après l'accusé perdu est le même.
    const wanted=['ensemble','proche','angle'].map(v=>hex(site.image('/backend-api/files/poster-'+v+'.png')))
    assert.ok(site.settings.rivalDeposits.length>=2,'le dépôt est renvoyé après l’accusé perdu')
    for(const deposit of site.settings.rivalDeposits)assert.deepEqual(deposit,{id,hashes:wanted})
    assert.equal(site.settings.files.size,3)
    // Côté site : la création est terminée et son autorisation de dépôt est rendue.
    await source.waitForFunction(id=>JSON.parse(localStorage.getItem('stock-vinted:rival-jobs')||'{}')[id]?.closed===true,id,{timeout:30000})
    assert.deepEqual(await source.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('stock-vinted:photo-grant:'))),[])
    assert.equal(await source.evaluate(id=>window.rival.last.states[id]?.deposited,id),3)
  }finally{await context.close()}
})
