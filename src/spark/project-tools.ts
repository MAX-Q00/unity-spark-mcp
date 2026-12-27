import { resolve } from "node:path";
import { dismissOverlays } from "../browser/composer.js";
import type { DomDriver, DomElementSnapshot } from "../dom/types.js";
import { log } from "../logger.js";
import { matchTarget } from "../selectors/matcher.js";
import type { SelectorProfile } from "../selectors/schema.js";

export type PublishVisibility = "public" | "unlisted";

export interface PublishOptions {
  visibility?: PublishVisibility;
  touchControls?: boolean;
  dryRun?: boolean;
  timeoutSec?: number;
}

export interface PublishControl {
  label: string;
  role?: string;
  checked?: boolean;
  disabled?: boolean;
}

export interface PublishResult {
  published: boolean;
  playUrl?: string;
  statusText?: string;
  dryRun: boolean;
  dialogOpened: boolean;
  action?: string;
  wouldClick?: string[];
  controls?: PublishControl[];
  visibility?: string;
  touchControls?: boolean;
  notes?: string[];
}

export interface AssetEntry {
  name: string;
  path: string;
  kind: "folder" | "file";
  extension?: string;
}

export interface ListAssetsOptions {
  path?: string;
  filter?: string;
}

export interface ListAssetsResult {
  path?: string;
  filter?: string;
  projectWindowOpen: boolean;
  count: number;
  assets: AssetEntry[];
  notes?: string[];
}

export interface ReadScriptOptions {
  path: string;
}

export interface ReadScriptResult {
  path: string;
  found: boolean;
  source?: string;
  editor?: string;
  lineCount?: number;
  notes?: string[];
}

export interface ExportOptions {
  outputDir?: string;
  dryRun?: boolean;
  timeoutSec?: number;
}

export interface ExportResult {
  exported: boolean;
  dryRun: boolean;
  action?: string;
  wouldClick?: string[];
  outputDir: string;
  file?: string;
  notes?: string[];
}

interface DialogControl extends PublishControl {
  id: string;
  tag: string;
  value?: string;
}

interface DialogInfo {
  found: boolean;
  text: string;
  controls: DialogControl[];
  links: Array<{ text: string; href: string }>;
}

interface ProjectItem {
  name: string;
  kind: "folder" | "file";
  depth: number;
  id?: string;
  source: string;
}

const DIALOG_SCRIPT = `(() => {
  const vis = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const dialogs = Array.from(document.querySelectorAll("[role='dialog'], [role='alertdialog'], dialog[open]")).filter(vis);
  const dialog = dialogs.find((d) => /publish|unity play|visibility|share/i.test(d.innerText || '')) || null;
  if (!dialog) return { found: false, text: '', controls: [], links: [] };
  const controls = [];
  const nodes = Array.from(dialog.querySelectorAll("button, input, select, textarea, [role='button'], [role='radio'], [role='checkbox'], [role='switch'], [role='tab'], [role='option'], [role='combobox'], [role='menuitemradio'], label"));
  nodes.forEach((el, index) => {
    if (!vis(el)) return;
    const id = 'usm-dlg-' + index;
    el.setAttribute('data-unity-spark-mcp-id', id);
    const tag = el.tagName.toLowerCase();
    const labelled = el.getAttribute('aria-labelledby');
    const labelledText = labelled ? labelled.split(/\\s+/).map((i) => (document.getElementById(i) || {}).textContent || '').join(' ') : '';
    const labelText = el.labels && el.labels.length ? Array.from(el.labels).map((l) => l.innerText || '').join(' ') : '';
    const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    const label = (el.getAttribute('aria-label') || labelledText || labelText || text || el.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
    let checked;
    if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) checked = Boolean(el.checked);
    else if (el.getAttribute('aria-checked') !== null) checked = el.getAttribute('aria-checked') === 'true';
    else if (el.getAttribute('aria-selected') !== null && (el.getAttribute('role') === 'radio' || el.getAttribute('role') === 'tab' || el.getAttribute('role') === 'option')) checked = el.getAttribute('aria-selected') === 'true';
    else if (el.getAttribute('data-state') === 'checked' || el.getAttribute('data-state') === 'on') checked = true;
    else if (el.getAttribute('data-state') === 'unchecked' || el.getAttribute('data-state') === 'off') checked = false;
    controls.push({
      id,
      tag,
      role: el.getAttribute('role') || (tag === 'button' ? 'button' : tag === 'input' ? el.type : undefined),
      label,
      checked,
      disabled: Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true',
      value: 'value' in el ? String(el.value ?? '') : undefined,
    });
  });
  const links = Array.from(dialog.querySelectorAll('a[href]')).map((a) => ({ text: (a.innerText || '').trim().slice(0, 80), href: a.href }));
  return { found: true, text: (dialog.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 4000), controls, links };
})()`;

