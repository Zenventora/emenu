import { Router, Response } from 'express'
import QRCode from 'qrcode'
import { requireAuth, AuthRequest } from '../middleware/auth'
import prisma from '../lib/prisma'
import { publishMenuForUser } from '../services/publish'

const router = Router()
router.use(requireAuth)

const MENU_BASE_URL = process.env.MENU_BASE_URL || 'http://localhost:4000/menu'

// ─── GET /api/qr/:menuId ─────────────────────────────────────────────────────
router.get('/:menuId', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const menu = await prisma.menu.findFirst({
      where: { id: req.params.menuId, business: { userId: req.userId } },
      include: { qrCode: true },
    })
    if (!menu) { res.status(404).json({ message: 'Menu not found' }); return }

    if (!menu.qrCode) { res.json({ qrCode: null }); return }
    res.json({ qrCode: menu.qrCode })
  } catch (err) {
    res.status(500).json({ message: 'Server error' })
  }
})

// ─── POST /api/qr/:menuId/generate ───────────────────────────────────────────
router.post('/:menuId/generate', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const menu = await prisma.menu.findFirst({
      where: { id: req.params.menuId, business: { userId: req.userId } },
      include: { business: true, qrCode: true },
    })
    if (!menu) { res.status(404).json({ message: 'Menu not found' }); return }

    const publicUrl = `${MENU_BASE_URL}/${menu.business.slug}`

    // Generate QR as base64 PNG and SVG string
    const qrPng = await QRCode.toDataURL(publicUrl, {
      width: 400,
      margin: 2,
      color: { dark: '#0f3b68', light: '#ffffff' },
    })
    const qrSvg = await QRCode.toString(publicUrl, { type: 'svg', margin: 2 })

    // Enforce quota and persist the immutable customer-facing menu snapshot first.
    // Do not create/update the QR record when publishing is rejected by the monthly limit.
    const published = await publishMenuForUser(menu.id, req.userId!)

    let qrCode
    if (menu.qrCode) {
      qrCode = await prisma.qRCode.update({
        where: { menuId: menu.id },
        data: { publicUrl, qrPng, qrSvg },
      })
    } else {
      qrCode = await prisma.qRCode.create({
        data: { menuId: menu.id, publicUrl, qrPng, qrSvg },
      })
    }

    res.json({ qrCode, publicUrl, billing: {
      month: published.usage.month, freeUsed: published.usage.freePublishes,
      freeLimit: 5, editCredits: published.editCredits, paid: published.editCredits > 0,
    } })
  } catch (err) {
    console.error('QR generate error:', err)
    const status = (err as any)?.statusCode || 500
    res.status(status).json({ message: err instanceof Error ? err.message : 'Failed to generate QR code', code: (err as any)?.code })
  }
})

export default router
