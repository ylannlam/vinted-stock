import test from 'node:test'
import assert from 'node:assert/strict'
import {KEPT_LIFETIME,KEPT_MAX,clearViewCache,forgetKeptViews,keepView,keptView,setViewCacheScope} from './viewCache.js'

// Faux localStorage : mêmes cinq gestes que le vrai.
const shelf=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>{m.set(k,String(v))},removeItem:k=>{m.delete(k)},key:i=>[...m.keys()][i]??null,get length(){return m.size}}}
const t0=Date.parse('2026-12-25T03:00:00Z')

test('25/12/2026 : la dernière lecture de l’accueil est gardée d’une visite à l’autre, pour le même utilisateur seulement',()=>{
  const store=shelf()
  setViewCacheScope('lea:admin')
  keepView('day',{sales:{pack:3}},t0,store)
  // Rechargement de la page : la mémoire de page est vide, la copie gardée répond.
  clearViewCache()
  assert.deepEqual(keptView('day',t0+60000,store),{sales:{pack:3}})
  setViewCacheScope('tom:stock')
  assert.equal(keptView('day',t0+60000,store),undefined,'autre utilisateur sur le même appareil')
  assert.equal(store.length,0,'la copie d’un autre est effacée')
})
test('une copie trop vieille, trop grosse ou illisible ne sert pas',()=>{
  const store=shelf()
  setViewCacheScope('lea:admin')
  keepView('day',{n:1},t0,store)
  assert.equal(keptView('day',t0+KEPT_LIFETIME,store),undefined,'12 h passées')
  keepView('day',{n:1},t0,store)
  assert.equal(keptView('day',t0-5000,store),undefined,'horloge reculée')
  keepView('home',{n:1},t0,store)
  keepView('home',{text:'x'.repeat(KEPT_MAX)},t0,store)
  assert.equal(keptView('home',t0,store),undefined,'trop gros : l’ancienne copie ne reste pas à sa place')
  store.setItem('sv-vue:day','{pas du json')
  assert.equal(keptView('day',t0,store),undefined)
})
test('sans utilisateur connu, rien n’est gardé ni relu ; la déconnexion efface tout sans toucher au reste',()=>{
  const store=shelf()
  setViewCacheScope('')
  keepView('day',{n:1},t0,store)
  assert.equal(store.length,0)
  setViewCacheScope('lea:admin')
  keepView('day',{n:1},t0,store);keepView('home',{n:2},t0,store);store.setItem('activeTab','ventes')
  forgetKeptViews(store)
  assert.equal(keptView('day',t0,store),undefined)
  assert.equal(store.getItem('activeTab'),'ventes')
  assert.equal(store.length,1)
})
test('un stockage refusé par le navigateur (mode privé, quota) ne casse rien',()=>{
  const broken={getItem(){throw new Error('refusé')},setItem(){throw new Error('quota')},removeItem(){throw new Error('refusé')},key(){throw new Error('refusé')},length:3}
  setViewCacheScope('lea:admin')
  assert.doesNotThrow(()=>keepView('day',{n:1},t0,broken))
  assert.equal(keptView('day',t0,broken),undefined)
  assert.doesNotThrow(()=>forgetKeptViews(broken))
})