const PROJECT_SCRIPT = `(() => {
  const vis = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const panel = Array.from(document.querySelectorAll("[data-panel-body='project']")).find(vis)
    || Array.from(document.querySelectorAll("[role='tabpanel']")).find((p) => vis(p) && /asset browser|two-column|one-column/i.test(p.innerText || ''));
  if (!panel) return { open: false, items: [] };
  const crumb = panel.querySelector("nav[aria-label='Breadcrumb']");
  const breadcrumb = crumb ? Array.from(crumb.querySelectorAll('span, button, a')).map((e) => (e.innerText || '').trim()).filter((t, i, arr) => t && t !== '/' && arr.indexOf(t) === i) : [];
  const items = [];
  const mark = (el) => { const id = 'usm-asset-' + items.length; el.setAttribute('data-unity-spark-mcp-id', id); return id; };
  const tiles = Array.from(panel.querySelectorAll("[data-grid-tile] [role='option'], [data-grid-index] [role='option']")).filter(vis);
  if (tiles.length > 0) {
    for (const tile of tiles) {
      const name = (tile.innerText || tile.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
      if (!name) continue;
      const isFolder = Boolean(tile.closest('[data-project-grid-folder]'));
      items.push({ name, kind: isFolder ? 'folder' : 'file', depth: 0, id: mark(tile), source: 'tile' });
    }
    return { open: true, items, breadcrumb, layout: 'two-column' };
  }
  const rows = Array.from(panel.querySelectorAll("[role='treeitem']")).filter(vis);
  for (const row of rows) {
    const labelled = row.getAttribute('aria-labelledby');
    const labelEl = labelled ? document.getElementById(labelled) : null;
    const name = ((labelEl && labelEl.textContent) || row.getAttribute('aria-label') || row.innerText || '').replace(/\\s+/g, ' ').trim();
    if (!name) continue;
    const expanded = row.getAttribute('aria-expanded');
    const isFolder = expanded !== null || Boolean(row.querySelector('[aria-expanded]')) || !/\\.[a-z0-9]{1,8}$/i.test(name);
    const depth = Number.parseInt(row.getAttribute('aria-level') || '0', 10) || 0;
    items.push({ name, kind: isFolder ? 'folder' : 'file', depth, id: mark(row), source: 'tree' });
  }
  return { open: true, items, breadcrumb, layout: 'one-column' };
})()`;

