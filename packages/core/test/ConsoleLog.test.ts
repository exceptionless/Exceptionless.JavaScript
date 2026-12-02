import { afterEach, expect, test, vi } from "vitest";
import { ConsoleLog } from "../src/logging/ConsoleLog.js";

afterEach(() => vi.restoreAllMocks());

test("calls console methods with their receiver", () => {
  const info = vi.spyOn(console, "info").mockImplementation(function (this: Console, message: string) {
    expect(this).toBe(console);
    expect(message).toContain("[info] test message");
  });
  new ConsoleLog().info("test message");
  expect(info).toHaveBeenCalledOnce();
});
