const mongoose = require('mongoose');
const { Offer, Product, Category, Coupon, Order } = require('../models');
const { OfferEngineService, buildConditionsSummary } = require('../services/offerEngineService');
const { redisGet, redisSet, redisDelPattern } = require('../config/redis');

const PUBLIC_OFFERS_CACHE_KEY = 'cache:offers:public:active';

function sanitizeObjectIds(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((v) => String(v).trim()).filter((v) => mongoose.Types.ObjectId.isValid(v)))];
}

async function validateAndBuildComboConfig(rawComboConfig) {
  if (!rawComboConfig || typeof rawComboConfig !== 'object' || !Array.isArray(rawComboConfig.items)) {
    return { error: 'Combo offers require at least 2 distinct products' };
  }
  if (rawComboConfig.items.length < 2) {
    return { error: 'Combo offers require at least 2 distinct products' };
  }

  const seen = new Set();
  const normalizedItems = [];
  for (const entry of rawComboConfig.items) {
    const rawProduct = entry?.product && typeof entry.product === 'object'
      ? entry.product._id || entry.product.id || ''
      : entry?.product;
    const pid = String(rawProduct || '').trim();
    if (!mongoose.Types.ObjectId.isValid(pid)) {
      return { error: 'Each combo item must reference a valid product' };
    }
    if (seen.has(pid)) {
      return { error: 'Duplicate products are not allowed in a combo offer' };
    }
    seen.add(pid);

    const qty = Number(entry?.quantity);
    if (!Number.isInteger(qty) || qty < 1) {
      return { error: 'Combo product quantities must be positive integers' };
    }
    normalizedItems.push({ product: pid, quantity: qty });
  }

  if (
    rawComboConfig.comboPrice === null ||
    rawComboConfig.comboPrice === undefined ||
    rawComboConfig.comboPrice === ''
  ) {
    return { error: 'Combo selling price is required' };
  }
  const comboPrice = Number(rawComboConfig.comboPrice);
  if (!Number.isFinite(comboPrice) || comboPrice < 0) {
    return { error: 'Combo selling price must be a non-negative number' };
  }

  const productIds = normalizedItems.map((it) => it.product);
  const dbProducts = await Product.find({ _id: { $in: productIds } })
    .select('_id name price isActive isAvailable hasVariants')
    .lean();
  const productMap = new Map(dbProducts.map((p) => [p._id.toString(), p]));

  if (productMap.size !== productIds.length) {
    return { error: 'One or more selected combo products do not exist' };
  }

  let originalBundlePaise = 0;
  for (const item of normalizedItems) {
    const prod = productMap.get(item.product);
    if (prod.isActive === false || prod.isAvailable === false) {
      return { error: `Combo product "${prod.name || item.product}" is inactive or unavailable` };
    }
    if (prod.hasVariants) {
      return { error: `Combo product "${prod.name || item.product}" has variants and cannot be added to a combo` };
    }
    const unitPaise = Math.round(Number(prod.price) * 100);
    if (!Number.isFinite(unitPaise) || unitPaise < 0) {
      return { error: `Combo product "${prod.name || item.product}" has an invalid price` };
    }
    originalBundlePaise += unitPaise * item.quantity;
  }

  const comboPricePaise = Math.round(comboPrice * 100);
  if (comboPricePaise >= originalBundlePaise) {
    return { error: 'Combo selling price must be less than the combined individual product price' };
  }

  return {
    comboConfig: {
      items: normalizedItems,
      comboPrice: comboPricePaise / 100,
    },
  };
}

function resolveProductImageUrl(prod) {
  if (!prod || typeof prod !== 'object') return '';
  if (Array.isArray(prod.images) && prod.images.length > 0 && typeof prod.images[0] === 'string' && prod.images[0].trim()) {
    return prod.images[0].trim();
  }
  if (Array.isArray(prod.imagesData) && prod.imagesData.length > 0 && typeof prod.imagesData[0]?.secureUrl === 'string' && prod.imagesData[0].secureUrl.trim()) {
    return prod.imagesData[0].secureUrl.trim();
  }
  return '';
}

