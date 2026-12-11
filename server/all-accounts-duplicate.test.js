import test from 'node:test'
import assert from 'node:assert/strict'
import {planAllAccounts} from '../src/lib/batchSelection.js'

test('la copie d’une fiche signalée en doublon ne part pas à sa place', () => {
  const row = id => ({ id, version: 1, fields: { sku: 'SZ42', size_text: 'M' } })
  const [plan] = planAllAccounts({
    accounts: [{ id: 'a', login: 'a' }], cadence: [{ account: 'a', remaining: 5 }],
    ready: { a: [row('1'), row('2')] }, duplicates: { a: { 1: ['déjà en ligne'] } },
  })
  assert.equal(plan.send.length, 0)
  assert.equal(plan.duplicates, 2)
  assert.equal(plan.reason, 'Doublons possibles à vérifier')
})

test('sans doublon signalé, une seule des deux fiches identiques part', () => {
  const row = id => ({ id, version: 1, fields: { sku: 'SZ42', size_text: 'M' } })
  const [plan] = planAllAccounts({
    accounts: [{ id: 'a', login: 'a' }], cadence: [{ account: 'a', remaining: 5 }],
    ready: { a: [row('1'), row('2')] }, duplicates: { a: {} },
  })
  assert.deepEqual(plan.send.map(r => r.id), ['1'])
})
