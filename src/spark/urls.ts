export interface SparkUrlIds {
  href: string;
  orgId?: string;
  draftId?: string;
  projectId?: string;
}

export function parseSparkUrl(href: string): SparkUrlIds {
  try {
    const url = new URL(href);
    const parts = url.pathname.split("/").filter(Boolean);
    const orgIndex = parts.findIndex((part) => /^(org|organizations?)$/i.test(part));
    const draftIndex = parts.findIndex((part) => /^(draft|drafts)$/i.test(part));
    const projectIndex = parts.findIndex((part) => /^(project|projects|p)$/i.test(part));
    return {
      href,
      orgId: url.searchParams.get("orgId") ?? url.searchParams.get("organizationId") ?? parts[orgIndex + 1],
      draftId: url.searchParams.get("draftId") ?? parts[draftIndex + 1],
      projectId:
        url.searchParams.get("projectId") ??
        url.searchParams.get("id") ??
        parts[projectIndex + 1] ??
        (parts.length === 1 ? parts[0] : undefined),
    };
  } catch {
    return { href };
  }
}

export function extractSparkVersion(hints: string[], bodyText: string): string | undefined {
  const fromHints = hints.find((hint) => /^\d+\.\d+\.\d+/.test(hint));
  if (fromHints) {
    return fromHints;
  }
  const match = bodyText.match(/unity spark[^\d]{0,12}(\d+\.\d+\.\d+)/i) ?? bodyText.match(/\b0\.\d+\.\d+\b/);
  return match?.[1] ?? match?.[0];
}