function buildPublicComboConfig(offer, comboProductMap = null) {
  const cfg = offer?.comboConfig;
  if (!cfg || !Array.isArray(cfg.items) || cfg.items.length < 2) {
    return null;
  }
  if (typeof cfg.comboPrice !== 'number' || !Number.isFinite(cfg.comboPrice) || cfg.comboPrice < 0) {
    return null;
  }

  const seen = new Set();
  const serializedItems = [];
  let originalCombinedPaise = 0;

  for (const entry of cfg.items) {
    const rawProduct = entry?.product;
    const pid =
      rawProduct && typeof rawProduct === 'object' && rawProduct._id
        ? rawProduct._id.toString()
        : String(rawProduct || '').trim();
    if (!mongoose.Types.ObjectId.isValid(pid) || seen.has(pid)) {
      return null;
    }
    seen.add(pid);

    const qty = Number(entry?.quantity);
    if (!Number.isInteger(qty) || qty < 1) {
      return null;
    }

    const prod =
      comboProductMap instanceof Map
        ? comboProductMap.get(pid)
        : rawProduct && typeof rawProduct === 'object' && rawProduct.price !== undefined
          ? rawProduct
          : null;

    if (!prod || prod.isActive === false || prod.isAvailable === false || prod.hasVariants === true) {
      return null;
    }

    const unitPaise = Math.round(Number(prod.price) * 100);
    if (!Number.isFinite(unitPaise) || unitPaise < 0) {
      return null;
    }

    originalCombinedPaise += unitPaise * qty;
    serializedItems.push({
      productId: pid,
      name: prod.name || '',
      slug: prod.slug || '',
      price: unitPaise / 100,
      quantity: qty,
      imageUrl: resolveProductImageUrl(prod),
    });
  }

  const comboPricePaise = Math.round(cfg.comboPrice * 100);
  if (comboPricePaise >= originalCombinedPaise) {
    return null;
  }

  return {
    items: serializedItems,
    comboPrice: comboPricePaise / 100,
    originalCombinedPrice: originalCombinedPaise / 100,
    customerSavings: (originalCombinedPaise - comboPricePaise) / 100,
  };
}

async function validateOfferReferences(productIds, categoryIds) {
  if (Array.isArray(productIds) && productIds.length > 0) {
    const validProductCount = await Product.countDocuments({
      _id: { $in: productIds },
    });
    if (validProductCount !== productIds.length) {
      return 'One or more selected products do not exist';
    }
  }

  if (Array.isArray(categoryIds) && categoryIds.length > 0) {
    const validCategoryCount = await Category.countDocuments({
      _id: { $in: categoryIds },
    });
    if (validCategoryCount !== categoryIds.length) {
      return 'One or more selected categories do not exist';
    }
  }

  return null;
}

function serializePublicOffer(offer, comboProductMap = null) {
  let publicComboConfig;
  if (offer.offerType === 'COMBO') {
    publicComboConfig = buildPublicComboConfig(offer, comboProductMap);
    if (!publicComboConfig) {
      return null;
    }
  }

  return {
    id: offer._id ? offer._id.toString() : offer.id,
    name: offer.name,
    customerDescription: offer.customerDescription || buildConditionsSummary(offer),
    imageUrl: offer.imageUrl || '',
    isFeatured: Boolean(offer.isFeatured),
    offerType: offer.offerType,
    applicationMode: offer.applicationMode,
    promoCode: offer.applicationMode === 'COUPON' ? offer.promoCode : null,
    discountValueType: offer.discountValueType,
    discountValue: offer.discountValue,
    minimumOrderAmount: offer.minimumOrderAmount || 0,
    maximumDiscount: offer.maximumDiscount ?? null,
    bogoConfig: offer.offerType === 'BOGO' ? offer.bogoConfig : undefined,
    comboConfig: offer.offerType === 'COMBO' ? publicComboConfig : undefined,
    applicableProducts: Array.isArray(offer.applicableProducts)
      ? offer.applicableProducts.map((p) => (p && p._id ? p._id.toString() : String(p)))
      : [],
    applicableCategories: Array.isArray(offer.applicableCategories)
      ? offer.applicableCategories.map((c) => (c && c._id ? c._id.toString() : String(c)))
      : [],
    isFirstOrderOnly: Boolean(offer.isFirstOrderOnly || offer.offerType === 'FIRST_ORDER'),
    isActive: Boolean(offer.isActive),
    startDate: offer.startDate,
    expiryDate: offer.expiryDate,
    priority: offer.priority ?? 10,
    isStackable: Boolean(offer.isStackable),
    canCombineWithCoupon: Boolean(offer.canCombineWithCoupon),
    canCombineWithAutomatic: Boolean(offer.canCombineWithAutomatic),
    conditionsSummary: offer.customerDescription || buildConditionsSummary(offer),
  };
}

