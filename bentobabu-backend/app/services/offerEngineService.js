const mongoose = require('mongoose');
const { Offer, OfferUsage, OfferUserCounter, Order, Product } = require('../models');

/**
 * Centralized Offer Engine Service
 * Single source of truth for offer eligibility, validation, BOGO, stacking,
 * deterministic best-offer selection, paise-accurate discount math, and atomic redemption.
 */

function toIdStr(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val._id) return val._id.toString();
  if (val.id) return String(val.id);
  return val.toString();
}

function getItemCategoryIds(item) {
  const ids = new Set();
  if (Array.isArray(item.categoryIds)) {
    item.categoryIds.forEach((c) => {
      const s = toIdStr(c);
      if (s) ids.add(s);
    });
  }
  if (Array.isArray(item.categories)) {
    item.categories.forEach((c) => {
      const s = toIdStr(c);
      if (s) ids.add(s);
    });
  }
  if (item.category) {
    const s = toIdStr(item.category);
    if (s) ids.add(s);
  }
  return ids;
}

function isItemEligibleForOffer(item, offer) {
  const prodIds = Array.isArray(offer.applicableProducts)
    ? offer.applicableProducts.map(toIdStr).filter(Boolean)
    : [];
  const catIds = Array.isArray(offer.applicableCategories)
    ? offer.applicableCategories.map(toIdStr).filter(Boolean)
    : [];

  // No product/category restriction => entire cart is eligible
  if (prodIds.length === 0 && catIds.length === 0) {
    return true;
  }

  const itemProductId = toIdStr(item.productId || item.product || item._id || item.id);
  if (prodIds.length > 0 && prodIds.includes(itemProductId)) {
    return true;
  }

  if (catIds.length > 0) {
    const itemCats = getItemCategoryIds(item);
    for (const c of catIds) {
      if (itemCats.has(c)) return true;
    }
  }

  return false;
}

function buildConditionsSummary(offer) {
  const parts = [];
  if (offer.offerType === 'BOGO') {
    const buyQty = offer.bogoConfig?.buyQuantity || 1;
    const getQty = offer.bogoConfig?.getQuantity || 1;
    parts.push(`Buy ${buyQty} Get ${getQty} Free`);
  } else if (offer.offerType === 'COMBO') {
    parts.push(`Combo at ₹${offer.comboConfig?.comboPrice ?? 0}`);
  } else if (offer.discountValueType === 'FLAT') {
    parts.push(`Flat ₹${offer.discountValue} OFF`);
  } else {
    parts.push(`${offer.discountValue}% OFF`);
  }
  if (offer.minimumOrderAmount > 0) {
    parts.push(`Min. order ₹${offer.minimumOrderAmount}`);
  }
  if (offer.maximumDiscount !== null && offer.maximumDiscount !== undefined && offer.offerType !== 'BOGO') {
    parts.push(`Up to ₹${offer.maximumDiscount}`);
  }
  if (offer.isFirstOrderOnly || offer.offerType === 'FIRST_ORDER') {
    parts.push('First order only');
  }
  return parts.join(' • ');
}

