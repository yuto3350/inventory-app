import { mkdir, readFile, writeFile } from 'node:fs/promises'

await mkdir('dist/server', { recursive: true })
const assets = {}
for (const [path, type] of Object.entries({
  '/': 'text/html',
  '/app.js': 'text/javascript',
  '/style.css': 'text/css',
})) {
  const file = path === '/' ? 'index.html' : path.slice(1)
  assets[path] = [type, await readFile('public/' + file, 'utf8')]
}
const worker = await readFile('src/worker.js', 'utf8')
await writeFile('dist/server/index.js', 'const assets = ' + JSON.stringify(assets) + '\n' + worker)
