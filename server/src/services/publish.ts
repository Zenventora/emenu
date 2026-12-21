import prisma from '../lib/prisma'

export function currentBillingMonth(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(now)
  return parts.find(p => p.type === 'year')?.value + '-' + parts.find(p => p.type === 'month')?.value
}

export async function publishMenuForUser(menuId: string, userId: string) {
  const month = currentBillingMonth()
  return prisma.$transaction(async tx => {
    const menu = await tx.menu.findFirst({
      where: { id: menuId, business: { userId } },
      include: { business: true, categories: { orderBy: { order: 'asc' }, include: { products: { orderBy: { order: 'asc' } } } } },
    })
    if (!menu) throw Object.assign(new Error('Menu not found'), { statusCode: 404 })
    await tx.monthlyUsage.upsert({
      where: { userId_month: { userId, month } }, create: { userId, month }, update: {},
    })
    const usage = await tx.monthlyUsage.findUniqueOrThrow({ where: { userId_month: { userId, month } } })
    if (!usage.paid) {
      const consumed = await tx.monthlyUsage.updateMany({
        where: { userId, month, paid: false, freePublishes: { lt: 5 } },
        data: { freePublishes: { increment: 1 } },
      })
      if (consumed.count !== 1) throw Object.assign(
        new Error('You have used all 5 free QR updates this month. Pay ₹49 to publish unlimited updates until month end.'),
        { statusCode: 402, code: 'MONTHLY_LIMIT_REACHED' },
      )
    }
    const snapshot = {
      business: {
        name: menu.business.name, slug: menu.business.slug, tagline: menu.business.tagline,
        logoUrl: menu.business.logoUrl, phone: menu.business.phone, whatsapp: menu.business.whatsapp,
        location: menu.business.location, address: menu.business.address, instagram: menu.business.instagram,
        facebook: menu.business.facebook, openingHours: menu.business.openingHours,
        googleReviewUrl: menu.business.googleReviewUrl,
      },
      menu: {
        id: menu.id, templateId: menu.templateId, todaysSpecialEnabled: menu.todaysSpecialEnabled,
        todaysSpecialTitle: menu.todaysSpecialTitle, todaysSpecialProductIds: menu.todaysSpecialProductIds,
        promotionType: menu.promotionType, promotionTitle: menu.promotionTitle,
        promotionDetails: menu.promotionDetails, promotionEnabled: menu.promotionEnabled,
        menuMode: menu.menuMode, uploadedMenuImage: menu.uploadedMenuImage,
        uploadedMenuImages: menu.uploadedMenuImages || [],
        categories: menu.categories.map(cat => ({
          id: cat.id, name: cat.name,
          products: cat.products.filter(p => p.isAvailable).map(p => ({
            id: p.id, name: p.name, description: p.description, price: Number(p.price),
            imageUrl: p.imageUrl, isVeg: p.isVeg, isBestseller: p.isBestseller,
            isSpecial: p.isSpecial, highlightLabel: p.highlightLabel, tags: p.tags,
            availableDays: p.availableDays, disabledDate: p.disabledDate,
          })),
        })).filter(cat => cat.products.length > 0),
      },
    }
    const updated = await tx.menu.update({
      where: { id: menu.id }, data: { isPublished: true, publishedAt: new Date(), publishedSnapshot: snapshot },
    })
    const latestUsage = await tx.monthlyUsage.findUniqueOrThrow({ where: { userId_month: { userId, month } } })
    return { menu: updated, usage: latestUsage }
  }, { isolationLevel: 'Serializable' })
}
