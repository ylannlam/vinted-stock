import test from 'node:test'
import assert from 'node:assert/strict'
import {clothesSteps,leastOf,stepsOf,marginOf,myResults,perArticle,postable,shownPrice,slotRoom,slotTimes,soonSlot,spreadDay,spreadIssue,spreadPlan,spreadRoom,spreadSizes,staleDays,stillOpen,usage,validPrice,askPrice,aimDefault,aimOf,aimSteps,ratioSteps,shownRatio,spareFor,waitingCount,winnerSales,bagGroup,bagsOn,bagsPerDay,bagsWaiting,resendPlan} from './rivalSpread.js'
import {goAll,goPlanned,plannedReady,sendPatient} from './rivalGo.js'

const temu=n=>'https://img.kwcdn.com/product/fancy/abc-'+n+'.jpg',shot=n=>'https://images1.vinted.net/t/0'+n+'/a.webp?s=1'
let next=100
// Une vente trouvée et sûre, avec ses deux photos.
const sale=(title,more={})=>({id:String(next++),title,price:30,category_id:'1960',image:shot(1),photos:[shot(1),shot(2)],at:'2026-12-29T10:00:00Z',temu:{state:'found',sure:true,price:8,image:temu(1),url:'https://www.temu.com/fr/x-g-1.html'},...more})
const account=(login,sold)=>({login,sold})
const articles=(id,free=5,login=id)=>({id,login,kind:'articles',free})
const hm=d=>String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')

