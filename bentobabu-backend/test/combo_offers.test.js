const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { Offer, Product } = require('../app/models');
const {
  OfferEngineService,
  evaluateComboDiscount,
  calculateSingleOfferDiscount,
} = require('../app/services/offerEngineService');

test.after(() => {
  setImmediate(() => process.exit(0));
});

function makeComboOffer(overrides = {}) {
  const idA = overrides.prodA || new mongoose.Types.ObjectId();
  const idB = overrides.prodB || new mongoose.Types.ObjectId();
  return {
    _id: new mongoose.Types.ObjectId(),
    name: 'Breakfast Combo',
    offerType: 'COMBO',
    applicationMode: 'AUTOMATIC',
    promoCode: null,
    discountValueType: 'FLAT',
    discountValue: 0,
    minimumOrderAmount: 0,
    maxApplicationsPerOrder: 5,
    comboConfig: {
      items: [
        { product: idA, quantity: 1 },
        { product: idB, quantity: 1 },
      ],
      comboPrice: 60,
    },
    isActive: true,
    isDeleted: false,
    startDate: new Date(Date.now() - 60000),
    expiryDate: new Date(Date.now() + 86400000),
    priority: 10,
    isStackable: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

test('Offer schema validates COMBO offers (requires >=2 distinct products and non-negative comboPrice)', async () => {
  const prodA = new mongoose.Types.ObjectId();
  const prodB = new mongoose.Types.ObjectId();

  const validCombo = new Offer({
    name: 'Breakfast Combo',
    offerType: 'COMBO',
    comboConfig: {
      items: [
        { product: prodA, quantity: 1 },
        { product: prodB, quantity: 1 },
      ],
      comboPrice: 60,
    },
    expiryDate: new Date(Date.now() + 86400000),
  });
  await validCombo.validate();

  // Duplicate product references rejected
  const dupCombo = new Offer({
    name: 'Duplicate Product Combo',
    offerType: 'COMBO',
    comboConfig: {
      items: [
        { product: prodA, quantity: 1 },
        { product: prodA, quantity: 1 },
      ],
      comboPrice: 60,
    },
    expiryDate: new Date(Date.now() + 86400000),
  });
  await assert.rejects(() => dupCombo.validate(), /COMBO offers require at least 2 distinct products/);

  // Single product rejected
  const singleCombo = new Offer({
    name: 'Single Product Combo',
    offerType: 'COMBO',
    comboConfig: {
      items: [{ product: prodA, quantity: 2 }],
      comboPrice: 60,
    },
    expiryDate: new Date(Date.now() + 86400000),
  });
  await assert.rejects(() => singleCombo.validate(), /COMBO offers require at least 2 distinct products/);

  // Negative or missing comboPrice rejected
  const negPriceCombo = new Offer({
    name: 'Negative Price Combo',
    offerType: 'COMBO',
    comboConfig: {
      items: [
        { product: prodA, quantity: 1 },
        { product: prodB, quantity: 1 },
      ],
      comboPrice: -10,
    },
    expiryDate: new Date(Date.now() + 86400000),
  });
  await assert.rejects(() => negPriceCombo.validate());
});

test('COMBO evaluation handles 1x, 2x, incomplete, wrong-quantity, invalid/variant products, and comboPrice >= original', () => {
  const prodA = new mongoose.Types.ObjectId();
  const prodB = new mongoose.Types.ObjectId();
  const comboOffer = makeComboOffer({ prodA, prodB });

  const comboProductMap = new Map([
    [prodA.toString(), { _id: prodA, price: 45, isActive: true, isAvailable: true, hasVariants: false }],
    [prodB.toString(), { _id: prodB, price: 35, isActive: true, isAvailable: true, hasVariants: false }],
  ]);

  // 1. One complete combo: ₹45 + ₹35 = ₹80 -> ₹20 discount (₹60 net)
  const oneCombo = evaluateComboDiscount({
    offer: comboOffer,
    items: [
      { productId: prodA.toString(), quantity: 1, unitPrice: 45 },
      { productId: prodB.toString(), quantity: 1, unitPrice: 35 },
    ],
    itemTotalPaise: 8000,
    comboProductMap,
  });
  assert.equal(oneCombo.eligible, true);
  assert.equal(oneCombo.discountPaise, 2000);

  // 2. Two complete combos: ₹160 -> ₹40 discount (₹120 net)
  const twoCombos = evaluateComboDiscount({
    offer: comboOffer,
    items: [
      { productId: prodA.toString(), quantity: 2, unitPrice: 45 },
      { productId: prodB.toString(), quantity: 2, unitPrice: 35 },
    ],
    itemTotalPaise: 16000,
    comboProductMap,
  });
  assert.equal(twoCombos.eligible, true);
  assert.equal(twoCombos.discountPaise, 4000);

  // 3. Incomplete combo (only Bread Sandwich): no discount
  const incomplete = evaluateComboDiscount({
    offer: comboOffer,
    items: [{ productId: prodA.toString(), quantity: 2, unitPrice: 45 }],
    itemTotalPaise: 9000,
    comboProductMap,
  });
  assert.equal(incomplete.eligible, false);
  assert.equal(incomplete.discountPaise, 0);

  // 4. Incorrect quantities (requires 2 of A + 1 of B, cart has 1 of A + 1 of B): no discount
  const req2Offer = makeComboOffer({
    prodA,
    prodB,
    comboConfig: {
      items: [
        { product: prodA, quantity: 2 },
        { product: prodB, quantity: 1 },
      ],
      comboPrice: 90,
    },
  });
  const wrongQty = evaluateComboDiscount({
    offer: req2Offer,
    items: [
      { productId: prodA.toString(), quantity: 1, unitPrice: 45 },
      { productId: prodB.toString(), quantity: 1, unitPrice: 35 },
    ],
    itemTotalPaise: 8000,
    comboProductMap,
  });
  assert.equal(wrongQty.eligible, false);
  assert.equal(wrongQty.discountPaise, 0);

  // 5. Combo price equal to or greater than original bundle price (₹80 or ₹90 vs ₹80): no discount
  const equalPrice = evaluateComboDiscount({
    offer: makeComboOffer({
      prodA,
      prodB,
      comboConfig: {
        items: [
          { product: prodA, quantity: 1 },
          { product: prodB, quantity: 1 },
        ],
        comboPrice: 80,
      },
    }),
    items: [
      { productId: prodA.toString(), quantity: 1, unitPrice: 45 },
      { productId: prodB.toString(), quantity: 1, unitPrice: 35 },
    ],
    itemTotalPaise: 8000,
    comboProductMap,
  });
  assert.equal(equalPrice.eligible, false);
  assert.equal(equalPrice.discountPaise, 0);

  // 6. maxApplicationsPerOrder cap (3 bundles in cart, maxApplicationsPerOrder = 2 -> ₹40 discount)
  const capped = evaluateComboDiscount({
    offer: makeComboOffer({ prodA, prodB, maxApplicationsPerOrder: 2 }),
    items: [
      { productId: prodA.toString(), quantity: 3, unitPrice: 45 },
      { productId: prodB.toString(), quantity: 3, unitPrice: 35 },
    ],
    itemTotalPaise: 24000,
    comboProductMap,
  });
  assert.equal(capped.eligible, true);
  assert.equal(capped.discountPaise, 4000);

  // 7. Invalid / missing / variant product references rejected
  const missingMap = new Map([[prodA.toString(), { _id: prodA, price: 45, isActive: true, isAvailable: true, hasVariants: false }]]);
  assert.equal(
    evaluateComboDiscount({
      offer: comboOffer,
      items: [
        { productId: prodA.toString(), quantity: 1, unitPrice: 45 },
        { productId: prodB.toString(), quantity: 1, unitPrice: 35 },
      ],
      itemTotalPaise: 8000,
      comboProductMap: missingMap,
    }).eligible,
    false
  );

  const variantMap = new Map([
    [prodA.toString(), { _id: prodA, price: 45, isActive: true, isAvailable: true, hasVariants: true }],
    [prodB.toString(), { _id: prodB, price: 35, isActive: true, isAvailable: true, hasVariants: false }],
  ]);
  assert.equal(
    evaluateComboDiscount({
      offer: comboOffer,
      items: [
        { productId: prodA.toString(), quantity: 1, unitPrice: 45 },
        { productId: prodB.toString(), quantity: 1, unitPrice: 35 },
      ],
      itemTotalPaise: 8000,
      comboProductMap: variantMap,
    }).eligible,
    false
  );

  // 8. Inactive and expired offers rejected
  const now = new Date();
  assert.equal(
    calculateSingleOfferDiscount({
      offer: makeComboOffer({ prodA, prodB, isActive: false }),
      items: [
        { productId: prodA.toString(), quantity: 1, unitPrice: 45 },
        { productId: prodB.toString(), quantity: 1, unitPrice: 35 },
      ],
      itemTotalPaise: 8000,
      hasPriorOrders: false,
      userUsageCount: 0,
      now,
      comboProductMap,
    }).eligible,
    false
  );
  assert.equal(
    calculateSingleOfferDiscount({
      offer: makeComboOffer({ prodA, prodB, expiryDate: new Date(Date.now() - 1000) }),
      items: [
        { productId: prodA.toString(), quantity: 1, unitPrice: 45 },
        { productId: prodB.toString(), quantity: 1, unitPrice: 35 },
      ],
      itemTotalPaise: 8000,
      hasPriorOrders: false,
      userUsageCount: 0,
      now,
      comboProductMap,
    }).eligible,
    false
  );
});

test('OfferEngineService.evaluateCartOffers prevents competing combos from double-consuming the same cart quantities and uses DB product prices', async () => {
  const origOfferFind = Offer.find;
  const origProductFind = Product.find;

  const prodA = new mongoose.Types.ObjectId(); // ₹45
  const prodB = new mongoose.Types.ObjectId(); // ₹35
  const prodC = new mongoose.Types.ObjectId(); // ₹50

  // Two stackable combos both requiring prodA
  const combo1 = makeComboOffer({
    prodA,
    prodB,
    name: 'Breakfast Combo 1',
    priority: 20,
    isStackable: true,
    canCombineWithAutomatic: true,
    maxApplicationsPerOrder: 5,
    comboConfig: {
      items: [
        { product: prodA, quantity: 1 },
        { product: prodB, quantity: 1 },
      ],
      comboPrice: 60, // ₹20 off
    },
  });

  const combo2 = makeComboOffer({
    prodA,
    prodB: prodC,
    name: 'Breakfast Combo 2',
    priority: 10,
    isStackable: true,
    canCombineWithAutomatic: true,
    maxApplicationsPerOrder: 5,
    comboConfig: {
      items: [
        { product: prodA, quantity: 1 },
        { product: prodC, quantity: 1 },
      ],
      comboPrice: 70, // ₹25 off (45 + 50 = 95 -> 70)
    },
  });

  Offer.find = () => ({
    sort: async () => [combo1, combo2],
  });

  Product.find = () => ({
    select() { return this; },
    async lean() {
      return [
        { _id: prodA, price: 45, isActive: true, isAvailable: true, hasVariants: false },
        { _id: prodB, price: 35, isActive: true, isAvailable: true, hasVariants: false },
        { _id: prodC, price: 50, isActive: true, isAvailable: true, hasVariants: false },
      ];
    },
  });

  try {
    // Cart has 1x A, 1x B, 1x C -> combo1 consumes A & B, leaving 0x A for combo2!
    const res1 = await OfferEngineService.evaluateCartOffers({
      items: [
        { productId: prodA.toString(), quantity: 1, unitPrice: 999 }, // tampered unitPrice ignored!
        { productId: prodB.toString(), quantity: 1, unitPrice: 999 },
        { productId: prodC.toString(), quantity: 1, unitPrice: 50 },
      ],
      itemTotalPaise: 13000,
    });
    assert.equal(res1.appliedOffers.length, 1);
    assert.equal(res1.appliedOffers[0].name, 'Breakfast Combo 1');
    assert.equal(res1.appliedOffers[0].offerType, 'COMBO');
    assert.equal(res1.totalOfferDiscountPaise, 2000);

    // Cart has 2x A, 1x B, 1x C -> combo1 consumes 1x A + 1x B (₹20 off), combo2 consumes remaining 1x A + 1x C (₹25 off) -> ₹45 total off!
    const res2 = await OfferEngineService.evaluateCartOffers({
      items: [
        { productId: prodA.toString(), quantity: 2, unitPrice: 45 },
        { productId: prodB.toString(), quantity: 1, unitPrice: 35 },
        { productId: prodC.toString(), quantity: 1, unitPrice: 50 },
      ],
      itemTotalPaise: 17500,
    });
    assert.equal(res2.appliedOffers.length, 2);
    assert.equal(res2.totalOfferDiscountPaise, 4500);
  } finally {
    Offer.find = origOfferFind;
    Product.find = origProductFind;
  }
});

test('OfferController createOffer, updateOffer, and updateOfferStatus validate and persist COMBO offers without breaking existing offer types', async () => {
  const redisConfig = require('../app/config/redis');
  const origRedisDelPattern = redisConfig.redisDelPattern;
  redisConfig.redisDelPattern = async () => 0;
  const OfferController = require('../app/controllers/offerController');

  const origProductFind = Product.find;
  const origOfferSave = Offer.prototype.save;
  const origOfferFindOne = Offer.findOne;

  const prodA = new mongoose.Types.ObjectId(); // Bread Sandwich ₹45
  const prodB = new mongoose.Types.ObjectId(); // Oats Smoothie ₹35
  const prodC = new mongoose.Types.ObjectId(); // Variant item ₹50
  const prodD = new mongoose.Types.ObjectId(); // Replacement item ₹60

  const catalog = new Map([
    [prodA.toString(), { _id: prodA, name: 'Bread Sandwich', price: 45, isActive: true, isAvailable: true, hasVariants: false }],
    [prodB.toString(), { _id: prodB, name: 'Oats Smoothie', price: 35, isActive: true, isAvailable: true, hasVariants: false }],
    [prodC.toString(), { _id: prodC, name: 'Variant Wrap', price: 50, isActive: true, isAvailable: true, hasVariants: true }],
    [prodD.toString(), { _id: prodD, name: 'Cold Coffee', price: 60, isActive: true, isAvailable: true, hasVariants: false }],
  ]);

  Product.find = (query) => {
    const ids = (query?._id?.$in || []).map((id) => id.toString());
    return {
      select() { return this; },
      async lean() {
        return ids.map((id) => catalog.get(id)).filter(Boolean);
      },
    };
  };

  Offer.prototype.save = async function () {
    await this.validate();
    return this;
  };

  function makeRes() {
    return {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
  }

  const startDate = new Date().toISOString();
  const expiryDate = new Date(Date.now() + 86400000).toISOString();

  try {
    // 1. Valid COMBO creation (₹45 + ₹35 = ₹80 -> ₹60)
    const createRes = makeRes();
    await OfferController.createOffer(
      {
        body: {
          name: 'Breakfast Combo',
          offerType: 'COMBO',
          applicationMode: 'AUTOMATIC',
          startDate,
          expiryDate,
          comboConfig: {
            items: [
              { product: prodA.toString(), quantity: 1 },
              { product: prodB.toString(), quantity: 1 },
            ],
            comboPrice: 60,
          },
        },
      },
      createRes,
      (err) => { throw err; }
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(createRes.body.success, true);
    assert.equal(createRes.body.data.offerType, 'COMBO');
    assert.equal(createRes.body.data.comboConfig.comboPrice, 60);
    assert.equal(createRes.body.data.comboConfig.items.length, 2);

    // 2. Reject variant product
    const variantRes = makeRes();
    await OfferController.createOffer(
      {
        body: {
          name: 'Variant Combo',
          offerType: 'COMBO',
          startDate,
          expiryDate,
          comboConfig: {
            items: [
              { product: prodA.toString(), quantity: 1 },
              { product: prodC.toString(), quantity: 1 },
            ],
            comboPrice: 60,
          },
        },
      },
      variantRes,
      (err) => { throw err; }
    );
    assert.equal(variantRes.statusCode, 400);
    assert.match(variantRes.body.message, /variants/i);

    // 3. Reject comboPrice >= combined price (₹80 >= ₹80)
    const overpriceRes = makeRes();
    await OfferController.createOffer(
      {
        body: {
          name: 'Overpriced Combo',
          offerType: 'COMBO',
          startDate,
          expiryDate,
          comboConfig: {
            items: [
              { product: prodA.toString(), quantity: 1 },
              { product: prodB.toString(), quantity: 1 },
            ],
            comboPrice: 80,
          },
        },
      },
      overpriceRes,
      (err) => { throw err; }
    );
    assert.equal(overpriceRes.statusCode, 400);
    assert.match(overpriceRes.body.message, /less than the combined/i);

    // 4. Reject duplicate products & invalid quantity
    const dupRes = makeRes();
    await OfferController.createOffer(
      {
        body: {
          name: 'Dup Combo',
          offerType: 'COMBO',
          startDate,
          expiryDate,
          comboConfig: {
            items: [
              { product: prodA.toString(), quantity: 1 },
              { product: prodA.toString(), quantity: 1 },
            ],
            comboPrice: 50,
          },
        },
      },
      dupRes,
      (err) => { throw err; }
    );
    assert.equal(dupRes.statusCode, 400);

    // 5. Update existing COMBO (replace prodB with prodD, update comboPrice)
    const existingCombo = new Offer({
      _id: new mongoose.Types.ObjectId(),
      name: 'Breakfast Combo',
      offerType: 'COMBO',
      applicationMode: 'AUTOMATIC',
      startDate: new Date(startDate),
      expiryDate: new Date(expiryDate),
      comboConfig: {
        items: [
          { product: prodA, quantity: 1 },
          { product: prodB, quantity: 1 },
        ],
        comboPrice: 60,
      },
      isActive: true,
    });
    Offer.findOne = async () => existingCombo;

    const updateRes = makeRes();
    await OfferController.updateOffer(
      {
        params: { id: existingCombo._id.toString() },
        body: {
          name: 'Breakfast Combo Updated',
          comboConfig: {
            items: [
              { product: prodA.toString(), quantity: 1 },
              { product: prodD.toString(), quantity: 1 },
            ],
            comboPrice: 85,
          },
        },
      },
      updateRes,
      (err) => { throw err; }
    );
    assert.equal(updateRes.statusCode, 200);
    assert.equal(updateRes.body.data.name, 'Breakfast Combo Updated');
    assert.equal(updateRes.body.data.comboConfig.comboPrice, 85);

    // 6. Activate / deactivate COMBO via updateOfferStatus
    const toggleRes = makeRes();
    await OfferController.updateOfferStatus(
      { params: { id: existingCombo._id.toString() }, body: { isActive: false } },
      toggleRes,
      (err) => { throw err; }
    );
    assert.equal(toggleRes.statusCode, 200);
    assert.equal(toggleRes.body.data.isActive, false);

    // 7. Existing PERCENTAGE offer creation regression check
    const pctRes = makeRes();
    await OfferController.createOffer(
      {
        body: {
          name: 'Flat 15% Off',
          offerType: 'PERCENTAGE',
          discountValueType: 'PERCENTAGE',
          discountValue: 15,
          startDate,
          expiryDate,
        },
      },
      pctRes,
      (err) => { throw err; }
    );
    assert.equal(pctRes.statusCode, 201);
    assert.equal(pctRes.body.data.offerType, 'PERCENTAGE');
    assert.equal(pctRes.body.data.discountValue, 15);
  } finally {
    redisConfig.redisDelPattern = origRedisDelPattern;
    Product.find = origProductFind;
    Offer.prototype.save = origOfferSave;
    Offer.findOne = origOfferFindOne;
  }
});

test('OfferController.getActivePublicOffers enriches valid COMBOs, excludes invalid/unprofitable COMBOs, and leaves non-COMBOs unchanged', async () => {
  const redisConfig = require('../app/config/redis');
  const origRedisGet = redisConfig.redisGet;
  const origRedisSet = redisConfig.redisSet;
  redisConfig.redisGet = async () => null;
  redisConfig.redisSet = async () => true;
  const OfferController = require('../app/controllers/offerController');

  const origOfferFind = Offer.find;
  const origProductFind = Product.find;

  const prodA = new mongoose.Types.ObjectId(); // ₹45, images[0]
  const prodB = new mongoose.Types.ObjectId(); // ₹35, imagesData[0].secureUrl
  const prodInactive = new mongoose.Types.ObjectId();
  const prodUnavailable = new mongoose.Types.ObjectId();
  const prodVariant = new mongoose.Types.ObjectId();
  const prodMissing = new mongoose.Types.ObjectId();
  const prodCheap = new mongoose.Types.ObjectId(); // ₹15 -> 45 + 15 = 60 <= comboPrice 60

  let productCatalog = new Map([
    [prodA.toString(), { _id: prodA, name: 'Bread Sandwich', slug: 'bread-sandwich', price: 45, images: ['https://cdn.example.com/sandwich.jpg'], imagesData: [], isActive: true, isAvailable: true, hasVariants: false }],
    [prodB.toString(), { _id: prodB, name: 'Oats Smoothie', slug: 'oats-smoothie', price: 35, images: [], imagesData: [{ secureUrl: 'https://cdn.example.com/smoothie.jpg' }], isActive: true, isAvailable: true, hasVariants: false }],
    [prodInactive.toString(), { _id: prodInactive, name: 'Inactive Item', slug: 'inactive-item', price: 50, images: [], imagesData: [], isActive: false, isAvailable: true, hasVariants: false }],
    [prodUnavailable.toString(), { _id: prodUnavailable, name: 'Sold Out Item', slug: 'sold-out', price: 50, images: [], imagesData: [], isActive: true, isAvailable: false, hasVariants: false }],
    [prodVariant.toString(), { _id: prodVariant, name: 'Variant Bowl', slug: 'variant-bowl', price: 100, images: [], imagesData: [], isActive: true, isAvailable: true, hasVariants: true }],
    [prodCheap.toString(), { _id: prodCheap, name: 'Water Bottle', slug: 'water-bottle', price: 15, images: [], imagesData: [], isActive: true, isAvailable: true, hasVariants: false }],
  ]);

  const startDate = new Date(Date.now() - 60000);
  const expiryDate = new Date(Date.now() + 86400000);

  const validCombo = makeComboOffer({ prodA, prodB, name: 'Breakfast Combo', customerDescription: 'Morning special' });
  const missingCombo = makeComboOffer({ prodA, prodB: prodMissing, name: 'Missing Product Combo' });
  const inactiveCombo = makeComboOffer({ prodA, prodB: prodInactive, name: 'Inactive Product Combo' });
  const unavailableCombo = makeComboOffer({ prodA, prodB: prodUnavailable, name: 'Unavailable Product Combo' });
  const variantCombo = makeComboOffer({ prodA, prodB: prodVariant, name: 'Variant Product Combo' });
  const nonCheaperCombo = makeComboOffer({ prodA, prodB: prodCheap, name: 'Not Cheaper Combo' }); // 45 + 15 = 60 == comboPrice 60
  const pctOffer = {
    _id: new mongoose.Types.ObjectId(),
    name: '15% Off All Orders',
    customerDescription: 'Flat 15% OFF',
    offerType: 'PERCENTAGE',
    applicationMode: 'AUTOMATIC',
    promoCode: null,
    discountValueType: 'PERCENTAGE',
    discountValue: 15,
    minimumOrderAmount: 0,
    maximumDiscount: 100,
    applicableProducts: [],
    applicableCategories: [],
    isFirstOrderOnly: false,
    isActive: true,
    startDate,
    expiryDate,
    priority: 5,
    isStackable: false,
    canCombineWithCoupon: false,
    canCombineWithAutomatic: false,
  };

  let returnedOffers = [validCombo, missingCombo, inactiveCombo, unavailableCombo, variantCombo, nonCheaperCombo, pctOffer];

  Offer.find = () => ({
    sort() { return this; },
    async lean() { return returnedOffers; },
  });

  Product.find = (query) => {
    const ids = (query?._id?.$in || []).map((id) => id.toString());
    return {
      select() { return this; },
      async lean() {
        return ids.map((id) => productCatalog.get(id)).filter(Boolean);
      },
    };
  };

  function makeRes() {
    return {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
  }

  try {
    const res1 = makeRes();
    await OfferController.getActivePublicOffers({}, res1, (err) => { throw err; });
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.body.data.length, 2); // only validCombo + pctOffer

    const publicCombo = res1.body.data.find((o) => o.offerType === 'COMBO');
    assert.ok(publicCombo);
    assert.equal(publicCombo.name, 'Breakfast Combo');
    assert.equal(publicCombo.customerDescription, 'Morning special');
    assert.equal(publicCombo.isActive, true);
    assert.equal(publicCombo.comboConfig.comboPrice, 60);
    assert.equal(publicCombo.comboConfig.originalCombinedPrice, 80);
    assert.equal(publicCombo.comboConfig.customerSavings, 20);
    assert.equal(publicCombo.comboConfig.items.length, 2);
    assert.deepEqual(publicCombo.comboConfig.items[0], {
      productId: prodA.toString(),
      name: 'Bread Sandwich',
      slug: 'bread-sandwich',
      price: 45,
      quantity: 1,
      imageUrl: 'https://cdn.example.com/sandwich.jpg',
    });
    assert.deepEqual(publicCombo.comboConfig.items[1], {
      productId: prodB.toString(),
      name: 'Oats Smoothie',
      slug: 'oats-smoothie',
      price: 35,
      quantity: 1,
      imageUrl: 'https://cdn.example.com/smoothie.jpg',
    });

    const publicPct = res1.body.data.find((o) => o.offerType === 'PERCENTAGE');
    assert.ok(publicPct);
    assert.equal(publicPct.comboConfig, undefined);
    assert.equal(publicPct.discountValue, 15);

    // Price decrease on prodB from ₹35 -> ₹30 (still cheaper than ₹60: ₹75 -> ₹60 = ₹15 savings)
    productCatalog.get(prodB.toString()).price = 30;
    returnedOffers = [validCombo];
    const res2 = makeRes();
    await OfferController.getActivePublicOffers({}, res2, (err) => { throw err; });
    assert.equal(res2.body.data.length, 1);
    assert.equal(res2.body.data[0].comboConfig.originalCombinedPrice, 75);
    assert.equal(res2.body.data[0].comboConfig.customerSavings, 15);
  } finally {
    redisConfig.redisGet = origRedisGet;
    redisConfig.redisSet = origRedisSet;
    Offer.find = origOfferFind;
    Product.find = origProductFind;
  }
});

test('OfferController.updateOffer handles COMBO type conversions and config preservation/replacement', async () => {
  const redisConfig = require('../app/config/redis');
  const origRedisDelPattern = redisConfig.redisDelPattern;
  redisConfig.redisDelPattern = async () => 0;
  const OfferController = require('../app/controllers/offerController');

  const origProductFind = Product.find;
  const origOfferSave = Offer.prototype.save;
  const origOfferFindOne = Offer.findOne;

  const prodA = new mongoose.Types.ObjectId();
  const prodB = new mongoose.Types.ObjectId();
  const prodC = new mongoose.Types.ObjectId();

  const catalog = new Map([
    [prodA.toString(), { _id: prodA, name: 'Bread Sandwich', price: 45, isActive: true, isAvailable: true, hasVariants: false }],
    [prodB.toString(), { _id: prodB, name: 'Oats Smoothie', price: 35, isActive: true, isAvailable: true, hasVariants: false }],
    [prodC.toString(), { _id: prodC, name: 'Cold Coffee', price: 60, isActive: true, isAvailable: true, hasVariants: false }],
  ]);

  Product.find = (query) => {
    const ids = (query?._id?.$in || []).map((id) => id.toString());
    return {
      select() { return this; },
      async lean() {
        return ids.map((id) => catalog.get(id)).filter(Boolean);
      },
    };
  };

  Offer.prototype.save = async function () {
    await this.validate();
    return this;
  };

  const startDate = new Date(Date.now() - 60000);
  const expiryDate = new Date(Date.now() + 86400000);

  function buildOfferDoc(overrides = {}) {
    return new Offer({
      _id: new mongoose.Types.ObjectId(),
      name: 'Breakfast Combo',
      offerType: 'COMBO',
      applicationMode: 'AUTOMATIC',
      startDate,
      expiryDate,
      comboConfig: {
        items: [
          { product: prodA, quantity: 1 },
          { product: prodB, quantity: 1 },
        ],
        comboPrice: 60,
      },
      isActive: true,
      ...overrides,
    });
  }

  function makeRes() {
    return {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
  }

  try {
    // 1. COMBO -> PERCENTAGE clears comboConfig even when comboConfig is omitted
    const comboToPct = buildOfferDoc();
    Offer.findOne = async () => comboToPct;
    const res1 = makeRes();
    await OfferController.updateOffer(
      { params: { id: comboToPct._id.toString() }, body: { offerType: 'PERCENTAGE', discountValueType: 'PERCENTAGE', discountValue: 10 } },
      res1,
      (err) => { throw err; }
    );
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.body.data.offerType, 'PERCENTAGE');
    assert.equal(res1.body.data.comboConfig.items.length, 0);
    assert.equal(res1.body.data.comboConfig.comboPrice, null);

    // 2. COMBO -> FLAT clears comboConfig even when comboConfig is omitted
    const comboToFlat = buildOfferDoc();
    Offer.findOne = async () => comboToFlat;
    const res2 = makeRes();
    await OfferController.updateOffer(
      { params: { id: comboToFlat._id.toString() }, body: { offerType: 'FLAT', discountValueType: 'FLAT', discountValue: 25 } },
      res2,
      (err) => { throw err; }
    );
    assert.equal(res2.statusCode, 200);
    assert.equal(res2.body.data.offerType, 'FLAT');
    assert.equal(res2.body.data.comboConfig.items.length, 0);
    assert.equal(res2.body.data.comboConfig.comboPrice, null);

    // 3. COMBO -> COMBO without new comboConfig preserves existing config
    const comboPreserve = buildOfferDoc();
    Offer.findOne = async () => comboPreserve;
    const res3 = makeRes();
    await OfferController.updateOffer(
      { params: { id: comboPreserve._id.toString() }, body: { name: 'Renamed Breakfast Combo' } },
      res3,
      (err) => { throw err; }
    );
    assert.equal(res3.statusCode, 200);
    assert.equal(res3.body.data.name, 'Renamed Breakfast Combo');
    assert.equal(res3.body.data.comboConfig.items.length, 2);
    assert.equal(res3.body.data.comboConfig.comboPrice, 60);

    // 4. COMBO -> COMBO with valid replacement saves replacement
    const comboReplace = buildOfferDoc();
    Offer.findOne = async () => comboReplace;
    const res4 = makeRes();
    await OfferController.updateOffer(
      {
        params: { id: comboReplace._id.toString() },
        body: {
          comboConfig: {
            items: [
              { product: prodA.toString(), quantity: 1 },
              { product: prodC.toString(), quantity: 1 },
            ],
            comboPrice: 85,
          },
        },
      },
      res4,
      (err) => { throw err; }
    );
    assert.equal(res4.statusCode, 200);
    assert.equal(res4.body.data.comboConfig.comboPrice, 85);
    assert.equal(res4.body.data.comboConfig.items[1].product.toString(), prodC.toString());

    // 5. Non-COMBO -> COMBO requires and validates comboConfig
    const pctToComboMissing = buildOfferDoc({ offerType: 'PERCENTAGE', discountValue: 10, comboConfig: { items: [], comboPrice: null } });
    Offer.findOne = async () => pctToComboMissing;
    const res5 = makeRes();
    await OfferController.updateOffer(
      { params: { id: pctToComboMissing._id.toString() }, body: { offerType: 'COMBO' } },
      res5,
      (err) => { throw err; }
    );
    assert.equal(res5.statusCode, 400);
  } finally {
    redisConfig.redisDelPattern = origRedisDelPattern;
    Product.find = origProductFind;
    Offer.prototype.save = origOfferSave;
    Offer.findOne = origOfferFindOne;
  }
});

test('Product and inventory mutations invalidate cache:offers:* alongside product/dashboard caches', async () => {
  const redisConfig = require('../app/config/redis');
  const origRedisDelPattern = redisConfig.redisDelPattern;
  const deletedPatterns = [];
  redisConfig.redisDelPattern = async (pattern) => {
    deletedPatterns.push(pattern);
    return 0;
  };

  delete require.cache[require.resolve('../app/controllers/productController')];
  delete require.cache[require.resolve('../app/controllers/inventoryController')];
  const ProductController = require('../app/controllers/productController');
  const InventoryController = require('../app/controllers/inventoryController');
  const { DailyMenu, InventoryLog } = require('../app/models');

  const origProductFindById = Product.findById;
  const origDailyMenuUpdateMany = DailyMenu.updateMany;
  const origInventoryLogCreate = InventoryLog.create;

  const prodId = new mongoose.Types.ObjectId();
  function makeProductDoc() {
    return {
      _id: prodId,
      name: 'Bread Sandwich',
      price: 45,
      stockQuantity: 10,
      isActive: true,
      isAvailable: true,
      images: [],
      imagesData: [],
      async save() { return this; },
      async populate() { return this; },
    };
  }

  function makeRes() {
    return {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
  }

  Product.findById = async () => makeProductDoc();
  DailyMenu.updateMany = async () => ({ modifiedCount: 0 });
  InventoryLog.create = async (doc) => doc;

  try {
    // 1. ProductController.updateProduct (price change)
    deletedPatterns.length = 0;
    const updRes = makeRes();
    await ProductController.updateProduct(
      { params: { id: prodId.toString() }, body: { price: 50 } },
      updRes,
      (err) => { throw err; }
    );
    assert.equal(updRes.statusCode, 200);
    assert.ok(deletedPatterns.includes('cache:products:*'));
    assert.ok(deletedPatterns.includes('cache:admin:dashboard:*'));
    assert.ok(deletedPatterns.includes('cache:offers:*'));

    // 2. ProductController.updateProductStatus (isActive toggle)
    deletedPatterns.length = 0;
    const statusRes = makeRes();
    await ProductController.updateProductStatus(
      { params: { id: prodId.toString() }, body: { isActive: false } },
      statusRes,
      (err) => { throw err; }
    );
    assert.equal(statusRes.statusCode, 200);
    assert.ok(deletedPatterns.includes('cache:offers:*'));

    // 3. ProductController.updateProductAvailability (isAvailable toggle)
    deletedPatterns.length = 0;
    const availRes = makeRes();
    await ProductController.updateProductAvailability(
      { params: { id: prodId.toString() }, body: { isAvailable: false } },
      availRes,
      (err) => { throw err; }
    );
    assert.equal(availRes.statusCode, 200);
    assert.ok(deletedPatterns.includes('cache:offers:*'));

    // 4. InventoryController.adjustStock
    deletedPatterns.length = 0;
    const invRes = makeRes();
    await InventoryController.adjustStock(
      {
        params: { productId: prodId.toString() },
        body: { adjustmentType: 'ADD', quantity: 5, reason: 'Kitchen restock' },
        user: { _id: new mongoose.Types.ObjectId(), name: 'Admin' },
      },
      invRes,
      (err) => { throw err; }
    );
    assert.equal(invRes.statusCode, 200);
    assert.ok(deletedPatterns.includes('cache:products:*'));
    assert.ok(deletedPatterns.includes('cache:admin:dashboard:*'));
    assert.ok(deletedPatterns.includes('cache:offers:*'));
  } finally {
    redisConfig.redisDelPattern = origRedisDelPattern;
    Product.findById = origProductFindById;
    DailyMenu.updateMany = origDailyMenuUpdateMany;
    InventoryLog.create = origInventoryLogCreate;
    delete require.cache[require.resolve('../app/controllers/productController')];
    delete require.cache[require.resolve('../app/controllers/inventoryController')];
  }
});
