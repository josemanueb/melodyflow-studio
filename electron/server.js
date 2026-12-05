'use strict'

/**
 * Servidor local de MelodyFlow Studio.
 *
 * Sirve la interfaz y una API compatible con la de ACE-Step:
 *   /health, /release_task, /query_result, /get_history,
 *   /delete_result, /upload_reference, /v1/audio
 *
 * Dos modos:
 *  - "local": genera la música con el motor propio (electron/generator.js).
 *  - "acestep": reenvía todo a un ACE-Step que ya esté corriendo.
 *
 * Se elige al arrancar: si ACE-Step responde en /health, se usa ACE-Step;
 * si no, modo local. Nunca requiere instalar nada adicional.
 */

const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { renderToFile } = require('./generator')
const { checkHealth, proxyRequest } = require('./acestep')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
}

const API_PATHS = new Set([
  '/release_task',
  '/query_result',
  '/get_history',
  '/delete_result',
  '/upload_reference',
  '/v1/audio',
])

function isInside(candidate, root) {
  const resolved = path.resolve(candidate)
  const base = path.resolve(root)
  return resolved === base || resolved.startsWith(base + path.sep)
}

function sendJson(res, status, payload) {
  if (res.headersSent) return
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        req.destroy()
        reject(new Error('Cuerpo de la petición demasiado grande'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function readJson(req) {
  const body = await readBody(req, 2 * 1024 * 1024)
  if (!body.length) return {}
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    return {}
  }
}

function parseMultipartFile(buffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '')
  if (!match) return null
  const boundary = '--' + (match[1] || match[2])
  let index = buffer.indexOf(boundary)

  while (index !== -1) {
    const next = buffer.indexOf(boundary, index + boundary.length)
    if (next === -1) break
    const part = buffer.slice(index + boundary.length, next)
    const headerEnd = part.indexOf('\r\n\r\n')
    if (headerEnd !== -1) {
      const headers = part.slice(0, headerEnd).toString('utf8')
      if (/name="file"/.test(headers)) {
        const nameMatch = /filename="([^"]*)"/.exec(headers)
        let data = part.slice(headerEnd + 4)
        if (data.slice(-2).toString() === '\r\n') data = data.slice(0, -2)
        return { filename: nameMatch ? nameMatch[1] : 'referencia.wav', data }
      }
    }
    index = next
  }
  return null
}