test('jour de la répartition : aujourd’hui tant qu’il reste une heure de départ, sinon demain à 9 h',()=>{
  const day=spreadDay(new Date(2026,11,30,14,10))
  assert.deepEqual([day.day,hm(day.start),hm(day.end),day.today],['2026-12-30','14:50','21:30',true])
  // Avant 9 h : on attend l'ouverture, le même jour.
  assert.deepEqual([spreadDay(new Date(2026,11,30,1,5)).day,hm(spreadDay(new Date(2026,11,30,1,5)).start)],['2026-12-30','09:00'])
  // 20 h 50 : le premier départ serait à 21 h 30, encore possible. 20 h 51 : demain.
  assert.equal(spreadDay(new Date(2026,11,30,20,50)).today,true)
  const late=spreadDay(new Date(2026,11,31,20,51))
  assert.deepEqual([late.day,hm(late.start),late.today],['2027-01-01','09:00',false])
})
test('heures d’un compte : 45 minutes d’écart au moins, jamais après 21 h 30, jamais plus que la journée ne peut en recevoir',()=>{
  const day=spreadDay(new Date(2026,11,30,14,10))
  assert.equal(slotRoom(day),9)
  for(const random of [()=>0,()=>.5,()=>.999]){
    for(const n of [1,2,4,9,30]){
      const times=slotTimes(n,day,random)
      assert.equal(times.length,Math.min(n,9))
      assert.ok(times.every(t=>t>=day.start&&t<=day.end),'dans la journée')
      for(let i=1;i<times.length;i++)assert.ok(times[i]-times[i-1]>=45*60000,n+' annonces : '+times.map(hm).join(' '))
    }
  }
  assert.deepEqual(slotTimes(3,day,()=>0).map(hm),['14:50','16:50','18:50'])
  assert.deepEqual(slotTimes(0,day),[])
  // Une seule heure possible (21 h 30) : une annonce, pas deux.
  assert.equal(slotTimes(3,spreadDay(new Date(2026,11,30,20,50)),()=>.9).length,1)
})
test('articles à répartir : sûrs seulement, jamais un vêtement, jamais à perte, les plus vendus d’abord',()=>{
  const {ready,unsure}=postable([
    account('a',[sale('Lampe champignon chromée'),sale('Robe longue fleurie',{clothes:true}),sale('Miroir soleil doré',{temu:{state:'maybe',price:9,image:temu(2)}}),
      sale('Vase céramique blanc',{temu:{state:'found',sure:true,price:35,image:temu(3)}}),sale('Tapis berbère rond',{temu:{state:'none'}}),sale('Plaid polaire gris',{temu:null})]),
    account('b',[sale('Lampe champignon chromée rétro',{at:'2026-12-29T13:00:00Z',temu:{state:'found',sure:false,price:8,image:temu(1)}}),sale('Table bambou pliante',{price:0}),sale('Oiseaux en métal rouillé',{category_id:undefined}),
      sale('Boule disco murale',{photos:[shot(3)],temu:{state:'found',sure:true,price:5,image:''}}),sale('Horloge murale dorée',{temu:{state:'found',sure:false,price:6,image:temu(4)}})]),
    account('c',[sale('Lampe champignon chromée tactile',{at:'2026-12-29T12:00:00Z'})])])
  // La lampe : 3 ventes sur 3 comptes. La plus récente est celle où le robot hésite : c'est la vente sûre la plus récente qui sert de modèle. Le miroir (à vérifier) et l'horloge (le robot hésite) restent au bouton « Poster ».
  assert.deepEqual(ready.map(g=>[g.item.title,g.items.length]),[['Lampe champignon chromée tactile',3]])
  assert.equal(unsure,2)
  assert.deepEqual(postable([]).ready,[]);assert.deepEqual(postable(undefined),{ready:[],unsure:0,thin:0})
})
test('articles à répartir : un produit sûr sans son lien direct attend ; une autre vente du même article, avec le lien, sert de modèle',()=>{
  const bare={state:'found',sure:true,price:8,image:temu(1),nolink:true}
  assert.deepEqual([postable([account('a',[sale('Lampe champignon chromée',{temu:bare})])]).ready.length,postable([account('a',[sale('Lampe champignon chromée',{temu:bare})])]).unsure],[0,1])
  const {ready,unsure}=postable([account('a',[sale('Lampe champignon chromée',{at:'2026-12-29T13:00:00Z',temu:bare})]),account('b',[sale('Lampe champignon chromée rétro',{at:'2026-12-29T09:00:00Z'})])])
  assert.deepEqual([ready.map(g=>g.item.title),unsure],[['Lampe champignon chromée rétro'],0])
})
test('marge minimum : un article sous la marge, ou dont le prix d’achat n’est pas lu, attend ; il est compté à part',()=>{
  const sold=[account('a',[sale('Lampe champignon chromée'),sale('Vase céramique blanc',{price:12}),sale('Tapis berbère rond',{temu:{state:'found',sure:true,price:null,image:temu(5)}}),
    sale('Miroir soleil doré',{price:11,at:'2026-12-29T12:00:00Z'}),sale('Miroir soleil doré rond',{price:20,at:'2026-12-29T09:00:00Z'})])]
  // Sans marge demandée : tout ce qui n'est pas à perte passe, prix d'achat lu ou non.
  assert.equal(postable(sold).ready.length,4)
  // ×1,8 : la lampe (30 / 8) passe ; le vase (12 / 8) et le tapis (prix d'achat inconnu) attendent. Le miroir a une vente trop
  // juste et une autre à 20 € : c'est celle-là qui sert de modèle, même quand les prix trop bas peuvent être montés.
  assert.equal(Math.min(...ratioSteps),1.8);assert.deepEqual([aimSteps,aimDefault],[[0,2,2.5,3],2.5])
  const names=x=>x.ready.map(g=>[g.item.title,g.price]),min=postable(sold,{ratio:1.8})
  assert.deepEqual(names(min),[['Miroir soleil doré rond',20],['Lampe champignon chromée',30]]);assert.deepEqual([min.thin,min.unsure],[2,0])
  assert.deepEqual([postable(sold,{ratio:3}).ready.length,postable(sold,{ratio:3}).thin],[1,3])
  // Prix trop bas montés jusqu'à ×2 : le vase (12 / 8) est affiché à 16 ; la lampe (×3,7) et le miroir à 20 € (×2,5) ne bougent pas.
  const lifted=postable(sold,{ratio:1.8,aim:2})
  assert.deepEqual(names(lifted),[['Miroir soleil doré rond',20],['Lampe champignon chromée',30],['Vase céramique blanc',16]]);assert.equal(lifted.thin,1,'le tapis attend son prix d’achat')
  // Jusqu'à ×2,5 : le vase monte à 20, le miroir vendu 20 € (pile ×2,5) sert toujours de modèle sans être touché.
  assert.deepEqual(names(postable(sold,{ratio:1.8,aim:2.5})),[['Miroir soleil doré rond',20],['Lampe champignon chromée',30],['Vase céramique blanc',20]])
  // Jusqu'à ×3 : aucune vente du miroir n'y est, il est monté à 24 ; la lampe, déjà au-dessus, garde le prix du concurrent.
  assert.deepEqual(names(postable(sold,{ratio:1.8,aim:3})).map(x=>x[1]),[24,30,24])
  // La marge minimum au-dessus du réglage : on monte au moins jusqu'à elle.
  assert.deepEqual([aimOf({ratio:3,aim:2}),aimOf({ratio:1.8,aim:2.5}),aimOf({ratio:3,aim:0}),aimOf()],[3,2.5,0,0])
  assert.deepEqual(names(postable(sold,{ratio:3,aim:2})).map(x=>x[1]),[24,30,24])
  const at=(price,cost,o)=>askPrice(sale('x',{price,temu:{price:cost}}),o)
  assert.deepEqual([at(18,10,{ratio:1.8}),at(17.99,10,{ratio:1.8}),at(17.99,10,{ratio:1.8,aim:2}),at(2.88,1.6,{ratio:1.8}),at(24,10,{ratio:1.8,aim:2.5}),at(25,10,{ratio:1.8,aim:2.5}),at(30,10,{ratio:1.8,aim:3}),at(30,null,{ratio:1.8,aim:2.5}),at(30,null,{aim:2.5}),at(29.99,10)],
    [18,null,20,2.88,25,25,30,null,30,29.99])
  // Toujours à l'euro du dessus, et jamais un prix baissé.
  assert.deepEqual([at(9,3.34,{aim:3}),at(10,3.33,{aim:3}),at(50,10,{ratio:1.8,aim:2})],[11,10,50])
  assert.deepEqual([shownRatio(1.8),shownRatio(2),shownRatio(1.79),shownRatio(2.449)],['×1,8','×2','×1,7','×2,4'],'jamais arrondi vers le haut')
  assert.deepEqual([marginOf(sale('x')),marginOf(sale('x'),'12,50'),marginOf(sale('x',{temu:{price:null}})),marginOf(sale('x'),'abc')],[22,4.5,null,null])
  assert.match(spreadIssue({ready:[],thin:2,accounts:[articles('x',2)]}),/marge minimum/)
})
test('côté Vêtements : seulement les vêtements, avec leur taille, sur les comptes Vêtements',()=>{
  const sold=[account('a',[sale('Robe longue fleurie',{clothes:true,size:'M',likes:60}),sale('Pull torsadé beige',{clothes:true,size:'',likes:60}),sale('Lampe champignon chromée')])]
  const {ready}=postable(sold,{kind:'clothes'})
  // Le pull n'a pas de taille lue : son annonce resterait « à compléter », il attend.
  assert.deepEqual(ready.map(g=>g.item.title),['Robe longue fleurie'])
  assert.deepEqual(postable(sold).ready.map(g=>g.item.title),['Lampe champignon chromée'])
  const window=spreadDay(new Date(2026,11,30,10,0)),accounts=[articles('x',5),{id:'robes',login:'robes',kind:'clothes',free:3}]
  assert.deepEqual(spreadPlan({groups:ready,accounts,prepared:[],window,kind:'clothes'}).map(r=>r.account),['robes'])
  // Jamais un vêtement sur un compte Articles, ni l'inverse.
  assert.deepEqual(spreadPlan({groups:ready,accounts:[articles('x',5)],prepared:[],window,kind:'clothes'}),[])
  assert.deepEqual(spreadPlan({groups:postable(sold).ready,accounts:[accounts[1]],prepared:[],window}),[])
  assert.match(spreadIssue({ready,kind:'clothes',accounts:[articles('x',2)]}),/Aucun compte Vêtements/)
  assert.match(spreadIssue({ready:[],kind:'clothes',accounts:[accounts[1]]}),/Aucun vêtement sûr/)
  assert.equal(spreadIssue({ready,kind:'clothes',accounts}),'')
})
test('tes ventes : une annonce vendue libère sa place et son compte, et l’article passe devant les autres ; sans vente au bout de 10 jours, il n’est plus reposté',()=>{
  const {ready}=postable([account('a',[sale('Lampe champignon chromée'),sale('Lampe champignon chromée rétro',{at:'2026-12-29T08:00:00Z'}),sale('Vase céramique blanc'),sale('Tapis berbère rond'),sale('Horloge murale dorée')])])
  const lamp=ready.find(g=>/Lampe/.test(g.item.title)),vase=ready.find(g=>/Vase/.test(g.item.title)),rug=ready.find(g=>/Tapis/.test(g.item.title)),clock=ready.find(g=>/Horloge/.test(g.item.title))
  const now=new Date(2026,11,30,10,0),window=spreadDay(now),ago=days=>new Date(now.getTime()-days*86400000).toISOString()
  const posted=(group,account,more={})=>({state:'published',published_at:ago(2),fields:{account_id:account,drop:{sale:group.item.id}},...more})
  const prepared=[posted(vase,'x',{sold:true}),posted(vase,'y'),posted(rug,'x',{published_at:ago(staleDays+1)}),posted(clock,'x',{published_at:ago(staleDays+3)}),posted(clock,'y',{sold:true,published_at:ago(staleDays+3)})]
  const used=usage(ready,prepared,now.getTime())
  // Le vase : vendu sur x, encore en ligne sur y. Une seule annonce en jeu, et x redevient possible.
  assert.deepEqual([used.get(vase.key).count,[...used.get(vase.key).accounts],used.get(vase.key).sold,used.get(vase.key).stale],[1,['y'],1,false])
  // Le tapis traîne sans vente : arrêté. L'horloge traîne aussi, mais elle s'est déjà vendue : elle continue.
  assert.deepEqual([used.get(rug.key).stale,used.get(clock.key).stale,used.get(lamp.key).stale],[true,false,false])
  assert.deepEqual(stillOpen(ready,prepared,now.getTime()).map(g=>g.item.title).sort(),[clock.item.title,lamp.item.title,vase.item.title].sort())
  const plan=spreadPlan({groups:ready,accounts:[articles('x',1),articles('y',1)],prepared,limit:10,now,window,random:()=>0})
  // 2 places seulement : elles vont aux deux articles déjà vendus chez toi, avant la lampe pourtant la plus vendue ailleurs.
  assert.deepEqual(plan.map(r=>[r.item.title,r.account,r.mine]).sort(),[[clock.item.title,'y',1],[vase.item.title,'x',1]].sort())
  assert.equal(spreadPlan({groups:ready,accounts:[articles('x',5),articles('y',5)],prepared,limit:10,now,window}).some(r=>r.group===rug),false)
  // Résultats : ce qui est en ligne, vendu, et ce qui traîne.
  const mine=[{id:'1',state:'published',sold:true,login:'x',published_at:ago(3),fields:{title:'Vase',price:'30',drop:{sale:'1',kind:'articles',cost:8}}},
    {id:'2',state:'published',login:'y',published_at:ago(12),fields:{title:'Tapis',price:'20',drop:{sale:'2'}}},{id:'3',state:'published',login:'y',published_at:ago(1),fields:{title:'Lampe',price:'25',drop:{sale:'3',kind:'articles'}}},
    {id:'4',state:'draft',fields:{title:'Brouillon',price:'9',drop:{sale:'4',kind:'articles'}}},{id:'5',state:'published',sold:true,login:'r',published_at:ago(2),fields:{title:'Robe',price:'22',drop:{sale:'5',kind:'clothes'}}}]
  const r=myResults(mine,'articles',now.getTime())
  assert.deepEqual([r.online,r.sold.map(a=>[a.title,a.gain]),r.slow.map(a=>[a.title,a.days])],[2,[['Vase',22]],[['Tapis',12]]])
  assert.deepEqual([myResults(mine,'clothes',now.getTime()).sold.length,myResults(undefined).online],[1,0])
})
test('répartition : le compte le moins servi d’abord, un article jamais deux fois sur le même compte, 2 comptes au plus par article',()=>{
  const {ready}=postable([account('a',[sale('Lampe champignon chromée'),sale('Vase céramique blanc'),sale('Tapis berbère rond'),sale('Horloge murale dorée'),sale('Plaid polaire gris')])])
  const window=spreadDay(new Date(2026,11,30,10,0)),accounts=[articles('x',2),articles('y',5),{id:'robes',login:'robes',kind:'clothes',free:9},articles('plein',0),articles('inconnu',null)]
  const plan=spreadPlan({groups:ready,accounts,prepared:[],limit:10,window,random:()=>0})
  assert.equal(plan.length,5)
  assert.deepEqual(plan.reduce((n,r)=>({...n,[r.account]:(n[r.account]||0)+1}),{}),{x:2,y:3},'jamais plus que les places, jamais un compte Vêtements')
  assert.equal(new Set(plan.map(r=>r.key)).size,5)
  assert.ok(plan.every(r=>r.at>=window.start&&r.at<=window.end&&r.item===r.group.item))
  // Nombre voulu respecté.
  assert.equal(spreadPlan({groups:ready,accounts,prepared:[],limit:3,window}).length,3)
  // Déjà en ligne sur x : la lampe ne retourne pas sur x. Déjà sur 2 comptes : le vase ne part plus.
  const lamp=ready.find(g=>/Lampe/.test(g.item.title)),vase=ready.find(g=>/Vase/.test(g.item.title))
  const live={state:'published',published_at:new Date().toISOString()}
  const prepared=[{...live,fields:{account_id:'x',drop:{sale:lamp.item.id}}},{...live,fields:{account_id:'',drop:{sale:vase.item.id,plan:{account:'x'}}}},{...live,fields:{account_id:'y',drop:{sale:vase.item.id}}},{fields:{title:'sans vente'}}]
  const second=spreadPlan({groups:ready,accounts,prepared,limit:10,window,random:()=>0})
  assert.equal(second.find(r=>r.group===lamp).account,'y')
  assert.equal(second.some(r=>r.group===vase),false)
  // Même quand x est le compte qui a le plus de places : la lampe va sur y ; et sans autre compte, elle ne part pas.
  const swapped=[articles('x',5),articles('y',2)]
  assert.equal(spreadPlan({groups:[lamp],accounts:swapped,prepared,window,random:()=>0})[0].account,'y')
  assert.deepEqual(spreadPlan({groups:[lamp],accounts:[articles('x',5)],prepared,window}),[])
  assert.equal(usage(ready,prepared).get(vase.key).count,perArticle)
  assert.equal(stillOpen(ready,prepared).length,4)
  // Aucun compte Articles avec une place : rien.
  assert.deepEqual(spreadPlan({groups:ready,accounts:accounts.slice(2),prepared:[],window}),[])
})
test('répartition : un compte ne reçoit jamais plus d’annonces que la journée n’a d’heures',()=>{
  const {ready}=postable([account('a',Array.from({length:14},(_,i)=>sale(['Lampe','Vase','Tapis','Horloge','Plaid','Miroir','Coussin','Bougie','Panier','Cadre','Statue','Plateau','Rideau','Guirlande'][i]+' modèle '+'abcdefghijklmn'[i].repeat(4))))])
  const plan=spreadPlan({groups:ready,accounts:[articles('x',50)],prepared:[],limit:20,window:spreadDay(new Date(2026,11,30,18,0)),random:()=>.5})
  // De 18 h 40 à 21 h 30 : 4 départs à 45 minutes d'écart.
  assert.equal(plan.length,4)
  for(let i=1;i<plan.length;i++)assert.ok(plan[i].at-plan[i-1].at>=45*60000)
})
test('déjà en attente : un article préparé ou programmé n’est plus proposé, même vendu souvent ; en ligne, il peut aller sur un 2e compte',()=>{
  const {ready}=postable([account('a',[sale('Lampe champignon chromée'),sale('Lampe champignon chromée orange'),sale('Lampe champignon chromée tactile'),sale('Vase céramique blanc'),sale('Tapis berbère rond'),sale('Horloge murale dorée')])])
  const of=word=>ready.find(g=>g.item.title.startsWith(word)),window=spreadDay(new Date(2026,11,30,10,0)),accounts=[articles('x',9),articles('y',9)]
  // La lampe : 3 ventes, l'annonce en attente vient d'une autre vente que celle montrée.
  const lamp=of('Lampe'),last=lamp.items.at(-1);assert.notEqual(last.id,lamp.item.id)
  const draft={state:'draft',fields:{account_id:'',drop:{sale:last.id}}},queued={state:'scheduled',fields:{account_id:'x',drop:{sale:of('Vase').item.id}}},online={state:'published',published_at:new Date().toISOString(),fields:{account_id:'x',drop:{sale:of('Tapis').item.id}}}
  const prepared=[draft,queued,online],plan=spreadPlan({groups:ready,accounts,prepared,window,random:()=>0})
  assert.deepEqual(plan.map(r=>[r.item.title.split(' ')[0],r.group===of('Tapis')?r.account:'']).sort(),[['Horloge',''],['Tapis','y']])
  assert.deepEqual(stillOpen(ready,prepared).map(g=>g.item.title.split(' ')[0]).sort(),['Horloge','Tapis']);assert.equal(waitingCount(ready,prepared),2)
  // Vendu chez toi, mais une autre annonce attend encore : il patiente aussi.
  assert.deepEqual(spreadPlan({groups:[of('Vase')],accounts,prepared:[queued,{...online,sold:true,fields:{account_id:'y',drop:{sale:of('Vase').item.id}}}],window}),[])
  assert.equal(waitingCount(ready,[]),0)
})
const nouns=['Vase','Tapis','Horloge','Plaid','Miroir','Coussin','Bougie','Panier','Cadre','Statue','Plateau','Rideau','Guirlande','Tabouret','Etagere','Corbeille']
const many=(title,n)=>Array.from({length:n},()=>sale(title))
test('winner : vendu 3 fois ou plus, il part sur 2 comptes le même jour, à 2 heures d’écart ; vendu 2 fois, sur un seul',()=>{
  const {ready}=postable([account('a',[...many('Lampe champignon chromée',winnerSales),...many('Vase céramique blanc',winnerSales-1),sale('Tapis berbère rond')])])
  const window=spreadDay(new Date(2026,11,30,10,0)),accounts=[articles('x',5),articles('y',5),articles('z',5)]
  const of=(plan,word)=>plan.filter(r=>r.item.title.startsWith(word)),apart=([a,b])=>Math.abs(a.at-b.at)/60000
  const plan=spreadPlan({groups:ready,accounts,prepared:[],window,random:()=>.5}),lamps=of(plan,'Lampe')
  assert.deepEqual([lamps.length,of(plan,'Vase').length,of(plan,'Tapis').length],[2,1,1])
  assert.notEqual(lamps[0].account,lamps[1].account);assert.ok(apart(lamps)>=120,String(apart(lamps)));assert.equal(new Set(plan.map(r=>r.key)).size,plan.length)
  // Déjà en ligne sur un compte : une seule de plus, ailleurs.
  const online={state:'published',published_at:new Date(2026,11,29).toISOString(),fields:{account_id:'x',drop:{sale:lamps[0].item.id}}}
  const more=of(spreadPlan({groups:ready,accounts,prepared:[online],window,now:new Date(2026,11,30,10,0)}),'Lampe');assert.equal(more.length,1);assert.notEqual(more[0].account,'x')
  // Vendu une seule fois ailleurs mais déjà vendu chez toi : winner aussi.
  const tapis=ready.find(g=>g.item.title.startsWith('Tapis')),won={...online,sold:true,fields:{account_id:'x',drop:{sale:tapis.item.id}}}
  assert.equal(of(spreadPlan({groups:ready,accounts,prepared:[won],window}),'Tapis').length,2)
  // Un seul compte : une seule annonce. Un nombre choisi reste un maximum.
  assert.equal(of(spreadPlan({groups:ready,accounts:[articles('x',5)],prepared:[],window}),'Lampe').length,1)
  assert.equal(spreadPlan({groups:ready,accounts,prepared:[],window,limit:1}).length,1)
})
test('winners : comptes pleins, comptes à une place, fin de journée : jamais la même heure, jamais deux départs trop proches sur un compte',()=>{
  const {ready}=postable([account('a',nouns.flatMap((n,i)=>many(n+' modèle '+'abcdefghijklmnop'[i].repeat(4),i<9?4:1)))])
  assert.equal(ready.length,nouns.length)
  let seed=7;const dice=()=>(seed=seed*16807%2147483647)/2147483647
  for(const [h,min] of [[8,0],[10,0],[14,30],[18,0],[19,30],[20,5]])for(const frees of [[10,10,10],[1,1,1,1],[9,1,4],[2,2],[1,8],[3,3,3,3,3]])for(let round=0;round<6;round++){
    const window=spreadDay(new Date(2026,11,30,h,min)),accounts=frees.map((f,i)=>articles('c'+i,f)),plan=spreadPlan({groups:ready,accounts,prepared:[],window,random:dice}),at=h+'h'+min+' '+frees
    for(const a of accounts){
      const mine=plan.filter(r=>r.account===a.id)
      assert.ok(mine.length<=Math.min(a.free,slotRoom(window)),at);assert.equal(new Set(mine.map(r=>r.group.key)).size,mine.length,at)
      for(let i=1;i<mine.length;i++)assert.ok(mine[i].at-mine[i-1].at>=45*60000,at)
    }
    for(const r of plan){
      assert.ok(r.at>=window.start&&r.at<=window.end,at)
      const twins=plan.filter(x=>x.group===r.group);assert.ok(twins.length<=(r.group.items.length>=winnerSales?2:1),at)
      if(twins.length>1)assert.ok(Math.abs(twins[0].at-twins[1].at)>=45*60000,at)
    }
  }
  // Deux comptes remplis de winners jusqu'à la dernière heure : aucune heure libre, des annonces échangent la leur, rien n'est perdu.
  const packed=spreadPlan({groups:ready.slice(0,9),accounts:[articles('x',9),articles('y',9)],prepared:[],window:spreadDay(new Date(2026,11,30,14,10)),random:()=>0})
  assert.equal(packed.length,18);for(const r of packed)assert.ok(Math.abs(r.at-packed.find(x=>x!==r&&x.group===r.group).at)>=45*60000)
  // Une place par compte : l'heure de la seconde est repoussée de 2 heures au lieu d'être la même.
  const one=spreadPlan({groups:ready.slice(0,1),accounts:[articles('x',1),articles('y',1)],prepared:[],window:spreadDay(new Date(2026,11,30,10,0)),random:()=>0})
  assert.deepEqual([one.length,(one[1].at-one[0].at)/60000],[2,120])
  // Le soir, un seul départ possible : la seconde annonce laisse sa place à un autre article.
  const late=spreadPlan({groups:ready,accounts:[articles('x',5),articles('y',5)],prepared:[],window:spreadDay(new Date(2026,11,30,20,30)),random:()=>0})
  assert.deepEqual([late.length,new Set(late.map(r=>r.group.key)).size],[2,2])
  assert.equal(spreadPlan({groups:ready.slice(0,1),accounts:[articles('x',5),articles('y',5)],prepared:[],window:spreadDay(new Date(2026,11,30,20,30))}).length,1)
})
test('toutes les places : sans nombre voulu, chaque compte reçoit son nombre d’annonces par jour',()=>{
  const names=['Lampe','Vase','Tapis','Horloge','Plaid','Miroir','Coussin','Bougie','Panier','Cadre','Statue','Plateau','Rideau','Guirlande']
  const {ready}=postable([account('a',names.map((n,i)=>sale(n+' modèle '+'abcdefghijklmn'[i].repeat(4))))])
  const morning=spreadDay(new Date(2026,11,30,10,0)),accounts=[articles('x',6),articles('y',4),articles('z',2),{id:'robes',login:'robes',kind:'clothes',free:9},articles('plein',0),articles('inconnu',null)]
  const per=plan=>plan.reduce((n,r)=>({...n,[r.account]:(n[r.account]||0)+1}),{})
  assert.equal(spreadSizes[0],0,'le premier choix du menu : toutes les places')
  // 14 articles, 12 places : chaque compte est rempli, pas un de plus, et un article ne part que sur un compte.
  for(const limit of [undefined,0]){
    const plan=spreadPlan({groups:ready,accounts,prepared:[],limit,window:morning,random:()=>0})
    assert.deepEqual(per(plan),{x:6,y:4,z:2});assert.equal(new Set(plan.map(r=>r.group.key)).size,12)
  }
  // Un nombre choisi reste respecté.
  assert.deepEqual([5,10,20].map(limit=>spreadPlan({groups:ready,accounts,prepared:[],limit,window:morning}).length),[5,10,12])
  assert.deepEqual(spreadRoom({accounts,window:morning}),{room:slotRoom(morning),places:12})
  // 18 h : il ne reste que 4 départs par compte. Les comptes de 6 et 4 places en reçoivent 4, et c'est dit.
  const evening=spreadDay(new Date(2026,11,30,18,0))
  assert.deepEqual(spreadRoom({accounts,window:evening}),{room:4,places:10})
  assert.deepEqual(per(spreadPlan({groups:ready,accounts,prepared:[],window:evening,random:()=>0})),{x:4,y:4,z:2})
  // Moins d'articles que de places : chaque article une fois, les places en trop restent libres.
  const few=spreadPlan({groups:ready.slice(0,3),accounts,prepared:[],window:morning,random:()=>0})
  assert.equal(few.length,3);assert.equal(new Set(few.map(r=>r.group.key)).size,3)
  // L'autre côté, ou aucun compte : rien à remplir.
  assert.deepEqual([spreadRoom({accounts,kind:'clothes',window:morning}).places,spreadRoom({accounts:undefined,window:morning}).places],[9,0])
})
test('seconde répartition du jour : 45 minutes au moins de toutes les heures déjà prises sur le compte',()=>{
  const names=['Lampe','Vase','Tapis','Horloge','Plaid','Miroir','Coussin','Bougie','Panier','Cadre','Statue','Plateau','Rideau','Guirlande']
  const {ready}=postable([account('a',names.map((n,i)=>sale(n+' modèle '+'abcdefghijklmn'[i].repeat(4))))]),far=45*60000
  const day=spreadDay(new Date(2026,11,30,14,10)),at=(h,m)=>new Date(2026,11,30,h,m).toISOString()
  const taken=[at(15,0),at(17,10),at(17,10),at(19,30),'illisible',new Date(2026,11,31,16,0).toISOString()],busy={...articles('x',9),taken},free=articles('y',3)
  // 14 h 50 à 21 h 30 : 9 départs sans rien de prévu ; 5 autour de 15 h, 17 h 10 et 19 h 30 (15 h 45, 17 h 55, 18 h 40, 20 h 15, 21 h).
  assert.deepEqual([slotRoom(day),slotRoom(day,taken)],[9,5])
  for(const random of [()=>0,()=>.5,()=>.999])for(const n of [1,2,3,5,6,20]){
    const all=[...slotTimes(n,day,random,taken).map(Number)]
    assert.equal(all.length,Math.min(n,5));assert.ok(all.every(t=>t>=+day.start&&t<=+day.end))
    for(const t of all){assert.ok([at(15,0),at(17,10),at(19,30)].every(x=>Math.abs(Date.parse(x)-t)>=far),hm(new Date(t)));assert.ok(all.every(x=>x===t||Math.abs(x-t)>=far))}
  }
  assert.deepEqual(spreadRoom({accounts:[busy,free],window:day}),{room:9,places:8})
  const plan=spreadPlan({groups:ready,accounts:[busy,free],prepared:[],window:day,random:()=>.7})
  assert.equal(plan.filter(r=>r.account==='x').length,5)
  for(const r of plan.filter(r=>r.account==='x'))assert.ok(taken.slice(0,4).every(t=>Math.abs(Date.parse(t)-r.at)>=far),hm(r.at))
  // Un winner sur deux comptes chargés : l'écart entre ses deux annonces ne fait jamais prendre une heure occupée.
  const win=postable([account('a',Array.from({length:3},()=>sale('Lampe champignon chromée')))]).ready,late=spreadDay(new Date(2026,11,30,18,0))
  const pair=spreadPlan({groups:win,accounts:[{...articles('x',1),taken:[at(19,30),at(20,20)]},{...articles('y',1),taken:[at(19,40)]}],prepared:[],window:late,random:()=>0})
  for(const r of pair)for(const t of r.account==='x'?[at(19,30),at(20,20)]:[at(19,40)])assert.ok(Math.abs(Date.parse(t)-r.at)>=far,r.account+' '+hm(r.at))
  // Toutes les heures sont prises : la raison est dite.
  const full=Array.from({length:10},(_,i)=>new Date(+day.start+i*far).toISOString())
  assert.equal(slotRoom(day,full),0);assert.match(spreadIssue({ready,accounts:[{...articles('x',4),taken:full}],window:day}),/plus d’heure libre/)
  assert.equal(spreadIssue({ready,accounts:[{...articles('x',4),taken:full},free],window:day}),'')
})
test('place impossible à remplir : le premier article pas encore proposé, jamais un article déjà sur ce compte ni un que tu as retiré',()=>{
  const {ready}=postable([account('a',['Lampe ronde','Vase strié','Tapis berbère','Horloge murale'].map(t=>sale(t)))]),on=id=>({...articles(id,1)})
  const day=spreadDay(new Date(2026,11,30,10,0)),rows=spreadPlan({groups:ready,accounts:[on('x')],prepared:[],limit:1,window:day,random:()=>0})
  const prepared=[{state:'published',published_at:new Date().toISOString(),fields:{account_id:'x',drop:{sale:ready[1].item.id}}}]
  const spare=spareFor({ready,articles:prepared},rows),first=spare(rows[0])
  assert.equal(first.group.key,ready[2].key);assert.deepEqual([first.account,first.at,first.key,first.price],['x',rows[0].at,ready[2].key+'@x','30'])
  assert.equal(spare(first).group.key,ready[3].key);assert.equal(spare(first),null)
})
test('rien à répartir : la raison est dite en une phrase',()=>{
  const ready=[{}]
  assert.match(spreadIssue({ready,accounts:[{kind:'clothes',free:3}]}),/Aucun compte Articles/)
  assert.match(spreadIssue({ready,accounts:[{kind:'articles',free:null}]}),/indisponibles/)
  assert.match(spreadIssue({ready,accounts:[{kind:'articles',free:0}]}),/plus de place/)
  assert.match(spreadIssue({ready:[],accounts:[{kind:'articles',free:2}]}),/Aucun article sûr/)
  assert.equal(spreadIssue({ready,accounts:[{kind:'articles',free:2},{kind:'articles',free:null}]}),'')
})
test('prix : écrit comme sur Vinted, refusé s’il n’est pas un nombre positif',()=>{
  assert.deepEqual([shownPrice(39.9),shownPrice(25),shownPrice(0),shownPrice(undefined)],['39,90','25','',''])
  assert.deepEqual(['24,90','24.9','30',' 12 '].map(validPrice),[true,true,true,true])
  assert.deepEqual(['','0','abc','-3','12,345','1e3'].map(validPrice),[false,false,false,false,false,false])
})
test('départ automatique : une seule demande à la fois par annonce, et la liste n’est relue que si quelque chose a changé',async()=>{
  const ready=(id,more={})=>({id,state:'draft',ready:true,fields:{drop:{sale:'1',plan:{account:'x',at:'2026-12-30T10:00:00Z'}}},...more})
  const list=[ready('a'),ready('b',{ready:false}),ready('c',{state:'scheduled'}),{id:'d',state:'draft',ready:true,fields:{drop:{sale:'2'}}},
    {id:'e',state:'draft',ready:true,fields:{drop:{sale:'3',plan:{account:'x',stopped:'Plafond atteint.'}}}},ready('f')]
  assert.deepEqual(plannedReady(list).map(a=>a.id),['a','f']);assert.deepEqual(plannedReady(undefined),[])
  const calls=[];let release
  const slow=(action,body)=>{calls.push([action,body.id]);return new Promise(ok=>{release=()=>ok({sent:true})})}
  const first=goPlanned('a',slow),again=goPlanned('a',slow)
  assert.equal(first,again);await Promise.resolve();assert.equal(calls.length,1)
  release();assert.deepEqual(await first,{sent:true})
  // Panne passagère : null, sans exception, et la demande peut être refaite.
  assert.equal(await goPlanned('a',async()=>{throw Error('panne')}),null)
  assert.equal(await goPlanned('a',()=>{throw Error('panne immédiate')}),null)
  assert.equal(await goAll(list,async(_a,b)=>b.id==='a'?null:{sent:false,waiting:true}),false)
  assert.equal(await goAll(list,async(_a,b)=>b.id==='f'?{sent:false,stopped:'Compte bloqué.'}:null),true)
  const sent=[];assert.equal(await goAll(list,async(action,b)=>{sent.push(action+':'+b.id);return {sent:true}}),true)
  assert.deepEqual(sent,['drop-go:a','drop-go:f'])
})

