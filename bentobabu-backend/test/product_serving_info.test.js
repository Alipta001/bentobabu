process.env.NODE_ENV = 'test';

const assert = require('assert');
const mongoose = require('mongoose');

// Stub Redis config before loading ProductController so offline tests don't hang on Redis reconnect
require.cache[require.resolve('../app/config/redis')] = {
  id: require.resolve('../app/config/redis'),
  filename: require.resolve('../app/config/redis'),
  loaded: true,
  exports: {
    redisGet: async () => null,
    redisSet: async () => {},
    redisDelPattern: async () => {},
    getProductCacheVersion: async () => '1',
  },
};

const { Product, Category, DailyMenu } = require('../app/models');
const ProductController = require('../app/controllers/productController');

function createMockRes() {
  return {
    statusCode: 200,
    data: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.data = payload;
      return this;
    },
  };
}

async function runTests() {
  console.log('\n=== BentoBabu Backend Serving Info Tests ===\n');

  // 1. Mongoose schema accepts optional portionSize, defaults to '', and enforces maxlength 60
  const emptyDoc = new Product({
    name: 'Legacy Bowl',
    slug: 'legacy-bowl',
    description: 'Existing product without portionSize',
    price: 249,
  });
  assert.strictEqual(emptyDoc.portionSize, '', 'Empty/missing portionSize should default to empty string');
  assert.strictEqual(emptyDoc.validateSync(), undefined, 'Product without portionSize should validate');

  const weightDoc = new Product({
    name: 'Protein Bowl',
    slug: 'protein-bowl',
    description: 'Fresh protein bowl',
    price: 299,
    portionSize: ' 400g ',
  });
  assert.strictEqual(weightDoc.portionSize, '400g', 'Mongoose trim should clean portionSize');
  assert.strictEqual(weightDoc.validateSync(), undefined);

  const volumeDoc = new Product({
    name: 'Green Smoothie',
    slug: 'green-smoothie',
    description: 'Cold-pressed smoothie',
    price: 179,
    portionSize: '250 ml',
  });
  assert.strictEqual(volumeDoc.portionSize, '250 ml');
  assert.strictEqual(volumeDoc.validateSync(), undefined);

  const tooLongDoc = new Product({
    name: 'Too Long',
    slug: 'too-long',
    description: 'Too long portionSize',
    price: 100,
    portionSize: 'x'.repeat(61),
  });
  const longErr = tooLongDoc.validateSync();
  assert.ok(longErr && longErr.errors.portionSize, 'portionSize > 60 chars should fail schema validation');

  // Stub Category, Product, DailyMenu for offline controller contract verification
  const fakeCatId = new mongoose.Types.ObjectId();
  const origCatFind = Category.find;
  const origCatFindById = Category.findById;
  const origCatFindOne = Category.findOne;
  const origProdCreate = Product.create;
  const origProdFindOne = Product.findOne;
  const origProdFindById = Product.findById;
  const origDailyFindOne = DailyMenu.findOne;

  try {
    const store = new Map();

    Category.find = () => ({
      select() { return this; },
      lean() { return this; },
      then(resolve, reject) {
        return Promise.resolve([
          { _id: fakeCatId, name: 'Bowls', slug: 'bowls', isActive: true },
        ]).then(resolve, reject);
      },
    });
    Category.findById = async () => ({ _id: fakeCatId, name: 'Bowls', slug: 'bowls', isActive: true });
    Category.findOne = async () => ({ _id: fakeCatId, name: 'Bowls', slug: 'bowls', isActive: true });
    DailyMenu.findOne = () => ({ lean: async () => null });

    Product.findOne = (query) => {
      const match = Array.from(store.values()).find((p) => p.slug === query.slug);
      return {
        populate() { return this; },
        then(resolve, reject) {
          return Promise.resolve(match || null).then(resolve, reject);
        },
      };
    };

    Product.create = async (doc) => {
      const id = new mongoose.Types.ObjectId();
      const record = {
        _id: id,
        ...doc,
        async populate() { return this; },
        toObject() { return { ...this }; },
      };
      store.set(id.toString(), record);
      return record;
    };

    Product.findById = async (id) => {
      const record = store.get(String(id));
      if (!record) return null;
      return Object.assign(record, {
        async save() {
          store.set(String(this._id), this);
          return this;
        },
        async populate() { return this; },
      });
    };

    // 2. Create product with serving weight 400g
    const createRes = createMockRes();
    await ProductController.createProduct(
      {
        body: {
          name: 'Teriyaki Bento',
          slug: 'teriyaki-bento',
          description: 'Balanced bento box',
          price: 349,
          category: fakeCatId.toString(),
          images: ['https://example.com/bento.jpg'],
          portionSize: ' 400g ',
        },
      },
      createRes,
      (err) => { throw err; }
    );
    assert.strictEqual(createRes.statusCode, 201, JSON.stringify(createRes.data));
    assert.strictEqual(createRes.data.data.portionSize, '400g');
    const createdId = createRes.data.data._id.toString();

    // 3. Update product serving weight from 400g to 500g
    const updateRes = createMockRes();
    await ProductController.updateProduct(
      {
        params: { id: createdId },
        body: { portionSize: '500g' },
      },
      updateRes,
      (err) => { throw err; }
    );
    assert.strictEqual(updateRes.statusCode, 200);
    assert.strictEqual(updateRes.data.data.portionSize, '500g');

    // 4. Detail API returns latest configured value (500g)
    const detailRes = createMockRes();
    await ProductController.getProductBySlug(
      { params: { slug: 'teriyaki-bento' }, query: {} },
      detailRes,
      (err) => { throw err; }
    );
    assert.strictEqual(detailRes.statusCode, 200);
    assert.strictEqual(detailRes.data.data.portionSize, '500g');

    // 5. Clearing portionSize in Admin sets it to ''
    const clearRes = createMockRes();
    await ProductController.updateProduct(
      {
        params: { id: createdId },
        body: { portionSize: '' },
      },
      clearRes,
      (err) => { throw err; }
    );
    assert.strictEqual(clearRes.statusCode, 200);
    assert.strictEqual(clearRes.data.data.portionSize, '');

    // 6. Reject invalid overly long portionSize with 400
    const badRes = createMockRes();
    await ProductController.createProduct(
      {
        body: {
          name: 'Invalid Portion',
          slug: 'invalid-portion',
          description: 'Too long',
          price: 199,
          category: fakeCatId.toString(),
          portionSize: 'a'.repeat(61),
        },
      },
      badRes,
      (err) => { throw err; }
    );
    assert.strictEqual(badRes.statusCode, 400);

    console.log('✅ All 6 backend serving info tests passed!\n');
  } finally {
    Category.find = origCatFind;
    Category.findById = origCatFindById;
    Category.findOne = origCatFindOne;
    Product.create = origProdCreate;
    Product.findOne = origProdFindOne;
    Product.findById = origProdFindById;
    DailyMenu.findOne = origDailyFindOne;
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Backend serving info test failed:', err);
    process.exit(1);
  });
