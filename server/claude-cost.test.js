import test from 'node:test'
import assert from 'node:assert/strict'
import {claudeMonth,claudePrice,noteClaude} from './claude-cost.js'
import {rivalText} from './rival-post.js'
import {claudeLine} from '../src/lib/claudeCost.js'

const store=()=>{const rows=new Map(),wait=()=>new Promise(r=>setTimeout(r,2));return {rows,from:()=>({
  select:()=>({eq:(_c,id)=>({maybeSingle:async()=>{await wait();return {data:rows.has(id)?{value:rows.get(id)}:null}}})}),
  upsert:async r=>{await wait();rows.set(r.id,r.value);return {data:null}}})}}
const dec=Date.parse('2026-12-31T22:59:00Z'),jan=Date.parse('2026-12-31T23:01:00Z')

test('coût de Claude : prix lu et écrit, total par mois de Paris, aucun ajout perdu quand ils arrivent ensemble',async()=>{
  assert.equal(claudePrice({input_tokens:1000,output_tokens:100}),0.006);assert.equal(claudePrice(null),0)
  const db=store();await Promise.all(Array.from({length:5},()=>noteClaude(db,0.006,1,dec)));await noteClaude(db,0.01,0,jan);await noteClaude(db,0,1,dec)
  assert.deepEqual(await claudeMonth(db,{key:'k',now:dec}),{listings:5,usd:0.03});assert.deepEqual(await claudeMonth(db,{key:'k',now:jan}),{listings:0,usd:0.01})
  assert.equal(await claudeMonth(db,{key:''}),null)
  await noteClaude({from(){throw Error('panne')}},0.01,1);await noteClaude(db,0.006,1,dec);assert.equal((await claudeMonth(db,{key:'k',now:dec})).listings,6)
})
test('coût noté pour chaque annonce : les essais refusés comptent dans le prix, une annonce non créée aussi',async()=>{
  const notes=[],note=async(_db,usd,made)=>notes.push([usd,made]),good={title:'Veilleuse ronde de chevet',description:'Une petite lumière douce pour la table de nuit.'}
  let n=0;await rivalText({title:'Lampe champignon rouge'},{note,rewrite:async(_s,{spent})=>{spent(1);return n++?good:{...good,title:'Lampe champignon rouge'}}})
  await assert.rejects(rivalText({title:'Lampe champignon rouge'},{note,rewrite:async(_s,{spent})=>{spent(1);return {...good,title:'Lampe champignon rouge'}}}))
  await rivalText({title:'Lampe champignon rouge'},{note,rewrite:async()=>good})
  assert.deepEqual(notes,[[2,1],[2,0]])
})
test('la ligne de l’onglet Concurrents',()=>{
  assert.equal(claudeLine(null),'');assert.match(claudeLine({listings:0,usd:0}),/rien de dépensé/)
  assert.equal(claudeLine({listings:12,usd:0.084}),'Textes écrits par Claude ce mois-ci : 0,08 $ pour 12 annonces, soit 0,7 centime de dollar par annonce.')
  assert.equal(claudeLine({listings:1,usd:0.006}),'Textes écrits par Claude ce mois-ci : moins de 0,01 $ pour 1 annonce, soit 0,6 centime de dollar par annonce.')
})
