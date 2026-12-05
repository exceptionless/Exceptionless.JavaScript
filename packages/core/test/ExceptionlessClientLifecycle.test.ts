import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { Configuration } from "../src/configuration/Configuration.js";
import { ServerSettings, SettingsManager } from "../src/configuration/SettingsManager.js";
import { ExceptionlessClient } from "../src/ExceptionlessClient.js";
import { Event } from "../src/models/Event.js";
import { IEventPlugin } from "../src/plugins/IEventPlugin.js";
import { ISubmissionClient } from "../src/submission/ISubmissionClient.js";
import { Response } from "../src/submission/Response.js";

class StubSubmissionClient implements ISubmissionClient {
  public heartbeats: { id: string; close: boolean }[] = [];
  public getSettings = vi.fn(
    (): Promise<Response<ServerSettings>> => Promise.resolve(new Response<ServerSettings>(304, "", NaN, NaN, new ServerSettings({}, 0)))
  );

  public submitEvents(): Promise<Response> {
    return Promise.resolve(new Response(202, "", NaN, NaN, undefined));
  }

  public submitUserDescription(): Promise<Response> {
    return Promise.resolve(new Response(202, "", NaN, NaN, undefined));
  }

  public submitHeartbeat(id: string, close: boolean): Promise<Response> {
    this.heartbeats.push({
      id,
      close
    });
    return Promise.resolve(new Response(200, "", NaN, NaN, undefined));
  }
}

function createClient(): { client: ExceptionlessClient; enqueued: Event[]; submissionClient: StubSubmissionClient } {
  const client = new ExceptionlessClient();
  const submissionClient = new StubSubmissionClient();
  client.config.services.submissionClient = submissionClient;
  client.config.updateSettingsWhenIdleInterval = -1;

  const enqueued: Event[] = [];
  vi.spyOn(client.config.services.queue, "enqueue").mockImplementation((event: Event) => {
    enqueued.push(event);
    return Promise.resolve();
  });

  return {
    client,
    enqueued,
    submissionClient
  };
}

function createStartupPlugin(): IEventPlugin & { startup: ReturnType<typeof vi.fn> } {
  return {
    name: "StartupSpy",
    priority: 1,
    startup: vi.fn(() => Promise.resolve())
  };
}

