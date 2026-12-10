// Items store the label's object path; older rows may still hold the former
// public link of the "bordereaux" bucket. Both give the same path.
const PUBLIC_MARK = '/storage/v1/object/public/bordereaux/'

export function bordereauPath(value) {
  if (!value) return null
  const at = value.indexOf(PUBLIC_MARK)
  if (at < 0) return value
  return decodeURIComponent(value.slice(at + PUBLIC_MARK.length).split(/[?#]/)[0])
}
