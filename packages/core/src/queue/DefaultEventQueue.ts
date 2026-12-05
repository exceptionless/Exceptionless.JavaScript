import { Configuration } from "../configuration/Configuration.js";
import { ILog } from "../logging/ILog.js";
import { Event } from "../models/Event.js";
import { IEventQueue } from "../queue/IEventQueue.js";
import { LocalStorage, withQueueLock } from "../storage/LocalStorage.js";
import { Response } from "../submission/Response.js";
import { allowProcessToExitWithoutWaitingForTimerOrInterval, guid } from "../Utils.js";

interface EventQueueItem {
  file: string;
  event: Event;
  /** True once the event has been written to (or was loaded from) persisted storage. */
  persisted?: boolean;
  /** The pending write to persisted storage. */
  write?: Promise<void>;
}

interface SubmissionResult {
  continueProcessing: boolean;
  retryWithBatchSize?: number;
}

export class DefaultEventQueue implements IEventQueue {
  /**
   * A list of handlers that will be fired when events are submitted.
   * @type {Array}
   * @private
   */
  private _handlers: Array<(events: Event[], response: Response) => Promise<void>> = [];

  /**
   * Suspends processing until the specified time.
   * @type {Date}
   * @private
   */
  private _suspendProcessingUntil?: Date;

  /**
   * Discards queued items until the specified time.
   * @type {Date}
   * @private
   */
  private _discardQueuedItemsUntil?: Date;

  /**
   * The queue run that is currently sending events, if any.
   * @private
   */
  private _processing: Promise<void> | undefined;

  /**
   * Processes the queue every xx seconds.
   * @type {Interval}
   * @private
   */
  private _queueIntervalId: ReturnType<typeof setInterval> | undefined;

  private readonly QUEUE_PREFIX: string = "q:";
  private readonly DEFAULT_SUSPENSION_MINUTES: number = 5;
  private _lastFileTimestamp = 0;
  private _queue: EventQueueItem[] = [];
  private _loadPersistedEvents = true;

  constructor(
    private config: Configuration,
    private maxItems: number = 250
  ) {}

  public async enqueue(event: Event): Promise<void> {
    const eventWillNotBeQueued = "The event will not be queued.";
    const config: Configuration = this.config;
    const log: ILog = config.services.log;

    if (!config.enabled) {
      log.info(`Configuration is disabled. ${eventWillNotBeQueued}`);
      return;
    }

    if (!config.isValid) {
      log.info(`Invalid Api Key. ${eventWillNotBeQueued}`);
      return;
    }

    if (this.areQueuedItemsDiscarded()) {
      log.info(`Queue items are currently being discarded. ${eventWillNotBeQueued}`);
      return;
    }

    const file = await this.enqueueEvent(event);
    const logText = `type=${<string>event.type} reference_id=${<string>event.reference_id} source=${<string>event.source} message=${<string>event.message}`;
    log.info(`Enqueued event: ${file} (${logText})`);
  }

  public async process(): Promise<void> {
    const queueNotProcessed = "The queue will not be processed";
    const { log } = this.config.services;

    if (this._processing) {
      return this._processing;
    }

    log.trace("Processing queue...");
    if (!this.config.enabled) {
      log.info(`Configuration is disabled: ${queueNotProcessed}`);
      return;
    }

    if (!this.config.isValid) {
      log.info(`Invalid Api Key: ${queueNotProcessed}`);
      return;
    }

    if (this.isQueueProcessingSuspended()) {
      log.trace(`Queue processing is suspended: ${queueNotProcessed}`);
      return;
    }

    this._processing = this.processBatches().finally(() => {
      this._processing = undefined;
    });
    return this._processing;
  }

