export type HighlightColor = "none" | "gold" | "green" | "amber";

function findAncestorMark(node: Node | null, root: HTMLElement): HTMLElement | null {
  let curr: Node | null = node;
  while (curr && curr !== root) {
    if (curr.nodeType === 1 && curr.nodeName === "MARK") {
      return curr as HTMLElement;
    }
    curr = curr.parentNode;
  }
  return null;
}

function hasVisibleText(fragment: DocumentFragment): boolean {
  return (fragment.textContent || "").length > 0;
}

/**
 * Splits `markEl` around `targetText` so `targetText` (along with any inline
 * formatting wrappers between `markEl` and `targetText`) is cleanly unwrapped
 * without disturbing surrounding highlighted text or block structure.
 */
function unwrapTextFromMark(targetText: Text, markEl: HTMLElement, doc: Document): void {
  const markClass = markEl.className;

  const beforeRange = doc.createRange();
  beforeRange.setStart(markEl, 0);
  beforeRange.setEnd(targetText, 0);
  const beforeFrag = beforeRange.extractContents();

  const afterRange = doc.createRange();
  afterRange.setStart(targetText, targetText.length);
  afterRange.setEnd(markEl, markEl.childNodes.length);
  const afterFrag = afterRange.extractContents();

  const parent = markEl.parentNode;
  if (!parent) return;

  if (hasVisibleText(beforeFrag)) {
    const beforeMark = doc.createElement("mark");
    if (markClass) beforeMark.className = markClass;
    beforeMark.appendChild(beforeFrag);
    parent.insertBefore(beforeMark, markEl);
  }

  while (markEl.firstChild) {
    parent.insertBefore(markEl.firstChild, markEl);
  }

  if (hasVisibleText(afterFrag)) {
    const afterMark = doc.createElement("mark");
    if (markClass) afterMark.className = markClass;
    afterMark.appendChild(afterFrag);
    parent.insertBefore(afterMark, markEl.nextSibling);
  }

  parent.removeChild(markEl);
}

function collectIntersectingTextNodes(
  root: HTMLElement,
  range: Range
): Array<{ node: Text; start: number; end: number }> {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const results: Array<{ node: Text; start: number; end: number }> = [];

  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const len = textNode.nodeValue ? textNode.nodeValue.length : 0;
    if (len > 0 && range.intersectsNode(textNode)) {
      const start = textNode === range.startContainer ? range.startOffset : 0;
      const end = textNode === range.endContainer ? range.endOffset : len;
      if (start < end) {
        results.push({ node: textNode, start, end });
      }
    }
    current = walker.nextNode();
  }

  return results;
}

function mergeAdjacentMarks(markEl: HTMLElement): HTMLElement {
  let current = markEl;
  const prev = current.previousSibling;
  if (prev && prev.nodeType === 1 && prev.nodeName === "MARK" && (prev as HTMLElement).className === current.className) {
    const prevMark = prev as HTMLElement;
    while (current.firstChild) {
      prevMark.appendChild(current.firstChild);
    }
    current.parentNode?.removeChild(current);
    current = prevMark;
  }

  const next = current.nextSibling;
  if (next && next.nodeType === 1 && next.nodeName === "MARK" && (next as HTMLElement).className === current.className) {
    const nextMark = next as HTMLElement;
    while (nextMark.firstChild) {
      current.appendChild(nextMark.firstChild);
    }
    nextMark.parentNode?.removeChild(nextMark);
  }

  return current;
}

/**
 * Safely applies or clears `<mark class="bento-highlight-*">` on only the
 * selected text segments within `root`, preserving block elements (`<p>`, `<li>`,
 * `<h2>`, `<h3>`), inline formatting (`<b>`, `<i>`, `<u>`), and avoiding nested `<mark>` tags.
 */
export function applyHighlightToRange(
  root: HTMLElement,
  range: Range,
  color: HighlightColor
): boolean {
  if (!root || !range || range.collapsed) return false;
  if (!root.contains(range.commonAncestorContainer)) return false;

  const doc = root.ownerDocument;
  const segments = collectIntersectingTextNodes(root, range);
  if (segments.length === 0) return false;

  const targetNodes: Text[] = segments.map(({ node, start, end }) => {
    if (end < node.length) {
      node.splitText(end);
    }
    return start > 0 ? node.splitText(start) : node;
  });

  const wrappedMarks: HTMLElement[] = [];

  for (const target of targetNodes) {
    const existingMark = findAncestorMark(target, root);
    if (existingMark) {
      unwrapTextFromMark(target, existingMark, doc);
    }

    if (color !== "none") {
      const mark = doc.createElement("mark");
      mark.className = `bento-highlight-${color}`;
      target.parentNode?.insertBefore(mark, target);
      mark.appendChild(target);
      wrappedMarks.push(mergeAdjacentMarks(mark));
    }
  }

  if (wrappedMarks.length > 0) {
    const first = wrappedMarks[0];
    const last = wrappedMarks[wrappedMarks.length - 1];
    range.setStartBefore(first);
    range.setEndAfter(last);
  } else if (targetNodes.length > 0) {
    range.setStartBefore(targetNodes[0]);
    range.setEndAfter(targetNodes[targetNodes.length - 1]);
  }

  return true;
}
