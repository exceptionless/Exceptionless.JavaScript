import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { JSDOM } from "jsdom";
import { describe, expect, test } from "vitest";

import type * as ExceptionlessBrowser from "../src/index.js";

type GlobalWindow = JSDOM["window"] & { exceptionless?: typeof ExceptionlessBrowser };

const distPath = resolve(dirname(fileURLToPath(import.meta.url)), "../dist");
// These tests check the built bundles. Without a build they are skipped locally, but CI (which builds first) must run them.
const bundlesMissing = !existsSync(resolve(distPath, "index.global.js")) && !process.env.CI;

function loadClassicScript(fileName: string): GlobalWindow {
  const filePath = resolve(distPath, fileName);
  if (!existsSync(filePath)) {
    throw new Error(`${filePath} does not exist. Run "npm run build --workspace=packages/browser" first.`);
  }

  // Execute the locally built file as a classic <script> so top-level declarations behave as they do in a browser.
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    runScripts: "dangerously",
    url: "http://localhost/"
  });
  const script = dom.window.document.createElement("script");
  script.textContent = readFileSync(filePath, "utf8");
  dom.window.document.body.appendChild(script);
  return dom.window;
}

describe.skipIf(bundlesMissing)("classic script bundle", () => {
  test.each(["index.global.js", "index.global.min.js"])("%s exposes the SDK on window.exceptionless", async (fileName) => {
    const window = loadClassicScript(fileName);

    try {
      const sdk = window.exceptionless;
      expect(sdk).toBeDefined();
      expect(typeof sdk?.Exceptionless.startup).toBe("function");
      expect(typeof sdk?.BrowserExceptionlessClient).toBe("function");

      await sdk?.Exceptionless.startup((config) => {
        config.apiKey = "UNIT_TEST_API_KEY";
        config.updateSettingsWhenIdleInterval = -1;
      });

      try {
        expect(sdk?.Exceptionless.config.plugins.map((plugin) => plugin.name)).toContain("BrowserGlobalHandlerPlugin");
      } finally {
        await sdk?.Exceptionless.suspend();
      }
    } finally {
      window.close();
    }
  });
});
