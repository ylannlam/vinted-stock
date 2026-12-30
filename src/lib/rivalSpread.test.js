import test from 'node:test'
import assert from 'node:assert/strict'
import {perArticle,postable,shownPrice,slotRoom,slotTimes,spreadDay,spreadIssue,spreadPlan,stillOpen,usage,validPrice} from './rivalSpread.js'
import {goAll,goPlanned,plannedReady} from './rivalGo.js'

const temu=n=>'https://img.kwcdn.com/product/fancy/abc-'+n+'.jpg',shot=n=>'https://images1.vinted.net/t/0'+n+'/a.webp?s=1'
let next=100
// Une vente trouvée et sûre, avec ses deux photos.
const sale=(title,more={})=>({id:String(next++),title,price:30,image:shot(1),photos:[shot(1),shot(2)],at:'2026-12-29T10:00:00Z',temu:{state:'found',sure:true,price:8,image:temu(1),url:'https://www.temu.com/fr/x-g-1.html'},...more})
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
    account('b',[sale('Lampe champignon chromée rétro',{at:'2026-12-29T13:00:00Z',temu:{state:'found',sure:false,price:8,image:temu(1)}}),sale('Table bambou pliante',{price:0}),
      sale('Boule disco murale',{photos:[shot(3)],temu:{state:'found',sure:true,price:5,image:''}}),sale('Horloge murale dorée',{temu:{state:'found',sure:false,price:6,image:temu(4)}})]),
    account('c',[sale('Lampe champignon chromée tactile',{at:'2026-12-29T12:00:00Z'})])])
  // La lampe : 3 ventes sur 3 comptes. La plus récente est celle où le robot hésite : c'est la vente sûre la plus récente qui sert de modèle. Le miroir (à vérifier) et l'horloge (le robot hésite) restent au bouton « Poster ».
  assert.deepEqual(ready.map(g=>[g.item.title,g.items.length]),[['Lampe champignon chromée tactile',3]])
  assert.equal(unsure,2)
  assert.deepEqual(postable([]).ready,[]);assert.deepEqual(postable(undefined),{ready:[],unsure:0})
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
  // Déjà préparée sur x : la lampe ne retourne pas sur x. Déjà sur 2 comptes : le vase ne part plus.
  const lamp=ready.find(g=>/Lampe/.test(g.item.title)),vase=ready.find(g=>/Vase/.test(g.item.title))
  const prepared=[{fields:{account_id:'x',drop:{sale:lamp.item.id}}},{fields:{account_id:'',drop:{sale:vase.item.id,plan:{account:'x'}}}},{fields:{account_id:'y',drop:{sale:vase.item.id}}},{fields:{title:'sans vente'}}]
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
