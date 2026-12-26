import type { BoundingBox, DomElementSnapshot } from "../dom/types.js";
import type { SelectorFallback, SelectorGuards, SelectorTarget } from "./schema.js";

export interface MatchHit {
  element: DomElementSnapshot;
  fallbackIndex: number;
  fallback: SelectorFallback;
  score: number;
}

export interface MatchResult {
  target: string;
  matched: boolean;
  hit?: MatchHit;
  tried: number;
}

export function normalizeLabel(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function elementLabel(element: DomElementSnapshot): string {
  return normalizeLabel(element.ariaLabel || element.name || element.placeholder || element.text);
}

export function isVisibleBox(box: BoundingBox): boolean {
  return box.width > 0 && box.height > 0;
}

function compileRegex(pattern: string | undefined): RegExp | undefined {
  if (!pattern) {
    return undefined;
  }
  return new RegExp(pattern, "i");
}

function matchesExactOrRegex(value: string, exact: string | undefined, regex: string | undefined, exactFlag?: boolean): boolean {
  const haystack = normalizeLabel(value);
  if (!haystack) {
    return false;
  }
  if (exact !== undefined) {
    if (exactFlag === false) {
      return haystack.toLowerCase().includes(exact.toLowerCase());
    }
    return haystack.toLowerCase() === exact.toLowerCase();
  }
  const compiled = compileRegex(regex);
  if (compiled) {
    return compiled.test(haystack);
  }
  return false;
}

export function fallbackMatches(element: DomElementSnapshot, fallback: SelectorFallback): boolean {
  switch (fallback.kind) {
    case "role": {
      if (fallback.role && (element.role ?? "").toLowerCase() !== fallback.role.toLowerCase()) {
        if (!(fallback.role === "button" && element.tag === "button")) {
          return false;
        }
      }
      if (fallback.name || fallback.nameRegex) {
        return matchesExactOrRegex(elementLabel(element), fallback.name, fallback.nameRegex, fallback.exact);
      }
      return Boolean(fallback.role);
    }
    case "label":
      return matchesExactOrRegex(elementLabel(element), fallback.name, fallback.nameRegex, fallback.exact ?? true);
    case "text":
      return matchesExactOrRegex(element.text || elementLabel(element), fallback.text, fallback.textRegex, fallback.exact);
    case "placeholder":
      return matchesExactOrRegex(element.placeholder ?? "", fallback.placeholder, undefined, false);
    case "testid":
      return Boolean(fallback.testId) && element.testId === fallback.testId;
    case "css":
      return false;
    default: {
      const exhaustive: never = fallback.kind;
      return exhaustive;
    }
  }
}

export function passesGuards(element: DomElementSnapshot, guards: SelectorGuards | undefined): boolean {
  if (!guards) {
    return element.visible && isVisibleBox(element.box);
  }
  if (guards.visible !== false && (!element.visible || !isVisibleBox(element.box))) {
    return false;
  }
  if (guards.enabled && element.disabled) {
    return false;
  }
  if (guards.excludeTranscript && element.inTranscript) {
    return false;
  }
  if (guards.roles && guards.roles.length > 0) {
    const role = (element.role || (element.tag === "button" ? "button" : "")).toLowerCase();
    if (!guards.roles.map((item) => item.toLowerCase()).includes(role)) {
      return false;
    }
  }
  const label = elementLabel(element);
  if (guards.maxLabelLength !== undefined && label.length > guards.maxLabelLength) {
    return false;
  }
  if (guards.strictLabel && guards.exactLabels && guards.exactLabels.length > 0) {
    const allowed = guards.exactLabels.map((item) => item.toLowerCase());
    const shortHaveTestIt = /^have .+ test it$/i.test(label);
    if (!allowed.includes(label.toLowerCase()) && !shortHaveTestIt) {
      return false;
    }
  }
  if (guards.minWidth !== undefined && element.box.width < guards.minWidth) {
    return false;
  }
  if (guards.minHeight !== undefined && element.box.height < guards.minHeight) {
    return false;
  }
  if (guards.maxWidth !== undefined && element.box.width > guards.maxWidth) {
    return false;
  }
  if (guards.maxHeight !== undefined && element.box.height > guards.maxHeight) {
    return false;
  }
  return true;
}

export function isStrictActionButton(
  element: DomElementSnapshot,
  labels: string[],
  options?: { maxLabelLength?: number },
): boolean {
  if (!element.visible || element.disabled || element.inTranscript) {
    return false;
  }
  const role = (element.role || (element.tag === "button" ? "button" : "")).toLowerCase();
  if (role !== "button") {
    return false;
  }
  if (!isVisibleBox(element.box)) {
    return false;
  }
  const label = elementLabel(element);
  const maxLen = options?.maxLabelLength ?? 32;
  if (!label || label.length > maxLen) {
    return false;
  }
  return labels.some((candidate) => candidate.toLowerCase() === label.toLowerCase());
}

export function matchTarget(
  targetId: string,
  target: SelectorTarget,
  elements: DomElementSnapshot[],
  cssHits?: Record<string, DomElementSnapshot[]>,
): MatchResult {
  let tried = 0;
  for (let index = 0; index < target.fallbacks.length; index += 1) {
    const fallback = target.fallbacks[index];
    if (!fallback) {
      continue;
    }
    tried += 1;
    const pool =
      fallback.kind === "css" && fallback.css
        ? (cssHits?.[fallback.css] ?? [])
        : elements.filter((element) => fallbackMatches(element, fallback));
    const guarded = pool.filter((element) => passesGuards(element, target.guards));
    const winner = pickBest(guarded);
    if (winner) {
      return {
        target: targetId,
        matched: true,
        tried,
        hit: {
          element: winner,
          fallbackIndex: index,
          fallback,
          score: scoreElement(winner),
        },
      };
    }
  }
  return { target: targetId, matched: false, tried };
}

function scoreElement(element: DomElementSnapshot): number {
  let score = 0;
  if (element.role === "button" || element.tag === "button") {
    score += 5;
  }
  if (!element.inTranscript) {
    score += 3;
  }
  score += Math.min(element.box.width, 200) / 200;
  return score;
}

function pickBest(elements: DomElementSnapshot[]): DomElementSnapshot | undefined {
  if (elements.length === 0) {
    return undefined;
  }
  return [...elements].sort((a, b) => scoreElement(b) - scoreElement(a))[0];
}

export function matchAllTargets(
  targets: Record<string, SelectorTarget>,
  elements: DomElementSnapshot[],
  cssHits?: Record<string, DomElementSnapshot[]>,
): Record<string, MatchResult> {
  const results: Record<string, MatchResult> = {};
  for (const [id, target] of Object.entries(targets)) {
    results[id] = matchTarget(id, target, elements, cssHits);
  }
  return results;
}
