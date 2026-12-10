import test from 'node:test'
import assert from 'node:assert/strict'
import {requestedPhotoCount} from '../src/lib/photoRobot.js'

test('le nombre de photos attendu additionne face et dos et refuse un prompt ambigu',()=>{
  assert.equal(requestedPhotoCount({front:'Génère 3 photos de la robe.'}),3)
  assert.equal(requestedPhotoCount({front:'Génère une photo de face.',back:'Génère une photo de dos.'}),2)
  assert.equal(requestedPhotoCount({front:'Génère trois photos',back:'Vue de dos'}),3)
  assert.equal(requestedPhotoCount({front:'Génère 3 photos. Génère 2 photos.'}),0)
  assert.equal(requestedPhotoCount({front:'Vue de face'}),0)
})