class OfferController {
  /**
   * PUBLIC: Get active, in-window, customer-visible offers (cached briefly in Redis)
   * GET /api/v1/offers/public
   */
  static async getActivePublicOffers(req, res, next) {
    try {
      const cached = await redisGet(PUBLIC_OFFERS_CACHE_KEY);
      if (cached) {
        return res.status(200).json({
          success: true,
          count: cached.length,
          data: cached,
        });
      }

      const now = new Date();
      const offers = await Offer.find({
        isDeleted: false,
        isActive: true,
        isVisibleToCustomers: true,
        startDate: { $lte: now },
        expiryDate: { $gt: now },
      })
        .sort({ isFeatured: -1, priority: -1, createdAt: 1 })
        .lean();

      const usageEligible = offers.filter(
        (o) => o.usageLimit === null || o.usageLimit === undefined || o.usedCount < o.usageLimit
      );

      const referencedProductIds = [
        ...new Set(
          usageEligible.flatMap((o) =>
            Array.isArray(o.applicableProducts)
              ? o.applicableProducts.map((id) => id.toString())
              : []
          )
        ),
      ];

      let activeProductIdSet = null;
      if (referencedProductIds.length > 0) {
        const activeProducts = await Product.find({
          _id: { $in: referencedProductIds },
          isActive: { $ne: false },
        })
          .select('_id')
          .lean();
        activeProductIdSet = new Set(activeProducts.map((p) => p._id.toString()));
      }

      const comboProductIds = [
        ...new Set(
          usageEligible
            .filter((o) => o.offerType === 'COMBO' && Array.isArray(o.comboConfig?.items))
            .flatMap((o) =>
              o.comboConfig.items
                .map((it) =>
                  it?.product && typeof it.product === 'object' && it.product._id
                    ? it.product._id.toString()
                    : String(it?.product || '').trim()
                )
                .filter((pid) => mongoose.Types.ObjectId.isValid(pid))
            )
        ),
      ];

      let comboProductMap = null;
      if (comboProductIds.length > 0) {
        const comboProducts = await Product.find({ _id: { $in: comboProductIds } })
          .select('_id name slug price images imagesData isActive isAvailable hasVariants')
          .lean();
        comboProductMap = new Map(comboProducts.map((p) => [p._id.toString(), p]));
      }

      const eligible = usageEligible
        .filter((o) => {
          if (Array.isArray(o.applicableProducts) && o.applicableProducts.length > 0 && activeProductIdSet) {
            return o.applicableProducts.some((id) => activeProductIdSet.has(id.toString()));
          }
          return true;
        })
        .map((o) => serializePublicOffer(o, comboProductMap))
        .filter(Boolean);

      await redisSet(PUBLIC_OFFERS_CACHE_KEY, eligible, 60);

      return res.status(200).json({
        success: true,
        count: eligible.length,
        data: eligible,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUBLIC / CUSTOMER: Evaluate authoritative cart offers + optional promo code
   * POST /api/v1/offers/evaluate
   */
  static async evaluateOffers(req, res, next) {
    try {
      const { items = [], promoCode, couponCode } = req.body || {};
      const requestedCode = promoCode !== undefined ? promoCode : couponCode;

      if (!Array.isArray(items) || items.length === 0) {
        return res.status(200).json({
          success: true,
          data: {
            itemTotal: 0,
            offerDiscount: 0,
            couponDiscount: 0,
            totalDiscount: 0,
            appliedOffers: [],
            legacyCoupon: null,
            couponError: null,
          },
        });
      }

      // Always re-price items from authoritative Product documents (never trust frontend prices)
      const productIds = [
        ...new Set(
          items
            .map((it) => it && (it.productId || it.id || it._id))
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        ),
      ];

      if (productIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Valid product IDs are required to evaluate offers',
        });
      }

      const productDocs = await Product.find({
        _id: { $in: productIds },
        isActive: true,
      }).lean();

      const productMap = new Map(productDocs.map((p) => [p._id.toString(), p]));
      const authoritativeItems = [];
      let itemTotalPaise = 0;

      for (const rawItem of items) {
        const pid = String(rawItem?.productId || rawItem?.id || rawItem?._id || '');
        const prod = productMap.get(pid);
        if (!prod) continue;

        const qty = Math.max(0, Math.floor(Number(rawItem.quantity) || 0));
        if (qty <= 0) continue;

        let unitPrice = prod.price;
        if (prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0 && rawItem.variantId) {
          const v = prod.variants.find((vt) => vt._id?.toString() === String(rawItem.variantId));
          if (v) unitPrice = v.price;
        }

        const unitPaise = Math.max(0, Math.round(unitPrice * 100));
        itemTotalPaise += unitPaise * qty;

        authoritativeItems.push({
          productId: prod._id.toString(),
          name: prod.name,
          quantity: qty,
          unitPrice,
          category: prod.category,
          categories: prod.categories,
        });
      }

      const userId = req.user?.id || null;
      const evaluation = await OfferEngineService.evaluateCartOffers({
        items: authoritativeItems,
        itemTotalPaise,
        userId,
        promoCode: requestedCode,
      });

      // Fallback to legacy Coupon collection if requested promoCode wasn't in Offer collection
      let legacyCoupon = null;
      let legacyCouponDiscountPaise = 0;
      let finalCouponError = evaluation.couponError;

      const normalizedCode =
        typeof requestedCode === 'string' && requestedCode.trim()
          ? requestedCode.trim().toUpperCase()
          : null;

      if (normalizedCode && !evaluation.matchedOfferCoupon) {
        const coupon = await Coupon.findOne({ code: normalizedCode, isDeleted: false });
        const now = new Date();
        if (!coupon || !coupon.isActive) {
          finalCouponError = 'Coupon is invalid or inactive';
        } else if ((coupon.startDate && now < coupon.startDate) || (coupon.expiryDate && now > coupon.expiryDate)) {
          finalCouponError = 'Coupon has expired or is not yet active';
        } else if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
          finalCouponError = 'Coupon total usage limit reached';
        } else if (itemTotalPaise < Math.round((coupon.minimumOrderAmount || 0) * 100)) {
          finalCouponError = `Minimum order value of ₹${coupon.minimumOrderAmount} not reached`;
        } else {
          if (userId && coupon.isFirstOrderOnly) {
            const totalOrders = await Order.countDocuments({ user: userId, orderStatus: { $ne: 'CANCELLED' } });
            if (totalOrders > 0) {
              finalCouponError = 'This coupon is valid only for your first order';
            }
          }
          if (!finalCouponError) {
            if (coupon.discountType === 'PERCENTAGE') {
              legacyCouponDiscountPaise = Math.round((itemTotalPaise * coupon.discountValue) / 100);
              if (coupon.maximumDiscount !== null && coupon.maximumDiscount !== undefined) {
                legacyCouponDiscountPaise = Math.min(
                  legacyCouponDiscountPaise,
                  Math.round(coupon.maximumDiscount * 100)
                );
              }
            } else {
              legacyCouponDiscountPaise = Math.min(Math.round(coupon.discountValue * 100), itemTotalPaise);
            }
            legacyCouponDiscountPaise = Math.min(legacyCouponDiscountPaise, itemTotalPaise);
            legacyCoupon = {
              id: coupon.id || coupon._id.toString(),
              code: coupon.code,
              discountType: coupon.discountType,
              discountValue: coupon.discountValue,
              discountAmount: legacyCouponDiscountPaise / 100,
            };
            finalCouponError = null;
          }
        }
      }

      const remainingAfterOffers = Math.max(0, itemTotalPaise - evaluation.totalOfferDiscountPaise);
      const effectiveLegacyPaise = Math.min(legacyCouponDiscountPaise, remainingAfterOffers);
      const totalDiscountPaise = Math.min(
        itemTotalPaise,
        evaluation.totalOfferDiscountPaise + effectiveLegacyPaise
      );

      return res.status(200).json({
        success: true,
        data: {
          itemTotal: itemTotalPaise / 100,
          offerDiscount: evaluation.totalOfferDiscountPaise / 100,
          couponDiscount: effectiveLegacyPaise / 100,
          totalDiscount: totalDiscountPaise / 100,
          appliedOffers: evaluation.appliedOffers,
          legacyCoupon,
          couponError: finalCouponError,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * ADMIN: List offers with search, status filter, type filter, pagination, and dashboard stats
   * GET /api/v1/offers/admin
   */
  static async getAdminOffers(req, res, next) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
      const skip = (page - 1) * limit;
      const now = new Date();

      const filter = { isDeleted: false };

      if (req.query.search && typeof req.query.search === 'string' && req.query.search.trim()) {
        const sanitized = req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.$or = [
          { name: { $regex: sanitized, $options: 'i' } },
          { promoCode: { $regex: sanitized, $options: 'i' } },
          { customerDescription: { $regex: sanitized, $options: 'i' } },
        ];
      }

      if (req.query.offerType && req.query.offerType !== 'ALL') {
        filter.offerType = String(req.query.offerType).toUpperCase();
      }
      if (req.query.applicationMode && req.query.applicationMode !== 'ALL') {
        filter.applicationMode = String(req.query.applicationMode).toUpperCase();
      }

      const statusFilter = req.query.status ? String(req.query.status).toUpperCase() : 'ALL';
      if (statusFilter === 'ACTIVE') {
        filter.isActive = true;
        filter.startDate = { $lte: now };
        filter.expiryDate = { $gt: now };
      } else if (statusFilter === 'SCHEDULED') {
        filter.isActive = true;
        filter.startDate = { $gt: now };
      } else if (statusFilter === 'EXPIRED') {
        filter.expiryDate = { $lte: now };
      } else if (statusFilter === 'INACTIVE') {
        filter.isActive = false;
      }

      const [offers, total, allStats] = await Promise.all([
        Offer.find(filter)
          .sort({ priority: -1, createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .populate('applicableProducts', 'name slug price')
          .populate('applicableCategories', 'name slug')
          .populate('bogoConfig.rewardProducts', 'name slug price')
          .populate('comboConfig.items.product', 'name slug price isActive isAvailable hasVariants'),
        Offer.countDocuments(filter),
        Offer.find({ isDeleted: false }).select('isActive startDate expiryDate usedCount totalDiscountGiven').lean(),
      ]);

      const stats = {
        totalOffers: allStats.length,
        activeOffers: 0,
        scheduledOffers: 0,
        expiredOffers: 0,
        totalRedemptions: 0,
        totalDiscountGiven: 0,
      };

      for (const o of allStats) {
        stats.totalRedemptions += Number(o.usedCount) || 0;
        stats.totalDiscountGiven += Number(o.totalDiscountGiven) || 0;
        if (o.expiryDate && new Date(o.expiryDate) <= now) {
          stats.expiredOffers += 1;
        } else if (o.isActive && o.startDate && new Date(o.startDate) > now) {
          stats.scheduledOffers += 1;
        } else if (o.isActive) {
          stats.activeOffers += 1;
        }
      }
      stats.totalDiscountGiven = Number(stats.totalDiscountGiven.toFixed(2));

      return res.status(200).json({
        success: true,
        count: offers.length,
        total,
        page,
        totalPages: Math.ceil(total / limit) || 1,
        stats,
        data: offers,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * ADMIN: Get single offer by ID
   * GET /api/v1/offers/admin/:id
   */
  static async getAdminOfferById(req, res, next) {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Invalid offer ID' });
      }
      const offer = await Offer.findOne({ _id: req.params.id, isDeleted: false })
        .populate('applicableProducts', 'name slug price')
        .populate('applicableCategories', 'name slug')
        .populate('bogoConfig.rewardProducts', 'name slug price')
        .populate('comboConfig.items.product', 'name slug price isActive isAvailable hasVariants');

      if (!offer) {
        return res.status(404).json({ success: false, message: 'Offer not found' });
      }
      return res.status(200).json({ success: true, data: offer });
    } catch (error) {
      next(error);
    }
  }

  /**
   * ADMIN: Create a new offer
   * POST /api/v1/offers/admin
   */
  static async createOffer(req, res, next) {
    try {
      const body = req.body || {};
      const applicationMode = String(body.applicationMode || 'AUTOMATIC').toUpperCase();
      const offerType = String(body.offerType || 'PERCENTAGE').toUpperCase();
      const rawNormalizedCode =
        typeof body.promoCode === 'string' && body.promoCode.trim()
          ? body.promoCode.trim().toUpperCase()
          : null;
      const normalizedCode = applicationMode === 'COUPON' ? rawNormalizedCode : null;

      if (!body.name || !String(body.name).trim()) {
        return res.status(400).json({ success: false, message: 'Offer name is required' });
      }
      if (!body.expiryDate) {
        return res.status(400).json({ success: false, message: 'Expiration date is required' });
      }
      if (applicationMode === 'COUPON' && !normalizedCode) {
        return res.status(400).json({ success: false, message: 'Promo code is required for coupon-based offers' });
      }

      const applicableProducts = sanitizeObjectIds(body.applicableProducts);
      const applicableCategories = sanitizeObjectIds(body.applicableCategories);
      const refError = await validateOfferReferences(applicableProducts, applicableCategories);
      if (refError) {
        return res.status(400).json({ success: false, message: refError });
      }
      const bogoSameProduct = body.bogoConfig?.sameProduct !== false;
      const rewardProducts = sanitizeObjectIds(body.bogoConfig?.rewardProducts);
      if (offerType === 'BOGO' && !bogoSameProduct) {
        if (rewardProducts.length === 0) {
          return res.status(400).json({
            success: false,
            message: 'Reward products are required when BOGO is not on the same product',
          });
        }
        const overlap = rewardProducts.filter((id) => applicableProducts.includes(id));
        if (overlap.length > 0) {
          return res.status(400).json({
            success: false,
            message: 'Qualifying products and reward products cannot overlap when sameProduct is false',
          });
        }
      }

      if (normalizedCode) {
        const dup = await Offer.findOne({ promoCode: normalizedCode, isDeleted: false });
        if (dup) {
          return res.status(409).json({
            success: false,
            message: `Promo code "${normalizedCode}" already exists`,
          });
        }
      }

      const startDate = body.startDate ? new Date(body.startDate) : new Date();
      const expiryDate = new Date(body.expiryDate);
      if (Number.isNaN(startDate.getTime()) || Number.isNaN(expiryDate.getTime()) || expiryDate <= startDate) {
        return res.status(400).json({
          success: false,
          message: 'Expiration date must be a valid date after start date',
        });
      }

      let validatedComboConfig = { items: [], comboPrice: null };
      if (offerType === 'COMBO') {
        const comboResult = await validateAndBuildComboConfig(body.comboConfig);
        if (comboResult.error) {
          return res.status(400).json({ success: false, message: comboResult.error });
        }
        validatedComboConfig = comboResult.comboConfig;
      }

      const offer = new Offer({
        name: String(body.name).trim(),
        internalDescription: typeof body.internalDescription === 'string' ? body.internalDescription.trim() : '',
        customerDescription: typeof body.customerDescription === 'string' ? body.customerDescription.trim() : '',
        imageUrl: typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '',
        isFeatured: Boolean(body.isFeatured),
        offerType,
        applicationMode,
        promoCode: normalizedCode,
        discountValueType: String(
          body.discountValueType || (offerType === 'FLAT' ? 'FLAT' : 'PERCENTAGE')
        ).toUpperCase(),
        discountValue: offerType === 'BOGO' || offerType === 'COMBO' ? 0 : Math.max(0, Number(body.discountValue) || 0),
        minimumOrderAmount: Math.max(0, Number(body.minimumOrderAmount) || 0),
        maximumDiscount:
          body.maximumDiscount !== undefined && body.maximumDiscount !== null && body.maximumDiscount !== ''
            ? Math.max(0, Number(body.maximumDiscount))
            : null,
        maxApplicationsPerOrder: Math.max(1, parseInt(body.maxApplicationsPerOrder, 10) || 1),
        bogoConfig: {
          buyQuantity: Math.max(1, parseInt(body.bogoConfig?.buyQuantity, 10) || 1),
          getQuantity: Math.max(1, parseInt(body.bogoConfig?.getQuantity, 10) || 1),
          sameProduct: body.bogoConfig?.sameProduct !== false,
          rewardProducts: sanitizeObjectIds(body.bogoConfig?.rewardProducts),
          allowMultipleRewards: body.bogoConfig?.allowMultipleRewards !== false,
          maxRewardsPerOrder: Math.max(1, parseInt(body.bogoConfig?.maxRewardsPerOrder, 10) || 5),
        },
        comboConfig: validatedComboConfig,
        applicableProducts,
        applicableCategories,
        isFirstOrderOnly: Boolean(body.isFirstOrderOnly || offerType === 'FIRST_ORDER'),
        startDate,
        expiryDate,
        usageLimit:
          body.usageLimit !== undefined && body.usageLimit !== null && body.usageLimit !== ''
            ? Math.max(1, parseInt(body.usageLimit, 10))
            : null,
        usageLimitPerUser:
          body.usageLimitPerUser !== undefined && body.usageLimitPerUser !== null && body.usageLimitPerUser !== ''
            ? Math.max(1, parseInt(body.usageLimitPerUser, 10))
            : 1,
        priority: Number.isFinite(Number(body.priority)) ? Number(body.priority) : 10,
        isStackable: Boolean(body.isStackable),
        canCombineWithCoupon: Boolean(body.canCombineWithCoupon),
        canCombineWithAutomatic: Boolean(body.canCombineWithAutomatic),
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
        isVisibleToCustomers: body.isVisibleToCustomers !== undefined ? Boolean(body.isVisibleToCustomers) : true,
      });

      await offer.save();
      await redisDelPattern('cache:offers:*');

      return res.status(201).json({
        success: true,
        message: 'Offer created successfully',
        data: offer,
      });
    } catch (error) {
      if (error.name === 'ValidationError') {
        return res.status(400).json({
          success: false,
          message: Object.values(error.errors).map((e) => e.message).join(', '),
        });
      }
      if (error.code === 11000) {
        return res.status(409).json({ success: false, message: 'Promo code already exists' });
      }
      next(error);
    }
  }

  /**
   * ADMIN: Update an offer
   * PATCH /api/v1/offers/admin/:id
   */
  static async updateOffer(req, res, next) {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Invalid offer ID' });
      }
      const offer = await Offer.findOne({ _id: req.params.id, isDeleted: false });
      if (!offer) {
        return res.status(404).json({ success: false, message: 'Offer not found' });
      }

      const body = req.body || {};
      if (body.name !== undefined) offer.name = String(body.name).trim();
      if (body.internalDescription !== undefined) offer.internalDescription = String(body.internalDescription).trim();
      if (body.customerDescription !== undefined) offer.customerDescription = String(body.customerDescription).trim();
      if (body.offerType !== undefined) offer.offerType = String(body.offerType).toUpperCase();
      if (body.applicationMode !== undefined) offer.applicationMode = String(body.applicationMode).toUpperCase();

      if (offer.applicationMode === 'AUTOMATIC') {
        offer.promoCode = null;
      } else if (body.promoCode !== undefined) {
        const normalizedCode =
          typeof body.promoCode === 'string' && body.promoCode.trim()
            ? body.promoCode.trim().toUpperCase()
            : null;
        if (normalizedCode) {
          const dup = await Offer.findOne({
            promoCode: normalizedCode,
            _id: { $ne: offer._id },
            isDeleted: false,
          });
          if (dup) {
            return res.status(409).json({ success: false, message: `Promo code "${normalizedCode}" already exists` });
          }
        }
        offer.promoCode = normalizedCode;
      }

      if (offer.applicationMode === 'COUPON' && !offer.promoCode) {
        return res.status(400).json({ success: false, message: 'Promo code is required for coupon-based offers' });
      }
      if (offer.applicationMode === 'COUPON' && offer.promoCode) {
        const dup = await Offer.findOne({
          promoCode: offer.promoCode,
          _id: { $ne: offer._id },
          isDeleted: false,
        });
        if (dup) {
          return res.status(409).json({ success: false, message: `Promo code "${offer.promoCode}" already exists` });
        }
      }

      if (body.discountValueType !== undefined) offer.discountValueType = String(body.discountValueType).toUpperCase();
      if (body.discountValue !== undefined) offer.discountValue = Math.max(0, Number(body.discountValue) || 0);
      if (body.minimumOrderAmount !== undefined) offer.minimumOrderAmount = Math.max(0, Number(body.minimumOrderAmount) || 0);
      if (body.maximumDiscount !== undefined) {
        offer.maximumDiscount =
          body.maximumDiscount !== null && body.maximumDiscount !== '' ? Math.max(0, Number(body.maximumDiscount)) : null;
      }
      if (body.maxApplicationsPerOrder !== undefined) {
        offer.maxApplicationsPerOrder = Math.max(1, parseInt(body.maxApplicationsPerOrder, 10) || 1);
      }
      if (body.bogoConfig !== undefined && typeof body.bogoConfig === 'object') {
        offer.bogoConfig = {
          buyQuantity: Math.max(1, parseInt(body.bogoConfig.buyQuantity, 10) || 1),
          getQuantity: Math.max(1, parseInt(body.bogoConfig.getQuantity, 10) || 1),
          sameProduct: body.bogoConfig.sameProduct !== false,
          rewardProducts: sanitizeObjectIds(body.bogoConfig.rewardProducts),
          allowMultipleRewards: body.bogoConfig.allowMultipleRewards !== false,
          maxRewardsPerOrder: Math.max(1, parseInt(body.bogoConfig.maxRewardsPerOrder, 10) || 5),
        };
      }
      if (body.applicableProducts !== undefined || body.applicableCategories !== undefined) {
        const existingProductSet = new Set(
          (offer.applicableProducts || []).map((id) => id.toString())
        );
        const existingCategorySet = new Set(
          (offer.applicableCategories || []).map((id) => id.toString())
        );
        const nextProducts =
          body.applicableProducts !== undefined
            ? sanitizeObjectIds(body.applicableProducts)
            : undefined;
        const nextCategories =
          body.applicableCategories !== undefined
            ? sanitizeObjectIds(body.applicableCategories)
            : undefined;
        const addedProducts = nextProducts
          ? nextProducts.filter((id) => !existingProductSet.has(id))
          : [];
        const addedCategories = nextCategories
          ? nextCategories.filter((id) => !existingCategorySet.has(id))
          : [];

        const refError = await validateOfferReferences(addedProducts, addedCategories);
        if (refError) {
          return res.status(400).json({ success: false, message: refError });
        }
        if (nextProducts !== undefined) offer.applicableProducts = nextProducts;
        if (nextCategories !== undefined) offer.applicableCategories = nextCategories;
      }
      if (body.imageUrl !== undefined) {
        offer.imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
      }
      if (body.isFeatured !== undefined) {
        offer.isFeatured = Boolean(body.isFeatured);
      }

      if (offer.offerType === 'COMBO') {
        const comboSource = body.comboConfig !== undefined ? body.comboConfig : offer.comboConfig;
        const comboResult = await validateAndBuildComboConfig(comboSource);
        if (comboResult.error) {
          return res.status(400).json({ success: false, message: comboResult.error });
        }
        offer.comboConfig = comboResult.comboConfig;
        offer.discountValue = 0;
      } else {
        offer.comboConfig = { items: [], comboPrice: null };
      }

      if (offer.offerType === 'BOGO' && offer.bogoConfig && offer.bogoConfig.sameProduct === false) {
        const rewardIds = (offer.bogoConfig.rewardProducts || []).map((id) => id.toString());
        const prodIds = (offer.applicableProducts || []).map((id) => id.toString());
        if (rewardIds.length === 0) {
          return res.status(400).json({
            success: false,
            message: 'Reward products are required when BOGO is not on the same product',
          });
        }
        if (rewardIds.some((id) => prodIds.includes(id))) {
          return res.status(400).json({
            success: false,
            message: 'Qualifying products and reward products cannot overlap when sameProduct is false',
          });
        }
      }
      if (body.isFirstOrderOnly !== undefined) offer.isFirstOrderOnly = Boolean(body.isFirstOrderOnly);
      if (body.startDate !== undefined) offer.startDate = new Date(body.startDate);
      if (body.expiryDate !== undefined) offer.expiryDate = new Date(body.expiryDate);

      if (offer.expiryDate <= offer.startDate) {
        return res.status(400).json({ success: false, message: 'Expiration date must be after start date' });
      }

      if (body.usageLimit !== undefined) {
        offer.usageLimit = body.usageLimit !== null && body.usageLimit !== '' ? Math.max(1, parseInt(body.usageLimit, 10)) : null;
      }
      if (body.usageLimitPerUser !== undefined) {
        offer.usageLimitPerUser =
          body.usageLimitPerUser !== null && body.usageLimitPerUser !== ''
            ? Math.max(1, parseInt(body.usageLimitPerUser, 10))
            : 1;
      }
      if (body.priority !== undefined) offer.priority = Number(body.priority) || 0;
      if (body.isStackable !== undefined) offer.isStackable = Boolean(body.isStackable);
      if (body.canCombineWithCoupon !== undefined) offer.canCombineWithCoupon = Boolean(body.canCombineWithCoupon);
      if (body.canCombineWithAutomatic !== undefined) offer.canCombineWithAutomatic = Boolean(body.canCombineWithAutomatic);
      if (body.isActive !== undefined) offer.isActive = Boolean(body.isActive);
      if (body.isVisibleToCustomers !== undefined) offer.isVisibleToCustomers = Boolean(body.isVisibleToCustomers);

      await offer.save();
      await redisDelPattern('cache:offers:*');

      return res.status(200).json({
        success: true,
        message: 'Offer updated successfully',
        data: offer,
      });
    } catch (error) {
      if (error.name === 'ValidationError') {
        return res.status(400).json({
          success: false,
          message: Object.values(error.errors).map((e) => e.message).join(', '),
        });
      }
      next(error);
    }
  }

  /**
   * ADMIN: Toggle offer active status
   * PATCH /api/v1/offers/admin/:id/status
   */
  static async updateOfferStatus(req, res, next) {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Invalid offer ID' });
      }
      const offer = await Offer.findOne({ _id: req.params.id, isDeleted: false });
      if (!offer) {
        return res.status(404).json({ success: false, message: 'Offer not found' });
      }

      offer.isActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : !offer.isActive;
      await offer.save();
      await redisDelPattern('cache:offers:*');

      return res.status(200).json({
        success: true,
        message: `Offer ${offer.isActive ? 'activated' : 'deactivated'}`,
        data: offer,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * ADMIN: Duplicate an existing offer
   * POST /api/v1/offers/admin/:id/duplicate
   */
  static async duplicateOffer(req, res, next) {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Invalid offer ID' });
      }
      const source = await Offer.findOne({ _id: req.params.id, isDeleted: false }).lean();
      if (!source) {
        return res.status(404).json({ success: false, message: 'Offer not found' });
      }

      const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
      const duplicate = new Offer({
        ...source,
        _id: undefined,
        name: `${source.name} (Copy)`,
        promoCode: source.promoCode ? `${source.promoCode}_${suffix}` : null,
        usedCount: 0,
        totalDiscountGiven: 0,
        isActive: false,
        isDeleted: false,
        deletedAt: null,
        createdAt: undefined,
        updatedAt: undefined,
      });

      await duplicate.save();
      await redisDelPattern('cache:offers:*');

      return res.status(201).json({
        success: true,
        message: 'Offer duplicated successfully (saved as inactive draft)',
        data: duplicate,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * ADMIN: Soft delete an offer (preserves historical order snapshots)
   * DELETE /api/v1/offers/admin/:id
   */
  static async deleteOffer(req, res, next) {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Invalid offer ID' });
      }
      const offer = await Offer.findOne({ _id: req.params.id, isDeleted: false });
      if (!offer) {
        return res.status(404).json({ success: false, message: 'Offer not found' });
      }

      offer.isDeleted = true;
      offer.isActive = false;
      offer.deletedAt = new Date();
      await offer.save();
      await redisDelPattern('cache:offers:*');

      return res.status(200).json({
        success: true,
        message:
          offer.usedCount > 0
            ? 'Offer archived (historical order snapshots preserved)'
            : 'Offer deleted successfully',
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = OfferController;
