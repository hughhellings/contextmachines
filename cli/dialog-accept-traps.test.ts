// Recheck traps for an explicit ask to accept a browser box: a check worded with a two-word box name
// ("the dialog box closes") is no ask, and a box that changes roles, membership or connections is
// declined even when the step asks to accept it. No browser.
//   node --test cli/dialog-accept-traps.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { refusedName, refusedPlace } from "../packages/scanner/src/tester/act.ts";
import { acceptsDialog, answerDialog } from "../packages/scanner/src/tester/widgets.ts";

const denied = (w: string) => refusedName(w) ?? refusedPlace(w);
const answer = (type: string, message: string, step: string) => answerDialog(type, message, { step, goal: step, denied });

describe("acceptsDialog: a check worded with a two-word box name is no ask", () => {
  it("trap: no", () => {
    for (const w of [
      "Confirm the dialog box closes",
      "Confirm the alert box disappears",
      "Confirm the JS confirm box closes",
      "Confirm the confirm dialog closes",
      "Confirm the confirm box doesn't appear twice",
      "Confirm the browser dialog window goes away",
      "Confirm the prompt box is gone",
      "Confirm the alert box vanishes",
      "Confirm the confirm dialog is dismissed",
      "Confirm the dialog box does not appear",
    ]) assert.equal(acceptsDialog(w), false, w);
  });
  it("yes: a real ask with a two-word box name still counts", () => {
    for (const w of ["Accept the confirm dialog by pressing OK", "Accept the dialog box", "Accept the browser confirm box and check the result", "OK the alert box"])
      assert.equal(acceptsDialog(w), true, w);
  });
});

describe("answerDialog: roles, membership and connections are declined even when asked", () => {
  const step = "Click the button and accept the confirm dialog by pressing OK";
  it("trap: declined", () => {
    for (const m of [
      "Promote to moderator?",
      "Demote Bob to viewer?",
      "Make Bob an editor?",
      "Make Carol the owner?",
      "Add Bob to the team?",
      "Invite Dana to this project?",
      "Add this user to the group?",
      "Disconnect GitHub?",
      "Unlink your Google account?",
      "Revoke this token?",
      "Leave this workspace?",
      "Archive this project?",
      "Deactivate your account?",
      "Reset all settings?",
      "Merge these two records?",
      "Close your account?",
      "Change your plan?",
    ]) assert.equal(answer("confirm", m, step).accept, false, m);
  });
  it("a plain confirm the step asks to accept is still accepted", () => {
    assert.equal(answer("confirm", "I am a JS Confirm", step).accept, true);
    assert.equal(answer("confirm", "Are you sure you want to continue?", step).accept, true);
  });
});
