import jwt from 'jsonwebtoken'

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'emenu_access_secret_change_in_prod')
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'emenu_refresh_secret_change_in_prod')

if (process.env.NODE_ENV === 'production' && (!ACCESS_SECRET || !REFRESH_SECRET || ACCESS_SECRET === REFRESH_SECRET)) {
  throw new Error('Production requires distinct JWT_ACCESS_SECRET and JWT_REFRESH_SECRET values.')
}

export interface AccessTokenPayload {
  userId: string
  email: string
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, ACCESS_SECRET, { expiresIn: '15m' })
}

export function signRefreshToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, REFRESH_SECRET, { expiresIn: '30d' })
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, ACCESS_SECRET) as AccessTokenPayload
}

export function verifyRefreshToken(token: string): AccessTokenPayload {
  return jwt.verify(token, REFRESH_SECRET) as AccessTokenPayload
}
