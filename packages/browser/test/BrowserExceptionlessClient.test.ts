import { Configuration, InMemoryStorage } from "@exceptionless/core";
import { describe, expect, test } from "vitest";

import { BrowserExceptionlessClient } from "../src/BrowserExceptionlessClient.js";

describe("BrowserExceptionlessClient", () => {
  test("keeps caller-supplied storage and configures runtime plugins on argumentless startup", async () => {
    // Arrange
    const config = new Configuration();
    const storage = new InMemoryStorage();
    config.services.storage = storage;
    config.apiKey = "UNIT_TEST_API_KEY";
    config.updateSettingsWhenIdleInterval = -1;
    const client = new BrowserExceptionlessClient(config);

    try {
      // Act
      await client.startup();

      // Assert
      expect(config.services.storage).toBe(storage);
      expect(config.plugins.map((plugin) => plugin.name)).toContain("BrowserGlobalHandlerPlugin");
    } finally {
      await client.suspend();
    }
  });

  test("should configure documented browser plugins on first startup", async () => {
    const client = new BrowserExceptionlessClient();

    await client.startup((config) => {
      config.apiKey = "UNIT_TEST_API_KEY";
      config.updateSettingsWhenIdleInterval = -1;
    });

    try {
      const pluginNames = client.config.plugins.map((plugin) => plugin.name);

      expect(pluginNames).toContain("BrowserGlobalHandlerPlugin");
      expect(pluginNames).toContain("BrowserIgnoreExtensionErrorsPlugin");
      expect(pluginNames).toContain("BrowserLifeCyclePlugin");
      expect(pluginNames).toContain("BrowserModuleInfoPlugin");
      expect(pluginNames).toContain("BrowserRequestInfoPlugin");
      expect(pluginNames).toContain("BrowserErrorPlugin");
      expect(pluginNames).not.toContain("SimpleErrorPlugin");
    } finally {
      await client.suspend();
    }
  });

  test("should configure browser plugins when startup is called without arguments", async () => {
    const client = new BrowserExceptionlessClient();
    client.config.apiKey = "UNIT_TEST_API_KEY";
    client.config.updateSettingsWhenIdleInterval = -1;

    await client.startup();

    try {
      const pluginNames = client.config.plugins.map((plugin) => plugin.name);

      expect(pluginNames).toContain("BrowserGlobalHandlerPlugin");
      expect(pluginNames).toContain("BrowserErrorPlugin");
      expect(pluginNames).not.toContain("SimpleErrorPlugin");
    } finally {
      await client.suspend();
    }
  });
});