function evaluateBogoDiscount(offer, items) {
  const cfg = offer.bogoConfig || {};
  const buyQty = Math.max(1, Number(cfg.buyQuantity) || 1);
  const getQty = Math.max(1, Number(cfg.getQuantity) || 1);
  const sameProduct = cfg.sameProduct !== false;
  const allowMultiple = cfg.allowMultipleRewards !== false;
  const maxRewards = Math.max(1, Number(cfg.maxRewardsPerOrder) || 5);
  const rewardProductIds = Array.isArray(cfg.rewardProducts)
    ? cfg.rewardProducts.map(toIdStr).filter(Boolean)
    : [];

  const eligibleItems = items.filter((it) => isItemEligibleForOffer(it, offer));
  if (eligibleItems.length === 0) {
    return { eligible: false, discountPaise: 0, freeItems: [], reason: 'Offer is not applicable to these products' };
  }

  let discountPaise = 0;
  const freeItems = [];
  const eligibleProductIds = eligibleItems.map((it) => toIdStr(it.productId || it.product)).filter(Boolean);

  if (sameProduct) {
    // Expand eligible units, sort ascending by unitPricePaise so lowest-priced qualifying unit is free
    const unitPool = [];
    for (const item of eligibleItems) {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const unitPaise = Math.max(0, Math.round((Number(item.unitPrice ?? item.price) || 0) * 100));
      const pid = toIdStr(item.productId || item.product);
      for (let i = 0; i < qty; i++) {
        unitPool.push({ productId: pid, name: item.name || '', unitPaise });
      }
    }

    const bundleSize = buyQty + getQty;
    const possibleSets = Math.floor(unitPool.length / bundleSize);
    if (possibleSets <= 0) {
      const needed = bundleSize - unitPool.length;
      return {
        eligible: false,
        discountPaise: 0,
        freeItems: [],
        reason: `Add ${needed} more qualifying item${needed > 1 ? 's' : ''} to unlock Buy ${buyQty} Get ${getQty} Free`,
      };
    }

    const setsApplied = allowMultiple ? Math.min(possibleSets, maxRewards) : 1;
    const freeUnitsCount = setsApplied * getQty;
    unitPool.sort((a, b) => a.unitPaise - b.unitPaise);

    const freeMap = new Map();
    for (let i = 0; i < freeUnitsCount && i < unitPool.length; i++) {
      const u = unitPool[i];
      discountPaise += u.unitPaise;
      const existing = freeMap.get(u.productId) || {
        productId: u.productId,
        name: u.name,
        quantity: 0,
        unitPrice: u.unitPaise / 100,
        freeValue: 0,
      };
      existing.quantity += 1;
      existing.freeValue = Number(((existing.freeValue * 100 + u.unitPaise) / 100).toFixed(2));
      freeMap.set(u.productId, existing);
    }
    freeItems.push(...freeMap.values());
  } else {
    // Buy X from eligible products -> Get Y free from rewardProducts in cart
    // Separate pure qualifying units from units that are also in rewardProducts so the same unit cannot both qualify and be free.
    const rewardSet = new Set(rewardProductIds);
    const eligibleIdSet = new Set(eligibleProductIds);

    let pureQualifyingQty = 0;
    const pureRewardPool = [];
    const overlapPool = [];

    for (const item of items) {
      const pid = toIdStr(item.productId || item.product);
      const qty = Math.max(0, Number(item.quantity) || 0);
      if (qty <= 0) continue;
      const unitPaise = Math.max(0, Math.round((Number(item.unitPrice ?? item.price) || 0) * 100));
      const isQual = eligibleIdSet.has(pid);
      const isReward = rewardSet.size === 0 || rewardSet.has(pid);

      if (isQual && !isReward) {
        pureQualifyingQty += qty;
      } else if (!isQual && isReward) {
        for (let i = 0; i < qty; i++) {
          pureRewardPool.push({ productId: pid, name: item.name || '', unitPaise });
        }
      } else if (isQual && isReward) {
        for (let i = 0; i < qty; i++) {
          overlapPool.push({ productId: pid, name: item.name || '', unitPaise });
        }
      }
    }

    pureRewardPool.sort((a, b) => a.unitPaise - b.unitPaise);
    overlapPool.sort((a, b) => a.unitPaise - b.unitPaise);

    const freeUnitsSelected = [];
    const maxTotalSets = allowMultiple ? maxRewards : 1;
    let setsRemaining = maxTotalSets;

    // 1. Pair pure qualifying units with pure reward units first, then with overlap units
    const pureSets = Math.min(Math.floor(pureQualifyingQty / buyQty), setsRemaining);
    let pureFreeNeeded = pureSets * getQty;
    let pureRewardIdx = 0;
    let overlapLowIdx = 0;
    let overlapHighIdx = overlapPool.length; // exclusive

    while (pureFreeNeeded > 0 && pureRewardIdx < pureRewardPool.length) {
      freeUnitsSelected.push(pureRewardPool[pureRewardIdx++]);
      pureFreeNeeded -= 1;
    }
    while (pureFreeNeeded > 0 && overlapLowIdx < overlapHighIdx) {
      freeUnitsSelected.push(overlapPool[overlapLowIdx++]);
      pureFreeNeeded -= 1;
    }

    const actualPureSets = Math.floor((pureSets * getQty - pureFreeNeeded) / getQty);
    setsRemaining -= actualPureSets;

    // 2. Any remaining overlap units must satisfy (buyQty + getQty) per set so 1 unit cannot self-qualify
    const remainingOverlapCount = overlapHighIdx - overlapLowIdx;
    const bundleSize = buyQty + getQty;
    const overlapSets = Math.min(Math.floor(remainingOverlapCount / bundleSize), setsRemaining);
    for (let s = 0; s < overlapSets; s++) {
      for (let g = 0; g < getQty && overlapLowIdx < overlapHighIdx; g++) {
        freeUnitsSelected.push(overlapPool[overlapLowIdx++]);
      }
      overlapHighIdx -= buyQty;
    }

    if (freeUnitsSelected.length === 0) {
      if (pureRewardPool.length === 0 && overlapPool.length === 0) {
        return {
          eligible: false,
          discountPaise: 0,
          freeItems: [],
          reason: 'Add an eligible reward item to your cart to claim this free-item offer',
        };
      }
      const needed = Math.max(1, buyQty - pureQualifyingQty);
      return {
        eligible: false,
        discountPaise: 0,
        freeItems: [],
        reason: `Add ${needed} more qualifying item${needed > 1 ? 's' : ''} to unlock this reward`,
      };
    }

    const freeMap = new Map();
    for (const u of freeUnitsSelected) {
      discountPaise += u.unitPaise;
      const existing = freeMap.get(u.productId) || {
        productId: u.productId,
        name: u.name,
        quantity: 0,
        unitPrice: u.unitPaise / 100,
        freeValue: 0,
      };
      existing.quantity += 1;
      existing.freeValue = Number(((existing.freeValue * 100 + u.unitPaise) / 100).toFixed(2));
      freeMap.set(u.productId, existing);
    }
    freeItems.push(...freeMap.values());
  }

  return {
    eligible: discountPaise > 0,
    discountPaise,
    freeItems,
    eligibleProductIds,
  };
}

