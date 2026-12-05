import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { Configuration } from "../../src/configuration/Configuration.js";
import { ServerSettings } from "../../src/configuration/SettingsManager.js";
import { Event } from "../../src/models/Event.js";
import { DefaultEventQueue } from "../../src/queue/DefaultEventQueue.js";
import { InMemoryStorage } from "../../src/storage/InMemoryStorage.js";
import { ISubmissionClient } from "../../src/submission/ISubmissionClient.js";
import { Response } from "../../src/submission/Response.js";
import { delay } from "../helpers.js";

function signal(): { wait: Promise<void>; release: () => void } {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    wait,
    release
  };
}

describe("DefaultEventQueue", () => {
  let config: Configuration;

  beforeEach(async () => {
    config = new Configuration();
    config.apiKey = "UNIT_TEST_API_KEY";
    config.serverUrl = "http://server.localhost:5000";
    config.usePersistedQueueStorage = true;

    // Ensure storage is empty before tests
    await config.services.storage.clear();
  });

  afterEach(async () => {
    const queue = config.services.queue;
    await queue.suspend();
  });

  test("should enqueue event", async () => {
    const event: Event = {
      type: "log",
      reference_id: "123454321"
    };
    await config.services.queue.enqueue(event);
    expect(await config.services.storage.length()).toBe(1);
  });

  test("should process queue", async () => {
    const event: Event = {
      type: "log",
      reference_id: "123454321"
    };
    await config.services.queue.enqueue(event);
    expect(await config.services.storage.length()).toBe(1);
    await config.services.queue.process();

    config.services.queue.onEventsPosted(async () => {
      expect((config.services.queue as { _suspendProcessingUntil?: Date })._suspendProcessingUntil).toBeUndefined();
      expect(await config.services.storage.length()).toBe(0);
    });
  });

  test("should discard event submission", async () => {
    await config.services.queue.suspendProcessing(1, true);

    const event: Event = {
      type: "log",
      reference_id: "123454321"
    };
    await config.services.queue.enqueue(event);
    expect(await config.services.storage.length()).toBe(0);
  });

  test("should suspend processing", async () => {
    await config.services.queue.suspendProcessing(0.0001);

    const event: Event = {
      type: "log",
      reference_id: "123454321"
    };
    await config.services.queue.enqueue(event);
    expect(await config.services.storage.length()).toBe(1);

    await delay(25);
    const suspendProcessingUntil = (config.services.queue as { _suspendProcessingUntil?: Date })._suspendProcessingUntil;
    const expectedLength = suspendProcessingUntil ? 1 : 0;
    expect(await config.services.storage.length()).toBe(expectedLength);
  });

  test("should respect max items", async () => {
    config.services.queue = new DefaultEventQueue(config, 1);
    const event: Event = {
      type: "log",
      reference_id: "123454321"
    };
    for (let index = 0; index < 2; index++) {
      await config.services.queue.enqueue(event);
      expect(await config.services.storage.length()).toBe(1);
    }
  });
});

class ScriptedSubmissionClient implements ISubmissionClient {
  public submissions: Event[][] = [];

  public constructor(private statuses: number[] = []) {}

  public submitEvents(events: Event[]): Promise<Response> {
    this.submissions.push(events);
    const status = this.statuses.length > 0 ? (this.statuses.shift() as number) : 202;
    return Promise.resolve(new Response(status, "", NaN, NaN, undefined));
  }

  public getSettings(): Promise<Response<ServerSettings>> {
    return Promise.reject(new Error("Not implemented"));
  }

  public submitUserDescription(): Promise<Response> {
    return Promise.reject(new Error("Not implemented"));
  }

  public submitHeartbeat(): Promise<Response> {
    return Promise.reject(new Error("Not implemented"));
  }

  public get submittedReferenceIds(): (string | undefined)[] {
    return this.submissions.flat().map((e) => e.reference_id);
  }
}

