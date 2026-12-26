process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { Product, Category, Media } = require('../app/models');
const ProductController = require('../app/controllers/productController');

function createRes() {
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

test('Product schema stores optional metaCatalogId on product and variants without breaking legacy docs', () => {
  const catId = new mongoose.Types.ObjectId();

  const legacyProd = new Product({
    name: 'Legacy Bowl',
    slug: 'legacy-bowl',
    description: 'Wholesome meal',
    category: catId,
    price: 199,
  });
  assert.equal(legacyProd.validateSync(), undefined);
  assert.equal(legacyProd.metaCatalogId, '');

  const chickenBento = new Product({
    name: 'Chicken Bento',
    slug: 'chicken-bento',
    description: 'High-protein meal',
    category: catId,
    price: 249,
    metaCatalogId: '  meal-1796309437819  ',
    hasVariants: true,
    variants: [
      { name: 'Regular', price: 249, metaCatalogId: 'meal-1796309437819' },
      { name: 'Large', price: 329 },
    ],
  });
  assert.equal(chickenBento.validateSync(), undefined);
  assert.equal(chickenBento.metaCatalogId, 'meal-1796309437819');
  assert.equal(chickenBento.variants[0].metaCatalogId, 'meal-1796309437819');
  assert.equal(chickenBento.variants[1].metaCatalogId, '');

  const invalidTooLong = new Product({
    name: 'Bad ID',
    slug: 'bad-id',
    description: 'Test',
    category: catId,
    price: 100,
    metaCatalogId: 'x'.repeat(121),
  });
  assert.ok(invalidTooLong.validateSync());
});

test('ProductController createProduct & updateProduct preserve existing metaCatalogId on partial edits and reject invalid values', async () => {
  const origCatFind = Category.find;
  const origCatFindOne = Category.findOne;
  const origProdFindOne = Product.findOne;
  const origProdFindById = Product.findById;
  const origProdCount = Product.countDocuments;
  const origProdCreate = Product.create;
  const origMediaUpdate = Media.updateMany;

  const catId = new mongoose.Types.ObjectId();
  const varId = new mongoose.Types.ObjectId();

  let storedProduct = {
    _id: new mongoose.Types.ObjectId(),
    name: 'Chicken Bento',
    slug: 'chicken-bento',
    description: 'Protein meal',
    category: catId,
    categories: [catId],
    price: 249,
    metaCatalogId: 'meal-1796309437819',
    hasVariants: true,
    variantLabel: 'Size',
    variants: [{ _id: varId, name: 'Regular', price: 249, isAvailable: true, sortOrder: 1, metaCatalogId: 'meal-1796309437819' }],
    populate: async function () { return this; },
    save: async function () { return this; },
  };

  Category.find = () => ({ select: () => ({ lean: async () => [{ _id: catId }] }) });
  Category.findOne = async () => ({ _id: catId, isActive: true });
  Product.findOne = (q) => {
    if (q?.displayOrder) {
      return { sort: () => ({ select: () => ({ lean: async () => ({ displayOrder: 1 }) }) }) };
    }
    return Promise.resolve(null);
  };
  Product.countDocuments = async () => 1;
  Product.findById = async () => storedProduct;
  Media.updateMany = async () => ({});

  let createdInput = null;
  Product.create = async (doc) => {
    createdInput = doc;
    return {
      ...doc,
      _id: new mongoose.Types.ObjectId(),
      populate: async function () { return this; },
    };
  };

  try {
    // 1. createProduct stores explicit metaCatalogId
    {
      const res = createRes();
      await ProductController.createProduct(
        {
          body: {
            name: 'Chicken Bento',
            description: 'Protein meal',
            category: catId.toString(),
            price: 249,
            metaCatalogId: ' meal-1796309437819 ',
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 201, JSON.stringify(res.body));
      assert.equal(createdInput.metaCatalogId, 'meal-1796309437819');
    }

    // 2. createProduct rejects non-string metaCatalogId with 400
    {
      const res = createRes();
      await ProductController.createProduct(
        {
          body: {
            name: 'Bad Bento',
            description: 'Protein meal',
            category: catId.toString(),
            price: 249,
            metaCatalogId: { $ne: '' },
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 400);
    }

    // 3. Partial updateProduct without metaCatalogId preserves existing product and variant IDs
    {
      const res = createRes();
      await ProductController.updateProduct(
        {
          params: { id: storedProduct._id.toString() },
          body: {
            price: 259,
            variants: [{ _id: varId.toString(), name: 'Regular', price: 259 }],
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 200);
      assert.equal(storedProduct.metaCatalogId, 'meal-1796309437819');
      assert.equal(storedProduct.variants[0].metaCatalogId, 'meal-1796309437819');
    }
  } finally {
    Category.find = origCatFind;
    Category.findOne = origCatFindOne;
    Product.findOne = origProdFindOne;
    Product.findById = origProdFindById;
    Product.countDocuments = origProdCount;
    Product.create = origProdCreate;
    Media.updateMany = origMediaUpdate;
  }
});