function buildCartQtyMap(items) {
  const qtyMap = new Map();
  for (const item of items) {
    if (item.variantId) continue;
    const pid = toIdStr(item.productId || item.product || item._id || item.id);
    if (!pid) continue;
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    if (qty > 0) {
      qtyMap.set(pid, (qtyMap.get(pid) || 0) + qty);
    }
  }
  return qtyMap;
}

function evaluateComboDiscount({ offer, items, itemTotalPaise, comboProductMap, remainingQtyMap = null }) {
  const cfg = offer.comboConfig;
  if (!cfg || !Array.isArray(cfg.items) || cfg.items.length < 2) {
    return { eligible: false, discountPaise: 0, freeItems: [], reason: 'Invalid combo configuration' };
  }
  if (typeof cfg.comboPrice !== 'number' || !Number.isFinite(cfg.comboPrice) || cfg.comboPrice < 0) {
    return { eligible: false, discountPaise: 0, freeItems: [], reason: 'Invalid combo price' };
  }

  const seenProducts = new Set();
  const requiredItems = [];
  let originalBundlePaise = 0;

  for (const entry of cfg.items) {
    const pid = toIdStr(entry?.product);
    const reqQty = Number(entry?.quantity);
    if (!pid || seenProducts.has(pid) || !Number.isInteger(reqQty) || reqQty < 1) {
      return { eligible: false, discountPaise: 0, freeItems: [], reason: 'Invalid combo item configuration' };
    }
    seenProducts.add(pid);

    const dbProduct = comboProductMap ? comboProductMap.get(pid) : null;
    if (!dbProduct || dbProduct.isActive === false || dbProduct.isAvailable === false || dbProduct.hasVariants) {
      return { eligible: false, discountPaise: 0, freeItems: [], reason: 'Combo product is unavailable or unsupported' };
    }

    const unitPaise = Math.round(Number(dbProduct.price) * 100);
    if (!Number.isFinite(unitPaise) || unitPaise < 0) {
      return { eligible: false, discountPaise: 0, freeItems: [], reason: 'Invalid combo product price' };
    }

    originalBundlePaise += unitPaise * reqQty;
    requiredItems.push({ pid, reqQty });
  }

  const comboPricePaise = Math.round(cfg.comboPrice * 100);
  if (comboPricePaise >= originalBundlePaise) {
    return { eligible: false, discountPaise: 0, freeItems: [], reason: 'Combo price must be less than combined price' };
  }

  const qtyMap = remainingQtyMap || buildCartQtyMap(items);
  let possibleBundles = Infinity;
  for (const req of requiredItems) {
    const available = qtyMap.get(req.pid) || 0;
    const count = Math.floor(available / req.reqQty);
    if (count < possibleBundles) possibleBundles = count;
  }

  const maxApps = Math.max(1, parseInt(offer.maxApplicationsPerOrder, 10) || 1);
  const appliedBundles = Number.isFinite(possibleBundles) ? Math.min(possibleBundles, maxApps) : 0;

  if (appliedBundles <= 0) {
    return { eligible: false, discountPaise: 0, freeItems: [], reason: 'Required combo items are not in cart' };
  }

  const discountPerBundlePaise = originalBundlePaise - comboPricePaise;
  const discountPaise = Math.max(0, Math.min(appliedBundles * discountPerBundlePaise, itemTotalPaise));

  return {
    eligible: discountPaise > 0,
    discountPaise,
    freeItems: [],
    eligibleProductIds: requiredItems.map((r) => r.pid),
    consumedQuantities: requiredItems.map((r) => ({ pid: r.pid, qty: r.reqQty * appliedBundles })),
  };
}

