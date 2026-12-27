import type {
  ClickInput,
  DomDriver,
  DomElementSnapshot,
  PageSnapshot,
  ScreenshotOptions,
} from "./types.js";

export interface FakeDriverOptions {
  url?: string;
  title?: string;
  bodyText?: string;
  versionHints?: string[];
  elements?: DomElementSnapshot[];
}

export class FakeDomDriver implements DomDriver {
  urlValue: string;
  titleValue: string;
  bodyText: string;
  versionHints: string[];
  elements: DomElementSnapshot[];
  clicks: string[] = [];
  fills: Array<{ id: string; text: string }> = [];
  keys: string[] = [];
  uploads: string[][] = [];
  typed: string[] = [];
  closed = false;

  constructor(options: FakeDriverOptions = {}) {
    this.urlValue = options.url ?? "https://spark.unity.com/";
    this.titleValue = options.title ?? "Unity Spark";
    this.bodyText = options.bodyText ?? "Unity Spark 0.1.0  51,000 Credits";
    this.versionHints = options.versionHints ?? ["0.1.0"];
    this.elements = options.elements ?? defaultSparkElements();
  }

  url(): string {
    return this.urlValue;
  }

  async goto(url: string): Promise<void> {
    this.urlValue = url;
  }

  async snapshot(): Promise<PageSnapshot> {
    return {
      url: this.urlValue,
      title: this.titleValue,
      bodyText: this.bodyText,
      versionHints: this.versionHints,
      elements: this.elements.map((element) => ({ ...element, box: { ...element.box } })),
    };
  }

  async clickElement(id: string): Promise<void> {
    this.clicks.push(id);
    const element = this.elements.find((item) => item.id === id);
    if (element && elementLabelEquals(element, "Send")) {
      const composer = this.elements.find((item) => item.id === "composer");
      if (composer) {
        composer.value = "";
        composer.text = "";
      }
    }
  }

  async fillElement(id: string, text: string): Promise<void> {
    this.fills.push({ id, text });
    const element = this.elements.find((item) => item.id === id);
    if (element) {
      element.value = text;
      element.text = text;
    }
  }

  async press(key: string): Promise<void> {
    this.keys.push(key);
  }

  async typeText(text: string): Promise<void> {
    this.typed.push(text);
  }

  async keyDown(key: string): Promise<void> {
    this.keys.push(`down:${key}`);
  }

  async keyUp(key: string): Promise<void> {
    this.keys.push(`up:${key}`);
  }

  async clickPoint(input: ClickInput): Promise<void> {
    this.clicks.push(`point:${input.x},${input.y}`);
  }

  async uploadFiles(paths: string[]): Promise<{ method: string }> {
    this.uploads.push(paths);
    for (const path of paths) {
      const name = path.split(/[\\/]/).pop() ?? path;
      this.elements.push({
        id: `asset-${name}`,
        tag: "div",
        role: "treeitem",
        name,
        text: name,
        disabled: false,
        visible: true,
        inTranscript: false,
        box: { x: 40, y: 400, width: 120, height: 20 },
      });
    }
    return { method: "file-input" };
  }

  downloads: Array<{ id: string; outputDir: string }> = [];
  downloadResult: { path?: string; suggestedFilename?: string } = {};

  async doubleClickElement(id: string): Promise<void> {
    this.clicks.push(`dbl:${id}`);
    await this.clickElement(id);
  }

  async clickAndDownload(id: string, outputDir: string): Promise<{ path?: string; suggestedFilename?: string }> {
    await this.clickElement(id);
    this.downloads.push({ id, outputDir });
    return this.downloadResult;
  }

  async screenshot(_options?: ScreenshotOptions): Promise<Buffer> {
    return Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
  }

  async wait(_ms: number): Promise<void> {
    return;
  }

  async evaluate<T>(_fn: string, _arg?: unknown): Promise<T> {
    return undefined as T;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

function elementLabelEquals(element: DomElementSnapshot, label: string): boolean {
  return (element.ariaLabel || element.name || element.text).trim().toLowerCase() === label.toLowerCase();
}

export function defaultSparkElements(): DomElementSnapshot[] {
  return [
    button("send", "Send", 980, 640),
    button("play", "Play", 720, 16, 64, 32),
    button("approve-transcript", "Approve", 120, 240, 280, 48, true),
    {
      id: "composer",
      tag: "textarea",
      role: "textbox",
      name: "Describe your game",
      text: "",
      placeholder: "Describe your game",
      disabled: false,
      visible: true,
      inTranscript: false,
      box: { x: 24, y: 600, width: 420, height: 72 },
      value: "",
    },
    {
      id: "credits",
      tag: "button",
      role: "button",
      name: "51,000 Credits",
      text: "51,000 Credits",
      disabled: false,
      visible: true,
      inTranscript: false,
      box: { x: 1100, y: 12, width: 120, height: 28 },
    },
    {
      id: "console-tab",
      tag: "div",
      role: "tab",
      name: "Console",
      text: "Console",
      disabled: false,
      visible: true,
      inTranscript: false,
      box: { x: 40, y: 520, width: 72, height: 24 },
    },
    {
      id: "chat-approve-sentence",
      tag: "div",
      role: "text",
      name: "Please Approve the generated crate before we continue.",
      text: "Please Approve the generated crate before we continue.",
      disabled: false,
      visible: true,
      inTranscript: true,
      box: { x: 40, y: 200, width: 360, height: 40 },
    },
  ];
}

function button(
  id: string,
  label: string,
  x: number,
  y: number,
  width = 72,
  height = 32,
  inTranscript = false,
): DomElementSnapshot {
  return {
    id,
    tag: "button",
    role: "button",
    name: label,
    text: label,
    ariaLabel: label,
    disabled: false,
    visible: true,
    inTranscript,
    box: { x, y, width, height },
  };
}