test('« Poster » : première heure libre du compte, 45 minutes après ses autres départs ; journée pleine, le lendemain',()=>{
  const now=new Date(2026,11,30,14,10),iso=(h,m,d=30)=>new Date(2026,11,d,h,m).toISOString(),when=d=>d.getDate()+' '+hm(d)
  const plan=(account,at,more={})=>({state:'draft',fields:{drop:{plan:{account,at,...more}}}}),queued=(account,at)=>({state:'scheduled',scheduled_at:at,fields:{account_id:account}})
  assert.equal(when(soonSlot([],'a1',now)),'30 14:50');assert.equal(when(soonSlot(undefined,'a1',now)),'30 14:50')
  // Un départ déjà prévu à 15 h, un autre en file à 15 h 50 : le trou entre les deux est trop court.
  assert.equal(when(soonSlot([plan('a1',iso(15,0)),queued('a1',iso(15,50))],'a1',now)),'30 16:35')
  // Un autre compte, un départ annulé ou une annonce déjà en ligne ne prennent pas de place.
  assert.equal(when(soonSlot([plan('a2',iso(15,0)),plan('a1',iso(15,0),{stopped:'annulé'}),{state:'published',fields:{account_id:'a1'},scheduled_at:iso(15,0)}],'a1',now)),'30 14:50')
  // Les heures connues du serveur (file de Scalency) comptent aussi.
  assert.equal(when(soonSlot([],'a1',now,[iso(15,0)])),'30 15:45')
  // Toute la journée est prise : demain à 9 h.
  const full=Array.from({length:12},(_,i)=>plan('a1',new Date(new Date(2026,11,30,14,50).getTime()+i*40*60000).toISOString()))
  assert.equal(when(soonSlot(full,'a1',now)),'31 09:00')
})

