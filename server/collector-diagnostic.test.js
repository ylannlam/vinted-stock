import test from 'node:test'
import assert from 'node:assert/strict'
import {robotDiagnostic} from '../api/collector.js'

test('le diagnostic du robot ne garde que des champs courts et connus',()=>{
  const d=robotDiagnostic({code:'page_hidden',version:'1.4.15',hidden:true,focused:'oui',retried:true,cookie:'secret',first_attempt_hidden:false},{expected_sku:'sz123'})
  assert.equal(typeof d.at,'string')
  delete d.at
  assert.deepEqual(d,{code:'page_hidden',sku:'sz123',version:'1.4.15',hidden:true,focused:null,first_attempt_hidden:false,retried:true})
  assert.equal(robotDiagnostic(null,{expected_supplier_id:'42'}).sku,'42')
  assert.equal(robotDiagnostic({code:'x'.repeat(500)},{}).code.length,40)
})
