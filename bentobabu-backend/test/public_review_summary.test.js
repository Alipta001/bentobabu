process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const assert = require('assert');
const ReviewController = require('../app/controllers/reviewController');
const { Review } = require('../app/models');
const reviewRoutes = require('../app/routes/reviewRoutes');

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

async function runTests() {
  const origAggregate = Review.aggregate;

  try {
    // 1. Route check: public GET /summary exists without authentication
    const summaryLayer = reviewRoutes.stack.find(
      (layer) => layer.route && layer.route.path === '/summary' && layer.route.methods.get
    );
    assert.ok(summaryLayer, 'GET /summary route must be registered');
    assert.strictEqual(summaryLayer.route.stack.length, 1, 'GET /summary must be public (no auth middleware)');

    // 2. Multiple approved reviews: verifies $match status === APPROVED and zero PII
    {
      let capturedPipeline = null;
      Review.aggregate = async (pipeline) => {
        capturedPipeline = pipeline;
        const match = pipeline[0].$match;
        const approvedOnly = [
          { rating: 5, status: 'APPROVED' },
          { rating: 4, status: 'APPROVED' },
          { rating: 5, status: 'APPROVED' },
          { rating: null, status: 'APPROVED' },
          { status: 'APPROVED' },
          { rating: 0, status: 'APPROVED' },
          { rating: 6, status: 'APPROVED' },
          { rating: 1, status: 'PENDING' },
          { rating: 1, status: 'REJECTED' },
          { rating: 1, status: 'HIDDEN' },
        ].filter(
          (r) =>
            r.status === match.status &&
            typeof r.rating === 'number' &&
            r.rating >= match.rating.$gte &&
            r.rating <= match.rating.$lte
        );

        const totalReviews = approvedOnly.length;
        const sum = approvedOnly.reduce((acc, r) => acc + r.rating, 0);
        return [{ _id: null, totalReviews, averageRating: sum / totalReviews }];
      };

      const res = createMockRes();
      await ReviewController.getPublicSummary({}, res, (e) => { throw e; });

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.deepStrictEqual(capturedPipeline[0], {
        $match: { status: 'APPROVED', rating: { $gte: 1, $lte: 5 } },
      });
      assert.deepStrictEqual(Object.keys(res.body.data).sort(), ['averageRating', 'totalReviews']);
      assert.strictEqual(res.body.data.totalReviews, 3);
      assert.strictEqual(res.body.data.averageRating, 4.7);
      console.log('✓ Test 1 PASS: Approved-only & valid-rating aggregation + zero PII verified');
    }

    // 3. Zero approved reviews handled safely
    {
      Review.aggregate = async () => [];
      const res = createMockRes();
      await ReviewController.getPublicSummary({}, res, (e) => { throw e; });

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.data.totalReviews, 0);
      assert.strictEqual(res.body.data.averageRating, 0);
      console.log('✓ Test 2 PASS: Zero-review state returns 0 average and 0 count');
    }

    // 4. DB failure forwarded to next(error)
    {
      const simErr = new Error('Simulated DB error');
      Review.aggregate = async () => { throw simErr; };
      let caught = null;
      await ReviewController.getPublicSummary({}, createMockRes(), (e) => { caught = e; });
      assert.strictEqual(caught, simErr);
      console.log('✓ Test 3 PASS: DB failure forwarded to error handler');
    }

    console.log('\nALL PUBLIC REVIEW SUMMARY TESTS PASSED! ✓');
  } finally {
    Review.aggregate = origAggregate;
  }
}

runTests().catch((err) => {
  console.error('PUBLIC REVIEW SUMMARY TEST FAILURE:', err);
  process.exit(1);
});
