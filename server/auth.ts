import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { Router, json, type Request } from 'express'

const cookie = 'gatidhara_admin'
const sessionDuration = 8 * 60 * 60 * 1000
const lockoutWindow = 15 * 60 * 1000
const digest = (value: string) => createHash('sha256').update(value).digest()

function sessionId(request: Request) {
  const token = request.headers.cookie?.match(/(?:^|;\s*)gatidhara_admin=([a-f0-9]{64})(?:;|$)/)?.[1]
  return token ? digest(token).toString('hex') : ''
}

export function adminAuth(db: DatabaseSync, production: boolean) {
  const router = Router()
  const password = process.env.ADMIN_PASSWORD
  const configured = Boolean(password && password.length >= 16)
  const expected = configured ? digest(password!) : undefined
  const cookieFlags = { httpOnly: true, secure: production, sameSite: 'strict' as const, path: '/api/admin' }
  let failedAttempts = 0
  let windowStart = 0

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('X-Gatidhara-Admin') !== '1') {
      res.status(403).json({ error: 'Open the publishing desk to make changes.' })
      return
    }
    next()
  })

  router.get('/session', (req, res) => {
    const session = configured && db.prepare('SELECT 1 FROM admin_sessions WHERE id = ? AND expires_at > ?')
      .get(sessionId(req), Date.now())
    res.json({ configured, signedIn: Boolean(session) })
  })

  router.post('/login', json({ limit: '2kb' }), (req, res) => {
    if (!expected) {
      res.status(503).json({ error: 'Set ADMIN_PASSWORD to at least 16 characters and restart the server.' })
      return
    }
    const now = Date.now()
    if (now - windowStart >= lockoutWindow) {
      windowStart = now
      failedAttempts = 0
    }
    if (failedAttempts >= 8) {
      res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' })
      return
    }
    if (typeof req.body?.password !== 'string' || !timingSafeEqual(expected, digest(req.body.password))) {
      failedAttempts++
      res.status(401).json({ error: 'Incorrect password.' })
      return
    }

    failedAttempts = 0
    const token = randomBytes(32).toString('hex')
    db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ? OR id = ?').run(now, sessionId(req))
    db.prepare('INSERT INTO admin_sessions VALUES (?, ?)').run(digest(token).toString('hex'), now + sessionDuration)
    res.cookie(cookie, token, { ...cookieFlags, maxAge: sessionDuration }).json({ signedIn: true })
  })

  router.use((req, res, next) => {
    const session = configured && db.prepare('SELECT 1 FROM admin_sessions WHERE id = ? AND expires_at > ?')
      .get(sessionId(req), Date.now())
    if (session) next()
    else res.status(401).json({ error: 'Sign in to continue.' })
  })

  router.post('/logout', (req, res) => {
    db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(sessionId(req))
    res.clearCookie(cookie, cookieFlags).json({ signedIn: false })
  })

  return router
}
