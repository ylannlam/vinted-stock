import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'

test('un seul espace : chaque lien ouvre directement son onglet, les anciennes rubriques de Préparation ouvrent la vraie page',async()=>{
  const rootDir=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({stdin:{contents:`
    import {useNavigation} from './src/lib/navigation'
    import Header from './src/components/Header'
    import CategoryTabs from './src/components/CategoryTabs'
    export default function Entry({capture,role}){
      const [tab,navigate,filters]=useNavigation(capture)
      return <><Header profile={{pseudo:'ylann',role}}/><CategoryTabs active={tab} onChange={t=>navigate(t)} userRole={role}/><output>{JSON.stringify([tab,filters])}</output></>
    }`,resolveDir:rootDir,loader:'jsx'},bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic'})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootDir)
  mod._compile(bundle.outputFiles[0].text,fileURLToPath(import.meta.url))
  const {TAB_HOME,TAB_ALICIA,TAB_LISTINGS,TAB_CATALOG,TAB_PUBLICATION,TAB_COMPTES_VINTED,TAB_PARCELS}=await import('../src/constants.js')
  async function open(hash,expected,filters={},{imported=false,role='admin'}={}){
    window.location={hash}
    const root=createRoot(document.getElementById('root'))
    try{
      await React.act(async()=>root.render(React.createElement(mod.exports.default,{capture:()=>imported,role})))
      assert.equal(document.body.textContent.includes('Choisis ton espace'),false)
      assert.deepEqual(JSON.parse(document.querySelector('output').textContent),[expected,filters])
      assert.equal(document.querySelector('header a[href="#espaces"]'),null,'plus de lien pour changer d’espace')
      assert.equal(document.querySelector('header').textContent.includes('ylann'),true)
      return [...document.querySelectorAll('nav[aria-label="Navigation principale"] button')].map(b=>b.textContent)
    }finally{await React.act(async()=>root.unmount())}
  }
  const tabs=await open('',TAB_HOME)
  assert.ok(tabs.includes('Préparation'),'l’onglet Préparation est dans le menu')
  assert.ok(!(await open('',TAB_HOME,{},{role:'stock'})).includes('Budget'))
  assert.ok((await open('',TAB_HOME,{},{role:'stock'})).includes('Préparation'))
  await open('#espaces',TAB_HOME)
  await open('#annonces?account=exemple',TAB_LISTINGS,{account:'exemple'})
  await open('#alicia/suivi?lot=exemple',TAB_PUBLICATION,{lot:'exemple'})
  await open('#alicia/suivi',TAB_PUBLICATION,{tab:'lots'})
  await open('#alicia/annonces?draft=x',TAB_LISTINGS,{draft:'x'})
  await open('#alicia/fonds?account=x',TAB_COMPTES_VINTED,{account:'x',section:'fonds'})
  await open('#alicia/colis',TAB_PARCELS)
  await open('#alicia?account=x',TAB_ALICIA,{account:'x'})
  assert.ok(tabs.includes('Dressing'),'les annonces en ligne sont dans le menu')
  await open('#alicia/preparations',TAB_ALICIA,{section:'preparations'})
  await open('',TAB_CATALOG,{},{imported:true})
})
