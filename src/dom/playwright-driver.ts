import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright";
import { sleep } from "../util/sleep.js";
import type {
  ClickInput,
  DomDriver,
  DomElementSnapshot,
  PageSnapshot,
  ScreenshotOptions,
} from "./types.js";

const SNAPSHOT_SCRIPT = `(() => {
  const transcriptSelector = [
    "[data-transcript]",
    "[class*='transcript' i]",
    "[class*='message-list' i]",
    "[class*='chat-log' i]",
    "[aria-label*='conversation' i]",
    "[aria-label*='chat history' i]"
  ].join(",");

  const isVisible = (el) => {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const inTranscript = (el) => Boolean(el.closest(transcriptSelector));

  const nodes = Array.from(document.querySelectorAll([
    "button",
    "a",
    "textarea",
    "input",
    "select",
    "[role='button']",
    "[role='tab']",
    "[role='textbox']",
    "[role='searchbox']",
    "[role='menuitem']",
    "[role='option']",
    "[role='treeitem']",
    "[role='link']",
    "[contenteditable='true']",
    "[data-testid]",
    "[aria-label]"
  ].join(",")));

  const elements = [];
  const seen = new Set();
  nodes.forEach((el, index) => {
    if (!(el instanceof HTMLElement) || seen.has(el)) {
      return;
    }
    seen.add(el);
    const rect = el.getBoundingClientRect();
    const role = el.getAttribute("role") || (el.tagName === "BUTTON" ? "button" : el.tagName === "A" ? "link" : undefined);
    const text = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 240);
    elements.push({
      id: "pw-" + index,
      tag: el.tagName.toLowerCase(),
      role: role || undefined,
      name: el.getAttribute("aria-label") || el.getAttribute("name") || text || undefined,
      text,
      ariaLabel: el.getAttribute("aria-label") || undefined,
      placeholder: el.getAttribute("placeholder") || undefined,
      testId: el.getAttribute("data-testid") || undefined,
      type: el.getAttribute("type") || undefined,
      disabled: Boolean(el.disabled) || el.getAttribute("aria-disabled") === "true",
      visible: isVisible(el),
      inTranscript: inTranscript(el),
      box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      value: "value" in el ? String(el.value ?? "") : undefined
    });
    el.setAttribute("data-unity-spark-mcp-id", "pw-" + index);
  });

  const bodyText = (document.body?.innerText || "").slice(0, 20000);
  const versionHints = [];
  const versionMatch = bodyText.match(/\\b\\d+\\.\\d+\\.\\d+\\b/g);
  if (versionMatch) {
    versionHints.push(...versionMatch.slice(0, 5));
  }
  const metaVersion = document.querySelector("meta[name='version'], meta[name='application-version']");
  if (metaVersion?.getAttribute("content")) {
    versionHints.push(metaVersion.getAttribute("content"));
  }

  return {
    url: location.href,
    title: document.title,
    bodyText,
    versionHints,
    elements
  };
})()`;

export class PlaywrightDomDriver implements DomDriver {
  constructor(private readonly page: Page) {}

  url(): string {
    return this.page.url();
  }

  async goto(url: string): Promise<void> {
    await this.page.goto(url, { waitUntil: "domcontentloaded" });
  }

  async snapshot(): Promise<PageSnapshot> {
    return this.page.evaluate(SNAPSHOT_SCRIPT) as Promise<PageSnapshot>;
  }

  async clickElement(id: string): Promise<void> {
    const locator = this.page.locator(`[data-unity-spark-mcp-id="${id}"]`).first();
    await locator.click({ timeout: 8_000 });
  }

