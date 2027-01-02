import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('onglet Concurrents : ventes par compte et par période, ajout, retrait, pause Vinted visible et reprise',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const kept=new Map();globalThis.localStorage={getItem:k=>kept.has(k)?kept.get(k):null,setItem:(k,v)=>{kept.set(k,String(v))},removeItem:k=>{kept.delete(k)}}
 const now=Date.now(),iso=ago=>new Date(now-ago).toISOString()
 const sale=(id,price,at)=>({hours:{1:5,3:2}[id]||null,id:String(id),title:'Robe '+id,brand:'',size:'M',price,likes:4,image:id===3?'':'https://images1.vinted.net/t/'+id+'.jpeg',since:'2026-01-05T09:00:00.000Z',at,url:'https://www.vinted.fr/items/'+id})
 // La vente 1 porte la fiche de l'annonce ; les autres n'en ont pas.
 const sheet={category:['Maison','Décoration','Luminaires'],category_id:'1960',color:'Argenté',condition:'Neuf sans étiquette',description:'Lampe champignon.\nEnvoi rapide',photos:['https://images1.vinted.net/t/1/f800/a.webp?s=1','https://images1.vinted.net/t/2/f800/b.webp?s=2']}
 const account=(id,login,more={})=>({id,login,url:'https://www.vinted.fr/member/'+id,read_at:iso(600000),since:iso(9e7),online:12,complete:true,problem:null,waiting:0,sold:[],...more})
 const data={on:true,max:20,last_at:iso(600000),paused_until:null,reason:null,accounts:[
   account('7','lea',{sold:[{...sale(1,40,'2026-01-05T10:00:00.000Z'),...sheet},sale(3,null,'2026-01-05T08:30:00.000Z')]}),
   account('8','nina',{complete:false,selfie:true,sold:[sale(2,25.5,'2026-01-05T11:00:00.000Z')]}),
   account('9','zoe',{read_at:null,online:null})]}
 const calls=[],reads=[];let fail='',slow=null
 globalThis.rivalRequest=async(method,body,query)=>{
   if(method==='GET'){reads.push(query);const answer=structuredClone(data);if(slow&&query.endsWith(slow.period)){await slow.wait;answer.accounts=[]}return answer}
   calls.push(structuredClone(body))
   if(fail)throw new Error(fail)
   if(body.action==='rival-add'){data.accounts.push(account('10','mia',{read_at:null}));return {added:1}}
   if(body.action==='rival-remove'||body.action==='rival-reject'){data.accounts=data.accounts.filter(a=>a.id!==body.id);return {removed:1}}
   if(body.scout!==undefined)data.scout.on=body.scout
   if(body.resume)Object.assign(data,{paused_until:null,reason:null})
   if(body.on!==undefined)data.on=body.on
   return {on:data.on}
 }
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 const wait=async()=>{for(let i=0;i<10;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5))})}
 const text=()=>document.body.textContent,cards=()=>[...document.querySelectorAll('article')],rows=()=>[...document.querySelectorAll('tbody tr')]
 const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label))
 const click=async el=>{await act(async()=>{if(el.type==='checkbox')el.checked=!el.checked;el.dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()}
 const type=async value=>{const el=document.querySelector('form input:not([type=checkbox])');await act(async()=>{const key=Object.keys(el).find(k=>k.startsWith('__reactProps'));el[key].onChange({target:{value}})})}
 // Le choix du vendeur est une liste déroulante : avec des centaines de comptes suivis, une rangée de boutons ne tient plus.
 const seller=()=>document.querySelector('.rv-seller select'),choose=async value=>{const el=seller();await act(async()=>{el[Object.keys(el).find(k=>k.startsWith('__reactProps'))].onChange({target:{value}})});await wait()}
 const part=name=>document.querySelector('[data-part="'+name+'"]'),shown=()=>[...document.querySelectorAll('[data-part]')].filter(d=>!d.hasAttribute('hidden')).map(d=>d.getAttribute('data-part'))
 const submit=async()=>{await act(async()=>{document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))});await wait()}
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/Rivals.jsx',import.meta.url))],
     bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'api-fixture',setup(b){
       b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.rivalRequest'}))
       // Le bouton « Poster » a ses propres tests (rival-post-ui.test.js) : ici, aucune annonce préparée, pas d'extension.
       b.onResolve({filter:/^((\.\.\/lib|\.)\/(scalency|rivalPhotos)|\.\/RealArticles)$/},a=>({path:a.path.split('/').pop(),namespace:'poster'}))
       b.onLoad({filter:/.*/,namespace:'poster'},a=>({contents:{
         scalency:'export const query=async()=>({accounts:[],articles:[]});export const act=async()=>{throw Error("aucune action attendue")};export const formatMoney=v=>v+" €";export const formatDate=v=>String(v)',
         rivalPhotos:'export const watchRivalPhotos=notify=>{notify({extension:null,usable:false,jobs:{},states:{}});return ()=>{}};export const startRivalPhotos=async()=>{};export const cancelRivalPhotos=async()=>{};export const recoverRivalPhotos=async()=>{}',
         RealArticles:'export const Review=()=>null'}[a.path]}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   const {accountLine,statusLine,scoutLine,soldBetween,soldIn}=mod.exports
   await act(async()=>root.render(createElement(mod.exports.default)));await wait()
   assert.deepEqual(reads,['?view=rivals&period=today'])
   // Quatre cases avec leur nombre, une seule partie affichée : la page s'ouvre sur ce qu'il y a à poster.
   assert.deepEqual([...document.querySelectorAll('.rv-parts button')].map(b=>[b.querySelector('b').textContent,b.querySelector('span').textContent,b.getAttribute('aria-pressed')]),[['3','Leurs ventes','false'],['0','À poster','true'],['0','Mes annonces','false'],['3','Comptes','false']])
   assert.match(button('Leurs ventes').textContent,/aujourd’hui · 3 comptes suivis/);assert.match(button('Comptes').textContent,/suivis · rien à trier/)
   assert.deepEqual(shown(),['post']);assert.equal(cards().length,0,'rien de trouvé sur Temu : rien à poster');assert.match(part('post').textContent,/Aucun article prêt à poster aujourd’hui/);assert.equal(part('setup').querySelectorAll('tbody tr').length,3)
   await click(button('Comptes'));assert.deepEqual(shown(),['setup']);assert.equal(localStorage.getItem('stock-vinted:rival-part'),'setup','la partie ouverte est gardée')
   await click(button('Leurs ventes'));assert.deepEqual(shown(),['sales'])
   assert.deepEqual(rows().map(r=>[...r.querySelectorAll('td')].slice(0,3).map(c=>c.textContent)),[['2','40,00 €','12'],['1','25,50 €','12'],['0','–','–']])
   assert.match(rows()[1].textContent,/ses ventes ne sont pas toutes vues/);assert.match(rows()[2].textContent,/Pas encore lu/)
   // La plus récente d'abord, tous comptes confondus.
   assert.deepEqual(cards().map(c=>/Robe \d/.exec(c.textContent)[0]),['Robe 2','Robe 1','Robe 3'])
   // Une carte n'a qu'un bouton. Produit pas trouvé : on peut donner le lien.
   assert.deepEqual(cards().map(c=>[...c.querySelectorAll('button')].map(b=>b.textContent)),Array(3).fill(['Donner le lien']))
   // Fiche de l'annonce vendue, dans le panneau : rubrique, couleur, état, description et photos, seulement quand le robot l'a lue.
   const panel=()=>document.querySelector('[role=dialog]'),post=async k=>{await click(cards()[k].querySelector('button'))}
   await post(0);assert.ok(panel());assert.equal(panel().querySelector('.rc-sheet'),null);await click(button('Annuler'));assert.equal(panel(),null)
   await post(1);const fiche=panel().querySelector('.rc-sheet')
   assert.equal(fiche.querySelector('summary').textContent,'Fiche de l’annonce')
   assert.match(fiche.textContent,/Rubrique : Maison › Décoration › Luminaires/);assert.match(fiche.textContent,/Argenté · Neuf sans étiquette/);assert.match(fiche.textContent,/Lampe champignon\.\nEnvoi rapide/)
   assert.deepEqual([...fiche.querySelectorAll('a')].map(a=>[a.getAttribute('href'),a.getAttribute('aria-label'),/no-referrer/.test(a.querySelector('img').outerHTML)]),sheet.photos.map((p,k)=>[p,'Ouvrir la photo '+(k+1),true]))
   await click(button('Annuler'))
   assert.match(cards()[2].textContent,/Sans photo.*Prix non lu/)
   assert.equal(cards()[0].querySelector('a').getAttribute('href'),'https://www.vinted.fr/items/2')
   // Durée, puis tris : un critère, plusieurs ensemble, jamais aucun ; les durées inconnues passent à la fin.
   assert.match(cards()[1].textContent,/ · vendu en 5 h/);assert.doesNotMatch(cards()[0].textContent,/vendu en/)
   const names=()=>cards().map(c=>/Robe \d/.exec(c.textContent)[0]),tri=label=>[...document.querySelectorAll('[data-part=sales] button[aria-pressed]')].find(b=>b.textContent===label)
   await click(tri('Prix'));await click(tri('Vendus récemment'))
   assert.deepEqual(names(),['Robe 1','Robe 2','Robe 3'])
   await click(tri('Prix'));assert.equal(tri('Prix').getAttribute('aria-pressed'),'true','il reste toujours un tri')
   await click(tri('Vendus le plus vite'));await click(tri('Prix'))
   assert.deepEqual(names(),['Robe 3','Robe 1','Robe 2']);assert.match(text(),/après le début du suivi/)
   await click(tri('Vendus récemment'));await click(tri('Vendus le plus vite'))
   assert.deepEqual(names(),['Robe 2','Robe 1','Robe 3'])
   assert.deepEqual([1,2,3,47,48,79].map(soldIn),['Vendu en 1 h environ','Vendu en 2 h environ','Vendu en 3 h environ','Vendu en 47 h environ','Vendu en 2 jours environ','Vendu en 3 jours environ'])
   assert.equal(soldIn(null),'')
   // Par article : la même lampe vendue par deux comptes ne fait qu'une carte, la plus vendue d'abord ; les tris n'ont plus lieu d'être.
   const usual=structuredClone(data.accounts),lamp=(id,title,price,hours,at)=>({...sale(id,price,at),title,hours})
   data.accounts[0].sold=[lamp(21,'Lampe champignon chromée rechargeable',32.99,30,'2026-01-05T08:00:00.000Z'),sale(1,40,'2026-01-05T10:00:00.000Z')]
   data.accounts[1].sold=[lamp(22,'Lampe champignon orange - pied chromé',41,5,'2026-01-05T09:00:00.000Z')]
   await click(button('Actualiser'));await click(button('Par article'))
   assert.deepEqual(cards().map(c=>c.querySelector('.rc-tag')?.textContent),['Vendu 2 fois',undefined])
   assert.match(cards()[0].textContent,/nina, lea.*Lampe champignon orange.*32,99.€ à 41,00.€.*au plus vite en 5 h/)
   assert.equal(cards()[0].querySelector('a').getAttribute('href'),'https://www.vinted.fr/items/22')
   assert.match(cards()[1].textContent,/lea.*Robe 1.*40,00.€/);assert.equal(tri('Prix'),undefined);assert.match(text(),/est regroupé/)
   await click(button('Vente par vente'));assert.equal(cards().length,3);assert.ok(tri('Prix'))
   // Beaucoup de comptes : les dix qui vendent le plus, le reste sur demande ; les onglets ne gardent que ceux qui ont vendu.
   data.accounts=[...structuredClone(usual),...Array.from({length:11},(_,i)=>account(String(50+i),'c'+i,i===10?{sold:[90,91,92].map(id=>sale(id,5,'2026-01-05T07:00:00.000Z'))}:i===8||i===9?{sold:[{...sale(90+i,12,'2026-01-05T07:00:00.000Z'),clothes:true}]}:{}))]
   await click(button('Actualiser'))
   assert.equal(rows().length,10);assert.match(rows()[0].textContent,/^c10 /,'celui qui vend le plus passe en tête')
   // c8 et c9 n'ont vendu qu'un vêtement : ils ne sont pas proposés du côté Articles, et ils sont les seuls du côté Vêtements.
   assert.deepEqual([...seller().querySelectorAll('option')].map(o=>o.textContent),['Tous les vendeurs (6)','c10 (3)','lea (2)','nina (1)'])
   await click(button('Vêtements'));assert.deepEqual([...seller().querySelectorAll('option')].map(o=>o.textContent),['Tous les vendeurs (2)','c8 (1)','c9 (1)'])
   await click(button('Articles'));assert.equal(seller().querySelector('option').textContent,'Tous les vendeurs (6)')
   // 31/12/2026 : côté Vêtements, les plus likés d'abord, dans « Leurs ventes » et dans « À poster » ; les Articles restent du plus récent au plus ancien.
   const before=data.accounts,worn=(id,likes,h,more)=>({...sale(id,30,'2026-01-05T'+h+':00:00.000Z'),likes,clothes:true,title:['Jupe plissée','Gilet torsadé','Manteau laine','Chapeau loup'][id-61],...more})
   const hit=(sure,price=8)=>({temu:{state:'found',sure,price,image:'https://img.kwcdn.com/product/a.jpg',url:'https://www.temu.com/fr/a-g-1.html'}})
   data.accounts=[account('7','lea',{sold:[worn(61,3,'11',hit(true)),worn(62,144,'08',hit(true)),worn(63,0,'12',hit(false)),worn(64,50,'09',hit(false)),{...sale(1,30,'2026-01-05T07:00:00.000Z'),likes:900,...hit(true)},{...sale(2,30,'2026-01-05T08:00:00.000Z'),likes:1,...hit(true)}]})]
   await click(button('Actualiser'));const order=()=>cards().map(c=>/(Jupe|Gilet|Manteau|Chapeau|Robe \d)/.exec(c.querySelector('.shop-card-title').textContent)[0]),liked=()=>cards().map(c=>c.querySelector('.rc-likes')?.textContent)
   assert.deepEqual(order(),['Robe 2','Robe 1']);assert.deepEqual(liked(),[undefined,undefined])
   await click(button('Vêtements'));assert.deepEqual(order(),['Gilet','Chapeau','Jupe','Manteau']);assert.deepEqual(liked(),['♥ 144','♥ 50','♥ 3',undefined])
   assert.match(part('sales').textContent,/Les plus likées en haut/);assert.equal(tri('Likes').getAttribute('aria-pressed'),'true')
   await click(tri('Vendus récemment'));await click(tri('Likes'));assert.deepEqual(order(),['Manteau','Jupe','Chapeau','Gilet'],'l’autre tri reste possible')
   await click(button('Articles'));assert.deepEqual(order(),['Robe 2','Robe 1'],'chaque côté garde son tri')
   await click(button('À poster'));assert.deepEqual(order(),['Robe 2','Robe 1']);assert.match(part('post').textContent,/Les plus récents en haut/)
   // 02/01/2027 au soir, « quand tu qualifies un compte de bon tu prends tout ce qui est dropshipping dessus » : côté Vêtements,
   // tout ce qui est trouvé est montré, les ventes les mieux prouvées en haut (144 puis 3 likes), les produits sûrs devant ceux à
   // vérifier. Plus aucune vente « isolée » laissée de côté, plus de bouton pour les voir. Marge : ×2,2 au moins pour un habit.
   await click(button('Vêtements'));assert.deepEqual(order(),['Gilet','Jupe','Chapeau','Manteau']);assert.match(part('post').textContent,/Trouvés sur SHEIN, marge d’au moins ×2,2\. Les ventes les mieux prouvées en haut/)
   assert.doesNotMatch(part('post').textContent,/isolée/);assert.equal(button('Les voir'),undefined);assert.equal(part('post').querySelector('.rc-hot'),null)
   // Un banger : beaucoup de likes, vendu en un jour, le même produit SHEIN vendu trois fois en trente jours.
   const fourWorn=data.accounts;data.accounts=[account('7','lea',{sold:[worn(61,3,'11',hit(true)),{...worn(62,144,'08',hit(true)),hours:20,temu:{...hit(true).temu,shop:'shein',goods:'77',times:3}}]})]
   await click(button('Actualiser'));assert.deepEqual([order(),part('post').querySelector('.rc-hot')?.textContent],[['Gilet','Jupe'],'Banger · 3 fois'])
   assert.doesNotMatch(part('post').textContent,/isolée|moins de ×/)
   // Un habit vendu 2 fois son prix d'achat (30 € pour 15 €) : sous ×2,2, il n'est pas à poster. Le même prix passe pour un article (×1,8).
   data.accounts=[account('7','lea',{sold:[worn(61,3,'11',hit(true,15)),worn(62,144,'08',hit(true)),{...sale(1,30,'2026-01-05T07:00:00.000Z'),...hit(true,15)}]})]
   await click(button('Actualiser'));assert.deepEqual(order(),['Gilet']);assert.match(part('post').textContent,/1 autre vente trouvée rapporte moins de ×2,2 : elle est seulement dans « Leurs ventes »/)
   // La tuile le dit aussi, et dans « Leurs ventes » la marge trop juste de la jupe est marquée ; pas celle de l'article au même prix.
   const thin=()=>part('sales').querySelectorAll('.rc-margin.low').length
   assert.match(document.body.textContent,/marge ×2,2 ou plus/);await click(button('Leurs ventes'));assert.equal(thin(),1);await click(button('À poster'))
   await click(button('Articles'));assert.deepEqual(order(),['Robe 1']);assert.match(part('post').textContent,/marge d’au moins ×1,8/);assert.doesNotMatch(part('post').textContent,/moins de ×/)
   assert.match(document.body.textContent,/marge ×1,8 ou plus/);assert.doesNotMatch(document.body.textContent,/marge ×2,2 ou plus/);await click(button('Leurs ventes'));assert.equal(thin(),0);await click(button('À poster'));await click(button('Vêtements'))
   data.accounts=[account('7','lea',{sold:[worn(61,3,'11',hit(true)),{...worn(62,144,'08',hit(true)),hours:20,temu:{...hit(true).temu,shop:'shein',goods:'77',times:3}}]})];await click(button('Actualiser'))
   await click(button('Articles'));assert.equal(part('post').querySelector('.rc-hot'),null);assert.doesNotMatch(part('post').textContent,/isolée/);await click(button('Vêtements'))
   data.accounts=fourWorn;await click(button('Actualiser'))
   await click(button('Articles'));await click(button('Leurs ventes'));data.accounts=before;await click(button('Actualiser'))
   await click(button('Voir les 14 comptes'));assert.equal(rows().length,14)
   await click(button('Voir seulement les 10 premiers'));assert.equal(rows().length,10)
   data.accounts=usual;await click(button('Actualiser'));assert.ok(!button('Voir les'))
   // Un seul compte, puis une autre période.
   await choose('7');assert.equal(cards().length,2);assert.equal(seller().querySelector('option[value="7"]').textContent,'lea (2)')
   // Le choix reste visible dans la liste, et on revient à tous les vendeurs de la même façon.
   await choose('');assert.equal(cards().length,3);await choose('7')
   await click(button('7 jours'));assert.equal(reads.at(-1),'?view=rivals&period=week')
   await click(button('30 jours'));assert.equal(reads.at(-1),'?view=rivals&period=month')
   // Beaucoup de ventes : 60 par page, et changer de période revient à la première.
   const kept=data.accounts[0].sold;data.accounts[0].sold=Array.from({length:130},(_,i)=>sale(i+10,10,'2026-01-05T10:00:00.000Z'));await click(button('Actualiser'))
   assert.equal(cards().length,60);await click(button('Suivant'));await click(button('Suivant'));assert.equal(cards().length,10)
   await click(button('Hier'));assert.equal(cards().length,60)
   data.accounts[0].sold=kept;await click(button('7 jours'));assert.equal(cards().length,2)
   // « Hier » répond après « 7 jours » : la réponse en retard ne remplace pas ce qui est affiché.
   let release;slow={period:'yesterday',wait:new Promise(r=>{release=r})}
   await click(button('Hier'));await click(button('7 jours'));release();await wait()
   assert.equal(rows().length,3);slow=null
   // Comptes « femme selfie » : la ligne le dit, et un bouton ne montre qu'eux.
   assert.deepEqual(rows().map(r=>/Selfie : l’habit est porté/.test(r.textContent)),rows().map(r=>/nina/.test(r.textContent)))
   await click(button('Comptes selfie · 1'));assert.deepEqual([rows().length,/nina/.test(rows()[0].textContent),button('Comptes selfie').getAttribute('aria-pressed')],[1,true,'true'])
   await click(button('Comptes selfie · 1'));assert.deepEqual([rows().length,button('Comptes selfie').getAttribute('aria-pressed')],[3,'false'])
   // Un lien refusé reste dans le champ avec le message ; accepté, il est vidé.
   const follow=()=>document.querySelector('form.rc-add button')
   assert.equal(document.querySelector('form'),null,'le formulaire s’ouvre à la demande');await click(button('Suivre un compte'))
   assert.ok(follow().disabled)
   await type('robe');fail='« robe » n’est pas un lien de profil Vinted.';await submit()
   assert.match(document.querySelector('[role=alert]').textContent,/pas un lien de profil/)
   assert.equal(follow().disabled,false,'le lien est gardé')
   fail='';await type('https://www.vinted.fr/member/10');await submit()
   assert.deepEqual(calls.at(-1),{action:'rival-add',links:'https://www.vinted.fr/member/10'})
   assert.equal(rows().length,4);assert.match(text(),/1 compte ajouté\. La première lecture sert de repère/);assert.ok(follow().disabled)
   // Retirer le compte affiché : on revient à tous les comptes.
   await click(rows()[0].querySelector('button.danger'));assert.deepEqual(calls.at(-1),{action:'rival-remove',id:'7'})
   assert.deepEqual(cards().map(c=>/Robe \d/.exec(c.textContent)[0]),['Robe 2'])
   // Recherche automatique : ce que le robot a examiné aujourd'hui, le compte qu'il a ajouté, et « Pas du drop ».
   const seen=(id,login,verdict,sales,likes)=>({id,login,verdict,note:9,sales,likes,at:iso(0)})
   data.scout={on:true,searches:3,sellers:5,added:1,waiting:2,recent:[seen('60','trouve','followed',14,12.5),seen('61','melange','mixed',20,2),seen('62','','cheap',1,0)]}
   data.accounts.push(account('60','trouve',{found:{at:new Date(2026,0,4,12).toISOString(),note:10,sales:14,likes:12.5,objects:.87,why:[]}}))
   await click(button('Actualiser'))
   assert.match(text(),/Recherche automatique : le robot cherche de nouveaux comptes drop entre deux lectures\. Aujourd’hui : 5 vendeurs examinés, 1 compte ajouté\./)
   const found=()=>rows().find(r=>/trouve/.test(r.textContent))
   assert.match(found().textContent,/Trouvé par le robot le 4 janv\. : 14 ventes en 30 jours · 12,5 ♥ par annonce · 87 % d’objets\./)
   assert.deepEqual([found().querySelector('button.danger').textContent,rows()[0].querySelector('button.danger').textContent],['Pas du drop','Ne plus suivre'])
   assert.equal(document.querySelector('ul[aria-label]'),null,'la liste des vendeurs examinés reste fermée tant qu’on ne la demande pas')
   await click(button('Voir les 3 derniers vendeurs examinés'))
   assert.deepEqual([...document.querySelectorAll('ul[aria-label] li')].map(l=>l.textContent),['trouve ↗ — Ajouté au suivi · 14 ventes en 30 jours · 12,5 ♥ par annonce',
     'melange ↗ — Écarté : compte mélangé (vraies marques ou objets anciens) · 20 ventes en 30 jours · 2 ♥ par annonce','62 ↗ — Écarté : trop d’articles sous 25 € · 1 vente en 30 jours · 0 ♥ par annonce'])
   assert.equal(document.querySelector('ul[aria-label] a').getAttribute('href'),'https://www.vinted.fr/member/60')
   await click(button('Masquer les vendeurs examinés'));assert.equal(document.querySelector('ul[aria-label]'),null)
   await click(found().querySelector('button.danger'));assert.deepEqual(calls.at(-1),{action:'rival-reject',id:'60'})
   assert.match(text(),/trouve est retiré\. La recherche automatique ne le reprendra plus\./);assert.equal(found(),undefined)
   await click(document.querySelectorAll('input[type=checkbox]')[1]);assert.deepEqual(calls.at(-1),{action:'rival-config',scout:false})
   assert.match(text(),/Recherche automatique éteinte : le robot ne cherche pas de nouveaux comptes\./)
   assert.match(scoutLine({on:true,sellers:0,added:0}),/Aujourd’hui : aucun vendeur examiné pour l’instant\.$/)
   assert.match(scoutLine({on:true,sellers:1,added:0}),/Aujourd’hui : 1 vendeur examiné, aucun compte ajouté\.$/)
   assert.match(scoutLine({on:true,sellers:9,added:2},false),/éteinte/,'suivi éteint : la recherche l’est aussi')
   assert.match(scoutLine({on:true,sellers:9,added:2,retired:2}),/2 comptes ajoutés, 2 comptes sans vente retirés pour faire de la place\.$/)
   assert.equal(scoutLine(undefined),'')
   delete data.scout;await click(button('Actualiser'));assert.equal(document.querySelectorAll('input[type=checkbox]').length,1)
   // Pause demandée par Vinted : elle se voit, et se reprend.
   Object.assign(data,{paused_until:iso(-3600000),reason:'human_check'});await click(button('Actualiser'))
   assert.match(text(),/Vinted demande une vérification au robot : il réessaie tout seul à \d+.*puis toutes les 10 minutes\. SHEIN continue/)
   await click(button('Reprendre maintenant'));assert.deepEqual(calls.at(-1),{action:'rival-config',resume:true});assert.ok(!button('Reprendre maintenant'))
   await click(document.querySelector('input[type=checkbox]'));assert.deepEqual(calls.at(-1),{action:'rival-config',on:false})
   assert.match(text(),/Suivi éteint/)
   // Phrases : robot éteint depuis longtemps, compte fermé, vente à cheval sur deux jours, première vente sans heure de départ.
   assert.match(accountLine(account('1','a',{read_at:iso(4*3600000)})),/vérifie que le robot est allumé/)
   assert.match(accountLine(account('1','a',{problem:'account_missing'})),/introuvable/)
   assert.match(statusLine({on:true,accounts:[],max:20}),/Aucun compte suivi/)
   assert.equal(statusLine({on:true,accounts:[{},{}],max:1000,late:2}),'2 comptes suivis. Quand il est allumé, le robot lit chaque heure ceux qui vendent, et les autres moins souvent.')
   assert.match(statusLine({on:true,accounts:[{},{}],max:1000,late:38}),/moins souvent\. Le robot a du retard sur 38 comptes : il lit d’abord ceux qui vendent\.$/)
   // Un compte sans vente récente est relu toutes les huit heures : il n'est pas « en retard » au bout de quatre.
   assert.match(accountLine(account('1','a',{every:8,read_at:iso(10*3600000)})),/^Lu .*Sans vente récente : relu toutes les 8 h\.$/)
   assert.match(accountLine(account('1','a',{every:8,read_at:iso(18*3600000)})),/vérifie que le robot est allumé/)
   assert.match(accountLine(account('1','a',{read_at:new Date(2026,0,4,23,0).toISOString()}),new Date(2026,0,5,0,30).getTime()),/^Lu le 4 /)
   assert.doesNotMatch(accountLine(account('1','a')),/relu toutes/)
   const at=new Date(2026,0,5,10,0).toISOString()
   assert.equal(soldBetween({since:new Date(2026,0,5,9,0).toISOString(),at},Date.parse(at)),'Vendu entre 09:00 et 10:00')
   assert.match(soldBetween({since:new Date(2026,0,4,23,0).toISOString(),at},Date.parse(at)),/^Vendu entre le 4 .* et le 5 /)
   assert.equal(soldBetween({since:null,at},Date.parse(at)),'Vendu avant 10:00')
   // La partie ouverte la dernière fois revient à l'ouverture suivante ; une valeur inconnue rouvre « À poster ».
   const again=async saved=>{localStorage.setItem('stock-vinted:rival-part',saved);const node=document.createElement('div');document.body.appendChild(node);const other=createRoot(node)
     await act(async()=>other.render(createElement(mod.exports.default)));await wait()
     const open=[...node.querySelectorAll('[data-part]')].filter(d=>!d.hasAttribute('hidden')).map(d=>d.getAttribute('data-part'))
     await act(async()=>other.unmount());node.remove();return open}
   assert.deepEqual(await again('sales'),['sales']);assert.deepEqual(await again('ailleurs'),['post'])
 }finally{await act(async()=>root.unmount());delete globalThis.rivalRequest;delete globalThis.localStorage}
})
