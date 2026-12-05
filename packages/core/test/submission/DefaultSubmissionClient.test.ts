import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { Configuration } from "../../src/configuration/Configuration.js";
import { DefaultSubmissionClient } from "../../src/submission/DefaultSubmissionClient.js";

type FetchMock = ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<globalThis.Response>>>;

describe("DefaultSubmissionClient", () => {
  let config: Configuration;
  let fetchMock: FetchMock;

  function respond(status: number, body: string = "", headers: Record<string, string> = {}): void {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new globalThis.Response(status === 204 ? null : body, {
          status,
          headers
        })
      )
    );
  }

  function lastRequest(): { url: string; init: RequestInit } {
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    return {
      url,
      init
    };
  }

  beforeEach(() => {
    config = new Configuration();
    config.apiKey = "UNIT_TEST_API_KEY";
    config.serverUrl = "https://collector.example.test";
    config.configServerUrl = "https://config.example.test";
    config.heartbeatServerUrl = "https://heartbeat.example.test";
    config.updateSettingsWhenIdleInterval = -1;
    fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<globalThis.Response>>();
    respond(202, "", {
      "x-exceptionless-configversion": "0"
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("gets settings from the config server", async () => {
    respond(
      200,
      JSON.stringify({
        version: 2,
        settings: {}
      })
    );
    const client = new DefaultSubmissionClient(config, fetchMock);

    const response = await client.getSettings(1);

    expect(lastRequest().url).toBe("https://config.example.test/api/v2/projects/config?v=1");
    expect(response.data).toEqual({
      version: 2,
      settings: {}
    });
  });

  test("encodes the session id in heartbeat requests", async () => {
    respond(200);
    const client = new DefaultSubmissionClient(config, fetchMock);

    await client.submitHeartbeat("user+name@example.com&close=true", false);

    expect(lastRequest().url).toBe("https://heartbeat.example.test/api/v2/events/session/heartbeat?id=user%2Bname%40example.com%26close%3Dtrue&close=false");
  });

  test("returns the status when the response body is not JSON", async () => {
    respond(502, "<html>Bad Gateway</html>");
    const client = new DefaultSubmissionClient(config, fetchMock);

    const response = await client.submitEvents([
      {
        type: "log",
        message: "test"
      }
    ]);

    expect(response.status).toBe(502);
    expect(response.data).toBeNull();
  });

  test("aborts a request the server never answers", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
        })
    );
    const client = new DefaultSubmissionClient(config, fetchMock);

    const outcome = client
      .submitEvents([
        {
          type: "log",
          message: "test"
        }
      ])
      .then(
        () => undefined,
        (error: unknown) => error
      );
    await vi.advanceTimersByTimeAsync(30000);

    expect(await outcome).toEqual(
      expect.objectContaining({
        message: expect.stringContaining("timed out") as string
      })
    );
  });

  test("sends small submissions with keepalive so they survive page unload", async () => {
    const client = new DefaultSubmissionClient(config, fetchMock);

    await client.submitEvents([
      {
        type: "log",
        message: "test"
      }
    ]);

    expect(lastRequest().init.keepalive).toBe(true);
  });

  test("sends session heartbeats with keepalive so a session end on page hide is delivered", async () => {
    respond(200);
    const client = new DefaultSubmissionClient(config, fetchMock);

    await client.submitHeartbeat("session-id", true);

    expect(lastRequest().init.keepalive).toBe(true);
  });

  test("sends large submissions without keepalive", async () => {
    const client = new DefaultSubmissionClient(config, fetchMock);

    await client.submitEvents([
      {
        type: "log",
        message: "x".repeat(70000)
      }
    ]);

    expect(lastRequest().init.keepalive).toBeUndefined();
  });

  test.each([false, true])("shares and releases the keepalive budget (separate clients: %s)", async (separateClients) => {
    // Arrange
    let release: () => void = () => {};
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve(
              new globalThis.Response("", {
                status: 202
              })
            );
        })
    );
    const client = new DefaultSubmissionClient(config, fetchMock);
    const otherClient = separateClients ? new DefaultSubmissionClient(config, fetchMock) : client;
    const message = "x".repeat(12000);

    // Act
    const first = client.submitEvents([
      {
        type: "log",
        message
      }
    ]);
    const second = otherClient.submitEvents([
      {
        type: "log",
        message
      }
    ]);
    await second;
    release();
    await first;
    await otherClient.submitEvents([
      {
        type: "log",
        message
      }
    ]);

    // Assert
    expect(fetchMock.mock.calls.map(([, init]) => init.keepalive)).toEqual([true, undefined, true]);
  });
});
