import { SparkError, errorMessage } from "../errors.js";

export const SPARK_ERROR_CODES = [
  "NOT_CONNECTED",
  "AUTH_REQUIRED",
  "AGENT_BUSY",
  "TIMEOUT",
  "SELECTOR_NOT_FOUND",
  "CANVAS_INPUT_BLOCKED",
  "INVALID_ARGUMENT",
  "CONFIRM_REQUIRED",
  "NOT_FOUND",
  "SPARK_API_UNAVAILABLE",
  "SPARK_API_BLOCKED",
  "SPARK_API_ERROR",
  "DISK_SPACE",
  "CREDIT_BUDGET",
  "UNKNOWN_TOOL",
  "PUBLISH_NOT_APPROVED",
  "APPROVAL_NOT_ALLOWED",
  "INTERNAL_ERROR",
] as const;

export type SparkErrorCode = (typeof SPARK_ERROR_CODES)[number];

const LEGACY_CODE_MAP: Record<string, SparkErrorCode> = {
  BROWSER_CONNECTION: "NOT_CONNECTED",
  SELECTOR_MISS: "SELECTOR_NOT_FOUND",
};

export interface StructuredError {
  error: {
    code: SparkErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

export function classifyError(error: unknown): SparkErrorCode {
  if (error instanceof SparkError) {
    const mapped = LEGACY_CODE_MAP[error.code] ?? error.code;
    return (SPARK_ERROR_CODES as readonly string[]).includes(mapped) ? (mapped as SparkErrorCode) : "INTERNAL_ERROR";
  }
  const name = error instanceof Error ? error.name : "";
  const message = errorMessage(error);
  const issues = (error as { issues?: unknown } | null)?.issues;
  if (Array.isArray(issues)) {
    return "INVALID_ARGUMENT";
  }
  if (name === "ZodError" || /invalid_(type|enum|union|value)|expected .* received|too_small|unrecognized_keys/i.test(message)) {
    return "INVALID_ARGUMENT";
  }
  if (/timed? ?out|timeout/i.test(message)) {
    return "TIMEOUT";
  }
  if (/could not connect|ECONNREFUSED|not connected|Target closed|browser has been closed/i.test(message)) {
    return "NOT_CONNECTED";
  }
  if (/sign in|log in|login|unauthori[sz]ed|401/i.test(message)) {
    return "AUTH_REQUIRED";
  }
  if (/could not find|not found on the Home screen/i.test(message)) {
    return "SELECTOR_NOT_FOUND";
  }
  return "INTERNAL_ERROR";
}

export function toStructuredError(error: unknown): StructuredError {
  const details = error instanceof SparkError ? error.details : undefined;
  return {
    error: {
      code: classifyError(error),
      message: errorMessage(error),
      ...(details ? { details } : {}),
    },
  };
}
