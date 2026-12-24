import test from 'node:test'
import assert from 'node:assert/strict'
import {movePhoto} from '../src/lib/photoOrder.js'
import {draftPrice,priceOriginLabel} from '../src/lib/library.js'
import {LOT_LIMIT,accountReadySummary,lotAcceptedMessage,pageReadyLabel} from '../src/lib/batchSelection.js'
import {lotEntryActions} from './scalency-lots.js'
import {batchDrafts} from './scalency-batch.js'

test('« Mettre en couverture » place la photo en tête sans perdre les autres',()=>{
  const list=['a','b','c','d']
  assert.deepEqual(movePhoto(list,2,0),['c','a','b','d'])
  assert.deepEqual(movePhoto(list,0,1),['b','a','c','d'])
  assert.equal(movePhoto(list,0,0),list)
  assert.equal(movePhoto(list,-1,0),list)
  assert.equal(movePhoto(list,3,4),list)
})

test('le prix d’une nouvelle annonce : manuel d’abord, sinon grille, jamais par-dessus une saisie',()=>{
  assert.deepEqual(draftPrice({manual:32,grid:39}),{price:'32',origin:'manual'})
  assert.deepEqual(draftPrice({manual:'29.5'}),{price:'29.5',origin:'manual'})
  assert.deepEqual(draftPrice({grid:39}),{price:'39',origin:'grid'})
  assert.deepEqual(draftPrice({grid:null}),{price:'',origin:''})
  assert.deepEqual(draftPrice({}),{price:'',origin:''})
  assert.equal(draftPrice({manual:32,edited:true}),null)
  assert.equal(draftPrice({grid:39,edited:true}),null)
  assert.equal(priceOriginLabel('grid'),'Prix de grille')
  assert.equal(priceOriginLabel('manual'),'Prix manuel')
  assert.equal(priceOriginLabel(''),'')
})

test('l’atelier distingue la page chargée et toutes les prêtes du compte, plafond compris',()=>{
  assert.equal(pageReadyLabel(36),'Sélectionner les 36 prêtes de cette page')
  assert.equal(pageReadyLabel(1),'Sélectionner la prête de cette page')
  assert.equal(LOT_LIMIT,100)
  assert.match(accountReadySummary({total:140,count:100,remaining:12}),/^140 brouillons prêts.*plafonné à 100.*les 100 plus anciennes.*12 place\(s\)/)
  assert.match(accountReadySummary({total:40,count:40}),/^40 brouillons prêts.*Plafond d’un lot : 100/)
  assert.doesNotMatch(accountReadySummary({total:40,count:40}),/place/)
  assert.equal(accountReadySummary({total:0}),'Aucun brouillon prêt sur ce compte.')
  assert.doesNotMatch(lotAcceptedMessage,/Garde cet onglet/)
})

test('un échec programmé propose un nouveau créneau, un échec sans horaire une relance directe',()=>{
  const draft={state:'draft',version:5}
  assert.deepEqual(lotEntryActions({status:'failed',scheduled_for:'2026-12-11T09:00:00Z'},draft,3),{editable:true,retryable:false,reschedulable:true})
  assert.deepEqual(lotEntryActions({status:'failed',scheduled_for:null},draft,3),{editable:true,retryable:true,reschedulable:false})
  // Fiche modifiée depuis l'échec, ou entrée encore en cours : pas de reprise automatique.
  assert.deepEqual(lotEntryActions({status:'failed',scheduled_for:'2026-12-11T09:00:00Z'},{state:'draft',version:6},3),{editable:true,retryable:false,reschedulable:false})
  assert.deepEqual(lotEntryActions({status:'queued',scheduled_for:'2026-12-11T09:00:00Z'},draft,3),{editable:true,retryable:false,reschedulable:false})
  assert.deepEqual(lotEntryActions({status:'failed',scheduled_for:null},undefined,3),{editable:false,retryable:false,reschedulable:false})
})

test('la reprogrammation lit une seule fiche prête du compte',async()=>{
  const id='5b0c9a3e-4c1f-4e4a-9c43-1d2f8a7b6c51',calls=[]
  const query={select(){return query},order(){return query},
    eq(k,v){calls.push(['eq',k,v]);return query},is(k,v){calls.push(['is',k,v]);return query},
    range(){return Promise.resolve({data:[],count:0})}}
  const db={from(name){assert.equal(name,'listing_drafts');return query},storage:{from:()=>({})}}
  const result=await batchDrafts(db,{id:'owner'},{account:'vt-1',ready:'1',draft:id})
  assert.deepEqual(result.rows,[])
  assert.ok(calls.some(([op,k,v])=>op==='eq'&&k==='id'&&v===id))
  assert.ok(calls.some(([op,k,v])=>op==='eq'&&k==='payload->batch->>status'&&v==='ready'))
  await assert.rejects(batchDrafts(db,{id:'owner'},{account:'vt-1',ready:'1',draft:'pas-un-id'}),/Brouillon invalide/)
  await assert.rejects(batchDrafts(db,{id:'owner'},{account:'vt-1',draft:id}),/Brouillon invalide/)
})