function calculateSingleOfferDiscount({ offer, items, itemTotalPaise, hasPriorOrders, userUsageCount, now, comboProductMap = null }) {
  if (!offer || offer.isDeleted || !offer.isActive) {
    return { eligible: false, discountPaise: 0, reason: 'Offer is invalid or inactive' };
  }
  if (offer.startDate && now < new Date(offer.startDate)) {
    return { eligible: false, discountPaise: 0, reason: 'Offer is not yet active' };
  }
  if (offer.expiryDate && now > new Date(offer.expiryDate)) {
    return { eligible: false, discountPaise: 0, reason: 'Coupon or offer has expired' };
  }
  if (offer.usageLimit !== null && offer.usageLimit !== undefined && offer.usedCount >= offer.usageLimit) {
    return { eligible: false, discountPaise: 0, reason: 'Offer total usage limit reached' };
  }
  if (offer.usageLimitPerUser !== null && offer.usageLimitPerUser !== undefined && userUsageCount >= offer.usageLimitPerUser) {
    return { eligible: false, discountPaise: 0, reason: 'You have already used this offer' };
  }
  if ((offer.isFirstOrderOnly || offer.offerType === 'FIRST_ORDER') && hasPriorOrders) {
    return { eligible: false, discountPaise: 0, reason: 'This offer is only valid for your first order' };
  }

  const minOrderPaise = Math.max(0, Math.round((Number(offer.minimumOrderAmount) || 0) * 100));
  if (itemTotalPaise < minOrderPaise) {
    return {
      eligible: false,
      discountPaise: 0,
      reason: `Minimum order value of ₹${offer.minimumOrderAmount} not reached`,
    };
  }

  if (offer.offerType === 'COMBO') {
    return evaluateComboDiscount({ offer, items, itemTotalPaise, comboProductMap });
  }

  const eligibleItems = items.filter((it) => isItemEligibleForOffer(it, offer));
  if (eligibleItems.length === 0) {
    return {
      eligible: false,
      discountPaise: 0,
      reason: 'Offer is not applicable to these products',
    };
  }

  const eligibleSubtotalPaise = eligibleItems.reduce(
    (sum, it) => sum + Math.max(0, Math.round((Number(it.unitPrice ?? it.price) || 0) * 100)) * Math.max(0, Number(it.quantity) || 0),
    0
  );
  const eligibleProductIds = [...new Set(eligibleItems.map((it) => toIdStr(it.productId || it.product)).filter(Boolean))];

  if (offer.offerType === 'BOGO') {
    const bogo = evaluateBogoDiscount(offer, items);
    if (!bogo.eligible) return bogo;
    const capped = Math.min(bogo.discountPaise, itemTotalPaise);
    return {
      eligible: capped > 0,
      discountPaise: capped,
      freeItems: bogo.freeItems,
      eligibleProductIds: bogo.eligibleProductIds,
    };
  }

  let discountPaise = 0;
  const val = Math.max(0, Number(offer.discountValue) || 0);
  if (offer.discountValueType === 'FLAT' || offer.offerType === 'FLAT') {
    discountPaise = Math.min(Math.round(val * 100), eligibleSubtotalPaise);
  } else {
    discountPaise = Math.round((eligibleSubtotalPaise * val) / 100);
    if (offer.maximumDiscount !== null && offer.maximumDiscount !== undefined) {
      const capPaise = Math.max(0, Math.round(Number(offer.maximumDiscount) * 100));
      discountPaise = Math.min(discountPaise, capPaise);
    }
  }

  discountPaise = Math.max(0, Math.min(discountPaise, eligibleSubtotalPaise, itemTotalPaise));

  return {
    eligible: discountPaise > 0,
    discountPaise,
    freeItems: [],
    eligibleProductIds,
  };
}

