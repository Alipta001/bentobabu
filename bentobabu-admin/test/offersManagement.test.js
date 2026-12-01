const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const adminRoot = path.resolve(__dirname, "..");

function read(relPath) {
  return fs.readFileSync(path.join(adminRoot, relPath), "utf8");
}

test("AdminOffer type includes optional imageUrl and isFeatured fields", () => {
  const typesSrc = read("types/index.ts");

  assert.match(typesSrc, /interface AdminOffer[\s\S]*imageUrl\?: string;/);
  assert.match(typesSrc, /interface AdminOffer[\s\S]*isFeatured\?: boolean;/);
});

test("Admin Offers page integrates MediaImageUpload, isFeatured toggle/badge, and preview", () => {
  const pageSrc = read("app/offers/page.tsx");

  assert.match(pageSrc, /import \{ MediaImageUpload \} from "@\/components\/media\/MediaImageUpload"/);
  assert.match(pageSrc, /folder="bentobabu\/offers"/);
  assert.match(pageSrc, /Featured Offer/);
  assert.match(pageSrc, /offer\.isFeatured/);
  assert.match(pageSrc, /Customer Card Preview/);
});
