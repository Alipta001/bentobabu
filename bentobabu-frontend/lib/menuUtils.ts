export interface IdentifiableProduct {
  id?: string;
  _id?: string;
}

/**
 * Returns the canonical product identifier (preferring `id`, falling back to `_id`).
 */
export function getCanonicalProductId(product: IdentifiableProduct): string {
  return String(product.id || product._id || "").trim();
}

/**
 * Deduplicates a product list by canonical product ID while preserving order.
 * Products with similar names but distinct IDs are kept as separate items.
 */
export function deduplicateProductsById<T extends IdentifiableProduct>(products: T[]): T[] {
  const seen = new Set<string>();
  const deduplicated: T[] = [];

  for (const product of products) {
    const canonicalId = getCanonicalProductId(product);
    if (!canonicalId) {
      deduplicated.push(product);
      continue;
    }
    if (seen.has(canonicalId)) {
      continue;
    }
    seen.add(canonicalId);
    deduplicated.push(product);
  }

  return deduplicated;
}

export interface RelatableProduct extends IdentifiableProduct {
  slug?: string;
  name?: string;
  description?: string;
  categoryIds?: string[];
  ingredients?: string[];
  tags?: string[];
  dietaryTags?: string[];
  dietary?: string;
  isAvailable?: boolean;
  isBestseller?: boolean;
  isFeatured?: boolean;
}

const RECOMMENDATION_STOPWORDS = new Set([
  "and", "the", "with", "for", "from", "into", "over", "our", "your",
  "this", "that", "fresh", "made", "served", "bowl", "style", "classic",
]);

function extractKeywords(text?: string): Set<string> {
  if (!text || typeof text !== "string") return new Set();
  const plain = text.replace(/<[^>]+>/g, " ").toLowerCase();
  const tokens = plain.split(/[^a-z0-9]+/).filter(
    (t) => t.length >= 3 && !RECOMMENDATION_STOPWORDS.has(t)
  );
  return new Set(tokens);
}

function normalizeStringList(items?: string[]): Set<string> {
  if (!Array.isArray(items)) return new Set();
  return new Set(
    items
      .map((s) => (typeof s === "string" ? s.trim().toLowerCase() : ""))
      .filter(Boolean)
  );
}

/**
 * Selects genuinely relevant products for "You May Also Enjoy" using
 * shared categories, ingredients, tags, and name/description keywords.
 * Unrelated products (score === 0) are never included just to fill slots.
 */
export function selectRelatedProducts<T extends RelatableProduct>(
  currentProduct: RelatableProduct,
  candidates: T[],
  limit = 8
): T[] {
  const currentId = getCanonicalProductId(currentProduct);
  const currentSlug = (currentProduct.slug || "").trim().toLowerCase();

  const currentCats = normalizeStringList(currentProduct.categoryIds);
  const currentIngredients = normalizeStringList(currentProduct.ingredients);
  const currentTags = new Set([
    ...normalizeStringList(currentProduct.tags),
    ...normalizeStringList(currentProduct.dietaryTags),
  ]);
  const currentNameTokens = extractKeywords(currentProduct.name);
  const currentDescTokens = extractKeywords(currentProduct.description);

  const uniqueCandidates = deduplicateProductsById(candidates);
  const scored: Array<{ product: T; score: number }> = [];

  for (const candidate of uniqueCandidates) {
    const candidateId = getCanonicalProductId(candidate);
    const candidateSlug = (candidate.slug || "").trim().toLowerCase();
    if (
      (currentId && candidateId === currentId) ||
      (currentSlug && candidateSlug === currentSlug)
    ) {
      continue;
    }

    let score = 0;

    // 1. Shared categories (strongest signal)
    const candCats = normalizeStringList(candidate.categoryIds);
    for (const cat of candCats) {
      if (currentCats.has(cat)) score += 10;
    }

    // 2. Shared ingredients
    const candIngredients = normalizeStringList(candidate.ingredients);
    for (const ing of candIngredients) {
      if (currentIngredients.has(ing)) score += 4;
    }

    // 3. Shared tags / dietaryTags
    const candTags = new Set([
      ...normalizeStringList(candidate.tags),
      ...normalizeStringList(candidate.dietaryTags),
    ]);
    for (const tag of candTags) {
      if (currentTags.has(tag)) score += 2;
    }

    // 4. Shared name & description keywords
    const candNameTokens = extractKeywords(candidate.name);
    for (const tok of candNameTokens) {
      if (currentNameTokens.has(tok)) score += 3;
      else if (currentDescTokens.has(tok)) score += 1;
    }

    const candDescTokens = extractKeywords(candidate.description);
    for (const tok of candDescTokens) {
      if (currentNameTokens.has(tok) || currentDescTokens.has(tok)) {
        score += 1;
      }
    }

    // Never include unrelated products just to fill the carousel
    if (score <= 0) continue;

    // Minor tie-breaker for matching dietary preference when already relevant
    if (currentProduct.dietary && candidate.dietary === currentProduct.dietary) {
      score += 0.5;
    }

    scored.push({ product: candidate, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const availDiff = Number(b.product.isAvailable !== false) - Number(a.product.isAvailable !== false);
    if (availDiff !== 0) return availDiff;
    const featDiff =
      Number(Boolean(b.product.isBestseller || b.product.isFeatured)) -
      Number(Boolean(a.product.isBestseller || a.product.isFeatured));
    return featDiff;
  });

  return scored.slice(0, limit).map((entry) => entry.product);
}