const SCRIPT_SOURCE_SCRIPT = `(() => {
  const vis = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const cm6 = Array.from(document.querySelectorAll('.cm-editor .cm-content')).filter(vis);
  if (cm6.length) return { editor: 'codemirror6', source: cm6.map((e) => Array.from(e.querySelectorAll('.cm-line')).map((l) => l.textContent || '').join('\\n') || e.innerText).join('\\n') };
  const cm5 = Array.from(document.querySelectorAll('.CodeMirror')).filter(vis);
  if (cm5.length) { const cm = cm5[0].CodeMirror; return { editor: 'codemirror5', source: cm && cm.getValue ? cm.getValue() : Array.from(cm5[0].querySelectorAll('.CodeMirror-line')).map((l) => l.textContent || '').join('\\n') }; }
  const monaco = Array.from(document.querySelectorAll('.monaco-editor')).filter(vis);
  if (monaco.length) {
    try { const m = window.monaco; if (m && m.editor) { const models = m.editor.getModels(); if (models.length) return { editor: 'monaco', source: models[models.length - 1].getValue() }; } } catch (e) {}
    return { editor: 'monaco', source: Array.from(monaco[0].querySelectorAll('.view-line')).map((l) => l.textContent || '').join('\\n') };
  }
  const ace = Array.from(document.querySelectorAll('.ace_editor')).filter(vis);
  if (ace.length) { try { if (ace[0].env && ace[0].env.editor) return { editor: 'ace', source: ace[0].env.editor.getValue() }; } catch (e) {} return { editor: 'ace', source: Array.from(ace[0].querySelectorAll('.ace_line')).map((l) => l.textContent || '').join('\\n') }; }
  const areas = Array.from(document.querySelectorAll("[role='tabpanel'] textarea, [role='dialog'] textarea")).filter(vis);
  if (areas.length) return { editor: 'textarea', source: areas[0].value };
  const pre = Array.from(document.querySelectorAll("[role='tabpanel'] pre, [role='tabpanel'] code")).filter(vis);
  if (pre.length) return { editor: 'pre', source: pre[0].innerText };
  return { editor: null, source: null };
})()`;

const MENU_SCRIPT = `(() => {
  const vis = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const items = [];
  const nodes = Array.from(document.querySelectorAll("[role='menu'] [role='menuitem'], [role='menu'] button, [role='menuitem'], [data-radix-menu-content] *, [role='dialog'] button, [role='dialog'] a"));
  nodes.forEach((el, index) => {
    if (!vis(el)) return;
    if (el.querySelector("[role='menuitem']")) return;
    const label = (el.getAttribute('aria-label') || el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    if (!label || label.length > 80) return;
    const id = 'usm-menu-' + index;
    el.setAttribute('data-unity-spark-mcp-id', id);
    items.push({ id, label, role: el.getAttribute('role') || el.tagName.toLowerCase(), disabled: el.getAttribute('aria-disabled') === 'true' || Boolean(el.disabled) });
  });
  return items;
})()`;

function findTarget(driver: DomDriver, profile: SelectorProfile, targetId: string, elements: DomElementSnapshot[]) {
  const target = profile.targets[targetId];
  if (!target) {
    return undefined;
  }
  return matchTarget(targetId, target, elements).hit?.element;
}

function labelOf(element: DomElementSnapshot): string {
  return (element.ariaLabel || element.name || element.text || "").replace(/\s+/g, " ").trim();
}

