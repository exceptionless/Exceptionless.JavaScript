import { Configuration, InMemoryStorage } from "@exceptionless/core";
import { describe, expect, test } from "vitest";

import { NodeExceptionlessClient } from "../src/NodeExceptionlessClient.js";

describe("NodeExceptionlessClient", () => {
  test("keeps caller-supplied storage and configures runtime plugins on argumentless startup", async () => {
    // Arrange
    const config = new Configuration();
    const storage = new InMemoryStorage();
    config.services.storage = storage;
    config.apiKey = "UNIT_TEST_API_KEY";
    config.updateSettingsWhenIdleInterval = -1;
    const client = new NodeExceptionlessClient(config);

    try {
      // Act
      await client.startup();

      // Assert
      expect(config.services.storage).toBe(storage);
      expect(config.plugins.map((plugin) => plugin.name)).toContain("NodeGlobalHandlerPlugin");
    } finally {
      await client.suspend();
    }
  });
});
