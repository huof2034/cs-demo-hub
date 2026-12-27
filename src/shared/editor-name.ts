// Match jianying-draft-mcp's safe_name contract. Only the new draft is named here.
const reserved = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i
export function draftNameError(name: string) {
  if (
    !name ||
    name.length > 64 ||
    !/^[\p{L}\p{N}_ .-]+$/u.test(name) ||
    /^[. ]|[. ]$/.test(name) ||
    reserved.test(name)
  )
    return '剪映草稿名限 64 字，请用文字、数字、空格、短横线或下划线，避开系统保留名'
}

export function draftName(project: string, requested = '', copy = 1) {
  const custom = requested.trim()
  const suffix = (custom ? '' : ' - 剪映') + (copy > 1 ? ' - ' + copy : '')
  let base = (custom || project)
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}_ .-]+/gu, ' ')
    .replace(/ +/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
  if (reserved.test(base)) base = '_' + base
  base = base
    .slice(0, 64 - suffix.length)
    .replace(/[\uD800-\uDBFF]$/, '')
    .replace(/[. ]+$/, '')
  return (base || 'CS Demo Hub') + suffix
}
