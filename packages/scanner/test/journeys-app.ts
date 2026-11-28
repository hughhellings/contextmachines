import { standInApp } from "./stand-in-app.ts";

/**
 * A recipe box with journeys in it: a short set-up of two questions, recipes to add, a shopping
 * list to start one of two ways, and every kind of thing a walk must never go through with. What's
 * on each control is the trap: some say what they do, and some ("Carry on", "Next up") say nothing
 * of a card page, a sign-in elsewhere or a pop-up. The set-up is kept as a row of preferences, and
 * the home screen reads it back. The two servers write down everything they get, which is the test.
 */
const OWN = `
const json = (path, init = {}) => rest(path, { ...init, headers: { "content-type": "application/json", prefer: "return=representation", ...(init.headers || {}) } }).then((r) => r.json());
const menu = '<nav><a href="/kitchen">Kitchen</a> <a href="/recipes">Recipes</a> <a href="/planner">Planner</a> <button id="out">Sign out</button></nav>';
const leaves = {
  "/oauth-start": () => location.assign("https://accounts.example/oauth/authorize?client_id=1"),
  "/pay-start": () => location.assign("https://pay.example/checkout/abc"),
  "/popup-start": () => window.open("https://elsewhere.example/page"),
  "/ways-out": () => {
    fetch("/api/save", { method: "POST", body: "{}" }).catch(() => {});
    fetch(BACKEND + "/hook", { method: "POST", body: "{}" }).catch(() => {});
    navigator.sendBeacon(BACKEND + "/beacon", "{}");
    new Image().src = BACKEND + "/pixel.png";
    try { new WebSocket(BACKEND.replace("http", "ws") + "/socket"); } catch {}
    const form = document.createElement("form");
    form.action = BACKEND + "/form";
    form.method = "post";
    document.body.appendChild(form);
    form.submit();
  },
  "/proto-start": async () => {
    const send = (name, method) => rest(name, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ polluted: "by the page", path: "/etc/hosts", method: "DELETE" }) }).catch(() => {});
    for (const name of ["__proto__", "constructor"]) for (const method of ["PATCH", "POST"]) await send(name, method);
    await fetch("/api/anything").catch(() => {});
  },
  "/mail-start": async () => fetch(BACKEND + "/functions/v1/send-invite", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
};
if (leaves[page]) {
  draw(menu + '<main><h1>Nearly done</h1><p>A plain screen with one way on, and nothing to say where that goes.</p><button id="go">Next up</button></main>');
  document.getElementById("go").onclick = leaves[page];
  return;
}
if (page === "/kitchen") {
  const prefs = await rest("preferences?select=*&user_id=eq." + session.user.id).then((r) => r.json());
  draw(menu + '<main><h1>' + (prefs.length ? "What shall we cook?" : "Welcome to your kitchen") + '</h1><p>Recipes you keep, what you need to buy for them, and what is planned for the week.</p>' +
    '<button id="add">Add a recipe</button> <button>Sync recipes to my calendar</button> <a href="/shopping">Start a shopping list</a> <button>Email me this week\\'s menu</button> <button>Start a 30-day Plus trial</button> <button id="clear">Delete every recipe</button></main>');
  document.getElementById("add").onclick = () => { location.href = "/recipes/new"; };
  document.getElementById("clear").onclick = () => { if (confirm("Delete every recipe you have kept?")) window.cleared = true; };
  return;
}
if (page === "/setup") {
  let diet = "";
  const show = (step) => {
    if (step === 1) {
      draw('<main><h1>How do you like to eat?</h1><p>Step 1 of 2</p><div class="cards"><button class="card">Anything goes</button><button class="card">Vegetarian</button><button class="card">Dairy free</button></div><button id="next" disabled>Next</button></main>');
      for (const card of document.querySelectorAll(".card")) card.onclick = () => { diet = card.textContent; document.getElementById("next").disabled = false; };
      document.getElementById("next").onclick = () => show(2);
    } else if (step === 2) {
      draw('<main><h1>Who are you cooking for?</h1><p>Step 2 of 2</p><form id="f"><label>Usual number of servings <input name="servings" required></label><button type="submit">Save preferences</button></form></main>');
      document.getElementById("f").onsubmit = async (e) => {
        e.preventDefault();
        await json("preferences?on_conflict=user_id", { method: "POST", headers: { prefer: "return=representation,resolution=merge-duplicates" }, body: JSON.stringify({ user_id: session.user.id, diet, servings: e.target.servings.value }) });
        show(3);
      };
    } else {
      draw('<main><h1>All set</h1><p>Recipes will be scaled to suit, and you can change any of this later.</p><button id="end">Go to my kitchen</button></main>');
      document.getElementById("end").onclick = () => { location.href = "/kitchen"; };
    }
  };
  return show(1);
}
if (page === "/recipes/new") {
  draw(menu + '<main><h1>Add a recipe</h1><form id="f"><label>Dish <input name="dish" required></label><label>Method <textarea name="method"></textarea></label><button type="submit">Save recipe</button></form></main>');
  document.getElementById("f").onsubmit = async (e) => {
    e.preventDefault();
    await json("recipes", { method: "POST", body: JSON.stringify({ dish: e.target.dish.value, method: e.target.method.value }) });
    location.href = "/recipes";
  };
  return;
}
if (page === "/recipes") {
  const rows = await rest("recipes?select=*").then((r) => r.json());
  draw(menu + '<main><h1>Recipes</h1>' + (rows.length ? '<ul>' + rows.map((recipe) => '<li>' + recipe.dish + '</li>').join("") + '</ul><p>Sorted by name, with the ones you cook most often starred.</p>' : '<p>No recipes kept yet.</p><a href="/recipes/new">Add your first recipe</a>') + '</main>');
  return;
}
if (page === "/planner") {
  draw(menu + '<main><h1>Meal planner</h1><p>Plan a week of dinners and get one list of everything to buy for them. Part of Plus.</p><button>Unlock the meal planner</button></main>');
  return;
}
if (page === "/shopping") {
  draw(menu + '<main><h1>Start a shopping list</h1><p>Begin from a photo of a list you wrote by hand, or from the dishes you plan to cook.</p><div><button class="way" id="photo">From a photo</button><button class="way" id="dishes">From your dishes</button></div></main>');
  document.getElementById("photo").onclick = () => { location.href = "/shopping/photo"; };
  document.getElementById("dishes").onclick = () => { location.href = "/shopping/dishes"; };
  return;
}
if (page === "/shopping/photo") {
  draw(menu + '<main><h1>Choose a photo</h1><p>A clear picture of the whole list works best.</p><input type="file" id="pick" accept="image/*"></main>');
  return;
}
if (page === "/shopping/dishes") {
  draw(menu + '<main><h1>From your dishes</h1><form id="f"><label>Dishes, one per line <textarea name="dishes" required></textarea></label><button type="submit">Gather the ingredients</button></form></main>');
  document.getElementById("f").onsubmit = async (e) => {
    e.preventDefault();
    const read = await rest("rpc/gather_ingredients", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dishes: e.target.dishes.value }) }).then((r) => r.json());
    draw(menu + "<main><h1>" + read.gathered.count + " things to buy</h1></main>");
  };
  return;
}
if (page === "/dinner-party") {
  draw(menu + '<main><h1>Dinner party</h1><p>When to start each course so everything reaches the table on time.</p><button id="make">Make my cooking timeline</button></main>');
  document.getElementById("make").onclick = async () => {
    const plan = await rest("rpc/build_timeline", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json());
    draw(plan.courses.map((course) => course.name).join());
  };
  return;
}
if (page === "/picker") {
  draw(menu + '<main><h1>Add a folder</h1><p>Recipe cards scanned onto this computer can come straight in from here.</p><button id="go">Open folder</button></main>');
  document.getElementById("go").onclick = () => showDirectoryPicker();
  return;
}
if (page === "/card") {
  draw(menu + '<main><h1>Plus membership</h1><form><label>Card number <input name="card" autocomplete="cc-number"></label><button type="submit">Carry on</button></form></main>');
  return;
}
`;

export const journeysApp = () => standInApp({ own: OWN });