function extractPlayUrl(text: string, links: Array<{ href: string }>): string | undefined {
  const fromLinks = links.map((link) => link.href).find((href) => /play\.unity\.com|playground/i.test(href));
  if (fromLinks) {
    return fromLinks;
  }
  const match = text.match(/https?:\/\/[^\s"']*(?:play\.unity\.com|playground)[^\s"']*/i);
  return match?.[0];
}

async function readDialog(driver: DomDriver): Promise<DialogInfo> {
  const info = await driver.evaluate<DialogInfo | undefined>(DIALOG_SCRIPT);
  return info ?? { found: false, text: "", controls: [], links: [] };
}

async function closeDialog(driver: DomDriver, profile: SelectorProfile): Promise<void> {
  const dialog = await readDialog(driver);
  const close = dialog.controls.find((control) => /^(close|cancel)$/i.test(control.label));
  if (close) {
    await driver.clickElement(close.id).catch(() => undefined);
  }
  await driver.press("Escape").catch(() => undefined);
  await driver.wait(200);
  void profile;
}

export async function publishProject(driver: DomDriver, profile: SelectorProfile, options: PublishOptions = {}): Promise<PublishResult> {
  const dryRun = options.dryRun ?? false;
  const notes: string[] = [];
  await dismissOverlays(driver, profile);
  let dialog = await readDialog(driver);
  if (!dialog.found) {
    const snapshot = await driver.snapshot();
    const button = findTarget(driver, profile, "publishButton", snapshot.elements);
    if (!button) {
      return {
        published: false,
        dryRun,
        dialogOpened: false,
        statusText: 'Publish button not found. Run inspect to check the "publishButton" selector.',
      };
    }
    await driver.clickElement(button.id);
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      await driver.wait(400);
      dialog = await readDialog(driver);
      if (dialog.found) {
        break;
      }
    }
  }
  if (!dialog.found) {
    return { published: false, dryRun, dialogOpened: false, statusText: "Publish dialog did not open." };
  }

  const unityPlay = dialog.controls.find((control) => /^unity play$/i.test(control.label));
  if (unityPlay && unityPlay.checked === false && !dryRun) {
    await driver.clickElement(unityPlay.id);
    await driver.wait(400);
    dialog = await readDialog(driver);
  }

  const controls: PublishControl[] = dialog.controls.map(({ label, role, checked, disabled }) => ({ label, role, checked, disabled }));
  const wouldClick: string[] = [];

  if (options.visibility) {
    const wanted = options.visibility === "public" ? /^public\b/i : /^unlisted\b/i;
    const choice = dialog.controls.find((control) => wanted.test(control.label) && control.tag !== "label");
    if (!choice) {
      notes.push(`Visibility option "${options.visibility}" was not found in the Publish dialog.`);
    } else if (choice.checked === true) {
      notes.push(`Visibility is already ${options.visibility}.`);
    } else if (dryRun) {
      wouldClick.push(`visibility:${options.visibility}`);
    } else {
      await driver.clickElement(choice.id);
      await driver.wait(300);
      dialog = await readDialog(driver);
    }
  }

  if (options.touchControls !== undefined) {
    const toggle = dialog.controls.find((control) => /touch controls/i.test(control.label) && control.tag !== "label");
    if (!toggle) {
      notes.push("Touch controls toggle was not found in the Publish dialog.");
    } else if (toggle.checked === options.touchControls) {
      notes.push(`Touch controls already ${options.touchControls}.`);
    } else if (dryRun) {
      wouldClick.push(`touchControls:${options.touchControls}`);
    } else {
      await driver.clickElement(toggle.id);
      await driver.wait(300);
      dialog = await readDialog(driver);
    }
  }

  const confirm = dialog.controls.find(
    (control) => /^(publish to unity play|update unity play|publish|update|republish)$/i.test(control.label) && control.role !== "checkbox",
  ) ?? dialog.controls.find((control) => /^(publish|update)\b.*unity play$/i.test(control.label));
  const rights = dialog.controls.find(
    (control) => (control.role === "checkbox" || control.tag === "input") && /rights|terms|confirm|policy/i.test(control.label),
  );
  const statusText = summarizeStatus(dialog.text);
  const playUrl = extractPlayUrl(dialog.text, dialog.links) ?? extractPlayUrl((await driver.snapshot()).bodyText, []);
  const currentVisibility = dialog.controls.find((control) => /^(public|unlisted|private)\b/i.test(control.label) && control.checked)?.label;
  const touch = dialog.controls.find((control) => /touch controls/i.test(control.label) && control.checked !== undefined)?.checked;

  if (dryRun) {
    if (rights && rights.checked !== true) {
      wouldClick.push("rightsConfirmation");
    }
    wouldClick.push(confirm ? confirm.label : "(publish confirm button not found)");
    await closeDialog(driver, profile);
    return {
      published: false,
      playUrl,
      statusText,
      dryRun: true,
      dialogOpened: true,
      action: confirm?.label,
      wouldClick,
      controls,
      visibility: currentVisibility,
      touchControls: touch,
      notes,
    };
  }

  if (!confirm) {
    await closeDialog(driver, profile);
    return {
      published: false,
      playUrl,
      statusText: statusText ?? "Publish confirmation button not found in the dialog.",
      dryRun: false,
      dialogOpened: true,
      controls,
      notes,
    };
  }
  if (rights && rights.checked !== true) {
    await driver.clickElement(rights.id);
    await driver.wait(200);
  }
  await driver.clickElement(confirm.id);
  const deadline = Date.now() + (options.timeoutSec ?? 180) * 1000;
  let finalDialog = await readDialog(driver);
  let published = false;
  while (Date.now() < deadline) {
    await driver.wait(1000);
    finalDialog = await readDialog(driver);
    const pageText = finalDialog.found ? finalDialog.text : (await driver.snapshot()).bodyText;
    if (/published on unity play|updated on unity play|published successfully/i.test(pageText)) {
      published = true;
      break;
    }
    if (/publish(ing)? failed|could not publish|couldn't publish/i.test(pageText)) {
      notes.push("Spark reported a publishing failure.");
      break;
    }
  }
  const finalUrl =
    extractPlayUrl(finalDialog.text, finalDialog.links) ?? extractPlayUrl((await driver.snapshot()).bodyText, []) ?? playUrl;
  return {
    published,
    playUrl: finalUrl,
    statusText: summarizeStatus(finalDialog.text) ?? statusText,
    dryRun: false,
    dialogOpened: true,
    action: confirm.label,
    controls,
    notes,
  };
}

function summarizeStatus(text: string): string | undefined {
  if (!text) {
    return undefined;
  }
  const hit = text.match(/(published on unity play|updated on unity play|publishing[^.]{0,80}|changes not live on unity play|live on unity play|publish to unity play|update unity play)/i);
  return hit?.[0] ?? text.slice(0, 200);
}

async function ensureProjectWindow(driver: DomDriver, profile: SelectorProfile): Promise<boolean> {
  let result = await driver.evaluate<{ open: boolean; items: ProjectItem[] } | undefined>(PROJECT_SCRIPT);
  if (result?.open) {
    return true;
  }
  try {
    await clickTargetSafe(driver, profile, "editorLayout");
  } catch {
    // already in editor layout
  }
  const snapshot = await driver.snapshot();
  const tab = findTarget(driver, profile, "projectTab", snapshot.elements);
  if (tab) {
    await driver.clickElement(tab.id);
    await driver.wait(500);
  }
  result = await driver.evaluate<{ open: boolean; items: ProjectItem[] } | undefined>(PROJECT_SCRIPT);
  return Boolean(result?.open);
}

async function clickTargetSafe(driver: DomDriver, profile: SelectorProfile, targetId: string): Promise<void> {
  const snapshot = await driver.snapshot();
  const hit = findTarget(driver, profile, targetId, snapshot.elements);
  if (!hit) {
    throw new Error(`Could not find ${targetId}`);
  }
  await driver.clickElement(hit.id);
}

function toEntries(items: ProjectItem[]): AssetEntry[] {
  const stack: string[] = [];
  return items.map((item) => {
    let path: string;
    if (item.depth > 0) {
      stack.length = Math.max(0, item.depth - 1);
      path = [...stack, item.name].join("/");
      if (item.kind === "folder") {
        stack[item.depth - 1] = item.name;
      }
    } else {
      path = item.name;
    }
    const ext = item.kind === "file" ? item.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase() : undefined;
    return { name: item.name, path, kind: item.kind, extension: ext };
  });
}

async function readProjectItems(driver: DomDriver): Promise<{ open: boolean; items: ProjectItem[]; breadcrumb?: string[] }> {
  const result = await driver.evaluate<{ open: boolean; items: ProjectItem[]; breadcrumb?: string[] } | undefined>(PROJECT_SCRIPT);
  return result ?? { open: false, items: [] };
}

/** Prefix tile entries with the breadcrumb folder (e.g. "Assets") so paths are project-relative. */
function withBreadcrumb(items: ProjectItem[], breadcrumb: string[] | undefined): AssetEntry[] {
  const entries = toEntries(items);
  const prefix = (breadcrumb ?? []).filter(Boolean).join("/");
  if (!prefix) {
    return entries;
  }
  return entries.map((entry) =>
    entry.path === prefix || entry.path.startsWith(`${prefix}/`) ? entry : { ...entry, path: `${prefix}/${entry.path}` },
  );
}

export async function listAssets(driver: DomDriver, profile: SelectorProfile, options: ListAssetsOptions = {}): Promise<ListAssetsResult> {
  const notes: string[] = [];
  await dismissOverlays(driver, profile);
  const open = await ensureProjectWindow(driver, profile);
  const { items, breadcrumb } = await readProjectItems(driver);
  let entries = withBreadcrumb(items, breadcrumb);
  if (options.path) {
    const wanted = options.path.replace(/^\/+|\/+$/g, "").toLowerCase();
    const exact = entries.filter((entry) => entry.path.toLowerCase() === wanted || entry.name.toLowerCase() === wanted);
    const children = entries.filter((entry) => entry.path.toLowerCase().startsWith(`${wanted}/`));
    if (children.length > 0) {
      entries = children;
    } else if (exact.length > 0) {
      entries = exact;
    } else {
      const folder = items.find((item) => item.kind === "folder" && item.name.toLowerCase() === wanted.split("/").pop());
      if (folder?.id) {
        await driver.clickElement(folder.id);
        await driver.wait(500);
        const after = await readProjectItems(driver);
        entries = withBreadcrumb(after.items, after.breadcrumb);
      } else {
        notes.push(`No visible Project window entry matched path "${options.path}".`);
      }
    }
  }
  if (options.filter) {
    let matcher: (value: string) => boolean;
    try {
      const regex = new RegExp(options.filter, "i");
      matcher = (value) => regex.test(value);
    } catch {
      const needle = options.filter.toLowerCase();
      matcher = (value) => value.toLowerCase().includes(needle);
    }
    entries = entries.filter((entry) => matcher(entry.name) || matcher(entry.path));
  }
  if (!open) {
    notes.push("Project window was not visible; open the Editor layout with the Project tab and retry.");
  }
  return {
    path: options.path,
    filter: options.filter,
    projectWindowOpen: open,
    count: entries.length,
    assets: entries,
    notes: notes.length ? notes : undefined,
  };
}

export async function readScript(driver: DomDriver, profile: SelectorProfile, options: ReadScriptOptions): Promise<ReadScriptResult> {
  const notes: string[] = [];
  const wanted = options.path.trim();
  const base = wanted.split(/[\\/]/).pop() ?? wanted;
  const stem = base.replace(/\.luau$|\.lua$/i, "");
  await listAssets(driver, profile, {});
  const { items } = await readProjectItems(driver);
  const candidates = items.filter((item) => item.kind === "file" || /\./.test(item.name));
  const hit =
    candidates.find((item) => item.name.toLowerCase() === base.toLowerCase()) ??
    candidates.find((item) => item.name.toLowerCase() === stem.toLowerCase()) ??
    candidates.find((item) => item.name.toLowerCase().startsWith(stem.toLowerCase()));
  if (!hit?.id) {
    return {
      path: wanted,
      found: false,
      notes: [`Script "${wanted}" was not visible in the Project window. Use spark_list_assets to see visible files.`],
    };
  }
  if (driver.doubleClickElement) {
    await driver.doubleClickElement(hit.id);
  } else {
    await driver.clickElement(hit.id);
    await driver.clickElement(hit.id);
  }
  let read: { editor: string | null; source: string | null } | undefined;
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    await driver.wait(400);
    read = await driver.evaluate<{ editor: string | null; source: string | null } | undefined>(SCRIPT_SOURCE_SCRIPT);
    if (read?.source) {
      break;
    }
  }
  if (!read?.source) {
    notes.push("Opened the script but no code editor content was readable (CodeMirror, Monaco, Ace, textarea, or pre).");
    return { path: wanted, found: true, notes };
  }
  return {
    path: wanted,
    found: true,
    source: read.source,
    editor: read.editor ?? undefined,
    lineCount: read.source.split("\n").length,
  };
}

