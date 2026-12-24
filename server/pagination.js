// Get rows and their exact count together. Only out-of-range pages need a count-only retry.
export async function readPage(makeQuery, offset, size = 250) {
  const { data, count, error } = await makeQuery(false).range(offset, offset + size - 1)
  if (!error) return { data: data || [], count }
  if (error.code !== 'PGRST103') throw error
  const counted = await makeQuery(true)
  if (counted.error) throw counted.error
  if (offset >= counted.count) return { data: [], count: counted.count }
  throw error
}
// La page demandée n'existe plus (des lignes sont parties entre-temps) : une page vide, l'écran revient à la précédente.
export const beyond = result => result.error?.code === 'PGRST103' ? { ...result, data: [], count: result.count ?? 0, error: null } : result
