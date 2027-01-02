// What an AI may be told of an account besides its email (T-438), read from the files the CLI keeps itself. Only the fields named here
// leave this file: the same files hold tokens (Codex) and the ids of the account and its organization.

export interface AccountProfile {
  /** Whose profile it is: one that is not of the account asked for is not used. */
  email?: string;
  plan?: string;
  /** When the CLI last heard of the plan, in ms. */
  planAt?: number;
  organization?: string;
  /** Day, as the provider says it. */
  created?: string;
  subscribed?: string;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const day = (v: unknown): string | undefined => str(v)?.match(/^\d{4}-\d\d-\d\d/)?.[0];
/** "claude_max" → "Claude Max". */
const words = (s: string) => s.split(/[_\s-]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");

function clean(p: { [K in keyof AccountProfile]: AccountProfile[K] | undefined }): AccountProfile {
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as AccountProfile;
}

function json(text: string): Record<string, unknown> {
  try {
    return obj(JSON.parse(text.replace(/^\uFEFF/, "")));
  } catch {
    return {};
  }
}

/** Payload of a JWT, without checking its signature (only labels are read from it). */
export function jwtPayload(token: unknown): Record<string, unknown> | null {
  if (typeof token !== "string") return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const j = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `oauthAccount` in Claude Code's `.claude.json` (seen with Claude Code 2.1.358, 2027-01-02). */
export function claudeProfile(text: string): AccountProfile {
  const a = obj(json(text).oauthAccount);
  const type = str(a.organizationType);
  // Max comes in sizes, which only the limit tier tells.
  const size = str(a.organizationRateLimitTier)?.match(/max_(\d+x)/)?.[1];
  return clean({
    email: str(a.emailAddress),
    plan: type && `${words(type)}${size ? ` ${size}` : ""}`,
    planAt: typeof a.profileFetchedAt === "number" ? a.profileFetchedAt : undefined,
    organization: str(a.organizationName),
    created: day(a.accountCreatedAt),
    subscribed: day(a.subscriptionCreatedAt),
  });
}

/** The claims of the `id_token` in Codex's `auth.json` (seen with Codex 0.178, 2027-01-02). */
export function codexProfile(data: Buffer): AccountProfile {
  const j = json(data.toString("utf8"));
  const claims = jwtPayload(obj(j.tokens).id_token);
  if (!claims) return str(j.OPENAI_API_KEY) ? { plan: "API key, no plan" } : {};
  const auth = obj(claims["https://api.openai.com/auth"]);
  const type = str(auth.chatgpt_plan_type);
  const at = Date.parse(str(auth.chatgpt_subscription_last_checked) ?? "");
  return clean({ email: str(claims.email), plan: type && `ChatGPT ${words(type)}`, planAt: Number.isFinite(at) ? at : undefined, subscribed: day(auth.chatgpt_subscription_active_start) });
}