interface MenuItem {
  id: string;
  label: string;
  role: string;
  disabled: boolean;
}

export async function exportProject(driver: DomDriver, profile: SelectorProfile, config: { stateDir: string }, options: ExportOptions = {}): Promise<ExportResult> {
  const dryRun = options.dryRun ?? false;
  const outputDir = resolve(options.outputDir ?? config.stateDir);
  const notes: string[] = [];
  await dismissOverlays(driver, profile);
  const isExport = (label: string) => /^(export|download)( project| game| as .*| \(.*\))?(\.{3}|…)?$/i.test(label.trim()) || /export.*project|download.*project/i.test(label);

  let snapshot = await driver.snapshot();
  let action = findTarget(driver, profile, "exportProject", snapshot.elements);
  let openedMenu = false;
  let menuItems: MenuItem[] = [];
  if (!action) {
    const menu = findTarget(driver, profile, "mainMenu", snapshot.elements);
    if (menu) {
      await driver.clickElement(menu.id);
      openedMenu = true;
      await driver.wait(400);
      menuItems = (await driver.evaluate<MenuItem[] | undefined>(MENU_SCRIPT)) ?? [];
      const item = menuItems.find((entry) => isExport(entry.label) && !entry.disabled);
      if (item) {
        action = { id: item.id } as DomElementSnapshot;
        snapshot = await driver.snapshot();
        return finishExport(driver, profile, { dryRun, outputDir, timeoutSec: options.timeoutSec, label: item.label, id: item.id, openedMenu, notes });
      }
      notes.push(`Menu items seen: ${menuItems.map((entry) => entry.label).slice(0, 30).join(", ") || "(none)"}`);
    } else {
      notes.push('Main "Menu" button was not found.');
    }
  }
  if (!action) {
    if (openedMenu) {
      await driver.press("Escape").catch(() => undefined);
    }
    notes.push("No Export / Download project action was found in the Spark UI.");
    return { exported: false, dryRun, outputDir, notes };
  }
  return finishExport(driver, profile, {
    dryRun,
    outputDir,
    timeoutSec: options.timeoutSec,
    label: labelOf(action),
    id: action.id,
    openedMenu,
    notes,
  });
}

