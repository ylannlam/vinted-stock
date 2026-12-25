import test from 'node:test'
import assert from 'node:assert/strict'
import {redoHandled,redoPending,redoPlan} from '../src/lib/photoRedo.js'

const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),raw:m}}
const T1='2026-12-25T08:00:00.000Z',T2='2026-12-25T10:00:00.000Z'
const row=(id,more={})=>({id,sku:'S'+id,redo_at:T1,...more})

test('« refaire » demandé ailleurs : l’extension oublie l’ancienne série, une seule fois par demande',()=>{
  const m=memory(),r=row('a')
  assert.equal(redoPending(r,m),true)
  // Elle tient encore l’ancienne série : à oublier.
  assert.deepEqual(redoPlan([r],{a:{state:'generated'}},m),{reset:[r],done:[]})
  redoHandled([r],m)
  assert.equal(redoPending(r,m),false,'une fois oubliée, la demande est réglée dans ce navigateur')
  // Régénérée ensuite : plus jamais oubliée pour la même demande, sinon chaque robe serait générée en boucle.
  assert.deepEqual(redoPlan([r],{a:{state:'generated'}},m),{reset:[],done:[]})
  // Une nouvelle demande, plus tard, compte de nouveau.
  const again=row('a',{redo_at:T2})
  assert.equal(redoPending(again,m),true)
  assert.deepEqual(redoPlan([again],{a:{state:'generated'}},m).reset,[again])
})
test('« refaire » : rien à oublier si l’extension ne tient pas la robe, et aucun envoi en cours n’est touché',()=>{
  const m=memory()
  // Ce navigateur ne connaît pas la robe (ou vient de la remettre à zéro lui-même) : réglé, sans rien toucher.
  assert.deepEqual(redoPlan([row('a')],{a:{state:'ready',text:''}},m),{reset:[],done:[row('a')]})
  // État pas encore lu (extension absente, téléphone) : on ne décide rien.
  assert.deepEqual(redoPlan([row('a')],{},m),{reset:[],done:[]})
  assert.deepEqual(redoPlan([row('a')],null,m),{reset:[],done:[]})
  // Un message en route, une robe « à vérifier », un dépôt en cours : c’est à l’utilisateur de regarder le chat.
  for(const state of ['running','submitted','sent','check','prepared','depositing','error','blocked'])
    assert.deepEqual(redoPlan([row('a')],{a:{state}},m),{reset:[],done:[]},state)
  assert.deepEqual(redoPlan([row('a')],{a:{state:'generated',pendingDeposit:true}},m),{reset:[],done:[]})
  // Déposée puis à refaire : l’extension la tient « générée, déposée » : elle l’oublie aussi.
  assert.deepEqual(redoPlan([row('a')],{a:{state:'generated',deposited:2}},m).reset,[row('a')])
})
test('« refaire » : jamais pour une robe sans demande, déjà envoyée, ou qui a ses photos',()=>{
  const m=memory()
  assert.equal(redoPending({id:'a'},m),false)
  assert.equal(redoPending(null,m),false)
  assert.equal(redoPending(undefined,m),false)
  assert.equal(redoPending(row('a',{images_generated:true}),m),false,'la nouvelle série est déjà là')
  assert.equal(redoPending(row('a',{problem:'staged'}),m),false,'ses photos sont de côté')
  assert.equal(redoPending(row('a',{submitted_at:T2}),m),false)
  assert.deepEqual(redoPlan([{id:'a'},row('b',{images_generated:true})],{a:{state:'generated'},b:{state:'generated'}},m),{reset:[],done:[]})
})
test('« refaire » : la mémoire du navigateur reste bornée et résiste à une valeur abîmée',()=>{
  const m=memory()
  redoHandled(Array.from({length:320},(_,i)=>row('r'+i)),m)
  const kept=JSON.parse(m.raw.get('stock-vinted:photo-redo'))
  assert.equal(Object.keys(kept).length,300)
  assert.equal(redoPending(row('r319'),m),false);assert.equal(redoPending(row('r0'),m),true,'les plus anciennes sortent')
  // Une robe revue remonte en fin de liste : elle ne sort pas avant les autres.
  redoHandled([row('r20')],m);redoHandled(Array.from({length:299},(_,i)=>row('n'+i)),m)
  assert.equal(redoPending(row('r20'),m),false)
  m.setItem('stock-vinted:photo-redo','{pas du json')
  assert.equal(redoPending(row('a'),m),true);redoHandled([row('a')],m);assert.equal(redoPending(row('a'),m),false)
  m.setItem('stock-vinted:photo-redo','[1,2]');assert.equal(redoPending(row('z'),m),true)
  // Pas de mémoire (navigation privée stricte) : la demande reste à traiter, sans plantage.
  assert.equal(redoPending(row('a'),null),true);redoHandled([row('a')],null)
  redoHandled([],m)
})
