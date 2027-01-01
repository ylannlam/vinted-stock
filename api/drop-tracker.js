import {meter} from '../server/db-meter.js'
import { authorize } from '../server/auth.js'
import { validateTracker } from '../server/drop-tracker.js'
import { readTracks, refundIncome } from '../server/shein-return-track.js'
import { readSaleMoney, readTemuMoney } from '../server/budget-money.js'

async function handler(req, res) {
  if (!['GET', 'PUT'].includes(req.method)) { res.setHeader('Allow', 'GET, PUT'); return res.status(405).end() }
  try {
    const auth = await authorize(req, res, ['admin'])
    if (!auth) return
    if (req.method === 'GET') {
      // The income is a long calculation (several seconds): the page asks for it apart, and shows the rest meanwhile.
      const part=req.query?.part,nothing={data:null,error:null}
      // Un suivi des retours ou des commandes Temu illisible ne cache pas le budget ; pour Temu, la page le dit.
      const refunds=async()=>{try{return refundIncome((await readTracks(auth.db)).tracks)}catch(error){console.warn('budget_refunds_failed',{code:error.code||'unknown'});return []}}
      const temuOrders=async()=>{try{return await readTemuMoney(auth.db,auth.user)}catch(error){console.warn('budget_temu_failed',{code:error.code||'unknown'});return {expenses:[],refunds:[],unread:0,failed:true}}}
      const [tracker,automatic,sales,refunded,temu]=await Promise.all([
        part==='income'?nothing:auth.db.from('drop_tracker').select('payload,revision').eq('id', true).single(),
        part==='income'?nothing:auth.db.rpc('shein_budget_expenses'),
        part==='base'?null:readSaleMoney(auth.db),
        part==='income'?[]:refunds(),
        part==='income'?null:temuOrders(),
      ])
      if(tracker.error)throw tracker.error
      if(automatic.error)throw automatic.error
      const income=sales&&{automatic_income:sales.received,pending_income:sales.pending,unread_income:sales.unread}
      if(part==='income')return res.json(income)
      return res.json({...tracker.data,automatic_expenses:[...(automatic.data||[]),...temu.expenses],automatic_refunds:[...refunded,...temu.refunds],temu:{unread:temu.unread,since:temu.since||null,...(temu.failed&&{failed:true})},...income})
    }
    const { revision, payload } = req.body || {}
    if (!Number.isSafeInteger(revision) || revision < 0) return res.status(400).json({error: 'Version invalide.'})
    let clean
    try { clean = validateTracker(payload) } catch (e) { return res.status(400).json({error: e.message}) }
    const { data, error } = await auth.db.from('drop_tracker')
      .update({ payload: clean, revision: revision + 1, updated_at: new Date().toISOString() })
      .eq('id', true).eq('revision', revision).select('revision').maybeSingle()
    if (error) throw error
    if (!data) return res.status(409).json({error: 'Un autre appareil a modifié le suivi. Rechargez les données avant de recommencer.'})
    return res.json(data)
  } catch (error) {
    console.error('drop_tracker_failed', { code: error.code || 'unknown' })
    return res.status(500).json({error: 'Impossible de joindre la sauvegarde. Réessayez.'})
  }
}
export default meter(handler)
