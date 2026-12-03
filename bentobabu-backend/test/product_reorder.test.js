process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const assert = require('assert');
const mongoose = require('mongoose');
const { Product, DailyMenu } = require('../app/models');
const ProductController = require('../app/controllers/productController');
const productRoutes = require('../app/routes/productRoutes');

async function runTests() {
  console.log('Running BentoBabu Manual Product Ordering Tests...\n');

  // 1. Verify Product schema has displayOrder field (default: null, index: true)
  {
    const pathSpec = Product.schema.path('displayOrder');
    assert.ok(pathSpec, 'Product schema must define displayOrder');
    assert.strictEqual(pathSpec.options.default, null);
    assert.strictEqual(pathSpec.options.index, true);
    console.log('✓ PASS: Product schema defines displayOrder with default: null and index: true');
  }

  // 2. Verify PATCH /reorder route is registered before PATCH /:id with authenticate + authorize('ADMIN')
  {
    const patchLayers = productRoutes.stack.filter(
      (layer) => layer.route && layer.route.methods.patch
    );
    const paths = patchLayers.map((l) => l.route.path);
    const reorderIdx = paths.indexOf('/reorder');
    const idIdx = paths.indexOf('/:id');
    assert.ok(reorderIdx !== -1, 'PATCH /reorder route must exist');
    assert.ok(reorderIdx < idIdx, 'PATCH /reorder must precede PATCH /:id');
    assert.ok(patchLayers[reorderIdx].route.stack.length >= 3, 'PATCH /reorder must use auth + role middleware');
    console.log('✓ PASS: PATCH /reorder route precedes PATCH /:id with admin auth middleware');
  }

  // 3. Verify reorderProducts validation & bulkWrite persistence
  {
    const id1 = new mongoose.Types.ObjectId().toString();
    const id2 = new mongoose.Types.ObjectId().toString();
    const id3 = new mongoose.Types.ObjectId().toString();
    const id4 = new mongoose.Types.ObjectId().toString();

    const store = [
      { _id: new mongoose.Types.ObjectId(id1), name: 'Oats Smoothie', displayOrder: 1 },
      { _id: new mongoose.Types.ObjectId(id2), name: 'Banana Sandwich', displayOrder: 2 },
      { _id: new mongoose.Types.ObjectId(id3), name: 'Fruit Box', displayOrder: 3 },
      { _id: new mongoose.Types.ObjectId(id4), name: 'Chocolate Smoothie', displayOrder: 4 },
    ];

    const origFind = Product.find;
    const origBulkWrite = Product.bulkWrite;

    let capturedOps = null;
    let bulkWriteCalls = 0;
    Product.find = () => ({
      select: () => ({
        sort: () => ({
          lean: async () => store,
        }),
      }),
    });
    Product.bulkWrite = async (ops) => {
      bulkWriteCalls += 1;
      capturedOps = ops;
      return { ok: 1 };
    };

    try {
      const makeRes = () => {
        const res = { statusCode: 200, body: null };
        res.status = (code) => {
          res.statusCode = code;
          return res;
        };
        res.json = (payload) => {
          res.body = payload;
          return res;
        };
        return res;
      };

      // Empty / malformed orderedIds rejected without bulkWrite
      for (const badBody of [{}, { orderedIds: [] }, { orderedIds: 'bad' }]) {
        const emptyRes = makeRes();
        await ProductController.reorderProducts({ body: badBody }, emptyRes, (e) => {
          throw e;
        });
        assert.strictEqual(emptyRes.statusCode, 400);
      }

      // Invalid ObjectId rejected without bulkWrite
      const badRes = makeRes();
      await ProductController.reorderProducts({ body: { orderedIds: ['not-an-id'] } }, badRes, (e) => {
        throw e;
      });
      assert.strictEqual(badRes.statusCode, 400);

      // Duplicate IDs rejected without bulkWrite
      const dupRes = makeRes();
      await ProductController.reorderProducts(
        { body: { orderedIds: [id1, id1, id2, id3] } },
        dupRes,
        (e) => {
          throw e;
        }
      );
      assert.strictEqual(dupRes.statusCode, 400);
      assert.ok(dupRes.body.message.includes('Duplicate'));

      // Partially nonexistent IDs rejected without bulkWrite
      const nonexistentId = new mongoose.Types.ObjectId().toString();
      const missingRes = makeRes();
      await ProductController.reorderProducts(
        { body: { orderedIds: [id1, id2, nonexistentId] } },
        missingRes,
        (e) => {
          throw e;
        }
      );
      assert.strictEqual(missingRes.statusCode, 400);
      assert.ok(missingRes.body.message.includes('do not exist'));

      assert.strictEqual(bulkWriteCalls, 0, 'Rejected requests must never call Product.bulkWrite');

      // Move Chocolate Smoothie (id4) up before Fruit Box (id3)
      const okRes = makeRes();
      await ProductController.reorderProducts(
        { body: { orderedIds: [id1, id2, id4, id3] } },
        okRes,
        (e) => {
          throw e;
        }
      );
      assert.strictEqual(okRes.statusCode, 200);
      assert.strictEqual(okRes.body.success, true);
      assert.strictEqual(bulkWriteCalls, 1);
      assert.strictEqual(capturedOps.length, 4);
      assert.strictEqual(capturedOps[0].updateOne.filter._id.toString(), id1);
      assert.strictEqual(capturedOps[0].updateOne.update.$set.displayOrder, 1);
      assert.strictEqual(capturedOps[2].updateOne.filter._id.toString(), id4);
      assert.strictEqual(capturedOps[2].updateOne.update.$set.displayOrder, 3);
      assert.strictEqual(capturedOps[3].updateOne.filter._id.toString(), id3);
      assert.strictEqual(capturedOps[3].updateOne.update.$set.displayOrder, 4);
      console.log('✓ PASS: reorderProducts validates input and persists 1-based displayOrder via bulkWrite');

      // Failed bulkWrite delegates to error handler without returning 200
      Product.bulkWrite = async () => {
        throw new Error('DB write failed');
      };
      let nextErr = null;
      await ProductController.reorderProducts(
        { body: { orderedIds: [id1, id2, id4, id3] } },
        makeRes(),
        (err) => {
          nextErr = err;
        }
      );
      assert.ok(nextErr && nextErr.message === 'DB write failed');
      console.log('✓ PASS: Failed bulkWrite passes error cleanly to next(error)');
    } finally {
      Product.find = origFind;
      Product.bulkWrite = origBulkWrite;
    }
  }

  // 4. Verify getProducts sorts by displayOrder for default and popularity views
  {
    const origFind = Product.find;
    const origCount = Product.countDocuments;
    const origDaily = DailyMenu.findOne;

    const capturedSorts = [];
    Product.find = () => ({
      sort: (sortObj) => {
        capturedSorts.push(sortObj);
        return {
          skip: () => ({
            limit: () => ({
              populate: () => ({
                populate: () => ({
                  lean: async () => [],
                }),
              }),
            }),
          }),
        };
      },
    });
    Product.countDocuments = async () => 0;
    DailyMenu.findOne = () => ({ lean: async () => null });

    try {
      const makeRes = () => ({
        status() { return this; },
        json() { return this; },
      });

      await ProductController.getProducts({ query: { skipCache: 'true' }, headers: {} }, makeRes(), (e) => { throw e; });
      await ProductController.getProducts({ query: { skipCache: 'true', sortBy: 'popularity' }, headers: {} }, makeRes(), (e) => { throw e; });
      await ProductController.getProducts({ query: { skipCache: 'true', sortBy: 'price_low_to_high' }, headers: {} }, makeRes(), (e) => { throw e; });

      assert.deepStrictEqual(capturedSorts[0], { displayOrder: 1, createdAt: -1 });
      assert.deepStrictEqual(capturedSorts[1], { displayOrder: 1, isFeatured: -1, isBestseller: -1, createdAt: -1 });
      assert.deepStrictEqual(capturedSorts[2], { price: 1 });
      console.log('✓ PASS: getProducts sorts by displayOrder for default/popularity while preserving price sort');
    } finally {
      Product.find = origFind;
      Product.countDocuments = origCount;
      DailyMenu.findOne = origDaily;
    }
  }

  console.log('\nALL PRODUCT REORDERING TESTS PASSED! ✓');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
