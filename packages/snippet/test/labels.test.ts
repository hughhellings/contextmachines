import { afterEach, describe, expect, it } from "vitest";
import { controlLabel } from "../src/page.ts";

afterEach(() => {
  document.body.innerHTML = "";
});
const label = (selector: string) => controlLabel(document.querySelector(selector)!);

describe("labels never carry users' own names", () => {
  it("keeps only the shared words when a control is repeated for each item (Remove ingredient …)", () => {
    document.body.innerHTML = `<ul class="ingredients">${["Flour", "2 eggs", "Brown sugar"].map((t) => `<li>${t} <button class="remove" aria-label="Remove ingredient ${t}">−</button></li>`).join("")}</ul>`;
    expect(label("button[aria-label$='2 eggs']")).toBe("Remove ingredient");
  });

  it("sends no label for a row of user-made album filters with nothing in common", () => {
    document.body.innerHTML = `<div>${["K", "Beach", "Lake 2:1", "Garden"].map((t) => `<button class="filter" aria-pressed="false">${t}</button>`).join("")}</div>`;
    expect(label("button")).toBeUndefined();
  });

  it("keeps the product's own words: menus, tabs, toolbars and links to different screens", () => {
    document.body.innerHTML = `
      <div id="side"><a class="item" href="/invoices">Invoices</a><a class="item" href="/reports">Reports</a><a class="item" href="/calendar">Calendar</a></div>
      <div role="toolbar"><button class="t">Bold</button><button class="t">Italic</button><button class="t">Underline</button></div>
      <div role="tablist"><button class="tab">Day</button><button class="tab">Week</button><button class="tab">Month</button></div>`;
    expect(label("a[href='/reports']")).toBe("Reports");
    expect(label("[role=toolbar] button")).toBe("Bold");
    expect(label("[role=tablist] button")).toBe("Day");
  });

  it("keeps a row of the product's own buttons, each with its developer's identifier", () => {
    document.body.innerHTML = `<div><button id="remind">Send reminder</button><button id="archive">Archive</button><button id="duplicate">Duplicate</button></div>`;
    expect(label("#archive")).toBe("Archive");
    document.body.innerHTML = `<div>${["K", "Beach", "Garden"].map((t, i) => `<button id="album-${i}0021">${t}</button>`).join("")}</div>`;
    expect(label("button")).toBeUndefined(); // ids carrying record numbers: someone's items
  });

  it("sends no label for a list of records (links to the same kind of screen)", () => {
    document.body.innerHTML = `<ul>${["Jane's kitchen", "Roof repair", "Garden shed"].map((t, i) => `<li><a href="/job/${i}">${t}</a></li>`).join("")}</ul>`;
    expect(label("a")).toBeUndefined();
  });

  it("keeps what a switcher is for, not what is selected in it", () => {
    document.body.innerHTML = `<button aria-label="Playlist: Road trip #2">x</button><button id="t">Time: 10:30</button>`;
    expect(label("button")).toBe("Playlist");
  });

  it("does not label a card by its contents, but keeps an ordinary button's words", () => {
    document.body.innerHTML = `
      <div id="card" role="button"><b>Holiday album</b><span>Shared with family</span><span>Updated today</span><span>120 photos</span></div>
      <button id="imp">Upload <strong>8</strong> photos</button>`;
    expect(label("#card")).toBeUndefined();
    expect(label("#imp")).toBe("Upload 8 photos");
  });
});
