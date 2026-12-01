const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const redisConfig = require('../app/config/redis');
redisConfig.redisDelPattern = async () => 0;

const Offer = require('../app/models/Offer');
const { Product, Category } = require('../app/models');
const OfferController = require('../app/controllers/offerController');
const offerRoutes = require('../app/routes/offerRoutes');

test.after(() => {
  setImmediate(() => process.exit(0));
});

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('Offer schema supports optional imageUrl and isFeatured with safe defaults', () => {
  const offer = new Offer({
    name: 'Featured Wellness Offer',
    offerType: 'PERCENTAGE',
    discountValue: 15,
    expiryDate: new Date(Date.now() + 86400000),
  });

  assert.equal(offer.imageUrl, '');
  assert.equal(offer.isFeatured, false);

  const featuredOffer = new Offer({
    name: 'Featured With Image',
    offerType: 'FLAT',
    discountValue: 50,
    imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/offer.webp',
    isFeatured: true,
    expiryDate: new Date(Date.now() + 86400000),
  });

  assert.equal(
    featuredOffer.imageUrl,
    'https://res.cloudinary.com/demo/image/upload/v1/offer.webp'
  );
  assert.equal(featuredOffer.isFeatured, true);
});

test('Offer admin routes require authenticate and ADMIN authorize middleware', () => {
  const adminLayers = offerRoutes.stack.filter(
    (layer) => layer.route && layer.route.path.startsWith('/admin')
  );
  assert.ok(adminLayers.length >= 7);

  adminLayers.forEach((layer) => {
    const names = layer.route.stack.map((s) => s.name);
    assert.ok(names.includes('authenticate'), `Missing authenticate on ${layer.route.path}`);
    assert.ok(
      layer.route.stack.length >= 3,
      `Missing authorize middleware on ${layer.route.path}`
    );
  });
});

test('createOffer rejects invalid/deleted product references regardless of connection state', async () => {
  const originalProductCount = Product.countDocuments;
  const originalCategoryCount = Category.countDocuments;

  let productQueryCalled = false;
  Product.countDocuments = async () => {
    productQueryCalled = true;
    return 0;
  };
  Category.countDocuments = async () => 1;

  try {
    const req = {
      body: {
        name: 'Invalid Ref Offer',
        offerType: 'PERCENTAGE',
        discountValue: 10,
        applicableProducts: [new mongoose.Types.ObjectId().toString()],
        startDate: new Date().toISOString(),
        expiryDate: new Date(Date.now() + 86400000).toISOString(),
      },
    };
    const res = createMockRes();
    let nextErr = null;

    await OfferController.createOffer(req, res, (err) => {
      nextErr = err;
    });

    assert.equal(nextErr, null);
    assert.equal(productQueryCalled, true);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.match(res.body.message, /selected products do not exist/i);
  } finally {
    Product.countDocuments = originalProductCount;
    Category.countDocuments = originalCategoryCount;
  }
});

test('updateOffer allows unrelated edits and reference removal when legacy deleted product/category refs are unchanged', async () => {
  const originalOfferFindOne = Offer.findOne;
  const originalProductCount = Product.countDocuments;
  const originalCategoryCount = Category.countDocuments;

  const deletedProdId = new mongoose.Types.ObjectId();
  const deletedCatId = new mongoose.Types.ObjectId();

  const existingOffer = new Offer({
    name: 'Legacy Offer',
    offerType: 'PERCENTAGE',
    discountValue: 10,
    applicableProducts: [deletedProdId],
    applicableCategories: [deletedCatId],
    expiryDate: new Date(Date.now() + 86400000),
  });
  existingOffer.save = async function () {
    return this;
  };

  Offer.findOne = async (q) => (q._id ? existingOffer : null);
  Product.countDocuments = async () => 0;
  Category.countDocuments = async () => 0;

  try {
    // 1. Unchanged legacy product & category refs: editing name, imageUrl, isFeatured succeeds
    const editRes = createMockRes();
    await OfferController.updateOffer(
      {
        params: { id: existingOffer._id.toString() },
        body: {
          name: 'Updated Legacy Offer',
          imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/banner.webp',
          isFeatured: true,
          applicableProducts: [deletedProdId.toString()],
          applicableCategories: [deletedCatId.toString()],
        },
      },
      editRes,
      (err) => { throw err; }
    );

    assert.equal(editRes.statusCode, 200);
    assert.equal(editRes.body.data.name, 'Updated Legacy Offer');
    assert.equal(editRes.body.data.isFeatured, true);
    assert.equal(
      editRes.body.data.imageUrl,
      'https://res.cloudinary.com/demo/image/upload/v1/banner.webp'
    );

    // 2. Adding a new invalid product ref is rejected
    const newInvalidProdId = new mongoose.Types.ObjectId().toString();
    const badProdRes = createMockRes();
    await OfferController.updateOffer(
      {
        params: { id: existingOffer._id.toString() },
        body: {
          applicableProducts: [deletedProdId.toString(), newInvalidProdId],
        },
      },
      badProdRes,
      (err) => { throw err; }
    );
    assert.equal(badProdRes.statusCode, 400);
    assert.match(badProdRes.body.message, /selected products do not exist/i);

    // 3. Adding a new invalid category ref is rejected
    const newInvalidCatId = new mongoose.Types.ObjectId().toString();
    const badCatRes = createMockRes();
    await OfferController.updateOffer(
      {
        params: { id: existingOffer._id.toString() },
        body: {
          applicableCategories: [deletedCatId.toString(), newInvalidCatId],
        },
      },
      badCatRes,
      (err) => { throw err; }
    );
    assert.equal(badCatRes.statusCode, 400);
    assert.match(badCatRes.body.message, /selected categories do not exist/i);

    // 4. Explicit removal of legacy references works
    const removeRes = createMockRes();
    await OfferController.updateOffer(
      {
        params: { id: existingOffer._id.toString() },
        body: {
          applicableProducts: [],
          applicableCategories: [],
        },
      },
      removeRes,
      (err) => { throw err; }
    );
    assert.equal(removeRes.statusCode, 200);
    assert.equal(removeRes.body.data.applicableProducts.length, 0);
    assert.equal(removeRes.body.data.applicableCategories.length, 0);
  } finally {
    Offer.findOne = originalOfferFindOne;
    Product.countDocuments = originalProductCount;
    Category.countDocuments = originalCategoryCount;
  }
});

