// The link a goal asks for is printed; words the person gave aren't labelled "made up".
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asksForLink, endLinkLine } from "./result-view.ts";
import { colors } from "./term.ts";
import { saidBy, wordsGivenBy } from "../packages/scanner/src/tester/act.ts";

describe("a goal that asks for a link", () => {
  it("is recognised in everyday wording", () => {
    for (const g of ["are you able to find the video from frost the rust youtuber and get me the link", "find the pricing page and give me the URL", "what's the link to the latest post", "copy the web address of the docs page"]) assert.equal(asksForLink(g), true, g);
    for (const g of ["click the link to the pricing page and check it shows plans", "check the footer has a privacy link", "open the Travel category and check it shows 11 books"]) assert.equal(asksForLink(g), false, g);
  });
  it("prints the page the run ended on, only for a web address", () => {
    const c = colors(false);
    assert.match(endLinkLine("https://www.youtube.com/watch?v=abc123", c, undefined) ?? "", /Link\s+https:\/\/www\.youtube\.com\/watch\?v=abc123/);
    assert.equal(endLinkLine("about:blank", c, undefined), undefined);
    assert.equal(endLinkLine(undefined, c, undefined), undefined);
  });
});

describe("words the person gave", () => {
  it("in any order aren't made up", () => {
    assert.equal(wordsGivenBy("Frost Rust", "find the video from frost the rust youtuber"), true);
    assert.equal(wordsGivenBy("pasta recipes", "search for recipes with pasta"), true);
  });
  it("TRAP: words they didn't give still are, and the strict check for addresses is unchanged", () => {
    assert.equal(wordsGivenBy("Frost Rust 2024", "find the video from frost the rust youtuber"), false);
    assert.equal(wordsGivenBy("", "anything"), false);
    assert.equal(saidBy("rust frost", "find the video from frost the rust youtuber"), false, "an address or code must be written as given");
  });
});

describe("the guided start's result lines", () => {
  it("keep a pass's time on its line, which never wraps, and give the link a goal asked for", async () => {
    const { taskTree } = await import("./test-tasks.ts");
    const { testLines } = await import("./run-tree.ts");
    const goal = 'Search for Frost the Rust YouTuber\'s channel by typing "Rust Frost" and open a result; the channel page shows its name.';
    const entry = (g: string) => ({ task: { goal: g, area: "x" }, n: 1, ms: 29_500, result: { goal: g, verdict: "pass", endUrl: "https://www.youtube.com/@frost", steps: [], ms: 29_500 } }) as never;
    const lines = testLines(taskTree(entry(goal), "www.youtube.com"), colors(false), 70);
    assert.match(lines[0]!, /29\.5s$/, "the time ends the line");
    assert.ok(lines.every((l) => l.length <= 70), lines.join("\n"));
    const asked = testLines(taskTree(entry("Find Frost the Rust YouTuber's channel and get me the link"), "www.youtube.com"), colors(false), 70);
    assert.ok(asked.some((l) => /link https:\/\/www\.youtube\.com\/@frost/.test(l)), asked.join("\n"));
  });
});

describe("your own goals in the task list", () => {
  it("are kept even when a suggestion with the same words would be dropped, and keep their numbers", async () => {
    const { tasksFrom } = await import("./test-tasks.ts");
    const suggested = [1, 2, 3, 4, 5].map((n) => ({ goal: `Open page number ${n} and check it shows`, area: "x" }));
    const own = { goal: "I am wanting to buy a duffel bag. Are you able to find me one?", area: "your own", own: true };
    const read = tasksFrom({ tasks: [...suggested, own] }, { host: "uk.example.com" });
    assert.equal(read.length, 6, "the own goal is task 6");
    assert.equal(read[5]!.goal, own.goal);
    assert.equal(tasksFrom({ tasks: [{ goal: own.goal, area: "x" }] }, { host: "uk.example.com" }).length, 0, "TRAP: the same words as an AI suggestion are still dropped");
  });
});

describe("wanting to buy, asking to find", () => {
  it("plans the finding; a plain buy goal still keeps its buy step", async () => {
    const { onlyFindsWhatTheyWant, planProblem } = await import("../packages/scanner/src/tester/run.ts");
    assert.equal(onlyFindsWhatTheyWant("I am wanting to buy a duffel bag. Are you able to find me one?"), true);
    assert.equal(onlyFindsWhatTheyWant("I'd like to book a table, show me what's free on Friday"), true);
    for (const g of ["Buy the blue mug and check the order goes through", "Book a table for two on Friday", "Add the duffel bag to the bag and buy it"]) assert.equal(onlyFindsWhatTheyWant(g), false, g);
    const find = [{ title: "Search for duffel bags", intent: "Search the site for duffel bag", check: { kind: "url_contains", text: "search" } }, { title: "Open a duffel bag", intent: "Open one duffel bag's product page", check: { kind: "text_visible", text: "Duffel" } }] as never;
    assert.equal(planProblem(find, "I am wanting to buy a duffel bag. Are you able to find me one?"), undefined);
    assert.match(planProblem(find, "Buy a duffel bag") ?? "", /may be refused/, "TRAP: a plain buy goal still plans the buy");
  });
});

describe("the verdict after a run", () => {
  it("TRAP: a run that didn't pass always shows its box, even when it knows the page it ended on", async () => {
    const { verdictLines } = await import("./test-command.ts");
    const result = { verdict: "not_sure", endUrl: "https://shop.example.com/", passed: 0, ms: 1000, steps: [{ n: 1, title: "Search for bags", check: { kind: "text_visible", text: "Bags" }, verdict: "not_sure", reason: "the tester couldn't go on: the site said Access denied", actions: [] }] } as never;
    const out = verdictLines(result, "find me a bag", colors(false), 90, undefined).join("\n");
    assert.match(out, /NOT SURE/);
    assert.match(out, /Access denied/);
    assert.match(out, /Ended on\s+https:\/\/shop\.example\.com\//);
  });
});