  async fillElement(id: string, text: string, options?: { clear?: boolean }): Promise<void> {
    const locator = this.page.locator(`[data-unity-spark-mcp-id="${id}"]`).first();
    await locator.click({ timeout: 8_000 });
    if (options?.clear !== false) {
      await locator.fill("");
    }
    const tag = await locator.evaluate((el) => el.tagName.toLowerCase());
    const editable = await locator.evaluate((el) => el.getAttribute("contenteditable") === "true");
    if (tag === "textarea" || tag === "input") {
      await locator.fill(text);
      return;
    }
    if (editable) {
      await this.page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
      await this.page.keyboard.press("Backspace");
      await this.page.keyboard.type(text, { delay: 5 });
      return;
    }
    await locator.fill(text);
  }

  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
  }

  async typeText(text: string): Promise<void> {
    await this.page.keyboard.type(text, { delay: 8 });
  }

  async keyDown(key: string): Promise<void> {
    await this.page.keyboard.down(key);
  }

  async keyUp(key: string): Promise<void> {
    await this.page.keyboard.up(key);
  }

  async clickPoint(input: ClickInput): Promise<void> {
    await this.page.mouse.click(input.x, input.y, { button: input.button ?? "left" });
  }

  async uploadFiles(paths: string[]): Promise<{ method: string }> {
    const fileInput = this.page.locator("input[type='file']").first();
    if ((await fileInput.count()) > 0) {
      await fileInput.setInputFiles(paths);
      return { method: "file-input" };
    }

    const chooserPromise = this.page.waitForEvent("filechooser", { timeout: 1500 }).catch(() => undefined);
    const attach = this.page.getByRole("button", { name: /attach file/i }).first();
    if ((await attach.count()) > 0) {
      await attach.click().catch(() => undefined);
      const chooser = await chooserPromise;
      if (chooser) {
        await chooser.setFiles(paths);
        return { method: "file-chooser" };
      }
    }

    await this.page.evaluate(() => {
      const existing = document.querySelector("input[data-unity-spark-mcp-upload='1']");
      if (existing) {
        existing.remove();
      }
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.setAttribute("data-unity-spark-mcp-upload", "1");
      input.style.display = "none";
      document.body.appendChild(input);
    });
    const injected = this.page.locator("input[data-unity-spark-mcp-upload='1']").first();
    await injected.setInputFiles(paths);
    await this.page.evaluate(() => {
      const input = document.querySelector("input[data-unity-spark-mcp-upload='1']") as HTMLInputElement | null;
      if (!input?.files?.length) {
        return;
      }
      const transfer = new DataTransfer();
      for (const file of Array.from(input.files)) {
        transfer.items.add(file);
      }
      const target = document.body;
      for (const type of ["dragenter", "dragover", "drop"]) {
        target.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: transfer,
          }),
        );
      }
    });
    return { method: "synthetic-drop" };
  }

  async doubleClickElement(id: string): Promise<void> {
    const locator = this.page.locator(`[data-unity-spark-mcp-id="${id}"]`).first();
    await locator.dblclick({ timeout: 8_000 });
  }

  async clickAndDownload(
    id: string,
    outputDir: string,
    timeoutMs = 120_000,
  ): Promise<{ path?: string; suggestedFilename?: string }> {
    const locator = this.page.locator(`[data-unity-spark-mcp-id="${id}"]`).first();
    const downloadPromise = this.page.waitForEvent("download", { timeout: timeoutMs }).catch(() => undefined);
    await locator.click({ timeout: 8_000 });
    const download = await downloadPromise;
    if (!download) {
      return {};
    }
    await mkdir(outputDir, { recursive: true });
    const suggestedFilename = download.suggestedFilename();
    const path = join(outputDir, suggestedFilename || `spark-export-${Date.now()}`);
    await download.saveAs(path);
    return { path, suggestedFilename };
  }

  async screenshot(options?: ScreenshotOptions): Promise<Buffer> {
    return this.page.screenshot({
      fullPage: options?.fullPage ?? false,
      type: options?.type ?? "png",
      quality: options?.type === "jpeg" ? (options.quality ?? 80) : undefined,
    });
  }

  async wait(ms: number): Promise<void> {
    await sleep(ms);
  }

  async evaluate<T>(fn: string, arg?: unknown): Promise<T> {
    return this.page.evaluate(fn, arg) as Promise<T>;
  }

  async close(): Promise<void> {
    return;
  }

  async queryCss(selector: string): Promise<DomElementSnapshot[]> {
    const snapshot = await this.snapshot();
    const handles = this.page.locator(selector);
    const count = await handles.count();
    const hits: DomElementSnapshot[] = [];
    for (let i = 0; i < count; i += 1) {
      const handle = handles.nth(i);
      const box = await handle.boundingBox();
      if (!box) {
        continue;
      }
      const id = await handle.getAttribute("data-unity-spark-mcp-id");
      const fromSnap = snapshot.elements.find((element) => element.id === id);
      if (fromSnap) {
        hits.push(fromSnap);
        continue;
      }
      hits.push({
        id: id ?? `css-${i}`,
        tag: "div",
        text: (await handle.innerText().catch(() => "")) ?? "",
        disabled: false,
        visible: true,
        inTranscript: false,
        box,
      });
    }
    return hits;
  }
}
