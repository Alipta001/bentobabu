process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const assert = require('assert');
const ProductController = require('../app/controllers/productController');
const CategoryController = require('../app/controllers/categoryController');
const { Product, Category, DailyMenu } = require('../app/models');

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    set(key, val) {
      headers[key.toLowerCase()] = val;
      return this;
    },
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

function chainableQuery(result) {
  const q = {
    sort() { return q; },
    select() { return q; },
    skip() { return q; },
    limit() { return q; },
    populate() { return q; },
    lean: async () => result,
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return q;
}

async function runTests() {
  const origProductFind = Product.find;
  const origProductFindOne = Product.findOne;
  const origProductCount = Product.countDocuments;
  const origCategoryFind = Category.find;
  const origDailyMenuFindOne = DailyMenu.findOne;

  try {
    const sampleProduct = {
      _id: '507f1f77bcf86cd799439011',
      name: 'Sample Bento',
      slug: 'sample-bento',
      isActive: true,
      isAvailable: true,
      isSignatureItem: false,
      category: { _id: '507f1f77bcf86cd799439012', name: 'Bowls', slug: 'bowls' },
      categories: [{ _id: '507f1f77bcf86cd799439012', name: 'Bowls', slug: 'bowls' }],
      toObject() {
        return { ...this };
      },
    };
    const sampleCategory = {
      _id: '507f1f77bcf86cd799439012',
      name: 'Bowls',
      slug: 'bowls',
      isActive: true,
    };

    Product.find = () => chainableQuery([sampleProduct]);
    Product.findOne = () => chainableQuery(sampleProduct);
    Product.countDocuments = async () => 1;
    Category.find = () => chainableQuery([sampleCategory]);
    DailyMenu.findOne = () => chainableQuery(null);

    const PUBLIC_HEADER = 'public, max-age=30, stale-while-revalidate=60';
    const BYPASS_HEADER = 'private, no-store';

    // 1. Public product list
    {
      const res = createMockRes();
      await ProductController.getProducts({ query: {}, headers: {} }, res, (e) => { throw e; });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.headers['cache-control'], PUBLIC_HEADER);
    }

    // 2. Public featured products
    {
      const res = createMockRes();
      await ProductController.getFeaturedProducts({ query: {}, headers: {} }, res, (e) => { throw e; });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.headers['cache-control'], PUBLIC_HEADER);
    }

    // 3. Public product details
    {
      const res = createMockRes();
      await ProductController.getProductBySlug(
        { params: { slug: 'sample-bento' }, query: {}, headers: {} },
        res,
        (e) => { throw e; }
      );
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.headers['cache-control'], PUBLIC_HEADER);
    }

    // 4. Public categories
    {
      const res = createMockRes();
      await CategoryController.getCategories({ query: {}, headers: {} }, res, (e) => { throw e; });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.headers['cache-control'], PUBLIC_HEADER);
    }

    // 5-8. Product bypass conditions
    for (const reqOverride of [
      { query: { includeInactive: 'true' }, headers: {} },
      { query: { allStatus: 'true' }, headers: {} },
      { query: { skipCache: 'true' }, headers: {} },
      { query: {}, headers: { 'x-skip-cache': 'true' } },
    ]) {
      const resList = createMockRes();
      await ProductController.getProducts(reqOverride, resList, (e) => { throw e; });
      assert.strictEqual(resList.headers['cache-control'], BYPASS_HEADER);

      const resFeatured = createMockRes();
      await ProductController.getFeaturedProducts(reqOverride, resFeatured, (e) => { throw e; });
      assert.strictEqual(resFeatured.headers['cache-control'], BYPASS_HEADER);

      const resSlug = createMockRes();
      await ProductController.getProductBySlug(
        { params: { slug: 'sample-bento' }, ...reqOverride },
        resSlug,
        (e) => { throw e; }
      );
      assert.strictEqual(resSlug.headers['cache-control'], BYPASS_HEADER);
    }

    // 9. Category bypass conditions
    for (const reqOverride of [
      { query: { includeInactive: 'true' }, headers: {} },
      { query: { allStatus: 'true' }, headers: {} },
      { query: { skipCache: 'true' }, headers: {} },
      { query: {}, headers: { 'x-skip-cache': 'true' } },
    ]) {
      const resCat = createMockRes();
      await CategoryController.getCategories(reqOverride, resCat, (e) => { throw e; });
      assert.strictEqual(resCat.headers['cache-control'], BYPASS_HEADER);
    }

    console.log('ALL PUBLIC CACHE HEADER TESTS PASSED! ✓');
  } finally {
    Product.find = origProductFind;
    Product.findOne = origProductFindOne;
    Product.countDocuments = origProductCount;
    Category.find = origCategoryFind;
    DailyMenu.findOne = origDailyMenuFindOne;
  }
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
