import test from 'node:test'
import assert from 'node:assert/strict'
import {listingSizeLabel} from './library.js'
import {matchingSize} from './listingStudio.js'

test('les tailles Shein au-dessus de XL deviennent la lettre Vinted', () => {
  assert.equal(listingSizeLabel('48 (2XL)'), 'XXL')
  assert.equal(listingSizeLabel('50 (3XL)'), 'XXXL')
  assert.equal(listingSizeLabel('L'), 'L')
  assert.equal(listingSizeLabel('38'), '38')
  assert.equal(listingSizeLabel('M / 38'), 'M / 38')
  assert.equal(listingSizeLabel('4XL'), '4XL')
  assert.equal(listingSizeLabel('3XL'), 'XXXL')
  assert.equal(listingSizeLabel('36 (S)'), 'S')
  const options = {size_groups: [{sizes: [{id: 1, title: 'XL'}, {id: 2, title: 'XXL'}, {id: 3, title: 'XXXL'}]}]}
  assert.equal(matchingSize('48 (2XL)', options), 2)
  assert.equal(matchingSize('XXL', options), 2)
  assert.equal(matchingSize('52', options), null)
})