function canOffersStack(selectedList, candidate) {
  if (selectedList.length === 0) return true;
  if (!candidate.isStackable) return false;

  for (const existing of selectedList) {
    if (!existing.isStackable) return false;
    if (existing.applicationMode === 'COUPON' && candidate.applicationMode === 'AUTOMATIC') {
      if (!existing.canCombineWithAutomatic || !candidate.canCombineWithCoupon) return false;
    } else if (existing.applicationMode === 'AUTOMATIC' && candidate.applicationMode === 'COUPON') {
      if (!existing.canCombineWithCoupon || !candidate.canCombineWithAutomatic) return false;
    } else if (existing.applicationMode === 'AUTOMATIC' && candidate.applicationMode === 'AUTOMATIC') {
      if (!existing.canCombineWithAutomatic || !candidate.canCombineWithAutomatic) return false;
    } else {
      // Two coupon offers cannot stack unless explicitly stackable with coupons
      if (!existing.canCombineWithCoupon || !candidate.canCombineWithCoupon) return false;
    }
  }
  return true;
}

function isOfferUserCounterDuplicateKey(err) {
  if (!err || err.code !== 11000) return false;
  if (err.keyPattern && typeof err.keyPattern === 'object') {
    return Boolean(err.keyPattern.offer && err.keyPattern.user);
  }
  const msg = typeof err.message === 'string' ? err.message : '';
  return /offer_1_user_1/.test(msg);
}

async function ensureUserCounter({ offerId, userId, session = null }) {
  const findQuery = OfferUserCounter.findOne({ offer: offerId, user: userId });
  const existing = session ? await findQuery.session(session) : await findQuery;
  if (existing) return existing;

  const countQuery = OfferUsage.countDocuments({ offer: offerId, user: userId });
  const maxQuery = OfferUsage.findOne({ offer: offerId, user: userId })
    .sort({ usageIndex: -1 })
    .select('usageIndex')
    .lean();

  const [existingCount, maxUsageDoc] = await Promise.all([
    session ? countQuery.session(session) : countQuery,
    session ? maxQuery.session(session) : maxQuery,
  ]);

  const seedActive = Number(existingCount) || 0;
  const seedNextSeq = Math.max(seedActive, Number(maxUsageDoc?.usageIndex) || 0);

  try {
    await OfferUserCounter.updateOne(
      { offer: offerId, user: userId },
      { $setOnInsert: { nextSeq: seedNextSeq, activeCount: seedActive } },
      { upsert: true, ...(session ? { session } : {}) }
    );
  } catch (err) {
    // Inside an active transaction, let transaction abort/retry handle E11000;
    // outside a transaction, only recover from the expected (offer, user) duplicate-key race.
    if (session || !isOfferUserCounterDuplicateKey(err)) {
      throw err;
    }
  }

  const afterQuery = OfferUserCounter.findOne({ offer: offerId, user: userId });
  const counter = session ? await afterQuery.session(session) : await afterQuery;
  if (!counter) {
    throw new Error('Concurrent offer counter initialization failed; please retry');
  }
  return counter;
}

