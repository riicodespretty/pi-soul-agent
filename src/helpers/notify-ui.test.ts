import { Cause } from "effect";
import { describe, expect, it } from "vitest";

import { createFakeHost } from "../fake-host.test-utils";
import { describeCause, notifyUI } from "./notify-ui";

describe(notifyUI, () => {
  it("shows a notice only when the host has a UI", () => {
    const withUI = createFakeHost();
    const withoutUI = createFakeHost({ hasUI: false });

    notifyUI(withUI.context, "Hello", "warning");
    notifyUI(withoutUI.context, "Hello", "warning");

    expect(withUI.notices).toStrictEqual([
      { level: "warning", message: "Hello" },
    ]);
    expect(withoutUI.notices).toStrictEqual([]);
  });
});

describe(describeCause, () => {
  it("puts each error of a cause on its own line", () => {
    const cause = Cause.combine(Cause.fail("first"), Cause.fail("second"));

    expect(describeCause(cause)).toBe("Error: first\nError: second");
  });
});
