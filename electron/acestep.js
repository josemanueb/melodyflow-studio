'use strict'

/**
 * Detección y proxy hacia un ACE-Step ya instalado.
 *
 * MelodyFlow funciona sin ACE-Step con su motor local, pero si detecta un
 * servidor ACE-Step en marcha (por defecto http://127.0.0.1:7861) le pasa las
 * peticiones para obtener música generada por IA.
 */

const http = require('http')

/**
 * Comprueba si el /health del backend responde.
 * @param {string} baseUrl
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
function checkHealth(baseUrl, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let finished = false
    const finish = (value) => {
      if (finished) return
      finished = true
      resolve(value)
    }

    let target
    try {
      target = new URL('/health', baseUrl)
    } catch {
      return finish(false)
    }

    const req = http.get(target, { timeout: timeoutMs }, (res) => {
      res.resume()
      finish(res.statusCode >= 200 && res.statusCode < 500)
    })
    req.on('timeout', () => {
      req.destroy()
      finish(false)
    })
    req.on('error', () => finish(false))
  })
}

/**
 * Reenvía la petición tal cual al backend ACE-Step, conservando el streaming
 * (importante para /release_task, /query_result y los archivos de audio).
 */
function proxyRequest(req, res, targetBase) {
  return new Promise((resolve) => {
    let target
    try {
      target = new URL(req.url, targetBase)
    } catch {
      res.writeHead(502, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ code: 502, error: 'URL de ACE-Step no válida' }))
      return resolve()
    }

    const headers = { ...req.headers }
    delete headers.host

    const upstream = http.request(target, { method: req.method, headers }, (upstreamRes) => {
      const outHeaders = { ...upstreamRes.headers }
      delete outHeaders['transfer-encoding']
      delete outHeaders.connection
      try {
        res.writeHead(upstreamRes.statusCode || 502, outHeaders)
      } catch {
        // Si la respuesta ya se cerró, no hay nada que hacer.
      }
      upstreamRes.pipe(res)
      upstreamRes.on('end', resolve)
      upstreamRes.on('error', resolve)
    })

    upstream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ code: 502, error: 'ACE-Step no responde' }))
      }
      resolve()
    })

    req.pipe(upstream)
  })
}

module.exports = { checkHealth, proxyRequest }
