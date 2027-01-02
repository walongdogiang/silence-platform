// The AIs this core can talk to (T-367.2). The rest of the core asks here what an AI is called and what it can do, never for its name:
// a feature an adapter does not declare is one the AI does not have, so an AI nobody checked gets nothing by mistake.
import type { Backend, Capabilities } from "../backends/types.js";
import type { AddedAis } from "./added.js";

/** One AI for Studio and the phone; copy of `AiInfo` in packages/protocol, which says what each field means. */
export interface AiInfo {
  id: string;
  name: string;
  installed: boolean;
  features: { images?: true; model?: true };
  needsVerify?: true;
  signedOut?: true;
}

export interface AiListResult {
  ais: AiInfo[];
  default: string;
  unavailable?: Array<{ id: string; name: string }>;
}

type Feature = { [K in keyof Capabilities]-?: NonNullable<Capabilities[K]> extends boolean ? K : never }[keyof Capabilities];

export class AiList {
  /** In the order they are offered; the first one that is installed is the default. */
  constructor(
    private readonly backends: Record<string, Backend | undefined>,
    /** Those the user added; the usable ones are among `backends`. */
    private readonly added?: Pick<AddedAis, "name" | "unavailable" | "whyNot">,
  ) {}

  /** `id` may come from a client: `constructor` is no AI. */
  get(id: string): Backend | undefined {
    return Object.hasOwn(this.backends, id) ? this.backends[id] : undefined;
  }

  ids(): string[] {
    return Object.keys(this.backends).filter((id) => this.backends[id]);
  }

  /** What the user reads, also for an AI that is no longer there. */
  name(id: string): string {
    return this.get(id)?.info.name ?? this.added?.name(id) ?? id;
  }

  /** The error for an AI that a client named and that cannot be used. */
  whyNot(id: string): string {
    return this.added?.whyNot(id) ?? `unknown backend: ${id}`;
  }

  can(id: string, feature: Feature): boolean {
    return this.get(id)?.info.capabilities[feature] === true;
  }

  /** The AI whose own list of sessions the core reads and renames in: chats made outside 5ilence come from there. */
  withSessions(): string | undefined {
    return this.ids().find((id) => this.can(id, "externalSessions"));
  }

  /** The AI of a new chat nobody picked one for: `wanted` when it is there, else the first installed, else the first. */
  async pick(wanted?: string): Promise<string> {
    if (wanted !== undefined && this.get(wanted)) return wanted;
    const ids = this.ids();
    for (const id of ids) if (await this.installed(id)) return id;
    if (!ids.length) throw new Error("no AI is set up");
    return ids[0]!;
  }

  async list(wanted?: string): Promise<AiListResult> {
    const ais = await Promise.all(
      this.ids().map(async (id): Promise<AiInfo> => ({
        id,
        name: this.name(id),
        installed: await this.installed(id),
        features: { ...(this.can(id, "images") ? { images: true } : {}), ...(this.can(id, "setModel") ? { model: true } : {}) },
      })),
    );
    const unavailable = this.added?.unavailable() ?? [];
    return { ais, default: await this.pick(wanted), ...(unavailable.length ? { unavailable } : {}) };
  }

  private async installed(id: string): Promise<boolean> {
    return (await this.get(id)?.installed?.().catch(() => false)) ?? true;
  }
}
