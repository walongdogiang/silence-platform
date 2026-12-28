// Roadmap 1.6: the core refuses to load a repo's own config (hooks, MCP servers, env, auth helpers,
// shell in slash commands) until the user approved that exact content. Main asks the renderer to
// show an in-app card (T-116), so the text follows the UI language in Settings, and answers the core.

/** JSON-RPC error code of the core (`REPO_CONFIG_REVIEW` in packages/core). */
export const REPO_CONFIG_REVIEW = -32010;

export interface RepoItem {
  kind: string;
  file: string;
  name: string;
  detail: string;
}
export interface RepoReview {
  workspace: string;
  hash: string;
  items: RepoItem[];
  /** The AI that would read these files, and its name. */
  cli?: string;
  ai?: string;
  /** The AI can also work without them. */
  can_skip?: boolean;
  /** Nobody knows what this AI runs from a repo (T-367.7): `items` are all files that may set that up. */
  unknown?: true;
}

/** The review attached to a core error, or null when the error is something else. */
export function reviewFromError(err: unknown): RepoReview | null {
  const e = err as { code?: unknown; data?: { review?: RepoReview } } | null;
  if (!e || e.code !== REPO_CONFIG_REVIEW) return null;
  const r = e.data?.review;
  return r && typeof r.hash === "string" && Array.isArray(r.items) ? r : null;
}

export type ReviewChoice = "approve" | "ignore" | "cancel";

/** What the card answered. `cancelText`: the "cancelled" error in the UI language. */
export interface ReviewAnswer {
  choice: ReviewChoice;
  cancelText?: string;
}

/** Sent to the renderer on `silence-repo-review`. `atCreate`: "run without repo config" is offered (the core says when: `can_skip`). */
export interface ReviewRequest {
  id: string;
  review: RepoReview;
  atCreate: boolean;
}

/** Fallback when no card could answer (no window, reload); the renderer normally sends its own text. */
export const REVIEW_CANCELLED = "Cancelled: the repo config was not approved.";

/** Choices a request allows; anything else counts as cancel. */
export function allowedChoices(atCreate: boolean): ReviewChoice[] {
  return atCreate ? ["approve", "ignore", "cancel"] : ["approve", "cancel"];
}

/**
 * Pending card requests. One answer per id; an answer the request does not allow is cancel;
 * `cancelAll` (window closed or reloaded) cancels whatever is still open, so the core call never hangs.
 */
export class ReviewBroker {
  private pending = new Map<string, { atCreate: boolean; resolve: (a: ReviewAnswer) => void }>();
  private seq = 0;

  /** `send` returns false when there is no window to show the card: the request is cancelled. */
  ask(send: (req: ReviewRequest) => boolean, review: RepoReview, atCreate: boolean): Promise<ReviewAnswer> {
    const id = `rv${++this.seq}`;
    return new Promise((resolve) => {
      this.pending.set(id, { atCreate, resolve });
      if (!send({ id, review, atCreate })) this.answer(id, { choice: "cancel" });
    });
  }

  /** True when `id` was pending. */
  answer(id: unknown, raw: unknown): boolean {
    if (typeof id !== "string") return false;
    const p = this.pending.get(id);
    if (!p) return false;
    this.pending.delete(id);
    const a = (raw ?? {}) as { choice?: unknown; cancelText?: unknown };
    const choice = allowedChoices(p.atCreate).includes(a.choice as ReviewChoice) ? (a.choice as ReviewChoice) : "cancel";
    const cancelText = typeof a.cancelText === "string" && a.cancelText.trim() ? a.cancelText.slice(0, 200) : undefined;
    p.resolve(choice === "cancel" ? { choice, cancelText } : { choice });
    return true;
  }

  cancelAll(): void {
    for (const id of [...this.pending.keys()]) this.answer(id, { choice: "cancel" });
  }

  get size(): number {
    return this.pending.size;
  }
}

type Call = (method: string, params: Record<string, unknown>) => Promise<unknown>;

/** Cards for one call: files that change while a card is open are shown again, but not for ever. */
const MAX_CARDS = 3;

/** Call the core; when it asks for a repo config review (1.6), ask the user and send the call again. */
export async function callReviewed(
  call: Call,
  ask: (review: RepoReview, atCreate: boolean) => Promise<ReviewAnswer>,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  let approve: Record<string, unknown> | undefined;
  let canSkip = false;
  for (let cards = 0; ; cards++) {
    let approving = false;
    try {
      if (approve) {
        approving = true;
        await call("repo_config.approve", approve);
        approving = false;
      }
      return await call(method, params);
    } catch (err) {
      const review = reviewFromError(err);
      if (!review || cards >= MAX_CARDS) throw err;
      // A refused approval does not know what it was for: the choices of the card before stay.
      if (!approving) canSkip = review.can_skip === true;
      const answer = await ask(review, canSkip);
      if (answer.choice === "cancel") throw new Error(answer.cancelText ?? REVIEW_CANCELLED);
      if (answer.choice === "ignore") return call(method, { ...params, repo_config: "ignore" });
      approve = { workspace: review.workspace, hash: review.hash, ...(review.cli ? { cli: review.cli } : {}) };
    }
  }
}
