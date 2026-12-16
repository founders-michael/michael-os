import "./dom";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConfirmDialog, type ConfirmDialogProps } from "@/components/admin/ui/confirm-dialog";

afterEach(cleanup);

type Calls = { confirmed: Array<{ reason: string; confirmation: string }>; openChanges: boolean[] };

function setup(props: Partial<ConfirmDialogProps> = {}, answer: string | null = null) {
  const calls: Calls = { confirmed: [], openChanges: [] };
  function Harness() {
    const [open, setOpen] = useState(true);
    return <>
      <button type="button" onClick={() => setOpen(true)}>Open again</button>
      <ConfirmDialog open={open} title="Suspend Ananya Rao" confirmLabel="Suspend"
        onOpenChange={(next) => { calls.openChanges.push(next); setOpen(next); }}
        onConfirm={async (input) => { calls.confirmed.push(input); return answer; }} {...props} />
    </>;
  }
  render(<Harness />);
  return calls;
}

const confirmButton = (name = "Suspend") => screen.getByRole("button", { name }) as HTMLButtonElement;
const reasonBox = () => screen.getByLabelText(/^Reason/) as HTMLTextAreaElement;
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });

test("a reason of at least eight characters is needed before Confirm works", () => {
  setup();
  assert.equal(screen.getByRole("dialog", { name: "Suspend Ananya Rao" }).tagName, "DIV");
  assert.equal(confirmButton().disabled, true);
  type(reasonBox(), "  short  ");
  assert.equal(confirmButton().disabled, true, "seven characters once trimmed");
  assert.equal(reasonBox().getAttribute("aria-invalid"), "true");
  type(reasonBox(), "Ticket SUP-1042");
  assert.equal(confirmButton().disabled, false);
  assert.match(screen.getByText(/At least 8 characters/).textContent ?? "", /15\/500/);
});

test("a destructive action also needs its phrase, in any letter case", () => {
  setup({ phrase: "SUSPEND 3 USERS", tone: "danger" });
  type(reasonBox(), "Spam reports, ticket SUP-1042");
  const phrase = screen.getByLabelText(/^Type/);
  type(phrase, "SUSPEND 3 USER");
  assert.equal(confirmButton().disabled, true);
  assert.equal(phrase.getAttribute("aria-invalid"), "true");
  type(phrase, "suspend 3 users ");
  assert.equal(confirmButton().disabled, false);
});

test("confirming sends the trimmed reason and phrase, then closes", async () => {
  const calls = setup({ phrase: "SUSPEND" });
  type(reasonBox(), "  Repeated abuse, SUP-7  ");
  type(screen.getByLabelText(/^Type/), " suspend ");
  await act(async () => { fireEvent.click(confirmButton()); });
  assert.deepEqual(calls.confirmed, [{ reason: "Repeated abuse, SUP-7", confirmation: "suspend" }]);
  assert.deepEqual(calls.openChanges, [false]);
  assert.equal(screen.queryByRole("dialog"), null);
});

test("a refusal from the server stays on screen and keeps the dialog open", async () => {
  const calls = setup({}, "You cannot suspend a Super Admin.");
  type(reasonBox(), "Checking the refusal");
  await act(async () => { fireEvent.click(confirmButton()); });
  assert.equal(calls.confirmed.length, 1);
  assert.equal(screen.getByRole("alert").textContent, "You cannot suspend a Super Admin.");
  assert.equal(confirmButton().getAttribute("aria-describedby"), screen.getByRole("alert").id);
  assert.ok(screen.getByRole("dialog"));
  assert.deepEqual(calls.openChanges, []);
});

test("an action without a reason can be confirmed at once", () => {
  setup({ requireReason: false, confirmLabel: "Run cases" });
  assert.equal(screen.queryByLabelText(/^Reason/), null);
  assert.equal(confirmButton("Run cases").disabled, false);
});

test("Cancel closes without confirming, and opening again starts empty", async () => {
  const calls = setup();
  type(reasonBox(), "Something typed before");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.deepEqual(calls.openChanges, [false]);
  assert.equal(calls.confirmed.length, 0);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open again", hidden: true })); });
  assert.equal(reasonBox().value, "");
  assert.equal(confirmButton().disabled, true);
});

test("the consequences are listed and the reason label can be the record itself", () => {
  setup({ consequences: ["They are signed out everywhere.", "Their data is kept."], reasonLabel: "Impact" });
  assert.deepEqual(screen.getAllByRole("listitem").map((item) => item.textContent), ["They are signed out everywhere.", "Their data is kept."]);
  assert.ok(screen.getByLabelText("Impact"));
  assert.equal(screen.queryByText("(recorded in the audit log)"), null);
});
