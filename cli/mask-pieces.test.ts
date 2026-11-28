// A short secret ("bookworm") must not hide ordinary words that start like it ("book", "bookshop"), but a
// clipped copy of it ("bookw…") is still hidden, so "{password}shop" is never shown.
//   node --test cli/mask-pieces.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";

describe("cut-off pieces of a short secret", () => {
  const mask = makeMasker({});
  mask.add("password", "bookworm", true);
  it("leaves ordinary words alone", () => {
    assert.equal(mask("Explore this bookshop and add a book to the cart"), "Explore this bookshop and add a book to the cart");
    assert.equal(mask("3 books"), "3 books");
  });
  it("still hides the whole value and a clipped copy", () => {
    assert.equal(mask("typed bookworm here"), "typed {password} here");
    assert.equal(mask("password: bookw…"), "password: {password}…");
    assert.equal(mask("password: bookw..."), "password: {password}...");
    assert.equal(mask("password: bookwo\nnext"), "password: {password}\nnext");
  });
  it("a long secret's 8-character piece is hidden anywhere, as before", () => {
    const m = makeMasker({});
    m.add("token", "abcdefghijklmnopqrstuvwx", true);
    assert.equal(m("x abcdefghij y"), "x {token} y");
  });
});