describe("ExceptionlessClient lifecycle", () => {
  let clients: ExceptionlessClient[] = [];

  function track(client: ExceptionlessClient): ExceptionlessClient {
    clients.push(client);
    return client;
  }

  beforeEach(() => {
    clients = [];
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const client of clients) {
      await client.suspend();
    }
  });

  test("startup without arguments starts a client configured beforehand", async () => {
    const { client } = createClient();
    track(client);
    const plugin = createStartupPlugin();
    client.config.apiKey = "UNIT_TEST_API_KEY";
    client.config.addPlugin(plugin);

    await client.startup();

    expect(plugin.startup).toHaveBeenCalledTimes(1);
  });

  test("startup before an API key is set can be configured by a later call", async () => {
    const { client } = createClient();
    track(client);
    const plugin = createStartupPlugin();

    await client.startup();
    await client.startup((config) => {
      config.apiKey = "UNIT_TEST_API_KEY";
      config.addPlugin(plugin);
    });

    expect(client.config.apiKey).toBe("UNIT_TEST_API_KEY");
    expect(plugin.startup).toHaveBeenCalledTimes(1);
  });

  test("startup after the client has started ignores new configuration", async () => {
    const { client } = createClient();
    track(client);

    await client.startup("UNIT_TEST_API_KEY");
    await client.startup("OTHER_UNIT_TEST_API_KEY");

    expect(client.config.apiKey).toBe("UNIT_TEST_API_KEY");
  });

  test("concurrent startups share the session start", async () => {
    // Arrange
    const { client, enqueued } = createClient();
    track(client);
    client.config.apiKey = "UNIT_TEST_API_KEY";
    client.config.useSessions(false, undefined, true);

    // Act
    await Promise.all([client.startup(), client.startup()]);

    // Assert
    expect(enqueued.filter((event) => event.type === "session")).toHaveLength(1);
  });

  test("concurrent resumes replace a pending session that ended", async () => {
    // Arrange
    const { client, enqueued, submissionClient } = createClient();
    track(client);
    client.config.apiKey = "UNIT_TEST_API_KEY";
    client.config.useSessions(false, undefined, true);
    let startReached!: () => void;
    const starting = new Promise<void>((resolve) => {
      startReached = resolve;
    });
    let releaseStart!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    let starts = 0;
    client.config.addPlugin({
      name: "HoldFirstSession",
      priority: 30,
      async run(context) {
        if (context.event.type === "session" && ++starts === 1) {
          startReached();
          await gate;
        }
      }
    });

    // Act
    const first = client.startup();
    await starting;
    const firstId = client.config.currentSessionIdentifier;
    await client.submitSessionEnd(firstId);
    const resumes = Promise.all([client.startup(), client.startup()]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const startsBeforeRelease = starts;
    releaseStart();
    await Promise.all([first, resumes]);
    await client.startup();

    // Assert
    expect(startsBeforeRelease).toBe(1);
    expect(submissionClient.heartbeats).toContainEqual({
      id: firstId,
      close: true
    });
    const sessions = enqueued.filter((event) => event.type === "session");
    expect(sessions).toHaveLength(2);
    expect(sessions[0].reference_id).toBe(firstId);
    expect(sessions[1].reference_id).not.toBe(firstId);
  });

  test("a cancelled start after session expiry can be retried", async () => {
    // Arrange
    vi.useFakeTimers({
      toFake: ["Date"]
    });
    const { client, enqueued } = createClient();
    track(client);
    client.config.apiKey = "UNIT_TEST_API_KEY";
    client.config.useSessions(false, undefined, true);
    await client.startup();
    await client.suspend();
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    let attempts = 0;
    client.config.addPlugin({
      name: "CancelFirstStart",
      priority: 1,
      run(context) {
        if (context.event.type === "session") {
          context.cancelled = ++attempts === 1;
        }
        return Promise.resolve();
      }
    });

    // Act
    await Promise.all([client.startup(), client.startup()]);
    expect(attempts).toBe(1);
    await client.startup();

    // Assert
    expect(attempts).toBe(2);
    expect(enqueued.filter((event) => event.type === "session")).toHaveLength(2);
  });

  test("resuming after a short suspension continues the current session", async () => {
    const { client, enqueued } = createClient();
    track(client);

    await client.startup((config) => {
      config.apiKey = "UNIT_TEST_API_KEY";
      config.useSessions(false);
    });
    await client.suspend();
    await client.startup();

    expect(enqueued.filter((e) => e.type === "session")).toHaveLength(1);
  });

  test("resuming after the server's inactivity period starts a new session", async () => {
    vi.useFakeTimers({
      toFake: ["Date"]
    });
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    const { client, enqueued } = createClient();
    track(client);

    await client.startup((config) => {
      config.apiKey = "UNIT_TEST_API_KEY";
      config.useSessions(false);
    });
    await client.suspend();
    vi.setSystemTime(new Date("2026-01-01T10:05:01Z"));
    await client.startup();

    expect(enqueued.filter((e) => e.type === "session")).toHaveLength(2);
  });

  test("resuming after the session ended starts a new session", async () => {
    const { client, enqueued } = createClient();
    track(client);

    await client.startup((config) => {
      config.apiKey = "UNIT_TEST_API_KEY";
      config.useSessions(false, undefined, true);
    });
    await client.submitSessionEnd();
    await client.suspend();
    await client.startup();

    const sessions = enqueued.filter((e) => e.type === "session");
    expect(sessions).toHaveLength(2);
    expect(sessions[0].reference_id).not.toBe(sessions[1].reference_id);
  });

  test("processQueue waits for a submission that is already in flight", async () => {
    const client = new ExceptionlessClient();
    client.config.apiKey = "UNIT_TEST_API_KEY";
    client.config.updateSettingsWhenIdleInterval = -1;
    const submissionClient = new StubSubmissionClient();
    client.config.services.submissionClient = submissionClient;
    let finishSubmission: () => void = () => {};
    const submitEvents = vi.spyOn(submissionClient, "submitEvents").mockReturnValueOnce(
      new Promise((resolve) => {
        finishSubmission = () => resolve(new Response(202, "", NaN, NaN, undefined));
      })
    );
    await client.config.services.queue.enqueue({
      type: "log",
      message: "in flight"
    });

    const backgroundRun = client.processQueue();
    let finished = false;
    const secondRun = client.processQueue().then(() => {
      finished = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(finished).toBe(false);

    finishSubmission();
    await Promise.all([backgroundRun, secondRun]);
    expect(finished).toBe(true);
    expect(submitEvents).toHaveBeenCalledTimes(1);
  });
});

describe("Server settings", () => {
  test("removes settings the server no longer sends and keeps local settings", () => {
    const config = new Configuration();
    config.settings["local"] = "value";

    config.applyServerSettings(
      new ServerSettings(
        {
          "@@error:TypeError": "false"
        },
        1
      )
    );
    config.applyServerSettings(
      new ServerSettings(
        {
          "@@log:*": "info"
        },
        2
      )
    );

    expect(config.settings).toEqual({
      local: "value",
      "@@log:*": "info"
    });
    expect(config.settingsVersion).toBe(2);
  });

  test("keeps local settings changed after server settings were applied", () => {
    const config = new Configuration();
    config.applyServerSettings(
      new ServerSettings(
        {
          "@@error:TypeError": "false"
        },
        1
      )
    );

    config.settings["@@log:*"] = "off";
    config.applyServerSettings(new ServerSettings({}, 2));

    expect(config.settings).toEqual({
      "@@log:*": "off"
    });
  });

  test("restores a local setting when the server stops overriding it", () => {
    const config = new Configuration();
    config.settings["@@log:*"] = "info";

    config.applyServerSettings(
      new ServerSettings(
        {
          "@@log:*": "off"
        },
        1
      )
    );
    expect(config.settings["@@log:*"]).toBe("off");

    config.applyServerSettings(new ServerSettings({}, 2));
    expect(config.settings["@@log:*"]).toBe("info");
  });

  test("restores a local setting that matched the server override", () => {
    const config = new Configuration();
    config.settings["@@log:*"] = "off";

    config.applyServerSettings(
      new ServerSettings(
        {
          "@@log:*": "off"
        },
        1
      )
    );
    config.applyServerSettings(new ServerSettings({}, 2));

    expect(config.settings["@@log:*"]).toBe("off");
  });

  test("ignores server settings that are not strings", () => {
    const config = new Configuration();

    config.applyServerSettings(
      new ServerSettings(
        {
          "@@DataExclusions": ["password"] as unknown as string,
          "@@log:*": "info"
        },
        1
      )
    );

    expect(config.settings).toEqual({
      "@@log:*": "info"
    });
    expect(config.dataExclusions).toEqual([]);
  });

  test("updates settings for each configuration independently", async () => {
    const first = createClient();
    const second = createClient();
    first.client.config.apiKey = "UNIT_TEST_API_KEY";
    second.client.config.apiKey = "OTHER_UNIT_TEST_API_KEY";
    let release: () => void = () => {};
    first.submissionClient.getSettings.mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve(new Response<ServerSettings>(304, "", NaN, NaN, new ServerSettings({}, 0)));
      })
    );

    const firstUpdate = SettingsManager.updateSettings(first.client.config);
    await SettingsManager.updateSettings(second.client.config);
    release();
    await firstUpdate;

    expect(second.submissionClient.getSettings).toHaveBeenCalledTimes(1);
  });
});

describe("Configuration plugins", () => {
  test("removing a plugin while iterating does not skip the next plugin", () => {
    const config = new Configuration();
    const visited: string[] = [];

    for (const plugin of config.plugins) {
      visited.push(plugin.name as string);
      if (visited.length === 1) {
        config.removePlugin(plugin);
      }
    }

    expect(visited).toHaveLength(new Configuration().plugins.length);
  });
});
