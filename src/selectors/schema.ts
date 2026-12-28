import { z } from "zod";

export const selectorKindSchema = z.enum([
  "role",
  "label",
  "text",
  "placeholder",
  "testid",
  "css",
]);

export const selectorFallbackSchema = z.object({
  kind: selectorKindSchema,
  role: z.string().optional(),
  name: z.string().optional(),
  nameRegex: z.string().optional(),
  text: z.string().optional(),
  textRegex: z.string().optional(),
  placeholder: z.string().optional(),
  testId: z.string().optional(),
  css: z.string().optional(),
  exact: z.boolean().optional(),
});

export const selectorGuardsSchema = z.object({
  visible: z.boolean().optional(),
  enabled: z.boolean().optional(),
  excludeTranscript: z.boolean().optional(),
  strictLabel: z.boolean().optional(),
  maxLabelLength: z.number().int().positive().optional(),
  exactLabels: z.array(z.string()).optional(),
  minWidth: z.number().optional(),
  minHeight: z.number().optional(),
  maxWidth: z.number().optional(),
  maxHeight: z.number().optional(),
  roles: z.array(z.string()).optional(),
});

export const selectorTargetSchema = z.object({
  description: z.string(),
  fallbacks: z.array(selectorFallbackSchema).min(1),
  guards: selectorGuardsSchema.optional(),
});

export const selectorProfileSchema = z.object({
  id: z.string(),
  sparkVersionHint: z.string().optional(),
  updatedAt: z.string().optional(),
  notes: z.string().optional(),
  targets: z.record(z.string(), selectorTargetSchema),
});

export type SelectorKind = z.infer<typeof selectorKindSchema>;
export type SelectorFallback = z.infer<typeof selectorFallbackSchema>;
export type SelectorGuards = z.infer<typeof selectorGuardsSchema>;
export type SelectorTarget = z.infer<typeof selectorTargetSchema>;
export type SelectorProfile = z.infer<typeof selectorProfileSchema>;

export const TARGET_IDS = [
  "composer",
  "send",
  "stopAgent",
  "approve",
  "continue",
  "letSparkTest",
  "play",
  "stopPlay",
  "createProject",
  "projectName",
  "confirmCreate",
  "searchProjects",
  "consoleTab",
  "projectTab",
  "editorLayout",
  "chatLayout",
  "creditsBadge",
  "manageCredits",
  "dismiss",
  "playtestMenu",
  "playtestAuto",
  "fileInput",
  "assetsFolder",
  "homeLink",
  "publishButton",
  "publishDialog",
  "publishConfirm",
  "publishVisibilityPublic",
  "publishVisibilityUnlisted",
  "publishTouchControls",
  "publishRightsConfirm",
  "mainMenu",
  "exportProject",
  "scriptTab",
  "hierarchyTab",
  "assetTreeItem",
  "sparkMenu",
  "clearSaveData",
  "clearSaveConfirm",
] as const;

export type TargetId = (typeof TARGET_IDS)[number];
