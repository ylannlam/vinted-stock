import test from 'node:test'
import assert from 'node:assert/strict'
import {changeLines,historyKind} from '../src/lib/historyText.js'

test('historique : les valeurs sont en français, les champs vides et les identifiants ne s’affichent pas bruts',()=>{
  assert.deepEqual(changeLines({action:'updated',changes:{creation_stage:{before:'post1',after:'post2'},statut:{before:'en_preparation',after:'banni_def'},is_ready:{before:false,after:true}}}),
    ['Préparation du compte : Jour 1 → Jour 2','Statut du compte : En préparation → Banni définitivement','Prêt : Non → Oui'])
  assert.deepEqual(changeLines({action:'updated',changes:{background_id:{before:'11111111-1111-4111-8111-111111111111',after:'22222222-2222-4222-8222-222222222222'},actual_cost:{before:null,after:12.5}}}),['Fond : changé','Coût payé : 12.5'])
  assert.deepEqual(changeLines({action:'updated',changes:{emplacement:{before:null,after:''},deleted_at:{before:null,after:'2026-12-24T17:30:00+00:00'}}}),['Corbeille : 24/12 18:30'])
  assert.deepEqual(changeLines({action:'created',changes:{statut:{before:null,after:'actif'},is_ready:{before:null,after:false},stage:{before:null,after:'to_order'}}}),['Statut du compte : Actif','Préparation : À commander'])
  assert.equal(historyKind({entity:'vinted_accounts'}),'Compte');assert.deepEqual(changeLines({}),[])
})
