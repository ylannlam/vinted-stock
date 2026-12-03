import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {createCanvas} from '@napi-rs/canvas'

const root=fileURLToPath(new URL('../',import.meta.url))
const extension=fileURLToPath(new URL('../extensions/chat-photo/',import.meta.url))
const {chromium}=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))('playwright-core')
const stock='https://vinted-stock.vercel.app'
const chat='https://chatgpt.com'
const hex=data=>createHash('sha256').update(data).digest('hex')

async function siteBundle(){
  const {outputFiles}=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import PhotoRobot from './src/components/PhotoRobot.jsx'
      const rows=Array.from({length:7},(_,i)=>({id:'c5971cde-a614-49cb-865d-00000000000'+(i+1),sku:'DRESS-'+(i+1),
        product:{title:'Robe '+(i+1)},size_label:'L'}))
      const getTask=async id=>{
        const n=id.slice(-1),blocked=n==='6'||(n==='7'&&window.priceChanged)
        return {size:'L',sku:'DRESS-'+n,rule_reason:blocked?'ceiling':null,rule_warning:blocked?(n==='6'?'Prix trop élevé':'Prix révisé à 27 €'):null,
          verified_purchase_price:blocked?null:21,product:{photo_url:'https://img.ltwebstatic.com/'+n+'-face.png',
          photos:['https://img.ltwebstatic.com/'+n+'-face.png','https://img.ltwebstatic.com/'+n+'-dos.png']}}
      }
      const getResources=async id=>({background:'/compte.png',front:'Vue de face pour '+id.slice(-1),back:'Vue de dos pour '+id.slice(-1)})
      createRoot(document.querySelector('main')).render(<PhotoRobot rows={rows} getTask={getTask} getResources={getResources}/>)
    `},
    bundle:true,write:false,jsx:'automatic',define:{'import.meta.env':'{}'},
    plugins:[{name:'fixture-api',setup(b){
      b.onResolve({filter:/\.\.\/lib\/api$/},()=>({path:'test-api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function authenticatedFetch(){ throw Error("Photos doivent provenir de la fixture") }'}))
    }}],
  })
  return outputFiles[0].contents
}

function composerPage(compact){
  const fileInput='<input hidden type="file" multiple accept="image/*">'
  return `<!doctype html><meta charset="utf-8"><main><form>
  <button type="button" id="level" aria-haspopup="menu" ${compact?'hidden':''}>High</button>
  <section id="levels" role="menu" hidden><button type="button" role="menuitemradio">Extra High</button></section>
  <div id="prompt-textarea" contenteditable="true" class="ProseMirror" role="textbox"></div>
  ${compact?'':fileInput}<section id="gallery"></section>
  <button type="button" data-testid="send-button">Envoyer</button>
  </form></main>${compact?fileInput:''}<script>
  window.actions={attachments:[],sends:0};
  const form=document.querySelector('form'),level=document.querySelector('#level'),editor=document.querySelector('#prompt-textarea');
  editor.style.minHeight='28px';
  level.onclick=()=>document.querySelector('#levels').hidden=false;
  document.querySelector('[role=menuitemradio]').onclick=()=>{level.textContent='Extra High';document.querySelector('#levels').hidden=true};
  document.querySelector('input').onchange=async e=>{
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
  document.querySelector('[data-testid=send-button]').onclick=()=>window.actions.sends++;
  form.addEventListener('submit',e=>{e.preventDefault();window.actions.sends++});
  editor.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey)window.actions.sends++});
  </script>`
}
const checkpointPage=`<!doctype html><meta charset="utf-8"><title>Un instant…</title>
  <main><label><input id="human" type="checkbox">Vérifiez que vous êtes humain.</label></main>
  <script>window.touches=0;document.addEventListener('click',()=>window.touches++,true);</script>`

test('navigateur sans extension : installation proposée depuis la page de préparation',async()=>{
  const bundle=await siteBundle()
  const browser=await chromium.launch({executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),headless:true})
  try{
    const page=await browser.newPage()
    await page.route('**/*',route=>{
      const {origin,pathname}=new URL(route.request().url())
      if(origin!==stock)return route.abort()
      return route.fulfill(pathname==='/bundle.js'
        ?{contentType:'application/javascript',body:Buffer.from(bundle)}
        :{contentType:'text/html',body:'<main></main><script src="/bundle.js"></script>'})
    })
    await page.goto(stock+'/#alicia/preparations')
    await page.locator('a[href="/downloads/extension-photos-chatgpt.zip"]').waitFor({state:'attached'})
    assert.equal(await page.getByRole('button',{name:'Préparer 4 chats'}).count(),0)
    assert.equal(page.context().pages().length,1)
  }finally{await browser.close()}
})

test('extension MV3 installée : quatre brouillons dans les bons chats, prix filtrés et envoi manuel', {timeout:140000},async()=>{
  const bundle=await siteBundle()
  // An empty userDataDir creates a disposable browser profile. Real user cookies are never used.
  const context=await chromium.launchPersistentContext('',{
    executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),channel:'chromium',headless:true,
    args:['--disable-extensions-except='+extension,'--load-extension='+extension],
  })
  const images=new Map()
  const image=name=>{
    if(!images.has(name)){
      const canvas=createCanvas(8,12),g=canvas.getContext('2d')
      g.fillStyle='#'+hex(name).slice(0,6);g.fillRect(0,0,8,12)
      images.set(name,canvas.toBuffer('image/png'))
    }
    return images.get(name)
  }
  try{
    let checkpoint=false,compact=false
    // Intercept every web request, including first navigations of extension-created tabs.
    await context.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin===stock&&url.pathname==='/bundle.js')return route.fulfill({contentType:'application/javascript',body:Buffer.from(bundle)})
      if((url.origin===stock||url.origin==='https://img.ltwebstatic.com')&&url.pathname.endsWith('.png'))return route.fulfill({contentType:'image/png',body:image(url.pathname),headers:{'Access-Control-Allow-Origin':'*'}})
      if(url.origin===stock)return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main></main><script src="/bundle.js"></script>'})
      if(url.origin===chat)return route.fulfill({contentType:'text/html',body:checkpoint?checkpointPage:composerPage(compact)})
      return route.abort()
    })
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:10000})
    assert.match(worker.url(),/^chrome-extension:\/\//)
    const stockPage=context.pages()[0]
    // A real, unrelated chat must remain untouched. Only assigned destination tabs may claim jobs.
    const unrelated=await context.newPage()
    await unrelated.goto(chat)
    await unrelated.locator('#prompt-textarea').fill('Brouillon personnel')
    await stockPage.goto(stock+'/#alicia/preparations')
    await stockPage.getByRole('button',{name:'Préparer 4 chats'}).click()
    await stockPage.getByText(/^4\s*\/\s*4 chats prêts/).waitFor({timeout:70000})
    const destinations=context.pages().filter(p=>p.url().startsWith(chat+'/')&&p!==unrelated)
    assert.equal(destinations.length,4)
    const verified=[]
    for(const p of destinations){
      const result=await p.evaluate(()=>({...window.actions,level:document.querySelector('#level').textContent,
        prompt:document.querySelector('#prompt-textarea').innerText}))
      const sku=result.prompt.match(/DRESS-(\d)/)?.[1]
      assert.ok(sku,'le prompt identifie la robe')
      verified.push(sku)
      assert.ok(result.prompt.includes('Vue de face pour '+sku)&&result.prompt.includes('Vue de dos pour '+sku))
      assert.equal(result.level,'Extra High')
      assert.equal(result.sends,0)
      assert.deepEqual(result.attachments.map(x=>x.name),['01-fond.png','02-robe.png','03-robe.png'])
      assert.deepEqual(result.attachments.map(x=>x.hash),['/compte.png','/'+sku+'-face.png','/'+sku+'-dos.png'].map(p=>hex(image(p))))
    }
    assert.deepEqual(verified.sort(),['1','2','3','4'])
    assert.equal(await unrelated.locator('#prompt-textarea').innerText(),'Brouillon personnel')
    assert.deepEqual(await unrelated.evaluate(()=>window.actions),{attachments:[],sends:0})
    const total=context.pages().length
    await stockPage.reload()
    const second=stockPage.getByRole('button',{name:'Préparer 3 chats'})
    await second.waitFor()
    assert.equal(context.pages().length,total)
    // The sixth price is over the cap at selection. The fifth and seventh reach a local checkpoint.
    checkpoint=true
    const opened=new Promise(resolve=>{
      const pages=[]
      function collect(p){
        pages.push(p)
        if(pages.length===2){context.off('page',collect);resolve(pages)}
      }
      context.on('page',collect)
    })
    const [paused]=await Promise.all([opened,second.click()])
    await Promise.all(paused.map(p=>p.locator('#human').waitFor()))
    await stockPage.getByText(/Prix trop élevé/).first().waitFor()
    assert.equal(context.pages().length,total+2)
    for(const p of paused){
      assert.equal(await p.locator('#human').isChecked(),false)
      assert.equal(await p.evaluate(()=>window.touches),0)
    }
    // While both chats wait, the seventh price increases. The local server then serves the
    // compact editor: the single image input is outside the form and filenames are plain text.
    await stockPage.evaluate(()=>{window.priceChanged=true})
    checkpoint=false;compact=true
    await Promise.all(paused.map(p=>p.reload()))
    await stockPage.getByText(/^1\s*\/\s*3 chats prêts/).waitFor({timeout:30000})
    await stockPage.getByText(/Prix révisé à 27 €/).first().waitFor()
    await stockPage.getByText(/Sélectionne « Très élevé \/ Extra High »/).waitFor()
    const drafts=await Promise.all(paused.map(p=>p.evaluate(()=>({...window.actions,prompt:document.querySelector('#prompt-textarea').innerText}))))
    const fifth=drafts.find(d=>d.prompt.includes('DRESS-5')),seventh=drafts.find(d=>!d.prompt.trim())
    assert.ok(fifth&&seventh)
    assert.deepEqual(fifth.attachments.map(x=>x.name),['01-fond.png','02-robe.png','03-robe.png'])
    assert.deepEqual(seventh.attachments,[])
    assert.ok(drafts.every(d=>d.sends===0))
  }finally{await context.close()}
})