function serveFile(req, res, filePath) {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch {
    return sendJson(res, 404, { code: 404, error: 'Archivo no encontrado' })
  }

  if (!stat.isFile()) {
    return sendJson(res, 404, { code: 404, error: 'No es un archivo' })
  }

  const ext = path.extname(filePath).toLowerCase()
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  }

  const range = req.headers.range
  if (range) {
    const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (rangeMatch) {
      let start = rangeMatch[1] ? parseInt(rangeMatch[1], 10) : 0
      let end = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : stat.size - 1
      if (!rangeMatch[1] && rangeMatch[2]) {
        start = Math.max(0, stat.size - parseInt(rangeMatch[2], 10))
        end = stat.size - 1
      }
      if (start > end || start >= stat.size) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` })
        return res.end()
      }
      end = Math.min(end, stat.size - 1)
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Content-Length': end - start + 1,
      })
      return fs.createReadStream(filePath, { start, end }).pipe(res)
    }
  }

  res.writeHead(200, { ...headers, 'Content-Length': stat.size })
  return fs.createReadStream(filePath).pipe(res)
}

function createApp(options) {
  const rootDir = path.resolve(options.rootDir)
  const outputDir = path.resolve(options.outputDir)
  const refsDir = path.resolve(options.refsDir)
  const historyFile = path.resolve(options.historyFile)
  const aceStepUrl = options.aceStepUrl || 'http://127.0.0.1:7861'
  const mode = options.mode === 'acestep' ? 'acestep' : 'local'

  const tasks = new Map()
  const queue = []
  let running = false

  // ---------- Historial persistente ----------
  function loadHistory() {
    try {
      const raw = fs.readFileSync(historyFile, 'utf8')
      const items = JSON.parse(raw)
      if (!Array.isArray(items)) return
      for (const item of items) {
        if (!item || !item.task_id) continue
        tasks.set(item.task_id, {
          id: item.task_id,
          status: 1,
          result: item.result,
          filePath: item.file || null,
          createdAt: Date.parse(item.created_at) || Date.now(),
        })
      }
    } catch {
      // Sin historial previo: es lo normal en el primer arranque.
    }
  }

  function persistHistory() {
    try {
      const items = [...tasks.values()]
        .filter((task) => task.status === 1)
        .sort((a, b) => a.createdAt - b.createdAt)
        .slice(-200)
        .map((task) => ({
          task_id: task.id,
          result: task.result,
          file: task.filePath,
          created_at: new Date(task.createdAt).toISOString(),
        }))
      fs.mkdirSync(path.dirname(historyFile), { recursive: true })
      const tmp = historyFile + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(items, null, 2))
      fs.renameSync(tmp, historyFile)
    } catch {
      // Un fallo al guardar el historial no debe romper la generación.
    }
  }

  // ---------- Cola de generación ----------
  async function pump() {
    if (running) return
    running = true
    while (queue.length) {
      const task = queue.shift()
      if (!task) continue
      try {
        const outPath = path.join(outputDir, task.id + '.wav')
        const meta = await renderToFile(task.params, outPath, {
          onProgress: (progress) => {
            task.progress = progress
          },
        })
        task.filePath = outPath
        const audio = {
          file: '/v1/audio?path=' + encodeURIComponent(outPath),
          url: '/v1/audio?path=' + encodeURIComponent(outPath),
          duration: Math.round(meta.duration),
          bpm: meta.bpm,
          keyscale: meta.keyscale,
          seed: meta.seed,
          lyrics: task.params.instrumental ? '' : String(task.params.lyrics || ''),
          mode: 'local',
        }
        task.result = JSON.stringify([audio])
        task.status = 1
      } catch (err) {
        task.status = -1
        task.error = err && err.message ? err.message : String(err)
      }
      persistHistory()
    }
    running = false
  }

  function enqueue(task) {
    queue.push(task)
    // No esperamos: /release_task debe responder al instante.
    pump().catch(() => {})
  }

  // ---------- Endpoints locales ----------
  async function handleRelease(req, res) {
    const body = await readJson(req)
    const prompt = String(body.prompt || '').trim()
    const lyrics = String(body.lyrics || '').trim()
    if (!prompt && !lyrics) {
      return sendJson(res, 400, { code: 400, error: 'Escribe un prompt o una letra' })
    }

    const id = 'local-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex')
    const task = {
      id,
      status: 0,
      result: null,
      filePath: null,
      createdAt: Date.now(),
      params: { ...body, prompt, lyrics, taskId: id },
    }
    tasks.set(id, task)
    enqueue(task)
    return sendJson(res, 200, { code: 200, data: { task_id: id, mode: 'local' } })
  }

  async function handleQuery(req, res) {
    const body = await readJson(req)
    const ids = Array.isArray(body.task_id_list) ? body.task_id_list : []
    const data = ids.map((id) => {
      const task = tasks.get(id)
      if (!task) return { task_id: id, status: 0 }
      if (task.status === 1) return { task_id: id, status: 1, result: task.result }
      if (task.status === -1) {
        return { task_id: id, status: -1, result: JSON.stringify({ error: task.error }) }
      }
      return { task_id: id, status: 0 }
    })
    return sendJson(res, 200, { code: 200, data })
  }

  function handleHistory(req, res) {
    const data = [...tasks.values()]
      .filter((task) => task.status === 1)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((task) => ({
        task_id: task.id,
        result: task.result,
        created_at: new Date(task.createdAt).toISOString(),
      }))
    return sendJson(res, 200, { code: 200, data })
  }

  async function handleDelete(req, res) {
    const body = await readJson(req)
    const id = body.task_id
    const task = tasks.get(id)
    if (!task) return sendJson(res, 404, { code: 404, error: 'Canción no encontrada' })

    if (task.filePath && isInside(task.filePath, outputDir)) {
      try {
        fs.unlinkSync(task.filePath)
      } catch {
        // Si ya no existe, da igual.
      }
    }
    tasks.delete(id)
    persistHistory()
    return sendJson(res, 200, { code: 200, data: { deleted: id } })
  }

  async function handleUpload(req, res) {
    const body = await readBody(req, 60 * 1024 * 1024)
    const file = parseMultipartFile(body, req.headers['content-type'])
    if (!file) return sendJson(res, 400, { code: 400, error: 'No se recibió ningún archivo' })

    const rawExt = path.extname(file.filename || '').toLowerCase()
    const allowed = ['.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac']
    const ext = allowed.includes(rawExt) ? rawExt : '.wav'
    const name = 'ref-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex') + ext
    const filePath = path.join(refsDir, name)

    fs.mkdirSync(refsDir, { recursive: true })
    fs.writeFileSync(filePath, file.data)

    return sendJson(res, 200, {
      code: 200,
      data: { path: filePath, url: '/v1/audio?path=' + encodeURIComponent(filePath) },
    })
  }

  function handleAudio(req, res, url) {
    const requested = url.searchParams.get('path') || ''
    if (!requested) return sendJson(res, 400, { code: 400, error: 'Falta el parámetro path' })
    const filePath = path.resolve(requested)
    if (!isInside(filePath, outputDir) && !isInside(filePath, refsDir)) {
      return sendJson(res, 403, { code: 403, error: 'Ruta no permitida' })
    }
    return serveFile(req, res, filePath)
  }

  function handleStatic(req, res, pathname) {
    let relative = decodeURIComponent(pathname).replace(/^\/+/, '')
    if (relative === '') relative = 'index.html'
    let filePath = path.resolve(rootDir, relative)

    if (!isInside(filePath, rootDir)) {
      return sendJson(res, 403, { code: 403, error: 'Ruta no permitida' })
    }
    try {
      if (fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html')
    } catch {
      // Dejar que serveFile devuelva el 404.
    }
    return serveFile(req, res, filePath)
  }

  // ---------- Router ----------
  async function handle(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      return res.end()
    }

    const url = new URL(req.url, 'http://127.0.0.1')
    const pathname = url.pathname

    if (pathname === '/health') {
      if (mode === 'acestep') {
        const alive = await checkHealth(aceStepUrl, 1200)
        if (!alive) return sendJson(res, 502, { code: 502, error: 'ACE-Step no responde' })
        return sendJson(res, 200, { code: 200, data: { status: 'ok', mode: 'acestep' } })
      }
      return sendJson(res, 200, { code: 200, data: { status: 'ok', mode: 'local' } })
    }

    if (API_PATHS.has(pathname)) {
      if (mode === 'acestep') {
        return proxyRequest(req, res, aceStepUrl)
      }
      if (pathname === '/release_task') return handleRelease(req, res)
      if (pathname === '/query_result') return handleQuery(req, res)
      if (pathname === '/get_history') return handleHistory(req, res)
      if (pathname === '/delete_result') return handleDelete(req, res)
      if (pathname === '/upload_reference') return handleUpload(req, res)
      if (pathname === '/v1/audio') return handleAudio(req, res, url)
    }

    return handleStatic(req, res, pathname)
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      sendJson(res, 500, { code: 500, error: err && err.message ? err.message : 'Error interno' })
    })
  })

  loadHistory()

  return { server, mode, outputDir, refsDir, historyFile }
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err.code === 'EADDRINUSE' && port !== 0) {
        server.removeListener('error', onError)
        server.once('error', reject)
        server.listen(0, host, () => {
          server.removeListener('error', reject)
          resolve(server.address().port)
        })
      } else {
        reject(err)
      }
    }
    server.once('error', onError)
    server.listen(port, host, () => {
      server.removeListener('error', onError)
      resolve(server.address().port)
    })
  })
}

/**
 * Arranca el servidor local.
 * @param {object} options
 * @param {string} options.rootDir Carpeta con index.html.
 * @param {string} options.outputDir Carpeta de canciones generadas.
 * @param {string} options.refsDir Carpeta de audios de referencia.
 * @param {string} options.historyFile Archivo JSON del historial.
 * @param {string} [options.aceStepUrl]
 * @param {number} [options.port]
 * @param {string} [options.host]
 * @param {'auto'|'local'|'acestep'} [options.mode]
 */
async function startServer(options) {
  const aceStepUrl = options.aceStepUrl || 'http://127.0.0.1:7861'
  let mode = options.mode
  if (mode !== 'local' && mode !== 'acestep') {
    mode = (await checkHealth(aceStepUrl, 1500)) ? 'acestep' : 'local'
  }

  const app = createApp({ ...options, mode })
  const port = await listen(app.server, options.port ?? 7862, options.host || '127.0.0.1')

  return {
    server: app.server,
    port,
    mode,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        app.server.close(() => resolve())
        // Fuerza el cierre si quedan conexiones keep-alive abiertas.
        if (typeof app.server.closeAllConnections === 'function') {
          app.server.closeAllConnections()
        }
      }),
  }
}

module.exports = { startServer, createApp, listen }
