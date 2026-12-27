import { ensureCdpAvailable } from "./launcher.js";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { BrowserConnectionError } from "../errors.js";
import { log } from "../logger.js";
import { SPARK_HOME_URL } from "../version.js";
import { PlaywrightDomDriver } from "../dom/playwright-driver.js";
import type { DomDriver } from "../dom/types.js";

export interface BrowserSessionOptions {
  cdpEndpoint?: string;
  profileDir?: string;
  sparkUrl?: string;
  headless?: boolean;
  autoLaunch?: boolean;
  browserProfileDir?: string;
}

export class BrowserSession {
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  private driver?: PlaywrightDomDriver;
  private launchedPersistent = false;

  constructor(private readonly options: BrowserSessionOptions = {}) {}

  get connected(): boolean {
    return Boolean(this.page);
  }

  getDriver(): DomDriver {
    if (!this.driver) {
      throw new BrowserConnectionError("Browser session is not connected. Call connect() first.");
    }
    return this.driver;
  }

  getPage(): Page {
    if (!this.page) {
      throw new BrowserConnectionError("Browser session is not connected. Call connect() first.");
    }
    return this.page;
  }

  async connect(): Promise<DomDriver> {
    if (this.driver) {
      return this.driver;
    }
    if (this.options.profileDir) {
      await this.launchPersistent(this.options.profileDir);
    } else {
      const endpoint = this.options.cdpEndpoint ?? "http://127.0.0.1:9222";
      await ensureCdpAvailable(endpoint, {
        autoLaunch: this.options.autoLaunch ?? true,
        profileDir: this.options.browserProfileDir,
        sparkUrl: this.options.sparkUrl,
        headless: this.options.headless,
      }).catch((error: unknown) => {
        log.warn("Browser auto-launch failed", { cause: error instanceof Error ? error.message : String(error) });
      });
      await this.connectCdp(endpoint);
    }
    if (!this.page || !this.driver) {
      throw new BrowserConnectionError("Failed to attach to a Unity Spark page.");
    }
    return this.driver;
  }

  async disconnect(): Promise<void> {
    if (this.launchedPersistent) {
      await this.context?.close().catch(() => undefined);
    } else {
      await this.browser?.close().catch(() => undefined);
    }
    this.browser = undefined;
    this.context = undefined;
    this.page = undefined;
    this.driver = undefined;
    this.launchedPersistent = false;
  }

  private async connectCdp(endpoint: string): Promise<void> {
    try {
      this.browser = await chromium.connectOverCDP(endpoint);
    } catch (error) {
      throw new BrowserConnectionError(
        `Could not connect to Chromium over CDP at ${endpoint}. Start Chrome/Edge with --remote-debugging-port=9222 and sign in to Unity Spark.`,
        { endpoint, cause: error instanceof Error ? error.message : String(error) },
      );
    }
    const contexts = this.browser.contexts();
    this.context = contexts[0] ?? (await this.browser.newContext());
    this.page = await this.pickSparkPage(this.context);
    this.driver = new PlaywrightDomDriver(this.page);
    log.info("Connected to existing Chromium over CDP", { endpoint, url: this.page.url() });
  }

  private async launchPersistent(profileDir: string): Promise<void> {
    this.context = await chromium.launchPersistentContext(profileDir, {
      headless: this.options.headless ?? false,
      viewport: { width: 1440, height: 900 },
      args: ["--disable-blink-features=AutomationControlled"],
    });
    this.launchedPersistent = true;
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    const sparkUrl = this.options.sparkUrl ?? SPARK_HOME_URL;
    if (!this.page.url().includes("spark.unity.com")) {
      await this.page.goto(sparkUrl, { waitUntil: "domcontentloaded" });
    }
    this.driver = new PlaywrightDomDriver(this.page);
    log.info("Launched persistent Chromium profile", { profileDir, url: this.page.url() });
  }

  private async pickSparkPage(context: BrowserContext): Promise<Page> {
    const pages = context.pages();
    const spark = pages.find((page) => page.url().includes("spark.unity.com"));
    if (spark) {
      return spark;
    }
    const page = pages[0] ?? (await context.newPage());
    const sparkUrl = this.options.sparkUrl ?? SPARK_HOME_URL;
    if (!page.url().includes("spark.unity.com")) {
      await page.goto(sparkUrl, { waitUntil: "domcontentloaded" }).catch((error: unknown) => {
        log.warn("Opened a page but could not navigate to Unity Spark automatically", {
          cause: error instanceof Error ? error.message : String(error),
        });
      });
    }
    return page;
  }
}