class OfferEngineService {
  /**
   * Authoritatively evaluates automatic offers + optional coupon offer for a cart/order.
   * Always queries MongoDB directly for checkout/order safety.
   */
  static async evaluateCartOffers({
    items = [],
    itemTotalPaise = 0,
    userId = null,
    promoCode = null,
    now = new Date(),
    session = null,
  }) {
    const normalizedCode = typeof promoCode === 'string' && promoCode.trim()
      ? promoCode.trim().toUpperCase()
      : null;

    // Fetch active, non-deleted offers in date window (plus exact promoCode match if provided for clear error messages)
    const autoQuery = Offer.find({
      isDeleted: false,
      isActive: true,
      applicationMode: 'AUTOMATIC',
      startDate: { $lte: now },
      expiryDate: { $gt: now },
    }).sort({ priority: -1, createdAt: 1 });
    const automaticOffers = session ? await autoQuery.session(session) : await autoQuery;

    let couponOffer = null;
    let couponError = null;

    if (normalizedCode) {
      const cQuery = Offer.findOne({
        promoCode: normalizedCode,
        isDeleted: false,
      });
      couponOffer = session ? await cQuery.session(session) : await cQuery;
    }

    // Load user order history & per-offer usage counts once per request (avoids repeated queries)
    let hasPriorOrders = false;
    const usageCountMap = new Map();

    if (userId && mongoose.Types.ObjectId.isValid(userId)) {
      const candidateIds = [
        ...automaticOffers.map((o) => o._id),
        ...(couponOffer ? [couponOffer._id] : []),
      ];

      const priorOrderQuery = Order.countDocuments({
        user: userId,
        orderStatus: { $ne: 'CANCELLED' },
      });
      let usagesPromise;
      if (candidateIds.length > 0) {
        const usagesAggregate = OfferUsage.aggregate([
          { $match: { user: new mongoose.Types.ObjectId(userId), offer: { $in: candidateIds } } },
          { $group: { _id: '$offer', count: { $sum: 1 } } },
        ]);
        usagesPromise = session ? usagesAggregate.session(session) : usagesAggregate;
      } else {
        usagesPromise = Promise.resolve([]);
      }

      const [priorCount, usageRows] = await Promise.all([
        session ? priorOrderQuery.session(session) : priorOrderQuery,
        usagesPromise,
      ]);

      hasPriorOrders = priorCount > 0;
      for (const row of usageRows) {
        usageCountMap.set(row._id.toString(), row.count);
      }
    }

    const allCandidates = [
      ...automaticOffers,
      ...(couponOffer ? [couponOffer] : []),
    ];
    const comboProductIds = [
      ...new Set(
        allCandidates
          .filter((o) => o.offerType === 'COMBO' && Array.isArray(o.comboConfig?.items))
          .flatMap((o) => o.comboConfig.items.map((it) => toIdStr(it?.product)).filter((pid) => mongoose.Types.ObjectId.isValid(pid)))
      ),
    ];

    let comboProductMap = null;
    if (comboProductIds.length > 0) {
      const prodQuery = Product.find({ _id: { $in: comboProductIds } })
        .select('_id price isAvailable isActive hasVariants')
        .lean();
      const comboProducts = session ? await prodQuery.session(session) : await prodQuery;
      comboProductMap = new Map(comboProducts.map((p) => [p._id.toString(), p]));
    }

    const evaluatedAuto = [];
    for (const offer of automaticOffers) {
      const userCount = usageCountMap.get(offer._id.toString()) || 0;
      const res = calculateSingleOfferDiscount({
        offer,
        items,
        itemTotalPaise,
        hasPriorOrders,
        userUsageCount: userCount,
        now,
        comboProductMap,
      });
      if (res.eligible) {
        evaluatedAuto.push({ offer, ...res });
      }
    }

    // Deterministic ranking: priority desc -> discountPaise desc -> createdAt asc
    evaluatedAuto.sort((a, b) => {
      if ((b.offer.priority || 0) !== (a.offer.priority || 0)) {
        return (b.offer.priority || 0) - (a.offer.priority || 0);
      }
      if (b.discountPaise !== a.discountPaise) {
        return b.discountPaise - a.discountPaise;
      }
      return new Date(a.offer.createdAt).getTime() - new Date(b.offer.createdAt).getTime();
    });

    let evaluatedCoupon = null;
    if (normalizedCode && couponOffer) {
      const userCount = usageCountMap.get(couponOffer._id.toString()) || 0;
      const res = calculateSingleOfferDiscount({
        offer: couponOffer,
        items,
        itemTotalPaise,
        hasPriorOrders,
        userUsageCount: userCount,
        now,
        comboProductMap,
      });
      if (res.eligible) {
        evaluatedCoupon = { offer: couponOffer, ...res };
      } else {
        couponError = res.reason || 'Coupon is not valid for this order';
      }
    }

    const remainingQtyMap = buildCartQtyMap(items);
    const trySelectEntry = (entry) => {
      if (entry.offer.offerType !== 'COMBO') {
        selected.push(entry);
        return true;
      }
      const reEval = evaluateComboDiscount({
        offer: entry.offer,
        items,
        itemTotalPaise,
        comboProductMap,
        remainingQtyMap,
      });
      if (!reEval.eligible || reEval.discountPaise <= 0) return false;
      for (const consumed of reEval.consumedQuantities || []) {
        remainingQtyMap.set(consumed.pid, Math.max(0, (remainingQtyMap.get(consumed.pid) || 0) - consumed.qty));
      }
      selected.push({ offer: entry.offer, ...reEval });
      return true;
    };

    const selected = [];
    if (evaluatedCoupon) {
      trySelectEntry(evaluatedCoupon);
      for (const cand of evaluatedAuto) {
        if (canOffersStack(selected.map((s) => s.offer), cand.offer)) {
          trySelectEntry(cand);
        }
      }
    } else if (evaluatedAuto.length > 0) {
      trySelectEntry(evaluatedAuto[0]);
      for (let i = 1; i < evaluatedAuto.length; i++) {
        if (canOffersStack(selected.map((s) => s.offer), evaluatedAuto[i].offer)) {
          trySelectEntry(evaluatedAuto[i]);
        }
      }
    }

    // Allocate discounts without ever exceeding itemTotalPaise
    let remainingPaise = itemTotalPaise;
    let totalOfferDiscountPaise = 0;
    const appliedOffers = [];

    for (const entry of selected) {
      if (remainingPaise <= 0) break;
      const grantedPaise = Math.min(entry.discountPaise, remainingPaise);
      if (grantedPaise <= 0) continue;

      remainingPaise -= grantedPaise;
      totalOfferDiscountPaise += grantedPaise;

      appliedOffers.push({
        offerId: entry.offer._id,
        name: entry.offer.name,
        offerType: entry.offer.offerType,
        applicationMode: entry.offer.applicationMode,
        promoCode: entry.offer.promoCode || null,
        discountValueType: entry.offer.discountValueType,
        discountValue: entry.offer.discountValue,
        discountAmount: grantedPaise / 100,
        discountPaise: grantedPaise,
        eligibleProductIds: entry.eligibleProductIds || [],
        freeItems: entry.freeItems || [],
        conditionsSummary: entry.offer.customerDescription || buildConditionsSummary(entry.offer),
      });
    }

    return {
      matchedOfferCoupon: Boolean(couponOffer),
      couponError,
      appliedOffers,
      totalOfferDiscountPaise,
      totalOfferDiscount: totalOfferDiscountPaise / 100,
    };
  }

