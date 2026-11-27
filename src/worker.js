const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}

function json(data, status = 200) {
  return Response.json(data, { status, headers })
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

    if (!env.INVITE_KEY) return json({ error: '利用設定が完了していません。' }, 503)
    if (request.headers.get('Authorization') !== 'Bearer ' + env.INVITE_KEY) {
      return json({ error: '招待リンクから開いてください。' }, 401)
    }

    const household = Number(match[1])
    try {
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
