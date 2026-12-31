import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'
import postcss from 'postcss'

test('les liens de vente occupent une zone cliquable continue si leur texte revient à la ligne',async()=>{
  const files={
    'ShopBoard.css':['.shop-cart .shop-alert a','.shop-cart-row details a'],
    'Packing.css':['.pack-line a'],
    'SkuActivity.css':['.sku-line a']
  }
  for(const [file,selectors] of Object.entries(files)){
    const css=postcss.parse(await readFile(new URL('../src/components/'+file,import.meta.url),'utf8'))
    for(const selector of selectors){
      let display
      css.walkRules(rule=>{if(rule.selectors.includes(selector))rule.walkDecls('display',decl=>{display=decl.value})})
      assert.ok(['block','inline-block','flex','inline-flex'].includes(display),selector)
    }
  }
})

test('dressing, sélection, fiches à imprimer et bordereaux sur demande',async()=>{
  const rootDir=fileURLToPath(new URL('..',import.meta.url))
  const result=await build({stdin:{contents:"export {default as Wardrobe} from './src/components/Wardrobe';export {default as SalesDesk} from './src/components/SalesDesk'",resolveDir:rootDir},
    bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'private-board',setup(b){
      b.onResolve({filter:/^\.\.\/lib\/logisticsRequest$/},()=>({path:'logistics',namespace:'parcel-mock'}))
      b.onLoad({filter:/.*/,namespace:'parcel-mock'},()=>({contents:"export const logisticsRequest=async p=>p.view==='arrivals'?{rows:[{sale:'c1',sale_line:'v',state:'arrived',location:'B3'}]}:({pieces:[]})"}))
      b.onResolve({filter:/^\.\.\/lib\/scalency$/},()=>({path:'scalency',namespace:'mock'}))
      b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:"export const query=(...args)=>globalThis.shopExample.query(...args);export const act=(...args)=>globalThis.shopExample.write(...args);export const formatDate=v=>v||'—'"}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{act}=React,{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootDir);mod._compile(result.outputFiles[0].text,fileURLToPath(import.meta.url))
  const root=createRoot(document.getElementById('root')),reads=[]
  const board={drafts:[],emptyOrders:[],groups:[{sku:'TEST-4',key:'test-4',title:'Robe test',sales:[{account:'Exemple',stage:'pending',date:'2026-11-03',qty:1,title:'Robe test'}],listings:[{id:'19',account:'Exemple',status:'en ligne',title:'Robe test',photo:'https://example.org/test.jpg',price:32,views:0,favourites:2}]}],
    sales:[{id:'c3',account:'Exemple',date:'2026-10-12T08:30:00Z',deadline:'2026-10-13',state:'ready',status:'label_sent',hasLabel:false,lines:[{id:'x',title:'Vente du matin'}]},
      {id:'c1',account:'Exemple',title:'Vente',date:'2026-10-12T15:40:00Z',deadline:'2026-10-15',state:'ready',status:'label_sent',hasLabel:true,lines:[{id:'v',sku:'TEST-4',title:'Robe test'}]},
      {id:'c2',account:'Exemple',date:'2026-10-12',state:'cancelled',status:'cancelled',hasLabel:true,lines:[{id:'w',title:'Vente annulée'}]}]}
  globalThis.shopExample={query:async(view)=>{reads.push(view);if(view==='shop-board')return {...board};if(view==='shop-refresh')return {skipped:true};throw Error('indisponible')}}
  const copies=[]
  const originalClipboard=Object.getOwnPropertyDescriptor(navigator,'clipboard')
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{copies.push(value)}}})
  const click=async(node)=>{assert.ok(node);await act(async()=>{node.click()})}
  const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text))
  try{
    await act(async()=>root.render(React.createElement(mod.exports.Wardrobe,{params:{},admin:true})))
    assert.equal(document.querySelector('.shop-filterbar select option[selected]').textContent,'Tous les comptes')
    assert.equal(document.querySelector('.shop-card .shop-sku').textContent,'SKU TEST-4')
    assert.equal(document.querySelector('.shop-card img').getAttribute('src'),'https://example.org/test.jpg')
    await click(document.querySelector('.shop-card .shop-copy'))
    assert.deepEqual(copies,['TEST-4']);assert.equal(document.querySelector('.shop-copy').textContent,'Copié !')
    assert.equal(document.querySelector('[role=dialog]'),null)
    assert.ok(!document.querySelector('.shop-check input').checked)
    await click(button('Masquées'));assert.equal(document.querySelectorAll('.shop-card').length,0)
    await click(button('En ligne'));assert.equal(document.querySelectorAll('.shop-card').length,1)
    await click(button('Robe test'));assert.ok(document.querySelector('[role=dialog] a[href^="#dressing/sku"]'))
    await click(document.querySelector('[role=dialog] .shop-copy'));assert.deepEqual(copies,['TEST-4','TEST-4'])
    await click(button('Fermer'))
    board.groups.push(
      {key:'stock-seul',sku:'STOCK-SEUL',title:'Veste en vitrine',listings:[{account:'Exemple',id:'20',title:'Veste en vitrine',status:'en ligne'}],sales:[]},
      {key:'',sku:'',title:'Sans référence',listings:[{account:'Exemple',id:'21',title:'Invendue sans SKU',status:'en ligne'}],
        sales:[{account:'Exemple',id:'order-8',lineId:'line-8',title:'Vente à relier',date:'2026-11-08',qty:1,stage:'completed'}]})
    board.groups[0].sales[0].photo='https://example.org/sale.jpg'
    await act(async()=>root.render(React.createElement(mod.exports.Wardrobe,{params:{section:'sku'},admin:true})))
    assert.equal(document.querySelectorAll('.shop-rank-card').length,1)
    const rankCard=document.querySelector('.shop-grid .shop-rank-card')
    assert.equal(rankCard.querySelector('img').getAttribute('src'),'https://example.org/sale.jpg')
    assert.equal(rankCard.querySelector('.shop-units').textContent,'1 vendu')
    assert.match(rankCard.querySelector('.shop-sku').textContent,/TEST-4/)
    assert.deepEqual([...rankCard.querySelectorAll('dd')].map(node=>node.textContent),['0','1','1','1','2'])
    assert.match(rankCard.querySelector('.shop-rank-date').textContent,/3 nov\. 2026/)
    assert.match(document.querySelector('.shop-subheading').textContent,/1 article vendu avec SKU/)
    await click(button('Ventes à identifier (1)'))
    assert.match(document.querySelector('[role=dialog]').textContent,/Vente à relier/)
    assert.doesNotMatch(document.querySelector('[role=dialog]').textContent,/Invendue sans SKU/)
    await click(button('Associer un SKU'))
    assert.ok(document.querySelector('[role=dialog] datalist option[value="STOCK-SEUL"]'))
    await click(button('Fermer'))
    await click(rankCard.querySelector('.shop-copy'));assert.equal(document.querySelector('[role=dialog]'),null)
    await click(rankCard.querySelector('.shop-photo-open'));assert.ok(document.querySelector('[role=dialog]'))
    await click(button('Fermer'));await click(button('Tableau'))
    assert.match(document.querySelector('.shop-rank tbody').textContent,/TEST-4/)
    assert.equal(document.querySelectorAll('.shop-rank tbody tr').length,1)
    assert.deepEqual([...document.querySelectorAll('.shop-rank tbody td')].slice(0,3).map(td=>td.textContent),['1','0','1'])
    await click(button('Photos'));assert.ok(document.querySelector('.shop-rank-card .shop-photo'))
    const missingSku=board.groups.find(g=>!g.key)
    missingSku.listings.push({id:'22',account:'Exemple',accountId:'vt-88',status:'vendue',dressingSold:true,title:'Robe rouge à vérifier'},
      {id:'23',account:'Exemple',status:'vendue',dressingSold:true,title:'Robe noire annulée',orderInfo:{state:'cancelled'}},
      {id:'24',account:'Exemple',status:'vendue',dressingSold:true,title:'Veste rouge'})
    await act(async()=>root.render(React.createElement(mod.exports.Wardrobe,{params:{section:'vendues',q:'robe'},admin:true})))
    assert.equal(document.querySelectorAll('.shop-card').length,2)
    assert.match(document.querySelector('.shop-grid').textContent,/Commande annulée/)
    assert.match(document.querySelector('.shop-grid').textContent,/Commande à vérifier/)
    assert.doesNotMatch(document.querySelector('.shop-grid').textContent,/Robe test|Veste rouge/)
    await click(document.querySelector('[aria-label="Renseigner le SKU de Robe rouge à vérifier"]'))
    const field=document.querySelector('.shop-sku-form input')
    const {Simulate}=require('react-dom/test-utils')
    await act(async()=>{field.value='  SKU-22  ';Simulate.change(field)})
    globalThis.shopExample.write=async()=>{throw Error('Scalency indisponible')}
    const submit=()=>act(async()=>Simulate.submit(document.querySelector('.shop-sku-form')))
    await submit()
    assert.match(document.querySelector('.shop-sku-form [role=alert]').textContent,/indisponible/)
    assert.equal(field.value.trim(),'SKU-22')
    globalThis.shopExample.write=async(action,payload)=>{
      assert.equal(action,'listing-sku')
      assert.deepEqual(payload,{id:'22',accountId:'vt-88',sku:'SKU-22'})
      const listing=missingSku.listings.find(r=>r.id==='22')
      missingSku.listings=missingSku.listings.filter(r=>r!==listing)
      board.groups.push({key:'sku-22',sku:'SKU-22',listings:[listing],sales:[]})
      return {sku:'SKU-22',cachePending:false}
    }
    await submit()
    assert.equal(document.querySelector('[role=dialog]'),null)
    assert.match(document.querySelector('.shop-grid').textContent,/SKU-22/)
    assert.match(document.querySelector('.shop-sku-notice').textContent,/enregistré sur Scalency/)
    await act(async()=>root.render(React.createElement(mod.exports.SalesDesk,{params:{}})))
    const packed=[],tabs=()=>[...document.querySelectorAll('.pack-tabs a')].slice(1).map(a=>a.textContent)
    globalThis.shopExample.write=async(action,fields)=>{packed.push([action,fields]);const s=board.sales.find(x=>x.id===fields.id);s.localPacked=action==='pack'?'2026-10-13T08:00:00Z':undefined;return {packed:action==='pack',local:true}}
    assert.deepEqual(tabs(),['1À emballer','0Emballées','1Sans bordereau'])
    assert.equal(document.querySelectorAll('.pack-row').length,1)
    // Refonte épurée : la première case ouvre le panier, les plus récentes sont en haut, le tri est dans le menu « ⋯ ».
    assert.equal(document.querySelector('.pack-tabs a').getAttribute('href'),'#ventes/panier')
    assert.equal(button('Plus récentes en premier').getAttribute('aria-pressed'),'true')
    assert.match(document.querySelector('.pack-sale').textContent,/17:40/)
    assert.match(document.querySelector('.pack-state').textContent,/Robe livrée.*À envoyer avant le/)
    assert.doesNotMatch(document.querySelector('.pack-work').textContent,/en retard/i,'la date limite se dit sans « en retard »')
    assert.equal(document.querySelectorAll('.pack-actions>button').length,1,'un seul bouton par ligne')
    assert.match(document.querySelector('.pack-rack').textContent,/Emplacement B3/)
    assert.equal(document.querySelector('.pack-line a').getAttribute('href'),'#ventes?id=c1&account=Exemple')
    await click(button('Copier le SKU'));assert.deepEqual(copies,Array(4).fill('TEST-4'))
    assert.match(document.querySelector('.pack-state [role=status]').textContent,/SKU copié/)
    assert.equal(document.querySelector('.pack-bar'),null) // rien de coché, rien à imprimer en lot
    assert.equal(document.querySelector('.shop-selectbar'),null,'les cases à cocher ne s’affichent que sur demande')
    await click(button('Choisir plusieurs ventes'))
    await act(async()=>Simulate.change(document.querySelector('.shop-selectbar input')))
    assert.equal(button('Imprimer le bordereau').disabled,false)
    await click(button('Fiches articles'))
    assert.match(document.querySelector('.shop-print-list').textContent,/TEST-4/)
    assert.equal(reads.includes('label'),false)
    await click(button('Fermer'))
    await click(button('Imprimer le bordereau'));assert.equal(reads.filter(v=>v==='label').length,1)
    assert.match(document.querySelector('[role=dialog]').textContent,/en erreur/)
    assert.deepEqual(packed,[]) // un bordereau illisible ne marque rien
    await click(button('Réessayer'));assert.equal(reads.filter(v=>v==='label').length,2)
    await click(button('Fermer'))
    // Ventes ne montre que les ventes à envoyer : ni onglets, ni vente annulée.
    assert.equal(button('Annulées et incidents'),undefined)
    assert.doesNotMatch(document.querySelector('.pack-list').textContent,/Vente annulée/)
    // « Marquer emballée » sans réimprimer, puis retour en arrière.
    await click(button('Marquer emballée'))
    assert.deepEqual(packed,[['pack',{id:'c1',confirmed:true}]]);assert.deepEqual(tabs(),['0À emballer','1Emballées','1Sans bordereau'])
    await click(button('Annuler'))
    assert.deepEqual(packed[1],['unpack',{id:'c1'}]);assert.deepEqual(tabs(),['1À emballer','0Emballées','1Sans bordereau'])
    // Un refus s'affiche et laisse la vente à emballer.
    globalThis.shopExample.write=async()=>{throw Error('Scalency indisponible')}
    await click(button('Marquer emballée'))
    assert.match(document.querySelector('.pack-work [role=alert]').textContent,/Robe test \(Scalency indisponible\)/)
    assert.deepEqual(tabs(),['1À emballer','0Emballées','1Sans bordereau'])
    Object.assign(board.sales[0],{hasLabel:true})
    await click(button('Actualiser'))
    const saleTitles=()=>[...document.querySelectorAll('.pack-line a')].map(a=>a.textContent)
    assert.deepEqual(saleTitles(),['Robe test','Vente du matin'])
    await click(button('Date limite la plus proche'))
    assert.deepEqual(saleTitles(),['Vente du matin','Robe test'])
    assert.ok(document.querySelector('a[href="#ventes/panier"]'))
    board.sales.push({id:'du-jour',account:'Exemple',date:new Date().toISOString(),status:'payment_received',state:'to_order',
      lines:[{id:'l1',sku:'sz-test',title:'Robe du jour',size:'XL',quantity:2}]})
    await act(async()=>root.render(React.createElement(mod.exports.SalesDesk,{params:{section:'panier'}})))
    assert.equal(document.querySelectorAll('.shop-cart-row').length,1)
    assert.match(document.querySelector('.shop-cart-row').textContent,/Quantité 2/)
    // Le jour choisi montre ses ventes une par une, avec ce que chacune est devenue et un lien vers la vente.
    assert.match(document.querySelector('.shop-cart-sales summary').textContent,/^Ventes du \d\d\/\d\d\/\d{4} \(1\)$/)
    const sold=[...document.querySelectorAll('.shop-cart-sale')]
    assert.equal(sold.length,1);assert.match(sold[0].textContent,/Robe du jour.*Taille XL · Exemple · vendue à \d\d:\d\d.*À commander.*Voir la vente/)
    assert.match(sold[0].querySelector('a').getAttribute('href'),/^#ventes\?.*id=du-jour.*depuis=panier/)
    assert.equal(document.querySelector('.shop-cart-row a[target="_blank"]').getAttribute('href'),'https://fr.shein.com/pdsearch/sz-test/')
    await click(button('Copier la liste'))
    assert.match(copies.at(-1),/2 × Robe du jour · Taille XL/)
  }finally{
    await act(async()=>root.unmount())
    if(originalClipboard)Object.defineProperty(navigator,'clipboard',originalClipboard)
    else delete navigator.clipboard
    delete globalThis.shopExample;delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
})
