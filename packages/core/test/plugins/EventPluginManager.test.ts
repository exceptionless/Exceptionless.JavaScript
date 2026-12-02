import { describe, expect, Mock, test, vi } from "vitest";

import { EventContext } from "../../src/models/EventContext.js";
import { ExceptionlessClient } from "../../src/ExceptionlessClient.js";
import { EventPluginContext } from "../../src/plugins/EventPluginContext.js";
import { EventPluginManager } from "../../src/plugins/EventPluginManager.js";
import { PluginContext } from "../../src/plugins/PluginContext.js";
import { ILog } from "../../src/logging/ILog.js";
import { delay } from "../helpers.js";

describe("EventPluginManager", () => {
  test("should add items to the event.", async () => {
    const client = new ExceptionlessClient();
    client.config.apiKey = "UNIT_TEST_API_KEY";

    const context = new EventPluginContext(client, {}, new EventContext());
    expect(context.event.source).toBeUndefined();
    expect(context.event.geo).toBeUndefined();

    expect(client.config.plugins).not.toBeNull();
    while (client.config.plugins.length > 0) {
      client.config.removePlugin(client.config.plugins[0]);
    }

    client.config.addPlugin("1", 1, async (ctx: EventPluginContext) => {
      await delay(25);
      ctx.event.source = "plugin 1";
    });

    client.config.addPlugin("2", 2, (ctx: EventPluginContext) => {
      ctx.event.geo = "43.5775,88.4472";
      return Promise.resolve();
    });

    await EventPluginManager.run(context);
    expect(context.cancelled).toBe(false);
    expect(context.event.source).toBe("plugin 1");
    expect(context.event.geo).toBe("43.5775,88.4472");
  });

  test("setting cancel should stop plugin execution.", async () => {
    const client = new ExceptionlessClient();
    client.config.apiKey = "UNIT_TEST_API_KEY";

    const context = new EventPluginContext(client, {}, new EventContext());
    expect(client.config.plugins).not.toBeNull();
    while (client.config.plugins.length > 0) {
      client.config.removePlugin(client.config.plugins[0]);
    }

    client.config.addPlugin("1", 1, (ctx: EventPluginContext) => {
      ctx.cancelled = true;
      return Promise.resolve();
    });

    client.config.addPlugin("2", 2, () => {
      throw new Error("Plugin should not be called due to cancellation");
    });

    await EventPluginManager.run(context);
    expect(context.cancelled).toBe(true);
  });

  function createClient(): { client: ExceptionlessClient; logError: Mock<(message: string) => void> } {
    const client = new ExceptionlessClient();
    client.config.apiKey = "UNIT_TEST_API_KEY";
    const logError = vi.fn<(message: string) => void>();
    const log: ILog = {
      trace: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: logError
    };
    client.config.services.log = log;

    while (client.config.plugins.length > 0) {
      client.config.removePlugin(client.config.plugins[0]);
    }

    return {
      client,
      logError
    };
  }

  test("throwing error should log and continue with the event.", async () => {
    const { client, logError } = createClient();
    const context = new EventPluginContext(client, {}, new EventContext());

    client.config.addPlugin("1", 1, () => {
      throw new Error("Random Error");
    });

    client.config.addPlugin("2", 2, async (ctx: EventPluginContext) => {
      await delay(25);
      ctx.event.source = "plugin 2";
    });

    await EventPluginManager.run(context);
    expect(context.cancelled).toBe(false);
    expect(context.event.source).toBe("plugin 2");
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('"1"'));
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("Random Error"));
  });

  test("rejected promise should log and continue with the event.", async () => {
    const { client, logError } = createClient();
    const context = new EventPluginContext(client, {}, new EventContext());

    client.config.addPlugin("1", 1, () => Promise.reject(new Error("Async Error")));
    client.config.addPlugin("2", 2, (ctx: EventPluginContext) => {
      ctx.event.source = "plugin 2";
      return Promise.resolve();
    });

    await EventPluginManager.run(context);
    expect(context.cancelled).toBe(false);
    expect(context.event.source).toBe("plugin 2");
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("Async Error"));
  });

  test("throwing a symbol should log and continue with the event.", async () => {
    const { client, logError } = createClient();
    const context = new EventPluginContext(client, {}, new EventContext());

    client.config.addPlugin("1", 1, () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw Symbol("failure");
    });
    client.config.addPlugin("2", 2, (ctx: EventPluginContext) => {
      ctx.event.source = "plugin 2";
      return Promise.resolve();
    });

    await EventPluginManager.run(context);
    expect(context.cancelled).toBe(false);
    expect(context.event.source).toBe("plugin 2");
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("Symbol(failure)"));
  });

  test("plugin that cancels before throwing should keep the event cancelled.", async () => {
    const { client } = createClient();
    const context = new EventPluginContext(client, {}, new EventContext());

    client.config.addPlugin("1", 1, (ctx: EventPluginContext) => {
      ctx.cancelled = true;
      throw new Error("Random Error");
    });

    client.config.addPlugin("2", 2, () => {
      throw new Error("Plugin should not be called due to cancellation");
    });

    await EventPluginManager.run(context);
    expect(context.cancelled).toBe(true);
  });

  test("failing startup and suspend should log and run the remaining plugins.", async () => {
    const { client, logError } = createClient();
    const calls: string[] = [];

    client.config.addPlugin({
      name: "failing",
      priority: 1,
      startup: () => Promise.reject(new Error("Startup Error")),
      suspend: () => {
        throw new Error("Suspend Error");
      }
    });

    client.config.addPlugin({
      name: "working",
      priority: 2,
      startup: () => {
        calls.push("startup");
        return Promise.resolve();
      },
      suspend: () => {
        calls.push("suspend");
        return Promise.resolve();
      }
    });

    const context = new PluginContext(client);
    await EventPluginManager.startup(context);
    await EventPluginManager.suspend(context);

    expect(calls).toStrictEqual(["startup", "suspend"]);
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('"failing"'));
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("Startup Error"));
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("Suspend Error"));
  });

  test("should ensure config plugins are not wrapped.", async () => {
    const client = new ExceptionlessClient();
    client.config.apiKey = "UNIT_TEST_API_KEY";
    const context = new EventPluginContext(client, {}, new EventContext());

    expect(client.config.plugins).not.toBeNull();
    while (client.config.plugins.length > 0) {
      client.config.removePlugin(client.config.plugins[0]);
    }

    client.config.addPlugin("1", 1, () => {
      return Promise.resolve();
    });

    expect(client.config.plugins[0].name).toBe("1");
    expect(client.config.plugins.length).toBe(1);

    await EventPluginManager.run(context);
    expect(client.config.plugins[0].name).toBe("1");
    expect(client.config.plugins.length).toBe(1);
  });
});
