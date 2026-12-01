import { afterEach, expect, test } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ErrorPopupHost } from "../src/components/ErrorPopupHost";
import { reportError } from "../src/utils/errorNotifications";

afterEach(cleanup);

test("errors appear above the layout and can be dismissed independently", async () => {
  const user = userEvent.setup();
  render(<ErrorPopupHost />);
  act(() => {
    reportError("First failure");
    reportError("Second failure");
  });
  expect(screen.getAllByRole("alert")).toHaveLength(2);
  expect(screen.getByText("First failure")).toBeTruthy();
  await user.click(screen.getAllByRole("button", { name: "Dismiss error" })[0]);
  expect(screen.queryByText("First failure")).toBeNull();
  expect(screen.getByText("Second failure")).toBeTruthy();
});

test("unhandled errors use the shared popup", () => {
  render(<ErrorPopupHost />);
  act(() => window.dispatchEvent(new ErrorEvent("error", { message: "Unexpected failure" })));
  expect(screen.getByRole("alert").textContent).toContain("Unexpected failure");
});
