// Unit tests for R2: termAt has number edges ("2.7" is not in "2.7.18"), and the judge's look keeps each hit's
// neighbouring lines right after that hit, so a label whose value is on the next line keeps it. Pure, no browser.
//   node --test --test-concurrency=3 cli/about-edges.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compact, termAt } from "../packages/scanner/src/tester/observe.ts";

describe("termAt number edges", () => {
  it("a number is never part of a longer number", () => {
    assert.equal(termAt("Python 2.7", "Download Python 2.7.18"), -1);
    assert.equal(termAt("296", "296.75"), -1);
    assert.equal(termAt("296", "1,296"), -1);
    assert.equal(termAt("2.7", "12.7"), -1);
  });
  it("a full stop or comma that is not followed by a digit is no part of the number", () => {
    assert.ok(termAt("296", "Total 296.") >= 0);
    assert.ok(termAt("296", "Total 296, then more") >= 0);
    assert.ok(termAt("Python 2.7", "Python 2.7 is old") >= 0);
    assert.ok(termAt("v22", "v22.") >= 0);
  });
  it("words are as before", () => {
    assert.equal(termAt("EU", "Europe"), -1);
    assert.ok(termAt("latest", "The Latest release") >= 0);
  });
});

describe("the about pass keeps each hit's neighbours with it", () => {
  const filler = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `- paragraph [ref=e${from + i}]: Filler line ${i} about the hall and its chores and its long list of tasks`);
  const decoys = Array.from({ length: 60 }, (_, i) => `- link [ref=d${i}]: release notes for 2.7.${i}`);
  const yaml = [...filler(200), "- heading [ref=h1]: Latest release", "- paragraph [ref=v1]: Download Fernwick 3.15.2 for every desktop system we support today, with notes", ...decoys, ...filler(200, 500)].join("\n");
  it("the value line under a label is kept, ahead of many lower hits", () => {
    const c = compact(yaml, (s) => s, 3000, [], { about: ["Latest release", "release"] });
    assert.ok(c.text.includes("Latest release"), c.text.slice(0, 600));
    assert.ok(c.text.includes("Download Fernwick 3.15.2 for every desktop system we support today, with notes"), c.text.slice(0, 1200));
  });
  it("decoy numbers that only start like the goal's are not hits", () => {
    const page = [...filler(300), "- paragraph [ref=v1]: Latest: 3.15.2", ...Array.from({ length: 40 }, (_, i) => `- link [ref=d${i}]: Fernwick 2.7.${i}`), ...filler(300, 600)].join("\n");
    const c = compact(page, (s) => s, 3000, [], { about: ["Fernwick 2.7", "Latest"] });
    assert.ok(c.text.includes("Latest: 3.15.2"), c.text.slice(0, 600));
  });
});