  /**
   * Atomically reserves offer usage & per-customer OfferUsage records during order creation.
   * Uses OfferUserCounter for concurrency-safe per-customer limits and monotonic usageIndex allocation.
   */
  static async reserveOffersForOrder({ appliedOffers = [], userId, orderId, session = null }) {
    const reserved = [];
    try {
      for (const snap of appliedOffers) {
        if (!snap.offerId) continue;
        const now = new Date();

        const offerFilter = {
          _id: snap.offerId,
          isDeleted: false,
          isActive: true,
          startDate: { $lte: now },
          expiryDate: { $gt: now },
          $or: [
            { usageLimit: null },
            { $expr: { $lt: ['$usedCount', '$usageLimit'] } },
          ],
        };

        const offerUpdateOpts = session ? { returnDocument: 'after', session } : { returnDocument: 'after' };
        const offerDoc = await Offer.findOneAndUpdate(
          offerFilter,
          {
            $inc: {
              usedCount: 1,
              totalDiscountGiven: Number(snap.discountAmount) || 0,
            },
          },
          offerUpdateOpts
        );

        if (!offerDoc) {
          throw new Error(`Offer "${snap.name}" is no longer available or usage limit reached`);
        }

        const limitPerUser =
          offerDoc.usageLimitPerUser !== null && offerDoc.usageLimitPerUser !== undefined
            ? Number(offerDoc.usageLimitPerUser)
            : null;

        await ensureUserCounter({ offerId: offerDoc._id, userId, session });

        const counterFilter = {
          offer: offerDoc._id,
          user: userId,
          ...(limitPerUser !== null ? { activeCount: { $lt: limitPerUser } } : {}),
        };
        const counterDoc = await OfferUserCounter.findOneAndUpdate(
          counterFilter,
          { $inc: { nextSeq: 1, activeCount: 1 } },
          { returnDocument: 'after', ...(session ? { session } : {}) }
        );

        if (!counterDoc) {
          if (!session) {
            await Offer.updateOne(
              { _id: offerDoc._id, usedCount: { $gt: 0 } },
              { $inc: { usedCount: -1, totalDiscountGiven: -(Number(snap.discountAmount) || 0) } }
            );
          }
          throw new Error(`You have reached the usage limit for "${offerDoc.name}"`);
        }

        const usageDoc = new OfferUsage({
          offer: offerDoc._id,
          user: userId,
          usageIndex: counterDoc.nextSeq,
          order: orderId,
          discountAmount: Number(snap.discountAmount) || 0,
          promoCode: snap.promoCode || null,
        });

        try {
          if (session) {
            await usageDoc.save({ session });
          } else {
            await usageDoc.save();
          }
        } catch (saveErr) {
          if (!session) {
            await OfferUserCounter.updateOne(
              { offer: offerDoc._id, user: userId, activeCount: { $gt: 0 } },
              { $inc: { activeCount: -1 } }
            );
            await Offer.updateOne(
              { _id: offerDoc._id, usedCount: { $gt: 0 } },
              { $inc: { usedCount: -1, totalDiscountGiven: -(Number(snap.discountAmount) || 0) } }
            );
          }
          throw saveErr;
        }

        reserved.push({
          offerId: offerDoc._id,
          userId,
          orderId,
          usageId: usageDoc._id,
          discountAmount: Number(snap.discountAmount) || 0,
        });
      }
      return reserved;
    } catch (err) {
      if (!session && reserved.length > 0) {
        await OfferEngineService.rollbackReservedOffers(reserved);
      }
      throw err;
    }
  }

