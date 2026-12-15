import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire, Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const require = createRequire(import.meta.url)
const React = require('react')
const {renderToStaticMarkup} = require('react-dom/server')

async function load(file, mocks) {
  const source = fileURLToPath(new URL('../src/components/' + file, import.meta.url))
  const compiled = await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',
    packages:'external',loader:{'.css':'empty'},external:Object.keys(mocks)})
  const mod = new Module(source)
  mod.require = id => id in mocks ? mocks[id] : require(id)
  mod._compile(compiled.outputFiles[0].text, source)
  return mod.exports
}

const base = {mode:'starter',starter_limit:14,normal_limit:10,day_limit:14,remaining:10,posted:0,reserved:4,queued:0}
const rows = [
  {...base,account:'clea',login:'clea010102',first_day:'2026-12-12',starter_day:4},
  {...base,account:'neuf',login:'neuf',first_day:null,starter_day:null},
  {...base,account:'hier',login:'hier',first_day:'2026-12-15',starter_day:1}
]

test('le plafond montre la date de première publication et le nombre de jours', async () => {
  const {CadenceSettings} = await load('PublicationCadence.jsx', {
    '../lib/scalency':{act(){},query(){}}, './ScalencyAccountHealth':{isPublicationProfile:() => true}
  })
  const html = row => renderToStaticMarkup(React.createElement(CadenceSettings, {row, onSaved(){}}))
  assert.match(html(rows[0]), /Première publication le 12\/12\/2026 · 4 jours de publication/)
  assert.doesNotMatch(html(rows[0]), /3 jours écoulés/)
  assert.match(html(rows[1]), /Aucune publication pour l’instant/)
  assert.match(html(rows[2]), /Première publication le 15\/12\/2026 · 1 jour de publication/)
})

test('chaque carte de compte montre depuis quand le compte publie', async () => {
  const Picker = (await load('PublicationAccountPicker.jsx', {
    './ScalencyAccountHealth':{preparationBlock:() => null, WorksButton:() => null},
    './PublicationCadence':{accountAge:(await load('PublicationCadence.jsx', {
      '../lib/scalency':{act(){},query(){}}, './ScalencyAccountHealth':{isPublicationProfile:() => true}
    })).accountAge}
  })).default
  const html = renderToStaticMarkup(React.createElement(Picker, {
    profiles:rows.map(r => ({id:r.account,login:r.login})), account:'', onSelect(){},
    health:{report:{accounts:[]}}, cadence:{rows, loading:false, error:''}, draftCounts:{}
  }))
  const card = login => html.split('class="bs-account-choice"').find(part => part.includes('<strong>' + login))
  assert.match(card('clea010102'), /class="bs-account-age">Depuis le 12\/12 · 4 jours</)
  assert.match(card('hier'), /class="bs-account-age">Depuis le 15\/12 · 1 jour</)
  assert.match(card('neuf'), /class="bs-account-age">Jamais publié</)
})
