const categories = ['身だしなみ・ケア', '日用品・衛生用品', '掃除・洗濯', '食品・キッチン', 'その他']
const byId = id => document.getElementById(id)
const status = byId('status')
const unlockForm = byId('unlock-form')
const pinField = unlockForm.elements.pin
const refresh = byId('refresh')
const groups = byId('groups')
const familyButtons = [...byId('families').querySelectorAll('button')]
const editor = byId('editor')
const form = byId('edit-form')
const fields = form.elements
const quantitySorts = new Set()
let home = null
try {
  const remembered = Number(localStorage.getItem('stockHome'))
  if ([1, 2, 3].includes(remembered)) home = remembered
} catch {}
let family = home || 1
let visitToken = ''
let locked = false
let state = null
let busy = false
let editing = null

function message(text, error = false) {
  status.textContent = text
  status.classList.toggle('error', error)
}

async function request(method, payload, suppliedHeaders) {
  const response = await fetch('/api/inventory/' + family, {
    method,
    headers: suppliedHeaders || {
      ...(payload && { 'Content-Type': 'application/json' }),
      ...(visitToken && { Authorization: 'Bearer ' + visitToken }),
    },
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  })
  const result = await response.json()
  if (!response.ok) {
    const error = new Error(result.error || '通信に失敗しました。')
    error.status = response.status
    throw error
  }
  return result
}

async function loadFamily(next) {
  if (busy) return
  if (family !== next) visitToken = ''
  family = next
  pinField.value = ''
  locked = false
  state = null
  busy = true
  render()
  message('家庭' + family + 'を読み込み中…')
  try {
    state = await request('GET')
    message('家庭' + family + 'の在庫を読み込みました。')
  } catch (error) {
    locked = error.status === 401
    message(locked ? error.message : '読み込み失敗。' + error.message, !locked)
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
    if (error.status === 401) {
      state = null
      locked = true
      visitToken = ''
    }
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
  unlockForm.hidden = !locked
  pinField.disabled = busy
  unlockForm.querySelector('button').disabled = busy
  byId('unlock-title').textContent = '家庭' + family + 'を開く'
  byId('unlock-hint').textContent = home === null
    ? '自分の家庭を選んで認証すると、このブラウザに記憶します。'
    : ''
  byId('unlock-hint').hidden = home !== null
  byId('inventory-toolbar').hidden = !state
  byId('family-title').textContent = '家庭' + family + 'の在庫'
  byId('add').disabled = busy || !state
  const sections = []
  groups.hidden = !state
  if (state) categories.forEach((category, index) => {
    const section = element('section', undefined, 'group')
    const heading = element('div', undefined, 'group-head')
    const sortKey = family + ':' + index
    const sortEnabled = quantitySorts.has(sortKey)
    const toggle = button('残数が少ない順', () => {
      if (sortEnabled) quantitySorts.delete(sortKey)
      else quantitySorts.add(sortKey)
      render()
      groups.querySelectorAll('.sort-toggle')[index]?.focus()
    })
    toggle.className = 'sort-toggle'
    toggle.setAttribute('aria-pressed', String(sortEnabled))
    toggle.setAttribute('aria-label', category + 'を残数が少ない順に表示')
    toggle.append(element('span', sortEnabled ? 'オン' : 'オフ', 'sort-state'))
    heading.append(element('h3', category), toggle)
    section.append(heading)
    const items = state.items.filter(item => item.category === index)
    if (sortEnabled) items.sort((a, b) => a.quantity - b.quantity)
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

unlockForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (busy || !locked) return
  const pin = pinField.value
  const remember = home === null || home === family
  busy = true
  render()
  try {
    const result = await request('POST', undefined, {
      'X-Household-Pin': pin,
      'X-Remember-Home': remember ? '1' : '0',
    })
    if (remember) {
      home = family
      try { localStorage.setItem('stockHome', String(home)) } catch {}
    } else {
      visitToken = result.token
    }
    busy = false
    await loadFamily(family)
  } catch (error) {
    message(error.message, true)
  } finally {
    busy = false
    pinField.value = ''
    render()
  }
})

refresh.hidden = false
loadFamily(family)
