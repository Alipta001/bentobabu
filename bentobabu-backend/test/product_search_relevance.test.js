const assert = require('assert');
const ProductController = require('../app/controllers/productController');

console.log('Running BentoBabu Product Search Relevance Tests...\n');

const sampleProducts = [
  {
    _id: '1',
    name: 'Grilled Chicken Quinoa Bowl',
    description: '<p>Char-grilled herb chicken breast over fluffy quinoa, avocado, and roasted peppers.</p>',
    ingredients: ['Chicken Breast', 'Quinoa', 'Avocado', 'Bell Pepper'],
    category: { name: 'Protein Bowls', slug: 'protein-bowls' },
    categories: [{ name: 'Protein Bowls', slug: 'protein-bowls' }],
    dietaryTags: ['NON_VEG'],
    mealTypes: ['lunch', 'dinner'],
  },
  {
    _id: '2',
    name: 'Avocado Toast Deluxe',
    description: '<p>Sourdough topped with smashed Hass avocado and poached egg.</p>',
    ingredients: ['Sourdough', 'Avocado', 'Egg'],
    category: { name: 'Breakfast', slug: 'breakfast' },
    categories: [{ name: 'Breakfast', slug: 'breakfast' }],
    dietaryTags: ['EGG'],
    mealTypes: ['breakfast'],
  },
  {
    _id: '3',
    name: 'Berry Blast Smoothie',
    description: '<p>Fresh blueberries, strawberries, and almond milk.</p>',
    ingredients: ['Blueberry', 'Strawberry', 'Almond Milk'],
    category: { name: 'Smoothies', slug: 'smoothies' },
    categories: [{ name: 'Smoothies', slug: 'smoothies' }],
    dietaryTags: ['VEGAN'],
    mealTypes: ['snack'],
  },
  {
    _id: '4',
    name: 'Spicy Paneer Tikka Wrap',
    description: '<p>Smoky cottage cheese wrapped with mint chutney and crunchy slaw.</p>',
    ingredients: ['Paneer', 'Whole Wheat Tortilla', 'Mint Chutney'],
    category: { name: 'Wraps', slug: 'wraps' },
    categories: [{ name: 'Wraps', slug: 'wraps' }],
    dietaryTags: ['VEG'],
    mealTypes: ['lunch'],
  },
];

// 1. Partial & case-insensitive name match
{
  const res = ProductController.searchAndRankProducts(sampleProducts, 'quinoa');
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0]._id, '1');
}

// 2. Non-contiguous multi-word token match
{
  const res = ProductController.searchAndRankProducts(sampleProducts, 'grilled bowl');
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0]._id, '1');
}

// 3. Minor typo tolerance (e.g. "avacado", "chiken")
{
  const resAvacado = ProductController.searchAndRankProducts(sampleProducts, 'avacado');
  assert.ok(resAvacado.length >= 2, 'Typo "avacado" should match avocado items');
  assert.strictEqual(resAvacado[0]._id, '2', 'Name match ("Avocado Toast Deluxe") should outrank description/ingredient match');

  const resChiken = ProductController.searchAndRankProducts(sampleProducts, 'chiken');
  assert.strictEqual(resChiken.length, 1);
  assert.strictEqual(resChiken[0]._id, '1');
}

// 4. Ingredient matching ("sourdough" or "mint chutney")
{
  const resIng = ProductController.searchAndRankProducts(sampleProducts, 'sourdough');
  assert.strictEqual(resIng.length, 1);
  assert.strictEqual(resIng[0]._id, '2');
}

// 5. Category name matching ("smoothies" / "wraps")
{
  const resCat = ProductController.searchAndRankProducts(sampleProducts, 'wraps');
  assert.strictEqual(resCat.length, 1);
  assert.strictEqual(resCat[0]._id, '4');
}

// 6. Relevance ordering: exact/strong name match beats description/ingredient match
{
  const res = ProductController.searchAndRankProducts(sampleProducts, 'avocado');
  assert.strictEqual(res[0]._id, '2', 'Avocado in name should rank above Avocado in ingredients/description');
  assert.strictEqual(res[1]._id, '1');
}

// 7. No-match query returns empty array
{
  const res = ProductController.searchAndRankProducts(sampleProducts, 'zzzznotfound');
  assert.strictEqual(res.length, 0);
}

console.log('PASS: Product search relevance test suite passed.');
process.exit(0);
