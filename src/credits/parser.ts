export interface CreditBalance {
  remaining?: number;
  remainingLabel?: string;
  dailyPercentLeft?: number;
  dailyLabel?: string;
  planLabel?: string;
  conversationUsed?: number;
  lastReplyUsed?: number;
  rawMatches: string[];
}

export interface CreditDelta {
  before?: number;
  after?: number;
  delta?: number;
  burned?: number;
}

const CREDIT_NUMBER = /([\d,]+)\s*credits?/gi;
const DAILY_PERCENT = /(\d+(?:\.\d+)?)\s*%\s*left today/i;
const CONVERSATION_USED = /(?:conversation|this chat)[^\d]{0,24}([\d,]+)\s*credits?/i;
const REPLY_USED = /([\d,]+)\s*credits?\s*\+?/i;

export function parseCreditNumber(raw: string): number | undefined {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned) {
    return undefined;
  }
  const value = Number.parseInt(cleaned, 10);
  return Number.isFinite(value) ? value : undefined;
}

export function parseCredits(text: string): CreditBalance {
  const rawMatches: string[] = [];
  let remaining: number | undefined;
  let remainingLabel: string | undefined;

  for (const match of text.matchAll(CREDIT_NUMBER)) {
    rawMatches.push(match[0]);
    const value = parseCreditNumber(match[1] ?? "");
    if (value === undefined) {
      continue;
    }
    if (remaining === undefined || /credits/i.test(match[0])) {
      remaining = value;
      remainingLabel = match[0];
    }
  }

  const daily = text.match(DAILY_PERCENT);
  const conversation = text.match(CONVERSATION_USED);
  const reply = text.match(REPLY_USED);

  return {
    remaining,
    remainingLabel,
    dailyPercentLeft: daily ? Number.parseFloat(daily[1] ?? "") : undefined,
    dailyLabel: daily?.[0],
    conversationUsed: conversation ? parseCreditNumber(conversation[1] ?? "") : undefined,
    lastReplyUsed: reply ? parseCreditNumber(reply[1] ?? "") : undefined,
    rawMatches,
  };
}

export function creditDelta(before?: CreditBalance, after?: CreditBalance): CreditDelta {
  const start = before?.remaining;
  const end = after?.remaining;
  if (start === undefined || end === undefined) {
    return { before: start, after: end };
  }
  const delta = end - start;
  return {
    before: start,
    after: end,
    delta,
    burned: Math.max(0, start - end),
  };
}

export function budgetWarning(
  remaining: number | undefined,
  threshold: number,
): { warn: boolean; message?: string } {
  if (remaining === undefined) {
    return { warn: false };
  }
  if (remaining <= 0) {
    return { warn: true, message: "Unity Spark credits are depleted." };
  }
  if (remaining <= threshold) {
    return {
      warn: true,
      message: `Credit balance ${remaining} is at or below the warning threshold ${threshold}.`,
    };
  }
  return { warn: false };
}
