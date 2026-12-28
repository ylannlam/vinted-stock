import test from 'node:test'
import assert from 'node:assert/strict'
import {robotDiagnostic,robotJournal} from '../api/collector.js'

test('le diagnostic du robot ne garde que des champs courts et connus',()=>{
  const d=robotDiagnostic({code:'page_hidden',version:'1.4.15',hidden:true,focused:'oui',retried:true,cookie:'secret',first_attempt_hidden:false},{expected_sku:'sz123'})
  assert.equal(typeof d.at,'string')
  delete d.at
  assert.deepEqual(d,{code:'page_hidden',sku:'sz123',version:'1.4.15',hidden:true,focused:null,first_attempt_hidden:false,retried:true})
  assert.equal(robotDiagnostic(null,{expected_supplier_id:'42'}).sku,'42')
  assert.equal(robotDiagnostic({code:'x'.repeat(500)},{}).code.length,40)
})

test('le journal du robot : dernières lignes seulement, courtes, sans jeton ni adresse e-mail',()=>{
  const j=robotJournal({version:'1.14.2',lines:['a',42,'  ','jeton svpc_abc.DEF123 reçu','écrire à jean.dupont@exemple.fr vite','x'.repeat(900)]})
  assert.equal(typeof j.at,'string')
  assert.deepEqual([j.version,j.lines.slice(0,3)],['1.14.2',['a','jeton svpc_… reçu','écrire à …@… vite']])
  assert.equal(j.lines[3].length,300)
  const many=robotJournal({lines:Array.from({length:900},(_,k)=>'ligne '+k)})
  assert.deepEqual([many.lines.length,many.lines[0],many.lines.at(-1),many.version],[400,'ligne 500','ligne 899',null])
  // 400 lignes pleines dépasseraient la place : les plus anciennes partent.
  const heavy=robotJournal({lines:Array.from({length:400},(_,k)=>k+' '+'y'.repeat(298))})
  assert.ok(heavy.lines.length<400&&heavy.lines.join('\n').length<=60000&&heavy.lines.at(-1).startsWith('399 '))
  assert.deepEqual(robotJournal(null).lines,[])
  // Faits marquants : même nettoyage, 200 au plus ; un ancien robot n'en envoie pas.
  const ev=robotJournal({lines:['a'],events:[...Array.from({length:250},(_,k)=>'fait '+k),'jeton svpc_abc.DEF',7]})
  assert.deepEqual([ev.events.length,ev.events[0],ev.events.at(-1),ev.lines],[200,'fait 51','jeton svpc_…',['a']])
  assert.deepEqual(robotJournal({lines:['a']}).events,[])
  assert.deepEqual(robotJournal({lines:'tout'}).lines,[])
})