  /**
   * Releases only the specific reservations created by a failed standalone checkout attempt.
   */
  static async rollbackReservedOffers(reservedList = []) {
    if (!Array.isArray(reservedList) || reservedList.length === 0) return;
    for (const entry of reservedList) {
      if (!entry || !entry.offerId) continue;
      if (entry.rolledBack) continue;
      entry.rolledBack = true;
      try {
        let deletedCount = 0;
        if (entry.usageId) {
          const delRes = await OfferUsage.deleteOne({ _id: entry.usageId });
          deletedCount = Number(delRes?.deletedCount) || 0;
        } else if (entry.orderId) {
          const delRes = await OfferUsage.deleteMany({ order: entry.orderId, offer: entry.offerId });
          deletedCount = Number(delRes?.deletedCount) || 0;
        }
        if (entry.userId && deletedCount > 0) {
          await OfferUserCounter.updateOne(
            { offer: entry.offerId, user: entry.userId, activeCount: { $gt: 0 } },
            { $inc: { activeCount: -deletedCount } }
          );
        }
        await Offer.updateOne(
          { _id: entry.offerId, usedCount: { $gt: 0 } },
          { $inc: { usedCount: -1, totalDiscountGiven: -(Number(entry.discountAmount) || 0) } }
        );
      } catch (_) {}
    }
  }

  /**
   * Idempotently releases offer usage when payment fails, expires, or an order is cancelled.
   */
  static async releaseOffersForOrder({ order, session = null }) {
    if (!order || !Array.isArray(order.appliedOffers) || order.appliedOffers.length === 0) {
      return false;
    }
    if (order.cancellationRecovery?.offerRestored) {
      return false;
    }

    const lockFilter = {
      _id: order._id,
      'cancellationRecovery.offerRestored': { $ne: true },
    };
    const lockOpts = session ? { returnDocument: 'after', session } : { returnDocument: 'after' };
    const locked = await Order.findOneAndUpdate(
      lockFilter,
      { $set: { 'cancellationRecovery.offerRestored': true } },
      lockOpts
    );

    if (!locked) {
      return false;
    }

    for (const snap of order.appliedOffers) {
      if (!snap.offerId) continue;
      const updateOpts = session ? { session } : {};
      await Offer.updateOne(
        { _id: snap.offerId, usedCount: { $gt: 0 } },
        {
          $inc: {
            usedCount: -1,
            totalDiscountGiven: -(Number(snap.discountAmount) || 0),
          },
        },
        updateOpts
      );
      const delRes = await OfferUsage.deleteMany({ order: order._id, offer: snap.offerId }, updateOpts);
      const deletedCount = Number(delRes?.deletedCount) || 0;
      if (order.user && deletedCount > 0) {
        await OfferUserCounter.updateOne(
          { offer: snap.offerId, user: order.user, activeCount: { $gt: 0 } },
          { $inc: { activeCount: -deletedCount } },
          updateOpts
        );
      }
    }

    return true;
  }
}

module.exports = {
  OfferEngineService,
  calculateSingleOfferDiscount,
  evaluateBogoDiscount,
  evaluateComboDiscount,
  buildConditionsSummary,
  canOffersStack,
  isOfferUserCounterDuplicateKey,
};
