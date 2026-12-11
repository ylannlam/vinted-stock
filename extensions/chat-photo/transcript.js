// Read the displayed transcript. Both the preparation reference and the SKU must
// belong to the same user message before any reply can be imported.
globalThis.stockPhotoTranscript=(()=>{
  // Page ChatGPT du 11/12/2026 : plus d'attribut de rôle. La question est une bulle [data-user-message-bubble] ;
  // la réponse est faite de blocs [data-response-body] voisins (galerie + barre des vues, puis texte final).
  const user='[data-message-author-role="user"],[data-turn="user"],[data-testid="user-message"],[data-author="user"],.user-message,[class*="user-message-bubble"],[data-user-message-bubble]'
  const assistant='[data-message-author-role="assistant"],[data-turn="assistant"],[data-message-author-role="tool"],[data-testid="assistant-message"],[data-author="assistant"],.agent-turn,[data-chatgpt-assistant-response],[data-response-body]'
  const shell='[data-testid^="conversation-turn-"],[data-turn-id],[data-turn],article,[role="listitem"],[data-message-id]'
  const ignored='nav,aside,[contenteditable="true"],textarea,[role="textbox"],[data-testid="composer"],[hidden],[inert],[aria-hidden="true"]'
  const headings='h1,h2,h3,h4,h5,h6,[role="heading"],.sr-only'
  function headingRole(el){
    const marked=el.getAttribute('data-conversation-role')
    if(marked==='user'||marked==='assistant')return marked
    // The author name can follow in a span hidden from screen readers (« Vous avez dit :Vous »).
    const spoken=[...el.childNodes].filter(n=>n.nodeType!==1||n.getAttribute('aria-hidden')!=='true').map(n=>n.textContent).join(' ')
    const label=simplify(spoken).replace(/\s*[:：]\s*$/u,'')
    if(/^(?:you said|vous avez dit|tu as dit)$/iu.test(label))return 'user'
    if(/^(?:chatgpt|l[’']assistant) (?:said|a dit)$/iu.test(label))return 'assistant'
    return null
  }
  const done='[data-testid="copy-turn-action-button"],[data-testid="good-response-turn-action-button"],[data-testid="bad-response-turn-action-button"],[data-testid="imagegen-complete"],[data-generation-status="completed"]'
  const simplify=s=>String(s||'').normalize('NFC').replace(/[\u200b-\u200f\u2060\ufeff]/g,'').replace(/\s+/gu,' ').trim()
  const values=el=>[simplify(el?.innerText),simplify(el?.textContent)]
  function skuOf(s){return simplify(s).match(/référence\s+de\s+suivi\s*[:：]\s*([\w-]+)/iu)?.[1]}
  function identity(el,job){
    if(!job.reference||!job.sku)return false
    const valuesHere=values(el)
    const refs=new Set(),skus=new Set()
    for(const text of valuesHere){
      for(const token of text.matchAll(/repère\s+de\s+génération\s*[:：]\s*([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\b/giu))refs.add(token[1].toLowerCase())
      for(const token of text.matchAll(/référence\s+de\s+suivi\s*[:：]\s*([\w-]+)/giu))skus.add(token[1].toLowerCase())
    }
    return refs.size===1&&refs.has(job.reference.toLowerCase())&&skus.size===1&&skus.has(job.sku.toLowerCase())
  }
  const expandLabel=/^(afficher plus|voir plus|lire la suite|show more|read more|expand message)$/iu
  const expandControls='button,[role="button"],summary,a,[tabindex],.cursor-pointer'
  function isExpander(el){return [...values(el),el.ariaLabel||''].some(s=>expandLabel.test(s))}
  function turns(job){
    const mains=[...document.querySelectorAll('main,[role="main"]')]
    const visible=mains.filter(el=>!el.closest(ignored)&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden')
    const area=visible.length>1 ? visible.findLast(el=>job?.reference&&el.textContent.includes(job.reference))||visible.at(-1) :
      visible[0] || (!mains.length?document.body:null)
    if(!area)return []
    const result=[]
    const bubble='.whitespace-pre-wrap,[class*="user-message-bubble"],[data-testid="user-message-text"],.user-message,[data-author="user"]'
    for(const el of area.querySelectorAll([shell,user,assistant,bubble].join(','))){
      if(el.closest(ignored))continue
      // An outer article or list item may wrap the entire transcript.
      if(el.querySelector('[data-testid^="conversation-turn-"],[data-turn-id],[data-turn]') && !el.matches(user+','+assistant))continue
      // A layout wrapper may contain the user message and an unlabelled gallery.
      // Its images are outputs. Use the actual user bubble to identify input photos.
      if(!el.matches(user) && el.querySelector(user) && !el.matches('[data-turn="assistant"]'))continue
      const isUser=el.matches(user)||!!el.querySelector(user)
      const isAssistant=el.matches(assistant)||!!el.querySelector(assistant)
      if(isUser&&isAssistant)continue
      const roles=isUser||isAssistant?[]:[...new Set([...el.querySelectorAll(headings)].map(headingRole).filter(Boolean))]
      if(roles.length>1)continue
      const authorHeading=roles[0]
      const suppliedPrompt=!isAssistant&&el.matches(bubble)&&values(el).some(s=>s.startsWith('Génère les photos demandées ci-dessous'))
      const role=isUser||suppliedPrompt?'user':isAssistant?'assistant':authorHeading||(el.querySelector(done)?'assistant':null)
      if(!role||result.some(entry=>entry.root.contains(el)))continue
      result.push({root:el,role})
    }
    // Some conversation layouts expose the author only via a heading in a plain section.
    const authors=[...area.querySelectorAll(headings)].filter(el=>!el.closest(ignored)&&headingRole(el))
    for(const heading of authors){
      if(result.some(entry=>entry.root.contains(heading)))continue
      for(let box=heading.parentElement;box&&box!==area;box=box.parentElement){
        if(authors.some(other=>other!==heading&&!heading.contains(other)&&!other.contains(heading)&&box.contains(other))||
           result.some(entry=>box.contains(entry.root))||box.querySelector('form,[contenteditable="true"]'))break
        if(simplify(box.textContent)===simplify(heading.textContent)&&!box.querySelector('img,canvas,button[aria-label]'))continue
        result.push({root:box,role:headingRole(heading)})
        break
      }
    }
    result.sort((a,b)=>a.root.compareDocumentPosition(b.root)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1)
    // Some views render ordinary message bubbles without role or turn attributes.
    // Anchor on the two explicit tags in the actual prompt, never on a page-wide text match.
    if(job?.reference&&!result.some(t=>t.role==='user'&&identity(t.root,job))){
      for(const button of area.querySelectorAll(expandControls)){
        if(button.closest(ignored+','+assistant)||!isExpander(button))continue
        let box=button.parentElement
        while(box && box!==area && !box.querySelector(assistant+','+done+',form')){
          if(values(box).some(t=>t.includes('Génère les photos demandées ci-dessous'))){
            if(!result.some(t=>t.root.contains(box)))result.push({role:'user',root:box})
            break
          }
          box=box.parentElement
        }
      }
      const walker=document.createTreeWalker(area,NodeFilter.SHOW_TEXT)
      let node
      while(node=walker.nextNode()){
        if(!simplify(node.nodeValue).toLowerCase().includes(job.reference.toLowerCase()))continue
        let box=node.parentElement
        if(!box||box.closest(ignored+','+assistant+',form [contenteditable],.markdown,.agent-turn'))continue
        while(box && box!==area && !box.querySelector(user+','+assistant+','+done+',form,article img')){
          if(identity(box,job)&&values(box).some(t=>t.includes('Génère les photos demandées ci-dessous'))){
            if(!result.some(t=>t.root.contains(box)))result.push({role:'user',root:box})
            break
          }
          box=box.parentElement
        }
      }
    }
    const source=result.findLast(t=>t.role==='user')
    if(job?.reference&&source&&identity(source.root,job)){
      const rendered='.agent-turn,.markdown,[data-testid*="imagegen"],[data-testid*="generated-image"],[data-message-author-role="tool"]'
      const loose=[]
      for(const block of area.querySelectorAll(rendered)){
        if(block.closest(ignored+','+user)||
            !(source.root.compareDocumentPosition(block)&Node.DOCUMENT_POSITION_FOLLOWING)||
            source.root.contains(block)||result.some(t=>t.root.contains(block)||block.contains(t.root)))continue
        if(!loose.some(parent=>parent.contains(block)))loose.push(block)
      }
      // Two separate unlabelled replies could belong to two prompts.
      if(loose.length===1){
        // The numbered view selector (« Afficher l’image générée 2 ») can sit beside the gallery block, outside it.
        const selector=/^(?:afficher l[’']image générée|show (?:the )?generated image)\s+\d+$/iu
        const hasSelector=box=>[...box.querySelectorAll('button[aria-label],[role="button"][aria-label],[role="tab"][aria-label]')].some(b=>selector.test((b.ariaLabel||'').trim()))
        let root=loose[0]
        if(!hasSelector(root)){
          let box=root.parentElement
          for(let level=0;level<3&&box&&box!==area;level++,box=box.parentElement){
            if(box.contains(source.root)||result.some(t=>box.contains(t.root))||box.querySelector(user+',form,[contenteditable="true"]'))break
            if(hasSelector(box)){root=box;break}
          }
        }
        result.push({role:'assistant',root})
      }
    }
    return result.sort((a,b)=>a.root.compareDocumentPosition(b.root)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1)
  }
  const expanded=new WeakSet()
  function expand(root){
    if(!root)return
    const button=[...root.querySelectorAll(expandControls)].find(el=>
      !expanded.has(el)&&el.getClientRects().length&&!el.closest(ignored)&&isExpander(el))
    if(button){expanded.add(button);button.click();return true}
    return false
  }
  async function belongs(job){
    const latest=turns(job).filter(t=>t.role==='user').at(-1)?.root
    if(!latest)return false
    if(identity(latest,job))return true
    if(values(latest).some(t=>t.includes('Génère les photos demandées ci-dessous')) && expand(latest)){
      for(let i=0;i<6;i++){
        await new Promise(resolve=>setTimeout(resolve,150))
        const next=turns(job).filter(t=>t.role==='user').at(-1)?.root
        if(next&&identity(next,job))return true
      }
    }
    return false
  }
  return {turns,identity,belongs,expand,skuOf}
})()