// 02/01/2027, sa consigne : « je ne veux pas des vêtements qui se vendent par chance, je veux vraiment des bangers ».
test('vêtements à répartir : tout ce qui est trouvé sur un compte suivi part, les plus fortes preuves d’abord ; une vente isolée passe après',()=>{
  const worn=(title,more={})=>sale(title,{clothes:true,size:'M',...more}),shein=(goods,times)=>({state:'found',sure:true,price:8,image:temu(1),shop:'shein',url:'https://onelink.shein.com/65/x'+goods,goods,times})
  const sold=[account('a',[worn('Robe satin dos nu',{likes:3}),worn('Pull doux col roulé',{likes:25,hours:30}),worn('Jupe plissée longue',{likes:70,hours:20,temu:shein('9',3)}),worn('Top dentelle noir',{likes:19,hours:200})]),
    account('b',[worn('Blouse fleurie manches bouffantes',{likes:2,temu:shein('7',2)}),worn('Veste courte simili',{likes:45})])]
  const out=postable(sold,{kind:'clothes'}),{ready}=out
  // Jupe : 70 favoris (3) + 20 heures (2) + vendue 3 fois (3) + marge (1). Pull : 25 favoris (1) + 30 heures (2) + marge (1).
  // Blouse : vendue 2 fois (2) + marge (1). Veste : 45 favoris (2) + marge (1). Robe et top : la marge seule.
  // 02/01/2027 au soir (« quand tu qualifies un compte de bon tu prends tout ce qui est dropshipping dessus ») : la robe et le
  // top, vendus une fois et peu aimés, ne sont plus laissés de côté. Ils passent après les ventes prouvées.
  assert.deepEqual(ready.map(g=>[g.item.title,g.proof.points,g.proof.level]),[['Jupe plissée longue',9,'banger'],['Pull doux col roulé',4,'good'],['Blouse fleurie manches bouffantes',3,'good'],['Veste courte simili',3,'good'],['Robe satin dos nu',1,'luck'],['Top dentelle noir',1,'luck']])
  assert.deepEqual(Object.keys(out).sort(),['ready','thin','unsure'])
  // Vêtements : jamais sous ×2,2 (sa consigne du 02/01/2027). À ×2,2 un habit acheté 8 € part à 17,60 €, pas à 17,59 €.
  assert.deepEqual([clothesSteps,leastOf('clothes'),leastOf('articles'),leastOf(),stepsOf('clothes'),stepsOf('articles')],[[2.2,2.5,3],2.2,1.8,1.8,clothesSteps,ratioSteps])
  const at=price=>postable([account('a',[worn('Robe satin dos nu',{price})])],{kind:'clothes',ratio:leastOf('clothes')})
  assert.deepEqual([at(17.6).ready.length,at(17.6).thin,at(17.59).ready.length,at(17.59).thin],[1,0,0,1])
  // Les articles ne sont pas triés sur ces preuves : une seule vente suffit, comme avant.
  assert.deepEqual([postable([account('a',[sale('Lampe champignon chromée',{likes:0})])]).ready.length,postable([account('a',[sale('Lampe champignon chromée')])]).ready[0].proof],[1,undefined])
})

