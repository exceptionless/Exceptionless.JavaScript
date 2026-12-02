import { afterEach, describe, expect, test, vi } from "vitest";

import { ExceptionlessClient } from "@exceptionless/core";

import { BrowserLifeCyclePlugin } from "../../src/plugins/BrowserLifeCyclePlugin.js";

describe("BrowserLifeCyclePlugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function startPlugin() {
    const listeners = new Map<string, EventListener>();
    vi.spyOn(globalThis, "addEventListener").mockImplementation((type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.set(type, listener as EventListener);
    });

    const client = new ExceptionlessClient();
    client.config.sessionsEnabled = true;
    const suspend = vi.spyOn(client, "suspend").mockResolvedValue();
    const startup = vi.spyOn(client, "startup").mockResolvedValue();
    const submitSessionEnd = vi.spyOn(client, "submitSessionEnd").mockResolvedValue();

    await new BrowserLifeCyclePlugin().startup({
      client,
      log: client.config.services.log
    });

    return {
      listeners,
      suspend,
      startup,
      submitSessionEnd
    };
  }

  test("ends the session and flushes on pagehide instead of beforeunload", async () => {
    const { listeners, suspend, submitSessionEnd } = await startPlugin();

    expect(listeners.has("beforeunload")).toBe(false);
    listeners.get("pagehide")?.(new Event("pagehide"));

    expect(submitSessionEnd).toHaveBeenCalledTimes(1);
    expect(suspend).toHaveBeenCalledTimes(1);
  });

  test("resumes when the page is restored from the back/forward cache", async () => {
    const { listeners, startup } = await startPlugin();
    const pageshow = listeners.get("pageshow");

    pageshow?.(
      Object.assign(new Event("pageshow"), {
        persisted: false
      })
    );
    expect(startup).not.toHaveBeenCalled();

    pageshow?.(
      Object.assign(new Event("pageshow"), {
        persisted: true
      })
    );
    expect(startup).toHaveBeenCalledTimes(1);
  });
});