  private async processBatches(): Promise<void> {
    const { log } = this.config.services;
    try {
      if (this._loadPersistedEvents) {
        if (this.config.usePersistedQueueStorage) {
          await this.loadEvents();
        }

        this._loadPersistedEvents = false;
      }

      // Send batches until the queue is empty or a submission fails. Events enqueued while sending are picked up too.
      let batchSize = Math.max(1, this.config.submissionBatchSize) || 1;
      while (this._queue.length > 0 && this.config.enabled && this.config.isValid && !this.isQueueProcessingSuspended()) {
        const storage = this.config.services.storage;
        const batch =
          this.config.usePersistedQueueStorage && storage instanceof LocalStorage
            ? await storage[withQueueLock](() => this.submitBatch(batchSize))
            : await this.submitBatch(batchSize);
        if (!batch) {
          continue;
        }

        const { events, response, result } = batch;
        // A handler can await this queue run. Delivery must continue independently of its completion.
        void this.eventsPosted(events, response);

        if (result.retryWithBatchSize) {
          batchSize = result.retryWithBatchSize;
        } else if (!result.continueProcessing) {
          break;
        }
      }

      log.trace("Finished processing queue");
    } catch (ex) {
      log.error(`Error processing queue: ${ex instanceof Error ? ex.message : ex + ""}`);
      await this.suspendProcessing();
    }
  }

  private async submitBatch(batchSize: number): Promise<{ events: Event[]; response: Response; result: SubmissionResult } | undefined> {
    const items = await this.getNextBatch(batchSize);
    // A tab can disable or suspend the client while this batch is waiting for another tab's lock.
    if (items.length === 0 || !this.config.enabled || !this.config.isValid || this.isQueueProcessingSuspended()) {
      return undefined;
    }

    this.config.services.log.info(`Sending ${items.length} events to ${this.config.serverUrl}`);
    const events = items.map((item) => item.event);
    const response = await this.config.services.submissionClient.submitEvents(events);
    const result = await this.processSubmissionResponse(response, items, batchSize);
    return {
      events,
      response,
      result
    };
  }

  public startup(): Promise<void> {
    if (!this._queueIntervalId) {
      // TODO: Fix awaiting promise.
      this._queueIntervalId = setInterval(() => void this.onProcessQueue(), 10000);
      allowProcessToExitWithoutWaitingForTimerOrInterval(this._queueIntervalId);
    }

    return Promise.resolve();
  }

  public suspend(): Promise<void> {
    clearInterval(this._queueIntervalId);
    this._queueIntervalId = undefined;
    return Promise.resolve();
  }

  public async suspendProcessing(durationInMinutes?: number, discardFutureQueuedItems?: boolean, clearQueue?: boolean): Promise<void> {
    const config: Configuration = this.config; // Optimization for minifier.

    const currentDate = new Date();
    if (!durationInMinutes || durationInMinutes <= 0) {
      durationInMinutes = this.DEFAULT_SUSPENSION_MINUTES;
    }

    config.services.log.info(`Suspending processing for ${durationInMinutes} minutes.`);
    this._suspendProcessingUntil = new Date(currentDate.getTime() + durationInMinutes * 60000);

    if (discardFutureQueuedItems) {
      this._discardQueuedItemsUntil = this._suspendProcessingUntil;
    }

    if (clearQueue) {
      // Account is over the limit and we want to ensure that the sample size being sent in will contain newer errors.
      await this.removeEvents(this._queue);
    }
  }

  // TODO: See if this makes sense.
  public onEventsPosted(handler: (events: Event[], response: Response) => Promise<void>): void {
    handler && this._handlers.push(handler);
  }

  private async eventsPosted(events: Event[], response: Response): Promise<void> {
    const handlers = this._handlers;
    for (const handler of handlers) {
      try {
        await handler(events, response);
      } catch (ex) {
        try {
          this.config.services.log.error(`Error calling onEventsPosted handler: ${ex instanceof Error ? ex.message : String(ex)}`);
        } catch {
          // A custom logger or thrown value can itself throw. Continue notifying the remaining handlers.
        }
      }
    }
  }

