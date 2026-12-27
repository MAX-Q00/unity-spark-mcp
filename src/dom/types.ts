export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DomElementSnapshot {
  id: string;
  tag: string;
  role?: string;
  name?: string;
  text: string;
  ariaLabel?: string;
  placeholder?: string;
  testId?: string;
  type?: string;
  disabled: boolean;
  visible: boolean;
  inTranscript: boolean;
  box: BoundingBox;
  value?: string;
}

export interface PageSnapshot {
  url: string;
  title: string;
  bodyText: string;
  versionHints: string[];
  elements: DomElementSnapshot[];
}

export interface ScreenshotOptions {
  fullPage?: boolean;
  type?: "png" | "jpeg";
  quality?: number;
}

export interface KeyInput {
  key: string;
  holdMs?: number;
}

export interface ClickInput {
  x: number;
  y: number;
  button?: "left" | "right" | "middle";
}

export interface DomDriver {
  url(): string;
  goto(url: string): Promise<void>;
  snapshot(): Promise<PageSnapshot>;
  clickElement(id: string): Promise<void>;
  fillElement(id: string, text: string, options?: { clear?: boolean }): Promise<void>;
  press(key: string): Promise<void>;
  typeText(text: string): Promise<void>;
  keyDown(key: string): Promise<void>;
  keyUp(key: string): Promise<void>;
  clickPoint(input: ClickInput): Promise<void>;
  uploadFiles(paths: string[]): Promise<{ method: string }>;
  screenshot(options?: ScreenshotOptions): Promise<Buffer>;
  wait(ms: number): Promise<void>;
  evaluate<T>(fn: string, arg?: unknown): Promise<T>;
  /** Double-click an element (e.g. to open a script from the Project window). Falls back to clickElement when absent. */
  doubleClickElement?(id: string): Promise<void>;
  /** Click an element and save the download it triggers into outputDir. */
  clickAndDownload?(id: string, outputDir: string, timeoutMs?: number): Promise<{ path?: string; suggestedFilename?: string }>;
  close(): Promise<void>;
}