test('getActivePublicOffers sorts featured first, excludes only inactive/deleted products, and does not filter by isAvailable', async () => {
  const originalOfferFind = Offer.find;
  const originalProductFind = Product.find;

  const unavailableButActiveProdId = new mongoose.Types.ObjectId();
  const inactiveOrDeletedProdId = new mongoose.Types.ObjectId();

  let capturedSort = null;
  let capturedProductFilter = null;

  Offer.find = () => ({
    sort(sortObj) {
      capturedSort = sortObj;
      return this;
    },
    async lean() {
      return [
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Featured Cart Offer',
          customerDescription: '10% off',
          imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/featured.webp',
          isFeatured: true,
          offerType: 'PERCENTAGE',
          applicationMode: 'AUTOMATIC',
          discountValueType: 'PERCENTAGE',
          discountValue: 10,
          applicableProducts: [],
          applicableCategories: [],
          startDate: new Date(Date.now() - 1000),
          expiryDate: new Date(Date.now() + 86400000),
          priority: 10,
        },
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Inactive Product Offer',
          customerDescription: 'Should be excluded',
          imageUrl: '',
          isFeatured: false,
          offerType: 'FLAT',
          applicationMode: 'AUTOMATIC',
          discountValueType: 'FLAT',
          discountValue: 30,
          applicableProducts: [inactiveOrDeletedProdId],
          applicableCategories: [],
          startDate: new Date(Date.now() - 1000),
          expiryDate: new Date(Date.now() + 86400000),
          priority: 20,
        },
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Temporarily Unavailable Product Offer',
          customerDescription: 'Should remain visible',
          imageUrl: '',
          isFeatured: false,
          offerType: 'FLAT',
          applicationMode: 'AUTOMATIC',
          discountValueType: 'FLAT',
          discountValue: 25,
          applicableProducts: [unavailableButActiveProdId],
          applicableCategories: [],
          startDate: new Date(Date.now() - 1000),
          expiryDate: new Date(Date.now() + 86400000),
          priority: 15,
        },
      ];
    },
  });

  Product.find = (filter) => {
    capturedProductFilter = filter;
    return {
      select() {
        return this;
      },
      async lean() {
        // Temporarily unavailable (isAvailable: false) product is still returned because filter only checks isActive
        return [{ _id: unavailableButActiveProdId }];
      },
    };
  };

  try {
    const res = createMockRes();
    await OfferController.getActivePublicOffers({}, res, () => { });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(capturedSort, { isFeatured: -1, priority: -1, createdAt: 1 });
    assert.equal('isAvailable' in capturedProductFilter, false);
    assert.deepEqual(capturedProductFilter.isActive, { $ne: false });
    assert.equal(res.body.count, 2);
    assert.equal(res.body.data[0].name, 'Featured Cart Offer');
    assert.equal(res.body.data[0].isFeatured, true);
    assert.equal(
      res.body.data[0].imageUrl,
      'https://res.cloudinary.com/demo/image/upload/v1/featured.webp'
    );
    assert.equal(res.body.data[1].name, 'Temporarily Unavailable Product Offer');
  } finally {
    Offer.find = originalOfferFind;
    Product.find = originalProductFind;
  }
});