  private areQueuedItemsDiscarded(): boolean {
    return (this._discardQueuedItemsUntil && this._discardQueuedItemsUntil > new Date()) || false;
  }

  private isQueueProcessingSuspended(): boolean {
    return (this._suspendProcessingUntil && this._suspendProcessingUntil > new Date()) || false;
  }

  private async onProcessQueue(): Promise<void> {
    if (!this.isQueueProcessingSuspended() && !this._processing) {
      await this.process();
    }
  }

  private async processSubmissionResponse(response: Response, items: EventQueueItem[], batchSize: number): Promise<SubmissionResult> {
    const noSubmission = "The event will not be submitted";
    const config: Configuration = this.config;
    const log: ILog = config.services.log;

    if (response.success) {
      log.info(`Sent ${items.length} events`);
      await this.removeEvents(items);
      return {
        continueProcessing: response.rateLimitRemaining !== 0
      };
    }

    if (response.status === 429 || response.status === 503) {
      // You are currently over your rate limit or the servers are under stress.
      log.error("Server returned service unavailable");
      await this.suspendProcessing();
      return {
        continueProcessing: false
      };
    }

    if (response.status === 402) {
      // If the organization over the rate limit then discard the event.
      log.info("Too many events have been submitted, please upgrade your plan");
      await this.suspendProcessing(0, true, true);
      return {
        continueProcessing: false
      };
    }

    if (response.status === 401 || response.status === 403) {
      // The api key was suspended or could not be authorized.
      log.info(`Unable to authenticate, please check your configuration. ${noSubmission}`);
      await this.suspendProcessing(15);
      await this.removeEvents(items);
      return {
        continueProcessing: false
      };
    }

    if (response.status === 400 || response.status === 404) {
      // The service end point could not be found.
      log.error(`Error while trying to submit data: ${response.message}`);
      await this.suspendProcessing(60 * 4);
      await this.removeEvents(items);
      return {
        continueProcessing: false
      };
    }

    if (response.status === 413) {
      const message = "Event submission discarded for being too large.";
      if (items.length > 1) {
        log.error(`${message} Retrying with smaller batch size.`);
        return {
          continueProcessing: true,
          retryWithBatchSize: Math.max(1, Math.round(Math.min(batchSize, items.length) / 1.5))
        };
      }

      log.error(`${message} ${noSubmission}`);
      await this.removeEvents(items);
      return {
        continueProcessing: true
      };
    }

    log.error(`Error submitting events: ${response.message || "Please check the network tab for more info."}`);
    await this.suspendProcessing();
    return {
      continueProcessing: false
    };
  }

  /**
   * Returns the next batch of queued events. When the queue is persisted, events that another client instance
   * sharing the same storage (for example, another browser tab) has already sent and removed are skipped.
   */
  private async getNextBatch(batchSize: number): Promise<EventQueueItem[]> {
    const items = this._queue.slice(0, batchSize);
    if (!this.config.usePersistedQueueStorage) {
      return items;
    }

    const { log, storage } = this.config.services;
    const available: EventQueueItem[] = [];
    const removed: EventQueueItem[] = [];
    for (const item of items) {
      await item.write;
      if (!item.persisted) {
        available.push(item);
        continue;
      }

      try {
        if ((await storage.getItem(item.file)) === null) {
          removed.push(item);
          continue;
        }
      } catch (ex) {
        log.error(`Error reading queue item from storage: ${ex instanceof Error ? ex.message : ex + ""}`);
      }

      available.push(item);
    }

    if (removed.length > 0) {
      log.trace(`Skipping ${removed.length} queued events that were already submitted`);
      this._queue = this._queue.filter((i) => !removed.includes(i));
    }

    return available;
  }

