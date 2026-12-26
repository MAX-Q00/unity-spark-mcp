export class SparkError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "SparkError";
    this.code = code;
    this.details = details;
  }
}

export class SelectorMissError extends SparkError {
  constructor(target: string, details?: Record<string, unknown>) {
    super(
      "SELECTOR_MISS",
      `Could not find Unity Spark UI target "${target}". Run inspect to refresh selectors.`,
      details,
    );
    this.name = "SelectorMissError";
  }
}

export class DiskSpaceError extends SparkError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("DISK_SPACE", message, details);
    this.name = "DiskSpaceError";
  }
}

export class CreditBudgetError extends SparkError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("CREDIT_BUDGET", message, details);
    this.name = "CreditBudgetError";
  }
}

export class BrowserConnectionError extends SparkError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("BROWSER_CONNECTION", message, details);
    this.name = "BrowserConnectionError";
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
