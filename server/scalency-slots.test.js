import test from 'node:test'
import assert from 'node:assert/strict'
import {clearHour} from './scalency-slots.js'

const t=value=>Date.parse(value),iso=value=>new Date(value).toISOString()
test('heure libre : 45 minutes avec chaque départ du compte ; une heure déjà libre ne bouge pas',()=>{
  const at=t('2027-01-01T15:00:00Z')
  assert.equal(clearHour(at,[]),at);assert.equal(clearHour(at,[t('2027-01-01T14:15:00Z'),t('2027-01-01T15:45:00Z')]),at)
  // L'heure saute tous les départs trop proches, même donnés dans le désordre.
  assert.equal(iso(clearHour(at,[t('2027-01-01T15:50:00Z'),t('2027-01-01T14:30:00Z')])),'2027-01-01T16:35:00.000Z')
})
test('heure libre repoussée après minuit (heure de Paris) : le matin à 9 h, jamais en pleine nuit',()=>{
  // 23 h 20 à Paris, un départ à 23 h 30 : 0 h 15 devient 9 h ; 9 h est pris aussi, donc 9 h 45.
  const late=t('2027-01-01T22:20:00Z'),near=t('2027-01-01T22:30:00Z')
  assert.equal(iso(clearHour(late,[near])),'2027-01-02T08:00:00.000Z')
  assert.equal(iso(clearHour(late,[near,t('2027-01-02T08:00:00Z')])),'2027-01-02T08:45:00.000Z')
  // L'été, Paris a 2 heures d'avance.
  assert.equal(iso(clearHour(t('2027-07-01T21:30:00Z'),[t('2027-07-01T21:30:00Z')])),'2027-07-02T07:00:00.000Z')
  // Une annonce déjà prévue dans la nuit, sans rien à côté, garde son heure.
  assert.equal(iso(clearHour(t('2027-01-01T23:30:00Z'),[])),'2027-01-01T23:30:00.000Z')
})
