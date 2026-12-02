const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const adminRoot = path.resolve(__dirname, "..");
const backendRoot = path.resolve(adminRoot, "..", "bentobabu-backend");
const frontendRoot = path.resolve(adminRoot, "..", "bentobabu-frontend");

// Transpile utils/richTextHighlight.ts in-memory using installed TypeScript
const tsSrc = fs.readFileSync(path.join(adminRoot, "utils", "richTextHighlight.ts"), "utf8");
const jsCode = ts.transpileModule(tsSrc, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const mod = { exports: {} };
new Function("exports", "require", "module", jsCode)(mod.exports, require, mod);
const { applyHighlightToRange } = mod.exports;

const { sanitizeProductDescription } = require(path.join(
  backendRoot,
  "app",
  "utils",
  "sanitizeHtml.js"
));

// Minimal faithful DOM + Range shim for Node unit tests
function createMockDocument() {
  class MockNode {
    constructor(nodeType, nodeName) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.parentNode = null;
      this.childNodes = [];
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 && idx < this.parentNode.childNodes.length - 1
        ? this.parentNode.childNodes[idx + 1]
        : null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    appendChild(child) {
      if (child.nodeType === 11) {
        while (child.childNodes.length > 0) {
          this.appendChild(child.childNodes[0]);
        }
        return child;
      }
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.nodeType === 11) {
        while (newNode.childNodes.length > 0) {
          this.insertBefore(newNode.childNodes[0], refNode);
        }
        return newNode;
      }
      if (newNode.parentNode) {
        newNode.parentNode.removeChild(newNode);
      }
      const idx = this.childNodes.indexOf(refNode);
      if (idx === -1) return this.appendChild(newNode);
      newNode.parentNode = this;
      this.childNodes.splice(idx, 0, newNode);
      return newNode;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx > -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    get textContent() {
      return this.childNodes.map((c) => c.textContent).join("");
    }
  }

  class MockText extends MockNode {
    constructor(val) {
      super(3, "#text");
      this.nodeValue = val;
    }
    get length() {
      return this.nodeValue.length;
    }
    get textContent() {
      return this.nodeValue;
    }
    splitText(offset) {
      const rest = this.nodeValue.slice(offset);
      this.nodeValue = this.nodeValue.slice(0, offset);
      const next = new MockText(rest);
      if (this.parentNode) {
        this.parentNode.insertBefore(next, this.nextSibling);
      }
      return next;
    }
  }

  class MockElement extends MockNode {
    constructor(tagName) {
      super(1, tagName.toUpperCase());
      this.tagName = tagName.toUpperCase();
      this.className = "";
      this.ownerDocument = doc;
    }
    get innerHTML() {
      return this.childNodes
        .map((c) => {
          if (c.nodeType === 3) return c.nodeValue;
          const cls = c.className ? ` class="${c.className}"` : "";
          const tag = c.tagName.toLowerCase();
          return `<${tag}${cls}>${c.innerHTML}</${tag}>`;
        })
        .join("");
    }
  }

  class MockFragment extends MockNode {
    constructor() {
      super(11, "#document-fragment");
      this.ownerDocument = doc;
    }
  }

  function getLinearTextNodes(root) {
    const out = [];
    (function walk(n) {
      if (n.nodeType === 3) out.push(n);
      for (const ch of n.childNodes) walk(ch);
    })(root);
    return out;
  }

  function comparePos(nodeA, offA, nodeB, offB, root) {
    if (nodeA === nodeB) return offA - offB;
    const all = [];
    (function walk(n) {
      all.push(n);
      for (const ch of n.childNodes) walk(ch);
    })(root);
    return all.indexOf(nodeA) - all.indexOf(nodeB);
  }

  class MockRange {
    constructor() {
      this.startContainer = null;
      this.startOffset = 0;
      this.endContainer = null;
      this.endOffset = 0;
    }
    get collapsed() {
      return this.startContainer === this.endContainer && this.startOffset === this.endOffset;
    }
    get commonAncestorContainer() {
      let cur = this.startContainer;
      while (cur) {
        if (cur.contains(this.endContainer)) return cur;
        cur = cur.parentNode;
      }
      return this.startContainer;
    }
    setStart(node, offset) {
      this.startContainer = node;
      this.startOffset = offset;
    }
    setEnd(node, offset) {
      this.endContainer = node;
      this.endOffset = offset;
    }
    setStartBefore(node) {
      this.startContainer = node.parentNode;
      this.startOffset = node.parentNode.childNodes.indexOf(node);
    }
    setEndAfter(node) {
      this.endContainer = node.parentNode;
      this.endOffset = node.parentNode.childNodes.indexOf(node) + 1;
    }
    intersectsNode(node) {
      const root = this.commonAncestorContainer;
      const texts = getLinearTextNodes(root);
      const nodeIdx = texts.indexOf(node);
      if (nodeIdx === -1) return false;
      const startText =
        this.startContainer.nodeType === 3
          ? this.startContainer
          : getLinearTextNodes(this.startContainer)[this.startOffset] || texts[0];
      const endText =
        this.endContainer.nodeType === 3
          ? this.endContainer
          : getLinearTextNodes(this.endContainer)[Math.max(0, this.endOffset - 1)] ||
            texts[texts.length - 1];
      const sIdx = texts.indexOf(startText);
      const eIdx = texts.indexOf(endText);
      return nodeIdx >= sIdx && nodeIdx <= eIdx;
    }
    extractContents() {
      const frag = new MockFragment();
      const ancestor = this.commonAncestorContainer;
      if (!ancestor) return frag;

      // Handle extraction within a container from (ancestor, 0) or (startText, 0)
      const texts = getLinearTextNodes(ancestor);
      const toExtract = [];
      for (const t of texts) {
        const afterStart =
          this.startContainer === t
            ? this.startOffset < t.length
            : this.startContainer === ancestor
              ? texts.indexOf(t) >= this.startOffset
              : comparePos(this.startContainer, this.startOffset, t, 0, ancestor) <= 0;
        const beforeEnd =
          this.endContainer === t
            ? this.endOffset > 0
            : this.endContainer === ancestor
              ? this.endOffset >= ancestor.childNodes.length ||
                comparePos(t, t.length, ancestor.childNodes[this.endOffset], 0, ancestor) < 0
              : comparePos(t, t.length, this.endContainer, this.endOffset, ancestor) <= 0;
        if (afterStart && beforeEnd) {
          toExtract.push(t);
        }
      }
      if (toExtract.length === 0) return frag;

      // Extract top-level direct children of ancestor that only contain extracted text
      const childSnapshot = [...ancestor.childNodes];
      for (const ch of childSnapshot) {
        const chTexts = getLinearTextNodes(ch);
        if (chTexts.length > 0 && chTexts.every((t) => toExtract.includes(t))) {
          frag.appendChild(ch);
        }
      }
      return frag;
    }
  }

  const doc = {
    createElement: (tag) => new MockElement(tag),
    createTextNode: (val) => new MockText(val),
    createRange: () => new MockRange(),
    createTreeWalker: (root) => {
      const texts = getLinearTextNodes(root);
      let idx = -1;
      return {
        nextNode() {
          idx += 1;
          return idx < texts.length ? texts[idx] : null;
        },
      };
    },
  };
  return doc;
}

test("1. Highlighting a selected substring affects only that substring", () => {
  const doc = createMockDocument();
  const root = doc.createElement("div");
  const p = doc.createElement("p");
  const t = doc.createTextNode("Fresh organic quinoa bowl");
  p.appendChild(t);
  root.appendChild(p);

  const range = doc.createRange();
  range.setStart(t, 6); // "organic quinoa"
  range.setEnd(t, 20);

  const ok = applyHighlightToRange(root, range, "gold");
  assert.equal(ok, true);
  assert.equal(
    root.innerHTML,
    '<p>Fresh <mark class="bento-highlight-gold">organic quinoa</mark> bowl</p>'
  );
  assert.equal(sanitizeProductDescription(root.innerHTML), root.innerHTML);
});

test("2. Highlighting text with existing bold/italic formatting preserves tags", () => {
  const doc = createMockDocument();
  const root = doc.createElement("div");
  const p = doc.createElement("p");
  const t1 = doc.createTextNode("Chef ");
  const b = doc.createElement("b");
  const tBold = doc.createTextNode("special ");
  const i = doc.createElement("i");
  const tItalic = doc.createTextNode("bowl");
  i.appendChild(tItalic);
  b.appendChild(tBold);
  b.appendChild(i);
  p.appendChild(t1);
  p.appendChild(b);
  root.appendChild(p);

  const range = doc.createRange();
  range.setStart(tBold, 0);
  range.setEnd(tItalic, 4);

  const ok = applyHighlightToRange(root, range, "green");
  assert.equal(ok, true);
  assert.equal(
    root.innerHTML,
    '<p>Chef <b><mark class="bento-highlight-green">special </mark><i><mark class="bento-highlight-green">bowl</mark></i></b></p>'
  );
  assert.equal(sanitizeProductDescription(root.innerHTML), root.innerHTML);
});

test("3. Highlighting across paragraphs and lists never wraps block tags inside <mark>", () => {
  const doc = createMockDocument();
  const root = doc.createElement("div");
  const p1 = doc.createElement("p");
  const t1 = doc.createTextNode("First paragraph");
  p1.appendChild(t1);
  const ul = doc.createElement("ul");
  const li = doc.createElement("li");
  const t2 = doc.createTextNode("List item");
  li.appendChild(t2);
  ul.appendChild(li);
  root.appendChild(p1);
  root.appendChild(ul);

  const range = doc.createRange();
  range.setStart(t1, 6); // "paragraph"
  range.setEnd(t2, 4); // "List"

  const ok = applyHighlightToRange(root, range, "amber");
  assert.equal(ok, true);
  assert.equal(
    root.innerHTML,
    '<p>First <mark class="bento-highlight-amber">paragraph</mark></p><ul><li><mark class="bento-highlight-amber">List</mark> item</li></ul>'
  );
  assert.equal(sanitizeProductDescription(root.innerHTML), root.innerHTML);
});

test("4. Re-coloring or clearing a highlighted substring splits cleanly without nested <mark>", () => {
  const doc = createMockDocument();
  const root = doc.createElement("div");
  const p = doc.createElement("p");
  const mark = doc.createElement("mark");
  mark.className = "bento-highlight-gold";
  const t = doc.createTextNode("fresh organic bowl");
  mark.appendChild(t);
  p.appendChild(mark);
  root.appendChild(p);

  // Re-color "organic" to green
  const range1 = doc.createRange();
  range1.setStart(t, 6);
  range1.setEnd(t, 13);
  assert.equal(applyHighlightToRange(root, range1, "green"), true);
  assert.equal(
    root.innerHTML,
    '<p><mark class="bento-highlight-gold">fresh </mark><mark class="bento-highlight-green">organic</mark><mark class="bento-highlight-gold"> bowl</mark></p>'
  );

  // Clear highlight on "organic"
  const greenText = p.childNodes[1].firstChild;
  const range2 = doc.createRange();
  range2.setStart(greenText, 0);
  range2.setEnd(greenText, 7);
  assert.equal(applyHighlightToRange(root, range2, "none"), true);
  assert.equal(
    root.innerHTML,
    '<p><mark class="bento-highlight-gold">fresh </mark>organic<mark class="bento-highlight-gold"> bowl</mark></p>'
  );
});

test("5. RichTextEditor preserves selection across toolbar clicks and ProductDescription renders highlights", () => {
  const editorSrc = fs.readFileSync(
    path.join(adminRoot, "components", "ui", "RichTextEditor.tsx"),
    "utf8"
  );
  const descSrc = fs.readFileSync(
    path.join(frontendRoot, "components", "product", "ProductDescription.tsx"),
    "utf8"
  );

  assert.ok(editorSrc.includes("applyHighlightToRange"), "RichTextEditor must use applyHighlightToRange");
  assert.ok(editorSrc.includes("savedRangeRef"), "RichTextEditor must preserve selection across toolbar clicks");
  assert.ok(editorSrc.includes("onMouseDown={(e) => e.preventDefault()}"), "Highlight options must not steal focus");
  assert.ok(descSrc.includes(".bento-product-description mark.bento-highlight-gold"), "ProductDescription must style gold highlights");
  assert.ok(descSrc.includes(".bento-product-description mark.bento-highlight-green"), "ProductDescription must style green highlights");
  assert.ok(descSrc.includes(".bento-product-description mark.bento-highlight-amber"), "ProductDescription must style amber highlights");
});
