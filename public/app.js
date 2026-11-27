const categories = ['身だしなみ・ケア', '日用品・衛生用品', '掃除・洗濯', '食品・キッチン', 'その他']
const byId = id => document.getElementById(id)
const status = byId('status')
const workspace = byId('workspace')
const refresh = byId('refresh')
const groups = byId('groups')
const familyButtons = [...byId('families').querySelectorAll('button')]
const editor = byId('editor')
const form = byId('edit-form')
const fields = form.elements
const fileInput = byId('restore-file')
const sorts = new Map()
let family = 1
let state = null
let busy = false
let editing = null
let key = ''
try { key = localStorage.getItem('inventoryInvite') || '' } catch {}
const invite = new URLSearchParams(location.hash.slice(1)).get('invite')
if (invite && /^[A-Za-z0-9_-]{32}$/.test(invite)) {
  key = invite
  try {
    localStorage.setItem('inventoryInvite', key)
    history.replaceState(null, '', location.pathname + location.search)
  } catch {}
}

function message(text, error = false) {
  status.textContent = text
  status.classList.toggle('error', error)
}

async function request(method, payload) {
  const response = await fetch('/api/inventory/' + family, {
    method,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || '通信に失敗しました。')
  return result
}

async function loadFamily(next) {
  if (busy) return
  family = next
  state = null
  busy = true
  render()
  message('家庭' + family + 'を読み込み中…')
  try {
    state = await request('GET')
    workspace.hidden = false
    message('家庭' + family + 'の在庫を読み込みました。')
  } catch (error) {
    message('読み込み失敗。' + error.message, true)
  } finally {
    busy = false
    render()
  }
}

async function save(items) {
  if (busy || !state) return false
  busy = true
  message('家庭' + family + 'を保存中…')
  render()
  try {
    state = await request('PUT', { revision: state.revision, items })
    message('家庭' + family + 'に保存しました。')
    return true
  } catch (error) {
    message('保存を確認できませんでした。' + error.message, true)
    return false
  } finally {
    busy = false
    render()
  }
}

function element(tag, value, className) {
  const node = document.createElement(tag)
  if (value !== undefined) node.textContent = value
  if (className) node.className = className
  return node
}

function button(text, action, disabled = false, label = '') {
  const node = element('button', text)
  node.type = 'button'
  node.disabled = busy || disabled
  if (label) node.setAttribute('aria-label', label)
  node.addEventListener('click', action)
  return node
}

function changeQuantity(item, delta) {
  const quantity = Math.min(99999, Math.max(0, item.quantity + delta))
  save(state.items.map(entry => entry.id === item.id ? { ...entry, quantity } : entry))
}

function itemRow(item) {
  const row = element('article', undefined, 'item')
  const info = element('div', undefined, 'item-info')
  info.append(element('strong', item.name, 'item-name'))
  if (item.memo) info.append(element('p', item.memo, 'memo'))
  const controls = element('div', undefined, 'controls')
  const count = element('span', item.quantity === 0 ? '0 在庫なし' : item.quantity,
    item.quantity === 0 ? 'count zero' : 'count')
  const remove = button('削除', () => {
    if (confirm('「' + item.name + '」を削除しますか？')) {
      save(state.items.filter(entry => entry.id !== item.id))
    }
  }, false, item.name + 'を削除')
  remove.className = 'delete'
  controls.append(
    button('−', () => changeQuantity(item, -1), item.quantity === 0, item.name + 'を1減らす'),
    count,
    button('＋', () => changeQuantity(item, 1), item.quantity === 99999, item.name + 'を1増やす'),
    button('編集', () => openEditor(item), false, item.name + 'を編集'),
    remove,
  )
  row.append(info, controls)
  return row
}

function render() {
  refresh.disabled = busy
  for (const node of familyButtons) {
    node.disabled = busy
    node.setAttribute('aria-pressed', Number(node.dataset.family) === family)
  }
  byId('family-title').textContent = '家庭' + family + 'の在庫'
  for (const id of ['add', 'backup', 'restore']) byId(id).disabled = busy || !state
  const sections = []
  groups.hidden = !state
  if (state) categories.forEach((category, index) => {
    const section = element('section', undefined, 'group')
    const heading = element('div', undefined, 'group-head')
    const select = element('select')
    select.setAttribute('aria-label', category + 'の並び順')
    select.add(new Option('登録順', 'registered'))
    select.add(new Option('残量が少ない順', 'quantity'))
    const sortKey = family + ':' + index
    select.value = sorts.get(sortKey) || 'registered'
    select.addEventListener('change', () => {
      sorts.set(sortKey, select.value)
      render()
      groups.querySelectorAll('select')[index]?.focus()
    })
    heading.append(element('h3', category), select)
    section.append(heading)
    const items = state.items.filter(item => item.category === index)
    if (select.value === 'quantity') items.sort((a, b) => a.quantity - b.quantity)
    if (!items.length) section.append(element('p', '登録した品目はありません', 'empty'))
    else items.forEach(item => section.append(itemRow(item)))
    sections.push(section)
  })
  groups.replaceChildren(...sections)
}

function openEditor(item = null) {
  editing = item
  byId('editor-title').textContent = item ? '品目を編集' : '品目を登録'
  fields.itemName.value = item?.name || ''
  fields.category.value = item?.category ?? 0
  fields.quantity.value = item?.quantity ?? 1
  fields.memo.value = item?.memo || ''
  editor.showModal()
  fields.itemName.focus()
}

categories.forEach((category, index) => fields.category.add(new Option(category, index)))
fields.itemName.addEventListener('input', () => fields.itemName.setCustomValidity(''))
byId('add').addEventListener('click', () => openEditor())
byId('cancel').addEventListener('click', () => editor.close())
editor.addEventListener('cancel', event => { if (busy) event.preventDefault() })
refresh.addEventListener('click', () => loadFamily(family))
familyButtons.forEach(node => node.addEventListener('click', () => loadFamily(Number(node.dataset.family))))
form.addEventListener('submit', async event => {
  event.preventDefault()
  const name = fields.itemName.value.trim()
  if (!name) {
    fields.itemName.setCustomValidity('品名を入力してください。')
    fields.itemName.reportValidity()
    return
  }
  const item = {
    id: editing?.id || crypto.randomUUID(),
    name,
    category: Number(fields.category.value),
    quantity: fields.quantity.valueAsNumber,
    memo: fields.memo.value.trim(),
  }
  const items = editing ? state.items.map(entry => entry.id === item.id ? item : entry) : [...state.items, item]
  editor.close()
  await save(items)
})

byId('backup').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 1, family, items: state.items }, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = element('a')
  link.href = url
  link.download = 'ouchi-stock-family' + family + '.json'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})

let restoreFamily = null
byId('restore').addEventListener('click', () => {
  restoreFamily = family
  fileInput.click()
})
fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0]
  fileInput.value = ''
  if (!file || busy || !state) return
  const target = restoreFamily
  const revision = state.revision
  try {
    if (file.size > 1500000) throw new Error('ファイルが大きすぎます。')
    const data = JSON.parse(await file.text())
    if (target !== family || revision !== state?.revision || busy) {
      throw new Error('表示中の在庫が変わりました。もう一度ファイルを選んでください。')
    }
    if (data?.version !== 1 || ![1, 2, 3].includes(data.family) || !Array.isArray(data.items)) {
      throw new Error('おうちストックのバックアップファイルを選んでください。')
    }
    if (confirm('家庭' + data.family + 'のバックアップで、家庭' + target + 'の在庫をすべて置き換えますか？')) {
      await save(data.items)
    }
  } catch (error) {
    message('復元失敗。' + error.message, true)
  }
})

if (key) {
  refresh.hidden = false
  loadFamily(1)
} else {
  message('在庫を利用するには、招待リンクから開いてください。')
}