import {shotsFor,shotsNeeded,sourceOf} from './rivalSpread.js'
test('images d’une répartition : chaque article en demande autant que son annonce vendue avait de photos',()=>{
  const photo=n=>'https://images1.vinted.net/t/0'+n+'/f800/a.webp?s=x',item=(n,more={})=>({image:photo(1),photos:Array.from({length:n},(_,i)=>photo(i+1)),...more})
  const supplier='https://img.kwcdn.com/product/fancy/abcdef-123.jpg'
  assert.deepEqual(sourceOf(item(1,{temu:{image:supplier}})),{temu:supplier,sold:[photo(1)],shots:1})
  assert.deepEqual(sourceOf(item(5)),{temu:'',sold:[photo(1),photo(2),photo(3)],shots:3})
  assert.deepEqual([1,2,3,5].map(n=>shotsFor(item(n))),[1,2,3,3])
  // Fiche pas lue : seule la photo de la carte est connue, on ne sait pas combien l'annonce en avait. Trois, comme avant.
  assert.deepEqual(sourceOf({image:photo(1)}),{temu:'',sold:[photo(1)]});assert.equal(shotsFor({image:photo(1)}),3);assert.equal(shotsFor({image:photo(1),photos:[]}),3)
  assert.equal(shotsNeeded([{item:item(1)},{item:item(2)},{item:{image:photo(1)}}]),6);assert.equal(shotsNeeded([]),0)
})