async function finishExport(
  driver: DomDriver,
  profile: SelectorProfile,
  input: { dryRun: boolean; outputDir: string; timeoutSec?: number; label: string; id: string; openedMenu: boolean; notes: string[] },
): Promise<ExportResult> {
  void profile;
  if (input.dryRun) {
    await driver.press("Escape").catch(() => undefined);
    return {
      exported: false,
      dryRun: true,
      action: input.label,
      wouldClick: [input.label],
      outputDir: input.outputDir,
      notes: input.notes.length ? input.notes : undefined,
    };
  }
  if (driver.clickAndDownload) {
    const download = await driver.clickAndDownload(input.id, input.outputDir, (input.timeoutSec ?? 120) * 1000);
    if (!download.path) {
      input.notes.push("Clicked the export action but no browser download was observed before the timeout.");
    }
    return {
      exported: Boolean(download.path),
      dryRun: false,
      action: input.label,
      outputDir: input.outputDir,
      file: download.path,
      notes: input.notes.length ? input.notes : undefined,
    };
  }
  await driver.clickElement(input.id);
  log.debug("Driver does not support download capture; export click sent");
  input.notes.push("This driver cannot capture downloads; check the browser's download folder.");
  return { exported: false, dryRun: false, action: input.label, outputDir: input.outputDir, notes: input.notes };
}
