import test from 'node:test'
import assert from 'node:assert/strict'
import {bordereauPath} from './bordereauPath.js'

test('le chemin du bordereau est lu depuis un ancien lien public ou un chemin',()=>{
  assert.equal(bordereauPath('https://abc.supabase.co/storage/v1/object/public/bordereaux/1716-x1y2.pdf'),'1716-x1y2.pdf')
  assert.equal(bordereauPath('https://abc.supabase.co/storage/v1/object/public/bordereaux/dossier/a%20b.pdf?t=1'),'dossier/a b.pdf')
  assert.equal(bordereauPath('1716-x1y2.pdf'),'1716-x1y2.pdf')
  assert.equal(bordereauPath(null),null)
  assert.equal(bordereauPath(''),null)
})
