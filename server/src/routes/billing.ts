import { Router, Response, Request } from 'express'
import crypto from 'crypto'
import { randomUUID } from 'crypto'
import { requireAuth, AuthRequest } from '../middleware/auth'
import prisma from '../lib/prisma'
import { currentBillingMonth } from '../services/publish'

const router = Router()
const PRICE_PAISE = 1400
const PACKAGE_CREDITS = 5
const configured = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
const razorpayAuth = () => 'Basic ' + Buffer.from(process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET).toString('base64')

router.get('/status', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const month = currentBillingMonth()
    const [usage, wallet] = await Promise.all([
      prisma.monthlyUsage.findUnique({ where: { userId_month: { userId: req.userId!, month } } }),
      prisma.editCreditWallet.findUnique({ where: { userId: req.userId! } }),
    ])
    const freeUsed = usage?.freePublishes || 0
    const freeRemaining = Math.max(0, 5 - freeUsed)
    const credits = wallet?.balance || 0
    res.json({
      month, freeLimit: 5, freeUsed, freeRemaining, editCredits: credits,
      canPublish: freeRemaining > 0 || credits > 0,
      pricePaise: PRICE_PAISE, packageCredits: PACKAGE_CREDITS, currency: 'INR',
      paymentConfigured: configured(), planLabel: credits > 0 ? 'Paid edit credits' : 'Free Plan',
    })
  } catch (err) { console.error('GET /billing/status:', err); res.status(500).json({ message: 'Unable to load plan status' }) }
})

router.post('/order', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!configured()) { res.status(503).json({ message: 'Payment gateway setup is incomplete. Please contact support.' }); return }
    const month = currentBillingMonth()
    const [usage, wallet] = await Promise.all([
      prisma.monthlyUsage.findUnique({ where: { userId_month: { userId: req.userId!, month } } }),
      prisma.editCreditWallet.findUnique({ where: { userId: req.userId! } }),
    ])
    if ((usage?.freePublishes || 0) < 5 || (wallet?.balance || 0) > 0) {
      res.status(409).json({ message: 'You still have free publishes or paid edit credits available.' }); return
    }
    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST', headers: { Authorization: razorpayAuth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: PRICE_PAISE, currency: 'INR',
        receipt: 'emenu-' + randomUUID().replace(/-/g, '').slice(0, 24),
        notes: { product: 'E-Menu 5 edit credits', userId: req.userId!, packageCredits: String(PACKAGE_CREDITS) },
      }),
    })
    const order: any = await response.json()
    if (!response.ok || !order.id) { console.error('Razorpay order creation failed:', order); res.status(502).json({ message: 'Unable to start payment. Please try again.' }); return }
    await prisma.billingPayment.create({
      data: { userId: req.userId!, month, amount: PRICE_PAISE, packageCredits: PACKAGE_CREDITS, razorpayOrderId: order.id, status: 'CREATED' },
    })
    res.json({ orderId: order.id, amount: PRICE_PAISE, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID, packageCredits: PACKAGE_CREDITS })
  } catch (err) { console.error('POST /billing/order:', err); res.status(500).json({ message: 'Unable to create payment order' }) }
})

async function applyCapturedPayment(orderId: string, paymentId: string, eventId?: string) {
  return prisma.$transaction(async tx => {
    const current = await tx.billingPayment.findUnique({ where: { razorpayOrderId: orderId } })
    if (!current) throw new Error('Payment order not found')
    if (current.status === 'PAID') return { alreadyApplied: true, credits: current.packageCredits }
    await tx.billingPayment.update({
      where: { id: current.id },
      data: { razorpayPaymentId: paymentId, status: 'PAID', ...(eventId ? { webhookEventId: eventId } : {}) },
    })
    const wallet = await tx.editCreditWallet.upsert({
      where: { userId: current.userId },
      create: { userId: current.userId, balance: current.packageCredits },
      update: { balance: { increment: current.packageCredits } },
    })
    return { alreadyApplied: false, credits: wallet.balance }
  }, { isolationLevel: 'Serializable' })
}

router.post('/verify', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!configured()) { res.status(503).json({ message: 'Payment gateway setup is incomplete.' }); return }
    const orderId = String(req.body.razorpay_order_id || '')
    const paymentId = String(req.body.razorpay_payment_id || '')
    const signature = String(req.body.razorpay_signature || '')
    if (!orderId || !paymentId || !signature) { res.status(400).json({ message: 'Payment verification details are incomplete.' }); return }
    const payment = await prisma.billingPayment.findFirst({ where: { razorpayOrderId: orderId, userId: req.userId! } })
    if (!payment) { res.status(404).json({ message: 'Payment order not found.' }); return }
    const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!).update(orderId + '|' + paymentId).digest('hex')
    const a = Buffer.from(expected), b = Buffer.from(signature)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { res.status(400).json({ message: 'Payment signature verification failed.' }); return }
    const remoteResponse = await fetch('https://api.razorpay.com/v1/payments/' + encodeURIComponent(paymentId), { headers: { Authorization: razorpayAuth() } })
    const remote: any = await remoteResponse.json()
    if (!remoteResponse.ok || remote.order_id !== orderId || remote.amount !== payment.amount || remote.currency !== payment.currency || remote.status !== 'captured') {
      res.status(409).json({ message: 'Payment is not yet captured. Please wait and retry.' }); return
    }
    const applied = await applyCapturedPayment(orderId, paymentId)
    res.json({ success: true, ...applied })
  } catch (err) { console.error('POST /billing/verify:', err); res.status(500).json({ message: 'Payment verification failed. Contact support if money was deducted.' }) }
})

// Razorpay webhook: configure this URL and the same secret in the Razorpay dashboard.
router.post('/webhook', async (req: Request, res: Response): Promise<void> => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET
    const raw = (req as any).rawBody as Buffer | undefined
    const signature = String(req.headers['x-razorpay-signature'] || '')
    const eventId = String(req.headers['x-razorpay-event-id'] || '')
    if (!secret || !raw || !signature) { res.status(503).json({ message: 'Webhook is not configured.' }); return }
    const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex')
    const a = Buffer.from(expected), b = Buffer.from(signature)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { res.status(401).json({ message: 'Invalid webhook signature.' }); return }
    const event = req.body
    if (event.event === 'payment.captured') {
      const entity = event.payload?.payment?.entity
      if (entity?.order_id && entity?.id) await applyCapturedPayment(String(entity.order_id), String(entity.id), eventId || undefined)
    } else if (event.event === 'payment.failed') {
      const entity = event.payload?.payment?.entity
      if (entity?.order_id) await prisma.billingPayment.updateMany({ where: { razorpayOrderId: String(entity.order_id), status: 'CREATED' }, data: { status: 'FAILED' } })
    }
    res.json({ received: true })
  } catch (err) { console.error('Razorpay webhook:', err); res.status(500).json({ message: 'Webhook processing failed.' }) }
})

router.get('/history', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const payments = await prisma.billingPayment.findMany({
      where: { userId: req.userId! }, orderBy: { createdAt: 'desc' }, take: 30,
      select: { id: true, amount: true, currency: true, packageCredits: true, status: true, razorpayPaymentId: true, createdAt: true },
    })
    res.json({ payments })
  } catch (err) { res.status(500).json({ message: 'Unable to load payment history.' }) }
})

export default router
