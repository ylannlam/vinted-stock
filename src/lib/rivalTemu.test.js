import test from 'node:test'
import assert from 'node:assert/strict'
import {matchOf} from './rivalTemu.js'

test('groupe d’un article : trouvé, à vérifier, pas encore cherché, pas trouvé ; vendu plusieurs fois, le meilleur résultat compte',()=>{
  const s=state=>({temu:state&&{state}})
  assert.deepEqual([[s('found')],[s('maybe')],[s('waiting')],[s(null)],[{}],[s('none')]].map(l=>matchOf(...l)),['found','maybe','pending','pending','pending','none'])
  assert.deepEqual([[s('maybe'),s('found')],[s('none'),s('waiting')],[s('none'),s('none')]].map(l=>matchOf(...l)),['found','pending','none'])
})
