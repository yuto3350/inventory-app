const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}

function json(data, status = 200) {
  return Response.json(data, { status, headers })
}

const encoder = new TextEncoder()
const homeLifetime = 90 * 86400
const visitLifetime = 600

async function signature(secret, value) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function equal(a, b) {
  if (a.length !== b.length) return false
  let difference = 0
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return difference === 0
}

async function validSession(token, household, type, secret, now) {
  const match = /^([1-3])\.(\d{1,12})\.([a-f0-9]{64})$/.exec(token)
  if (!match || Number(match[1]) !== household || Number(match[2]) <= now) return false
  return equal(match[3], await signature(secret, type + '.' + match[1] + '.' + match[2]))
}

async function unlock(request, env, household, now) {
  const supplied = request.headers.get('X-Household-Pin') || ''
  if (!/^\d{4}$/.test(supplied)) return json({ error: '4桁のパスワードを入力してください。' }, 400)
  const windowStart = Math.floor(now / 900) * 900
  const attempt = await env.DB.prepare(`
    INSERT INTO pin_attempts (household, window_start, attempts) VALUES (?, ?, 1)
    ON CONFLICT(household) DO UPDATE SET
      attempts = CASE WHEN window_start = excluded.window_start THEN attempts + 1 ELSE 1 END,
      window_start = excluded.window_start
    WHERE window_start <> excluded.window_start OR attempts < 10
    RETURNING attempts
  `).bind(household, windowStart).first()
  if (!attempt) return json({ error: '入力回数が上限に達しました。時間をおいて試してください。' }, 429)
  if (!equal(supplied, env['FAMILY_PIN_' + household])) {
    return json({ error: 'パスワードが違います。' }, 401)
  }
  const remember = request.headers.get('X-Remember-Home') === '1'
  const type = remember ? 'home' : 'visit'
  const value = household + '.' + (now + (remember ? homeLifetime : visitLifetime))
  const token = value + '.' + await signature(env.SESSION_SECRET, type + '.' + value)
  if (!remember) return json({ token })
  return Response.json({}, { headers: {
    ...headers, 'Set-Cookie': '__Host-stock-home=' + token +
      '; Path=/; Max-Age=' + homeLifetime + '; HttpOnly; Secure; SameSite=Strict',
  } })
}

function validItems(items) {
  if (!Array.isArray(items) || items.length > 500) return false
  const ids = new Set()
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || !/^[a-f0-9-]{36}$/.test(item.id) ||
        ids.has(item.id) || typeof item.name !== 'string' || !item.name.trim() ||
        item.name.length > 80 || !Number.isInteger(item.category) ||
        item.category < 0 || item.category > 4 || !Number.isInteger(item.quantity) ||
        item.quantity < 0 || item.quantity > 99999 ||
        typeof item.memo !== 'string' || item.memo.length > 300) return false
    ids.add(item.id)
  }
  return true
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    const match = /^\/api\/inventory\/([1-3])$/.exec(path)
    if (!match) {
      if (request.method !== 'GET' || !Object.hasOwn(assets, path)) return json({}, 404)
      const [type, body] = assets[path]
      return new Response(body, { headers: { ...headers, 'Content-Type': type + '; charset=utf-8' } })
    }

    const household = Number(match[1])
    try {
      if (!env.SESSION_SECRET || !/^\d{4}$/.test(env['FAMILY_PIN_' + household] || '')) {
        return json({ error: '利用設定が完了していません。' }, 503)
      }
      const now = Math.floor(Date.now() / 1000)
      if (request.method === 'POST') return await unlock(request, env, household, now)
      const cookie = /(?:^|;\s*)__Host-stock-home=([^;]*)/.exec(request.headers.get('Cookie') || '')?.[1] || ''
      const visit = (request.headers.get('Authorization') || '').replace(/^Bearer /, '')
      if (!await validSession(cookie, household, 'home', env.SESSION_SECRET, now) &&
          !await validSession(visit, household, 'visit', env.SESSION_SECRET, now)) {
        return json({ error: 'この家庭のパスワードを入力してください。' }, 401)
      }
      if (request.method === 'GET') {
        const row = await env.DB.prepare('SELECT revision, items FROM inventory WHERE household = ?')
          .bind(household).first()
        return json({ revision: row.revision, items: JSON.parse(row.items) })
      }
      if (request.method !== 'PUT') return json({}, 405)
      if (request.headers.get('Content-Type') !== 'application/json') return json({}, 415)
      const reader = request.body?.getReader()
      if (!reader) return json({}, 400)
      const decoder = new TextDecoder()
      let raw = ''
      let size = 0
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.length
        if (size > 750000) {
          await reader.cancel()
          return json({ error: 'データが大きすぎます。' }, 413)
        }
        raw += decoder.decode(value, { stream: true })
      }
      let data
      try {
        data = JSON.parse(raw + decoder.decode())
      } catch {
        return json({ error: 'データ形式が正しくありません。' }, 400)
      }
      if (!Number.isSafeInteger(data?.revision) || data.revision < 0 || !validItems(data.items)) {
        return json({ error: '品目の内容を確認してください。登録上限は家庭ごとに500件です。' }, 400)
      }
      const result = await env.DB.prepare(
        'UPDATE inventory SET items = ?, revision = revision + 1 WHERE household = ? AND revision = ?',
      ).bind(JSON.stringify(data.items), household, data.revision).run()
      if (result.meta.changes !== 1) {
        return json({ error: '別の端末で更新されました。再読み込みしてからやり直してください。' }, 409)
      }
      return json({ revision: data.revision + 1, items: data.items })
    } catch {
      return json({ error: '在庫サーバーに接続できませんでした。' }, 503)
    }
  },
}
