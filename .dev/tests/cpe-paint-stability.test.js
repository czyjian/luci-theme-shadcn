import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
class Node {
  constructor(children = []) {
    this.children = [];
    this.append(...children);
  }
  append(...children) {
    for (const node of children) {
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceWith(next) {
    const parent = this.parent,
      index = parent.children.indexOf(this);
    parent.children[index] = next;
    next.parent = parent;
    this.parent = null;
  }
}
const replaceLiveCards = new Function(
  "rpc",
  "E",
  source.slice(0, source.indexOf("return view.extend(")) +
    "\nreturn replaceLiveCards;",
)({ declare: () => () => {} }, (_tag, _attrs, children) => new Node(children));
test("periodic dashboard updates never detach the live SVG card or replace its container", () => {
  const container = new Node(),
    speed = new Node();
  let state = replaceLiveCards(
    container,
    null,
    new Node(),
    new Node(),
    speed,
    new Node(),
  );
  const grid = speed.parent;
  for (let i = 0; i < 30; i++) {
    state = replaceLiveCards(
      container,
      state,
      new Node(),
      new Node(),
      speed,
      new Node(),
    );
    assert.equal(speed.parent, grid);
    assert.equal(grid.parent, container);
    assert.equal(container.children[1], grid);
    assert.equal(container.children[2], state.stats);
    assert.equal(grid.children[0], speed);
    assert.equal(container.children.length, 3);
  }
});
