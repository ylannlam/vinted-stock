import test from 'node:test'
import assert from 'node:assert/strict'
import {accountFacts} from '../src/lib/accountFacts.js'

const now=Date.parse('2026-12-31T12:00:00Z'),ago=n=>new Date(now-n*86400000).toISOString()
test('chiffres d’un compte : type, pause, annonces par jour, en ligne et ventes sur 30 jours',()=>{
  const facts=accountFacts({
    health:{accounts:[{login:'Lea.Dressing',block:null},{login:'ninon',block:{kind:'articles',label:'Compte Articles'}},{login:'zoe',block:{kind:'temporary',label:'Bannissement temporaire',until:ago(-2)}},{login:'neuf',block:{kind:'starter',label:'Compte neuf'}}]},
    cadence:[{login:'lea.dressing',day_limit:3},{login:'zoe'}],
    board:{groups:[{listings:[{account:'lea.dressing',status:'en ligne'},{account:'lea.dressing',status:'vendue'},{account:'Lea.Dressing',status:'en ligne'}]}],
      sales:[{account:'lea.dressing',date:ago(1),lines:[]},{account:'lea.dressing',date:ago(45),lines:[]},{account:'lea.dressing',date:ago(2),status:'cancelled',lines:[]}]},
  },now)
  assert.deepEqual(facts.get('@LEA.dressing'),{kind:'Vêtements',block:null,perDay:3,online:2,sales:1,lastSale:Date.parse(ago(1))})
  assert.equal(facts.get('ninon').kind,'Articles');assert.equal(facts.get('ninon').block,null)
  assert.equal(facts.get('zoe').block.label,'Bannissement temporaire');assert.equal(facts.get('zoe').perDay,undefined);assert.equal(facts.get('zoe').online,0)
  assert.equal(facts.get('neuf').block,null)
})
test('source absente : la case reste vide, jamais un zéro inventé',()=>{
  assert.deepEqual(accountFacts({},now).get('lea'),{})
  assert.equal(accountFacts({health:{accounts:[{login:'lea',block:null}]}},now).get('lea').online,undefined)
})
