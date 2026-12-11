import {meter} from '../server/db-meter.js'
import { authorize } from '../server/auth.js'

async function handler(req, res) {
  if (req.method !== 'DELETE') return res.status(405).end()
  const auth = await authorize(req, res)
  if (!auth) return
  const supabase = auth.db
  const { userId } = req.body
  if (!userId) return res.status(400).json({ error: 'userId manquant' })
  const { error } = await supabase.auth.admin.deleteUser(userId)
  if (error) return res.status(400).json({ error: error.message })
  return res.status(200).json({ success: true })
}
export default meter(handler)
