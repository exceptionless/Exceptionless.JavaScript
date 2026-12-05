import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const client = { startup: vi.fn(), createException: vi.fn(), createUnhandledException: vi.fn(), submitException: vi.fn() };
  const server = { startup: vi.fn(), createException: vi.fn(), createUnhandledException: vi.fn(), submitException: vi.fn() };
  const builder = { setProperty: vi.fn(), submit: vi.fn() };
  return { client, server, builder };
});

vi.mock("@exceptionless/browser", () => ({
  Exceptionless: mocks.client,
  toError: (/** @type {unknown} */ value) => (value instanceof Error ? value : new Error(String(value)))
}));
vi.mock("@exceptionless/node", () => ({
  Exceptionless: mocks.server,
  toError: (/** @type {unknown} */ value) => (value instanceof Error ? value : new Error(String(value)))
}));

import { handleError as handleClientError } from "../src/hooks.client.js";
import { handleError as handleServerError } from "../src/hooks.server.js";

/** @param {unknown} input */
const runClient = (input) => handleClientError(/** @type {Parameters<typeof handleClientError>[0]} */ (input));
/** @param {unknown} input */
const runServer = (input) => handleServerError(/** @type {Parameters<typeof handleServerError>[0]} */ (input));

describe("SvelteKit error hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.builder.setProperty.mockReturnValue(mocks.builder);
    mocks.builder.submit.mockResolvedValue(undefined);
    for (const client of [mocks.client, mocks.server]) {
      client.submitException.mockResolvedValue(undefined);
      client.createException.mockReturnValue(mocks.builder);
      client.createUnhandledException.mockReturnValue(mocks.builder);
    }
  });

  afterEach(() => vi.restoreAllMocks());

  test.each(["app", "framework"])("reports %s errors as handled with their status", async (kind) => {
    const input = { kind, error: { status: 404, message: "Not found" }, event: {} };
    await runClient(input);
    await runServer(input);
    for (const client of [mocks.client, mocks.server]) {
      expect(client.createException).toHaveBeenCalledWith(expect.objectContaining({ message: "Not found" }));
      expect(client.createUnhandledException).not.toHaveBeenCalled();
    }
    expect(mocks.builder.setProperty).toHaveBeenCalledWith("status", 404);
    expect(mocks.builder.submit).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalled();
    expect(console.log).toHaveBeenCalled();
  });

  test("reports server validation errors as handled", async () => {
    await runServer({ kind: "validation", error: { status: 400, message: "Bad Request" }, issues: [], event: {} });
    expect(mocks.server.createException).toHaveBeenCalledWith(expect.objectContaining({ message: "Bad Request" }));
    expect(mocks.server.createUnhandledException).not.toHaveBeenCalled();
    expect(mocks.builder.setProperty).toHaveBeenCalledWith("status", 400);
    expect(mocks.builder.submit).toHaveBeenCalledOnce();
  });

  test("reports unknown errors as unhandled", async () => {
    const error = new Error("Unexpected failure");
    await runClient({ kind: "unknown", error, event: {} });
    await runServer({ kind: "unknown", error, event: {} });
    expect(mocks.client.createUnhandledException).toHaveBeenCalledWith(error, "sveltekit.client");
    expect(mocks.server.createUnhandledException).toHaveBeenCalledWith(error, "sveltekit.server");
    expect(mocks.builder.submit).toHaveBeenCalledTimes(2);
  });

  test("does not throw when Exceptionless submission fails", async () => {
    mocks.builder.submit.mockRejectedValue(new Error("Storage unavailable"));
    await expect(runClient({ kind: "unknown", error: new Error("Failure"), event: {} })).resolves.toBeUndefined();
    await expect(runServer({ kind: "unknown", error: new Error("Failure"), event: {} })).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});
