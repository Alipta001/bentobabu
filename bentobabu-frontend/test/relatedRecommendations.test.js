const assert = require("assert");
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

function loadTsModule(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", transpiled.outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const { selectRelatedProducts } = loadTsModule(
  path.resolve(__dirname, "../lib/menuUtils.ts")
);

console.log("Running BentoBabu Related Recommendations Tests...\n");

const currentRiceBowl = {
  id: "prod_teriyaki_bowl",
  slug: "teriyaki-chicken-rice-bowl",
  name: "Teriyaki Chicken Rice Bowl",
  description: "<p>Grilled chicken glazed in teriyaki sauce over steamed jasmine rice and edamame.</p>",
  categoryIds: ["cat_rice_bowls"],
  ingredients: ["Chicken", "Jasmine Rice", "Edamame", "Sesame Seeds"],
  tags: ["high-protein", "NON_VEG"],
  dietary: "non-vegetarian",
};

const candidates = [
  currentRiceBowl,
  {
    id: "prod_teriyaki_bowl", // duplicate id
    slug: "teriyaki-chicken-rice-bowl",
    name: "Teriyaki Chicken Rice Bowl",
    categoryIds: ["cat_rice_bowls"],
  },
  {
    id: "prod_berry_smoothie",
    slug: "berry-blast-smoothie",
    name: "Berry Blast Smoothie",
    description: "Refreshing mixed berries blended with almond milk.",
    categoryIds: ["cat_smoothies"],
    ingredients: ["Blueberry", "Strawberry", "Almond Milk"],
    tags: ["VEGAN"],
    dietary: "vegan",
  },
  {
    id: "prod_mango_smoothie",
    slug: "mango-chia-smoothie",
    name: "Mango Chia Smoothie",
    description: "Sweet mango with chia seeds.",
    categoryIds: ["cat_smoothies"],
    ingredients: ["Mango", "Chia Seeds"],
    tags: ["VEGAN"],
    dietary: "vegan",
  },
  {
    id: "prod_katsu_bowl",
    slug: "crispy-chicken-katsu-bowl",
    name: "Crispy Chicken Katsu Rice Bowl",
    description: "Crispy chicken cutlet over steamed jasmine rice.",
    categoryIds: ["cat_rice_bowls"],
    ingredients: ["Chicken", "Jasmine Rice", "Cabbage"],
    tags: ["high-protein", "NON_VEG"],
    dietary: "non-vegetarian",
  },
  {
    id: "prod_tofu_rice_bowl",
    slug: "sesame-tofu-rice-bowl",
    name: "Sesame Tofu Rice Bowl",
    description: "Roasted tofu with edamame and sesame seeds.",
    categoryIds: ["cat_rice_bowls"],
    ingredients: ["Tofu", "Edamame", "Sesame Seeds"],
    tags: ["VEGAN"],
    dietary: "vegan",
  },
  {
    id: "prod_chicken_salad",
    slug: "grilled-chicken-quinoa-salad",
    name: "Grilled Chicken Quinoa Salad",
    description: "High protein grilled chicken salad.",
    categoryIds: ["cat_salads"],
    ingredients: ["Chicken", "Quinoa"],
    tags: ["high-protein"],
    dietary: "non-vegetarian",
  },
];

const related = selectRelatedProducts(currentRiceBowl, candidates, 8);

// 1. Excludes current product and duplicates
assert.strictEqual(
  related.some((p) => p.id === currentRiceBowl.id),
  false,
  "Current product must not appear in recommendations"
);

// 2. Excludes unrelated smoothies (no shared category, ingredient, tag, or keyword)
assert.strictEqual(
  related.some((p) => p.id === "prod_berry_smoothie" || p.id === "prod_mango_smoothie"),
  false,
  "Unrelated smoothies must not be included just to fill the carousel"
);

// 3. Prioritizes strongest matches first (shared category + ingredients + tags + keywords)
assert.strictEqual(related.length, 3, "Should return only the 3 relevant products");
assert.strictEqual(
  related[0].id,
  "prod_katsu_bowl",
  "Same category + shared ingredients + tags + keywords should rank first"
);
assert.strictEqual(
  related[1].id,
  "prod_tofu_rice_bowl",
  "Same category + shared ingredients should rank ahead of different-category match"
);
assert.strictEqual(
  related[2].id,
  "prod_chicken_salad",
  "Shared ingredient/tag/keyword in another category should still be included below same-category matches"
);

console.log("PASS: Related recommendations test suite passed.");
