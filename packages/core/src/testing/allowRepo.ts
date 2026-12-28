// The user of a test who allows an AI nobody described to work in the repository (T-367.7), as Studio does it: the call is refused with
// what there is, the user says yes, the call is sent again. For tests that are about something else.
import type { RpcClient } from "../api/jsonrpc.js";
import type { RepoReview } from "../repoConfig/review.js";
import { REPO_CONFIG_REVIEW } from "../sessions/manager.js";

export function allowing(client: RpcClient): RpcClient {
  const call = client.call.bind(client);
  client.call = (async (method: string, params?: Record<string, unknown>) => {
    try {
      return await call(method, params);
    } catch (e) {
      const review = (e as { code?: number; data?: { review?: RepoReview } }).code === REPO_CONFIG_REVIEW ? (e as { data: { review: RepoReview } }).data.review : undefined;
      if (!review?.unknown) throw e;
      await call("repo_config.approve", { workspace: review.workspace, hash: review.hash, cli: review.cli });
      return call(method, params);
    }
  }) as typeof client.call;
  return client;
}

/** For an AI that is only given work in the chat of another one. */
export async function allowRepo(client: RpcClient, workspace: string, cli: string): Promise<void> {
  const { hash } = await client.call<RepoReview>("repo_config.review", { workspace, cli });
  await client.call("repo_config.approve", { workspace, hash, cli });
}
