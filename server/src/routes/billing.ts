import { Router, Response } from 'express'
import crypto from 'crypto'
import { randomUUID } from 'crypto'
import { requireAuth, AuthRequest } from '../middleware/auth'
import prisma from '../lib/prisma'
import { currentBillingMonth } from '../services/publish'

const router = Router()
router.use(requireAuth)
const configuredPricePaise = Number(process.env.RAZORPAY_MONTHLY_PRICE_PAISE || 4900)
const PRICE_PAISE = Number.isSafeInteger(configuredPricePaise) && configuredPricePaise > 0 ? configuredPricePaise : 4900
const configured = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
const razorpayAuth = () => 'Basic ' + Buffer.from(process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET).toString('base64')

router.get('/status', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const month = currentBillingMonth()
    const usage = await prisma.monthlyUsage.findUnique({ where: { userId_month: { userId: req.userId!, month } } })
    const used = usage?.freePublishes || 0
    res.json({ month, freeLimit: 5, freeUsed: used, freeRemaining: Math.max(0, 5-used),
      paid: !!usage?.paid, pricePaise: PRICE_PAISE, currency: 'INR',
      paymentConfigured: configured(), planLabel: usage?.paid ? 'Monthly Unlimited' : 'Free Plan' })
  } catch (err) { console.error('GET /billing/status:', err); res.status(500).json({ message: 'Unable to load plan status' }) }
})

router.post('/order', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!configured()) { res.status(503).json({ message: 'Payment gateway setup is incomplete. Please contact support.' }); return }
    const month = currentBillingMonth()
    const usage = await prisma.monthlyUsage.findUnique({ where: { userId_month: { userId: req.userId!, month } } })
    if (usage?.paid) { res.json({ alreadyPaid: true, month }); return }
    if ((usage?.freePublishes || 0) < 5) {
      res.status(409).json({ message: 'Use your 5 free QR updates before purchasing the monthly unlock.' }); return
    }
    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST', headers: { Authorization: razorpayAuth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: PRICE_PAISE, currency: 'INR',
        receipt: 'emenu-' + randomUUID().replace(/-/g, '').slice(0,24),
        notes: { product: 'E-Menu monthly QR updates', userId: req.userId!, month } }),
    })
    const order: any = await response.json()
    if (!response.ok || !order.id) { console.error('Razorpay order creation failed:', order); res.status(502).json({ message: 'Unable to start payment. Please try again.' }); return }
    await prisma.billingPayment.create({ data: { userId: req.userId!, month, amount: PRICE_PAISE, razorpayOrderId: order.id, status: 'CREATED' } })
    res.json({ orderId: order.id, amount: PRICE_PAISE, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID, month })
  } catch (err) { console.error('POST /billing/order:', err); res.status(500).json({ message: 'Unable to create payment order' }) }
})

router.post('/verify', async (req: AuthRequest, res: Response): Promise<void> => {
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
    if (a.length !== b.length || !crypto.timingSafeEqual(a,b)) { res.status(400).json({ message: 'Payment signature verification failed.' }); return }
    const remoteResponse = await fetch('https://api.razorpay.com/v1/payments/' + encodeURIComponent(paymentId), { headers: { Authorization: razorpayAuth() } })
    const remote: any = await remoteResponse.json()
    if (!remoteResponse.ok || remote.order_id !== orderId || remote.amount !== PRICE_PAISE || remote.currency !== 'INR' || remote.status !== 'captured') {
      res.status(409).json({ message: 'Payment is not yet captured. Please wait and retry.' }); return
    }
    const result = await prisma.$transaction(async tx => {
      const current = await tx.billingPayment.findUnique({ where: { razorpayOrderId: orderId } })
      if (!current || current.userId !== req.userId) throw new Error('Payment order not found')
      if (current.status === 'PAID' && current.razorpayPaymentId !== paymentId) {
        throw new Error('This order has already been completed with another payment.')
      }
      if (current.status !== 'PAID') {
        await tx.billingPayment.update({ where: { id: current.id }, data: { razorpayPaymentId: paymentId, status: 'PAID' } })
        await tx.monthlyUsage.upsert({
          where: { userId_month: { userId: req.userId!, month: current.month } },
          create: { userId: req.userId!, month: current.month, paid: true, paidAt: new Date() },
          update: { paid: true, paidAt: new Date() },
        })
      }
      return { month: current.month, paid: true }
    })
    res.json({ success: true, ...result })
  } catch (err) { console.error('POST /billing/verify:', err); res.status(500).json({ message: 'Payment verification failed. Contact support if money was deducted.' }) }
})
export default router
