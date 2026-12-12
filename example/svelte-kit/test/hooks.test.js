import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const client = { startup: vi.fn(), createException: vi.fn(), createUnhandledException: vi.fn() };
  const server = { startup: vi.fn(), createException: vi.fn(), createUnhandledException: vi.fn() };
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
    mocks.builder.setProperty.mockReturnValue(mocks.builder);
    mocks.builder.submit.mockResolvedValue(undefined);
    for (const client of [mocks.client, mocks.server]) {
      client.createException.mockReturnValue(mocks.builder);
      client.createUnhandledException.mockReturnValue(mocks.builder);
    }
  });

  test.each(["app", "framework"])("reports %s errors as handled with their status", async (kind) => {
    // Arrange
    const input = { kind, error: { status: 404, message: "Not found" }, event: {} };

    // Act
    await runClient(input);
    await runServer(input);

    // Assert
    for (const client of [mocks.client, mocks.server]) {
      expect(client.createException).toHaveBeenCalledWith(expect.objectContaining({ message: "Not found" }));
      expect(client.createUnhandledException).not.toHaveBeenCalled();
    }
    expect(mocks.builder.setProperty).toHaveBeenCalledWith("status", 404);
    expect(mocks.builder.submit).toHaveBeenCalledTimes(2);
  });

  test("reports server validation errors as handled", async () => {
    // Arrange
    const input = { kind: "validation", error: { status: 400, message: "Bad Request" }, issues: [], event: {} };

    // Act
    await runServer(input);

    // Assert
    expect(mocks.server.createException).toHaveBeenCalledWith(expect.objectContaining({ message: "Bad Request" }));
    expect(mocks.server.createUnhandledException).not.toHaveBeenCalled();
    expect(mocks.builder.setProperty).toHaveBeenCalledWith("status", 400);
    expect(mocks.builder.submit).toHaveBeenCalledOnce();
  });

  test("reports unknown errors as unhandled", async () => {
    // Arrange
    const input = { kind: "unknown", error: new Error("Unexpected failure"), event: {} };

    // Act
    await runClient(input);
    await runServer(input);

    // Assert
    expect(mocks.client.createUnhandledException).toHaveBeenCalledWith(input.error, "sveltekit.client");
    expect(mocks.server.createUnhandledException).toHaveBeenCalledWith(input.error, "sveltekit.server");
    expect(mocks.builder.submit).toHaveBeenCalledTimes(2);
  });
});
