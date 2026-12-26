export type ConsoleLevel = "error" | "warning" | "log";

export interface ConsoleEntry {
  level: ConsoleLevel;
  message: string;
  count?: number;
}

export interface ConsoleReport {
  empty: boolean;
  errors: ConsoleEntry[];
  warnings: ConsoleEntry[];
  logs: ConsoleEntry[];
  errorCount: number;
  warningCount: number;
}

const ERROR_HINT = /\b(error|exception|failed|nullreference)\b/i;
const WARN_HINT = /\b(warn|warning)\b/i;

export function parseConsoleText(text: string): ConsoleReport {
  if (/no messages/i.test(text) && text.trim().length < 80) {
    return emptyReport();
  }
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const errors: ConsoleEntry[] = [];
  const warnings: ConsoleEntry[] = [];
  const logs: ConsoleEntry[] = [];

  for (const line of lines) {
    if (/^console$/i.test(line) || /select entries to add them/i.test(line) || /no messages/i.test(line)) {
      continue;
    }
    const countMatch = line.match(/\((\d+)\)\s*$/);
    const count = countMatch ? Number.parseInt(countMatch[1] ?? "1", 10) : undefined;
    const message = countMatch ? line.replace(/\((\d+)\)\s*$/, "").trim() : line;
    if (ERROR_HINT.test(message)) {
      errors.push({ level: "error", message, count });
    } else if (WARN_HINT.test(message)) {
      warnings.push({ level: "warning", message, count });
    } else if (message.length > 2) {
      logs.push({ level: "log", message, count });
    }
  }

  return {
    empty: errors.length + warnings.length + logs.length === 0,
    errors,
    warnings,
    logs,
    errorCount: errors.length,
    warningCount: warnings.length,
  };
}

function emptyReport(): ConsoleReport {
  return {
    empty: true,
    errors: [],
    warnings: [],
    logs: [],
    errorCount: 0,
    warningCount: 0,
  };
}
