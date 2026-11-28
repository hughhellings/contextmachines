// A delete-like word in a video's or an article's title doesn't stop the tester following a plain link to it;
// buttons, short commands and links whose own address says delete are still refused.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contentLink, refusedName, titleLike } from "../packages/scanner/src/tester/act.ts";

const link = (name: string, href: string, more: Partial<{ submits: boolean; inDialog: boolean }> = {}) => ({ name, href, submits: false, inDialog: false, ...more });

describe("titles with delete-like words", () => {
  it("a long title reads as a title; a short command doesn't", () => {
    assert.equal(titleLike("Wipe Was A Movie - Rust 1 hour, 50 minutes"), true);
    assert.equal(titleLike("How to remove red wine stains"), true);
    for (const n of ["Delete account", "Remove item", "Wipe all data", "Delete my account"]) assert.equal(titleLike(n), false, n);
  });
  it("a plain link to a video or article page is followed", () => {
    assert.equal(contentLink(link("Wipe Was A Movie - Rust 1 hour, 50 minutes", "https://www.youtube.com/watch?v=abc123")), true);
    assert.equal(contentLink(link("How to remove red wine stains from a carpet", "https://example.com/guides/red-wine")), true);
  });
  it("TRAP: short commands, buttons, dialog answers and delete addresses are still refused", () => {
    assert.ok(refusedName("Delete account"));
    assert.equal(contentLink(link("Delete account", "https://example.com/settings")), false, "short command");
    assert.equal(contentLink(link("Delete my account and all of my data forever", "https://example.com/account/delete")), false, "the address says delete");
    assert.equal(contentLink(link("Remove every item from your list right now please", "https://example.com/list?action=remove")), false, "the address says remove");
    assert.equal(contentLink(link("Delete my account and all of my data forever", "https://example.com/settings", { submits: true })), false, "it submits a form");
    assert.equal(contentLink(link("Yes, delete my account and all of my data", "https://example.com/settings", { inDialog: true })), false, "a dialog's answer");
    assert.equal(contentLink(link("Delete my account and all of my data forever", "")), false, "not a link");
    assert.equal(contentLink(link("Delete my account and all of my data forever", "javascript:void(0)")), false, "a script link");
  });
  it("TRAP: a title that also reads as paying or sending is still refused (not only deleting)", () => {
    assert.equal(contentLink(link("Buy now and remove the ads from your account", "https://example.com/premium")), false);
  });
});

describe("relative link addresses", () => {
  it("a relative page address counts as a page; '#', script and mail links don't", () => {
    const n = "Wipe Was A Movie - Rust 1 hour, 50 minutes";
    assert.equal(contentLink(link(n, "/watch?v=abc123")), true);
    assert.equal(contentLink(link(n, "watch?v=abc123")), true);
    for (const h of ["#", "#top", "javascript:void(0)", "mailto:a@example.com", "/account/delete?id=1"]) assert.equal(contentLink(link(n, h)), false, h);
  });
});