  private async loadEvents(): Promise<void> {
    if (!this.config.usePersistedQueueStorage) {
      return;
    }

    const { log, storage } = this.config.services;
    let files: string[];
    try {
      files = await storage.keys();
    } catch (ex) {
      log.error(`Error loading queue items from storage: ${ex instanceof Error ? ex.message : ex + ""}`);
      return;
    }

    const queuedFiles = new Set(this._queue.map((i) => i.file));
    const loaded: EventQueueItem[] = [];
    for (const file of files) {
      if (!file?.startsWith(this.QUEUE_PREFIX) || queuedFiles.has(file)) {
        continue;
      }

      let json: string | null;
      try {
        json = await storage.getItem(file);
      } catch (ex) {
        // Leave the entry in storage so a later session can load it.
        log.error(`Error reading queue item "${file}" from storage: ${ex instanceof Error ? ex.message : ex + ""}`);
        continue;
      }

      if (!json) {
        continue;
      }

      try {
        loaded.push({
          file,
          event: JSON.parse(json) as Event,
          persisted: true
        });
      } catch (ex) {
        log.error(`Removing malformed queue item "${file}" from storage: ${ex instanceof Error ? ex.message : ex + ""}`);
        await this.removeStorageItem(file);
      }
    }

    if (loaded.length === 0) {
      return;
    }

    // Events persisted by an earlier session are older than anything queued in this one.
    loaded.sort((a, b) => this.getFileTimestamp(a.file) - this.getFileTimestamp(b.file));
    this._queue = [...loaded, ...this._queue];
    log.info(`Loaded ${loaded.length} queued events from storage`);

    const overflow = this._queue.length - this.maxItems;
    if (overflow > 0) {
      log.trace("Removing oldest queue entries: maxItems exceeded");
      await this.removeEvents(this._queue.slice(0, overflow));
    }
  }

  private getFileTimestamp(file: string): number {
    const timestamp = parseInt(file.slice(this.QUEUE_PREFIX.length), 10);
    return isNaN(timestamp) ? 0 : timestamp;
  }

  private async removeStorageItem(file: string): Promise<void> {
    try {
      await this.config.services.storage.removeItem(file);
    } catch (ex) {
      this.config.services.log.error(`Error removing queue item from storage: ${ex instanceof Error ? ex.message : ex + ""}`);
    }
  }

  private async enqueueEvent(event: Event): Promise<string> {
    this._lastFileTimestamp = Math.max(Date.now(), this._lastFileTimestamp + 1);
    // The random suffix keeps client instances that share storage (for example, browser tabs) from overwriting each other's entries.
    const file = `${this.QUEUE_PREFIX}${this._lastFileTimestamp}-${guid().slice(0, 8)}.json`;

    const { log, storage } = this.config.services;
    const useStorage: boolean = this.config.usePersistedQueueStorage;
    const item: EventQueueItem = {
      file,
      event
    };
    if (useStorage) {
      // Only an entry that was actually written counts as persisted; a failed write is still sent from memory.
      // The executor turns a synchronous throw (for example, a full localStorage quota) into a rejection.
      item.write = new Promise<void>((resolve) => resolve(storage.setItem(file, JSON.stringify(event)))).then(
        () => {
          item.persisted = true;
        },
        (ex: unknown) => {
          log.error(`Error saving queue entry to storage: ${ex instanceof Error ? ex.message : ex + ""}`);
        }
      );
    }

    if (this._queue.push(item) > this.maxItems) {
      log.trace("Removing oldest queue entry: maxItems exceeded");
      const oldest = this._queue.shift();
      if (useStorage && oldest) {
        await oldest.write;
        await this.removeStorageItem(oldest.file);
      }
    }

    await item.write;
    return file;
  }

  private async removeEvents(items: EventQueueItem[]): Promise<void> {
    const files = items.map((i) => i.file);
    if (this.config.usePersistedQueueStorage) {
      const { log, storage } = this.config.services;

      for (const file of files) {
        try {
          await storage.removeItem(file);
        } catch (ex) {
          log.error(`Error removing queue item from storage: ${ex instanceof Error ? ex.message : ex + ""}`);
        }
      }
    }

    this._queue = this._queue.filter((i) => !files.includes(i.file));
  }
}
