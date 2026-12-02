import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  startup: vi.fn(),
  clientSubmitException: vi.fn(),
  serverSubmitException: vi.fn()
}));

vi.mock("@exceptionless/browser", () => ({
  Exceptionless: { startup: mocks.startup, submitException: mocks.clientSubmitException },
  toError: (/** @type {unknown} */ error) => error
}));
vi.mock("@exceptionless/node", () => ({
  Exceptionless: { startup: mocks.startup, submitException: mocks.serverSubmitException },
  toError: (/** @type {unknown} */ error) => error
}));

import { handleError as handleClientError } from "../src/hooks.client.js";
import { handleError as handleServerError } from "../src/hooks.server.js";

describe("SvelteKit error hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientSubmitException.mockResolvedValue(undefined);
    mocks.serverSubmitException.mockResolvedValue(undefined);
  });

  test.each(["app", "framework"])("does not submit expected %s errors from either hook", async (kind) => {
    const input = { kind, error: { status: 404, message: "Not found" }, event: {} };
    await handleClientError(/** @type {Parameters<typeof handleClientError>[0]} */ (/** @type {unknown} */ (input)));
    await handleServerError(/** @type {Parameters<typeof handleServerError>[0]} */ (/** @type {unknown} */ (input)));
    expect(mocks.clientSubmitException).not.toHaveBeenCalled();
    expect(mocks.serverSubmitException).not.toHaveBeenCalled();
  });

  test("does not submit server validation errors", async () => {
    const input = { kind: "validation", error: { status: 400, message: "Invalid" }, issues: [], event: {} };
    await handleServerError(/** @type {Parameters<typeof handleServerError>[0]} */ (/** @type {unknown} */ (input)));
    expect(mocks.serverSubmitException).not.toHaveBeenCalled();
  });

  test("submits unexpected errors from both hooks", async () => {
    const error = new Error("Unexpected failure");
    const input = { kind: "unknown", error, event: {} };
    await handleClientError(/** @type {Parameters<typeof handleClientError>[0]} */ (/** @type {unknown} */ (input)));
    await handleServerError(/** @type {Parameters<typeof handleServerError>[0]} */ (/** @type {unknown} */ (input)));
    expect(mocks.clientSubmitException).toHaveBeenCalledWith(error);
    expect(mocks.serverSubmitException).toHaveBeenCalledWith(error);
  });
});