describe("DefaultEventQueue submission", () => {
  let config: Configuration;
  let client: ScriptedSubmissionClient;

  function useClient(statuses: number[] = []): ScriptedSubmissionClient {
    client = new ScriptedSubmissionClient(statuses);
    config.services.submissionClient = client;
    return client;
  }

  function createEvent(referenceId: string): Event {
    return {
      type: "log",
      reference_id: referenceId
    };
  }

  async function storedQueueKeys(): Promise<string[]> {
    return (await config.services.storage.keys()).filter((key) => key.startsWith("q:"));
  }

  beforeEach(async () => {
    config = new Configuration();
    config.apiKey = "UNIT_TEST_API_KEY";
    config.serverUrl = "http://server.localhost:5000";
    config.usePersistedQueueStorage = true;
    await config.services.storage.clear();
    useClient();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await config.services.queue.suspend();
  });

  test("sends events enqueued before the first process exactly once", async () => {
    await config.services.queue.enqueue(createEvent("event-0001"));
    await config.services.queue.enqueue(createEvent("event-0002"));

    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["event-0001", "event-0002"]);
    expect(await storedQueueKeys()).toHaveLength(0);
  });

  test("loads events persisted by an earlier session first and in order", async () => {
    const { storage } = config.services;
    await storage.setItem("q:2000.json", JSON.stringify(createEvent("persisted-2")));
    await storage.setItem("q:1000-abc.json", JSON.stringify(createEvent("persisted-1")));
    await config.services.queue.enqueue(createEvent("current-01"));

    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["persisted-1", "persisted-2", "current-01"]);
  });

  test("removes an unreadable persisted entry and still loads the rest", async () => {
    const { storage } = config.services;
    await storage.setItem("q:1000.json", "{not json");
    await storage.setItem("q:2000.json", JSON.stringify(createEvent("persisted-2")));

    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["persisted-2"]);
    expect(await storage.getItem("q:1000.json")).toBeNull();
  });

  test("applies max items to persisted events", async () => {
    config.services.queue = new DefaultEventQueue(config, 2);
    const { storage } = config.services;
    for (let index = 1; index <= 3; index++) {
      await storage.setItem(`q:${index}000.json`, JSON.stringify(createEvent(`persisted-${index}`)));
    }

    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["persisted-2", "persisted-3"]);
    expect(await storedQueueKeys()).toHaveLength(0);
  });

  test("skips persisted events another client already submitted", async () => {
    await config.services.queue.enqueue(createEvent("event-0001"));
    await config.services.queue.enqueue(createEvent("event-0002"));
    const [firstKey] = (await storedQueueKeys()).sort();
    await config.services.storage.removeItem(firstKey);

    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["event-0002"]);
  });

  test("concurrent queues sharing localStorage submit a persisted event once with Web Locks", async () => {
    // Arrange
    config.useLocalStorage();
    const otherQueue = new DefaultEventQueue(config);
    await config.services.queue.enqueue(createEvent("event-0001"));
    const held = new Map<string, Promise<unknown>>();
    vi.stubGlobal("navigator", {
      locks: {
        async request(name: string, action: () => Promise<unknown>) {
          const previous = held.get(name);
          const done = signal();
          held.set(name, done.wait);
          await previous;
          try {
            return await action();
          } finally {
            done.release();
          }
        }
      }
    });

    try {
      // Act
      await Promise.all([config.services.queue.process(), otherQueue.process()]);

      // Assert
      expect(client.submittedReferenceIds).toEqual(["event-0001"]);
      expect(await storedQueueKeys()).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("disabling a client while it waits for the storage lock preserves its queued events", async () => {
    // Arrange
    config.useLocalStorage();
    const requested = signal();
    const available = signal();
    vi.stubGlobal("navigator", {
      locks: {
        async request(_name: string, action: () => Promise<unknown>) {
          requested.release();
          await available.wait;
          return action();
        }
      }
    });

    try {
      await config.services.queue.enqueue(createEvent("event-0001"));

      // Act
      const processing = config.services.queue.process();
      await requested.wait;
      config.enabled = false;
      available.release();
      await processing;

      // Assert
      expect(client.submissions).toHaveLength(0);
      expect(await storedQueueKeys()).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("gives queue entries from the same millisecond distinct keys", async () => {
    vi.useFakeTimers({
      toFake: ["Date"]
    });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const otherQueue = new DefaultEventQueue(config);

    await config.services.queue.enqueue(createEvent("event-0001"));
    await otherQueue.enqueue(createEvent("event-0002"));

    expect(await storedQueueKeys()).toHaveLength(2);
  });

  test.each([200, 201, 204])("treats a %i response as sent", async (status) => {
    useClient([status]);
    await config.services.queue.enqueue(createEvent("event-0001"));

    await config.services.queue.process();
    await config.services.queue.process();

    expect(client.submissions).toHaveLength(1);
    expect(await storedQueueKeys()).toHaveLength(0);
  });

  test("sends every batch in one process call", async () => {
    config.submissionBatchSize = 2;
    for (let index = 1; index <= 5; index++) {
      await config.services.queue.enqueue(createEvent(`event-000${index}`));
    }

    await config.services.queue.process();

    expect(client.submissions.map((batch) => batch.length)).toEqual([2, 2, 1]);
  });

  test("processes queued events when the configured batch size is NaN", async () => {
    // Arrange
    config.submissionBatchSize = Number.NaN;
    await config.services.queue.enqueue(createEvent("event-0001"));
    // Bound a regression so that an empty-batch loop fails the assertion instead of hanging the worker.
    let validityChecks = 0;
    const loopGuard = vi.spyOn(config, "isValid", "get").mockImplementation(() => ++validityChecks <= 10);

    // Act
    try {
      await config.services.queue.process();
    } finally {
      loopGuard.mockRestore();
    }

    // Assert
    expect(client.submittedReferenceIds).toEqual(["event-0001"]);
    expect(await storedQueueKeys()).toHaveLength(0);
  });

  test("retries a too-large batch in smaller batches without changing the configured batch size", async () => {
    config.submissionBatchSize = 4;
    useClient([413]);
    for (let index = 1; index <= 4; index++) {
      await config.services.queue.enqueue(createEvent(`event-000${index}`));
    }

    await config.services.queue.process();

    expect(client.submissions.map((batch) => batch.length)).toEqual([4, 3, 1]);
    expect(client.submittedReferenceIds.slice(4)).toEqual(["event-0001", "event-0002", "event-0003", "event-0004"]);
    expect(config.submissionBatchSize).toBe(4);
  });

  test("drops a single event that is too large and keeps sending", async () => {
    config.submissionBatchSize = 1;
    useClient([413]);
    await config.services.queue.enqueue(createEvent("event-0001"));
    await config.services.queue.enqueue(createEvent("event-0002"));

    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["event-0001", "event-0002"]);
    expect(await storedQueueKeys()).toHaveLength(0);
  });

  test.each([429, 500, 503])("keeps events and backs off for five minutes after a %i response", async (status) => {
    vi.useFakeTimers({
      toFake: ["Date"]
    });
    // On a quarter hour, where the old backoff calculation produced no delay.
    vi.setSystemTime(new Date("2026-01-01T10:15:00Z"));
    useClient([status]);
    await config.services.queue.enqueue(createEvent("event-0001"));

    await config.services.queue.process();
    await config.services.queue.process();
    expect(client.submissions).toHaveLength(1);
    expect(await storedQueueKeys()).toHaveLength(1);

    vi.setSystemTime(new Date("2026-01-01T10:20:01Z"));
    await config.services.queue.process();
    expect(client.submissions).toHaveLength(2);
    expect(await storedQueueKeys()).toHaveLength(0);
  });

  test("keeps events and backs off when the submission throws", async () => {
    vi.useFakeTimers({
      toFake: ["Date"]
    });
    vi.setSystemTime(new Date("2026-01-01T10:15:00Z"));
    const submitEvents = vi.spyOn(client, "submitEvents").mockRejectedValueOnce(new Error("Failed to fetch"));
    await config.services.queue.enqueue(createEvent("event-0001"));

    await config.services.queue.process();
    await config.services.queue.process();

    expect(submitEvents).toHaveBeenCalledTimes(1);
    expect(await storedQueueKeys()).toHaveLength(1);
  });

  test("discards queued and new events after a 402 response", async () => {
    vi.useFakeTimers({
      toFake: ["Date"]
    });
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    useClient([402]);
    await config.services.queue.enqueue(createEvent("event-0001"));

    await config.services.queue.process();
    await config.services.queue.enqueue(createEvent("event-0002"));

    expect(await storedQueueKeys()).toHaveLength(0);
  });

  test("sends an event from memory when persisting it fails", async () => {
    const storage = new InMemoryStorage();
    vi.spyOn(storage, "setItem").mockRejectedValue(new Error("QuotaExceededError"));
    config.services.storage = storage;

    await config.services.queue.enqueue(createEvent("event-0001"));
    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["event-0001"]);
  });

  test("waits for a pending write before sending the event", async () => {
    const storage = new InMemoryStorage();
    let finishWrite: () => void = () => {};
    const setItem = storage.setItem.bind(storage);
    vi.spyOn(storage, "setItem").mockImplementationOnce(
      (key, value) =>
        new Promise((resolve) => {
          finishWrite = () => void setItem(key, value).then(resolve);
        })
    );
    config.services.storage = storage;

    const enqueued = config.services.queue.enqueue(createEvent("event-0001"));
    const processed = config.services.queue.process();
    finishWrite();
    await Promise.all([enqueued, processed]);

    expect(client.submittedReferenceIds).toEqual(["event-0001"]);
    expect(await storage.keys()).toHaveLength(0);
  });

  test("stops sending batches once the client is disabled", async () => {
    config.submissionBatchSize = 1;
    config.services.queue.onEventsPosted(() => {
      config.enabled = false;
      return Promise.resolve();
    });
    await config.services.queue.enqueue(createEvent("event-0001"));
    await config.services.queue.enqueue(createEvent("event-0002"));

    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["event-0001"]);
  });

  test("keeps a persisted entry that could not be read", async () => {
    const { storage } = config.services;
    await storage.setItem("q:1000.json", JSON.stringify(createEvent("persisted-1")));
    vi.spyOn(storage, "getItem").mockRejectedValueOnce(new Error("Storage unavailable"));

    await config.services.queue.process();

    expect(client.submissions).toHaveLength(0);
    expect(await storedQueueKeys()).toEqual(["q:1000.json"]);
  });

  test("sends an event from memory when storage throws synchronously", async () => {
    const storage = new InMemoryStorage();
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    config.services.storage = storage;

    await config.services.queue.enqueue(createEvent("event-0001"));
    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["event-0001"]);
  });

  test("process waits for a run that is already sending", async () => {
    let finishSubmission: () => void = () => {};
    const submitEvents = client.submitEvents.bind(client);
    vi.spyOn(client, "submitEvents").mockImplementationOnce(
      (events) =>
        new Promise((resolve) => {
          finishSubmission = () => void submitEvents(events).then(resolve);
        })
    );
    await config.services.queue.enqueue(createEvent("event-0001"));

    const first = config.services.queue.process();
    let secondFinished = false;
    const second = config.services.queue.process().then(() => {
      secondFinished = true;
    });
    await delay(10);
    expect(secondFinished).toBe(false);

    finishSubmission();
    await Promise.all([first, second]);
    expect(secondFinished).toBe(true);
    expect(await storedQueueKeys()).toHaveLength(0);
  });

  test("an independent process call waits for delivery while an async handler reenters the queue", async () => {
    // Arrange
    config.submissionBatchSize = 1;
    const { queue } = config.services;
    const handlerStarted = signal();
    const resumeHandler = signal();
    const handlerDone = signal();
    const secondSubmission = signal();
    const submit = client.submitEvents.bind(client);
    vi.spyOn(client, "submitEvents").mockImplementation(async (events) => {
      if (events[0].reference_id === "event-0002") {
        await secondSubmission.wait;
      }
      return submit(events);
    });
    queue.onEventsPosted(async (events) => {
      if (events[0].reference_id === "event-0001") {
        handlerStarted.release();
        await resumeHandler.wait;
        await queue.process();
        handlerDone.release();
      }
    });
    await queue.enqueue(createEvent("event-0001"));
    await queue.enqueue(createEvent("event-0002"));

    // Act
    const first = queue.process();
    await handlerStarted.wait;
    let externalFinished = false;
    async function processIndependently(): Promise<void> {
      await queue.process();
      externalFinished = true;
    }
    const external = processIndependently();
    resumeHandler.release();
    await delay(0);

    // Assert
    expect(externalFinished).toBe(false);
    secondSubmission.release();
    await Promise.all([first, external, handlerDone.wait]);
    expect(client.submittedReferenceIds).toEqual(["event-0001", "event-0002"]);
  });

  test("an onEventsPosted handler that processes the queue does not wait for its own run", async () => {
    config.services.queue.onEventsPosted(() => config.services.queue.process());
    await config.services.queue.enqueue(createEvent("event-0001"));

    await config.services.queue.process();
    await config.services.queue.enqueue(createEvent("event-0002"));
    await config.services.queue.process();

    expect(client.submittedReferenceIds).toEqual(["event-0001", "event-0002"]);
  });
});