// 02/01/2027, sa consigne : « je voulais juste les sacs qui marchaient vraiment bien donc pas plus de 2 sacs à poster par jour ».
const bagSale=(title,more={})=>sale(title,{category:['Femmes','Sacs','Sacs à main'],category_id:'19',...more})
test('sacs : 2 annonces de sac par jour au plus, tous comptes confondus ; ceux que tu as vendus d’abord, puis les plus vendus',()=>{
  const sold=[bagSale('Sac bandoulière matelassé noir'),bagSale('Sac seau tressé beige'),bagSale('Sac banane velours vert'),bagSale('Cabas toile rayée marine'),bagSale('Pochette soirée strass argent'),
    sale('Lampe champignon chromée'),sale('Vase céramique blanc'),sale('Tapis berbère rond'),sale('Ceinture cuir tressée',{category:['Femmes','Accessoires','Ceintures'],category_id:'20'})]
  const {ready}=postable([account('a',sold)]),now=new Date(2026,11,30,10,0),window=spreadDay(now),accounts=[articles('x',9),articles('y',9)]
  assert.equal(bagsPerDay,2);assert.equal(ready.filter(bagGroup).length,5,'une ceinture n’est pas un sac')
  const plan=spreadPlan({groups:ready,accounts,prepared:[],window,now,random:()=>0})
  // Les 4 autres articles partent tous ; des 5 sacs, 2 seulement.
  assert.equal(plan.filter(r=>bagGroup(r.group)).length,2);assert.equal(plan.filter(r=>!bagGroup(r.group)).length,4)
  assert.equal(bagsWaiting({ready,articles:[],window},plan),3)
  // Un sac déjà prévu ce jour-là (préparé, en file ou déjà en ligne) compte : il ne reste qu'une place de sac.
  const mine=(state,at,more={})=>({state,...(state==='published'?{published_at:at}:{scheduled_at:at}),fields:{title:'Sac cabas fleuri',account_id:'z',drop:{sale:'999',kind:'articles',sold:'Sac cabas fleuri rose',...more}}})
  const at=h=>new Date(2026,11,30,h,0).toISOString()
  for(const one of [mine('scheduled',at(15)),mine('published',at(9)),{state:'draft',fields:{title:'Sac cabas fleuri',drop:{sale:'999',kind:'articles',sold:'Joli sac',plan:{account:'z',at:at(16)}}}}]){
    assert.equal(bagsOn([one],window.day),1)
    assert.equal(spreadPlan({groups:ready,accounts,prepared:[one],window,now,random:()=>0}).filter(r=>bagGroup(r.group)).length,1)
  }
  // Ne comptent pas : un sac d'un autre jour, un départ annulé, une ceinture, une robe.
  const others=[mine('scheduled',new Date(2026,11,31,15,0).toISOString()),{state:'draft',fields:{title:'Sac',drop:{sale:'1',kind:'articles',sold:'Sac',plan:{account:'z',at:at(16),stopped:'Plus de place.'}}}},
    {state:'scheduled',scheduled_at:at(15),fields:{title:'Ceinture cuir',drop:{sale:'2',kind:'articles',sold:'Ceinture cuir'}}},{state:'scheduled',scheduled_at:at(15),fields:{title:'Robe avec sac assorti',drop:{sale:'3',kind:'clothes',sold:'Sac'}}}]
  assert.equal(bagsOn(others,window.day),0);assert.equal(bagsOn(undefined,window.day),0)
  // Deux sacs déjà prévus : plus aucun sac, les autres articles partent quand même.
  const full=spreadPlan({groups:ready,accounts,prepared:[mine('scheduled',at(15)),mine('scheduled',at(17))],window,now,random:()=>0})
  assert.deepEqual([full.filter(r=>bagGroup(r.group)).length,full.length],[0,4])
  // Le sac que tu as déjà vendu passe devant les autres sacs.
  const seau=ready.find(g=>/seau/.test(g.item.title)),gone={state:'published',sold:true,published_at:at(8),fields:{title:'Sac seau',account_id:'q',drop:{sale:seau.item.id,kind:'articles',sold:'Sac seau'}}}
  const old={...gone,published_at:new Date(2026,11,20,8,0).toISOString()}
  const first=spreadPlan({groups:ready,accounts,prepared:[old],window,now,random:()=>0}).filter(r=>bagGroup(r.group))
  // Vendu chez toi : il part sur 2 comptes, et prend donc les 2 places de sac du jour.
  assert.deepEqual(first.map(r=>[r.group===seau,r.mine]),[[true,1],[true,1]]);assert.notEqual(first[0].account,first[1].account)
  // Une place à remplir en cours de route ne va jamais à un 3e sac.
  const onlyBags=postable([account('a',[bagSale('Sac bandoulière matelassé noir'),bagSale('Sac seau tressé beige'),bagSale('Sac banane velours vert'),sale('Lampe champignon chromée')])]).ready
  const rows=spreadPlan({groups:onlyBags,accounts:[articles('x',2)],prepared:[],window,now,random:()=>0})
  assert.equal(rows.filter(r=>bagGroup(r.group)).length,2)
  const spare=spareFor({ready:onlyBags,articles:[],window},rows),next=spare(rows[0])
  assert.equal(bagGroup(next.group),false);assert.equal(spare(rows[0]),null)
  // Côté Vêtements : la règle ne s'applique pas.
  assert.equal(bagsWaiting({ready,articles:[],window,kind:'clothes'},[]),0)
})
test('« Programmer les N » : chaque annonce sur son compte, à sa première heure libre ; compte plein, demain matin ; jamais un 3e sac le même jour',()=>{
  const now=new Date(2026,11,30,14,10),when=d=>d.getDate()+' '+hm(d),iso=(h,m,d=30)=>new Date(2026,11,d,h,m).toISOString()
  const ready=(id,account,title='Lampe chromée',more={})=>({id,version:3,state:'draft',ready:true,fields:{title,drop:{sale:id,kind:'articles',sold:title,plan:{account,at:iso(9,0),stopped:'Ce compte a déjà toutes ses annonces du jour.'},...more}}})
  const accounts=[{...articles('a1',2),taken:[iso(15,0)]},articles('a2',0),{id:'r1',login:'robes',kind:'clothes',free:3},articles('a3',null)]
  const list=[ready('1','a1'),ready('2','a1'),ready('3','a1'),ready('4','a2'),ready('5','parti'),ready('6','r1'),{id:'7',state:'draft',ready:true,fields:{title:'Sans répartition',drop:{sale:'7',kind:'articles'}}},ready('8','a3')]
  const {send,left}=resendPlan(list,{accounts,articles:list,now})
  // a1 a 2 places aujourd'hui, et un départ déjà en file à 15 h : 15 h 45 puis 16 h 30 ; la 3e part demain à 9 h.
  assert.deepEqual(send.map(s=>[s.article.id,s.account,when(s.at)]),[['1','a1','30 15:45'],['2','a1','30 16:30'],['3','a1','31 09:00'],['4','a2','31 09:00'],['8','a3','30 14:50']])
  // Sans compte possible : compte disparu, article sur un compte Vêtements, annonce jamais répartie.
  assert.deepEqual(left.map(a=>a.id),['5','6','7'])
  // Sacs : un sac part déjà aujourd'hui ; un seul de plus ce jour-là, les suivants 2 par jour.
  const bag=(id,account)=>ready(id,account,'Sac bandoulière noir'),queued={state:'scheduled',scheduled_at:iso(18,0),fields:{title:'Sac seau',account_id:'b9',drop:{sale:'50',kind:'articles',sold:'Sac seau beige'}}}
  const bags=[bag('b1','b1'),bag('b2','b2'),bag('b3','b3'),bag('b4','b4'),ready('l1','b5')],five=['b1','b2','b3','b4','b5'].map(id=>articles(id,5))
  assert.deepEqual(resendPlan(bags,{accounts:five,articles:[...bags,queued],now}).send.map(s=>[s.article.id,when(s.at)]),[['b1','30 14:50'],['b2','31 09:00'],['b3','31 09:00'],['b4','1 09:00'],['l1','30 14:50']])
  assert.deepEqual(resendPlan(undefined),{send:[],left:[]})
})
test('« Programmer les N » : Scalency demande une pause, le même envoi est redemandé ; un autre refus est rendu tout de suite',async()=>{
  const busy=Object.assign(Error('Limite Scalency atteinte.'),{status:429}),slept=[],sleep=async ms=>{slept.push(ms)}
  let calls=0
  assert.equal(await sendPatient(async()=>{if(++calls<3)throw busy;return 'parti'},{sleep}),'parti');assert.deepEqual([calls,slept],[3,[20000,20000]])
  // L'attente indiquée par Scalency est suivie, 70 secondes au plus.
  slept.length=0;calls=0
  await sendPatient(async()=>{if(++calls<3)throw Object.assign(Error('x'),{status:429,retryAfterSeconds:calls===1?5:300});return 1},{sleep});assert.deepEqual(slept,[5000,70000])
  // 4 pauses au plus, puis le refus est rendu.
  calls=0;const paused=[]
  await assert.rejects(sendPatient(async()=>{calls++;throw busy},{sleep,paused:n=>paused.push(n)}),/Limite Scalency/);assert.deepEqual([calls,paused],[5,[1,2,3,4]])
  calls=0
  await assert.rejects(sendPatient(async()=>{calls++;throw Object.assign(Error('Ce compte a déjà toutes ses annonces du jour.'),{status:409})},{sleep}),/toutes ses annonces/);assert.equal(calls,1)
})
