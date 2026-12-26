import { useCallback, useEffect, useRef, useState } from "react";
import type { JobCli, SandboxSetupState } from "../../types";

const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export type SandboxState = ReturnType<typeof useSandbox>;

/**
 * Installing the sandbox and signing AIs in there (T-286). Kept in App like the jobs: both take minutes, and the user leaves
 * the page meanwhile. The core says how it goes; nothing here starts one without a click.
 */
export function useSandbox(coreOn: boolean) {
  const [setup, setSetup] = useState<SandboxSetupState | null>(null);
  /** The core did not take the order. */
  const [refused, setRefused] = useState("");
  /** Between the click and the core's answer. */
  const [asking, setAsking] = useState(false);
  /** This window's click began the sign-in, so its page opens by itself: once, and not again after a reload. */
  const opens = useRef(false);

  const take = useCallback((s: SandboxSetupState) => {
    setSetup(s);
    if (!s.now?.url || !opens.current) return;
    opens.current = false;
    void window.silence.openExternal(s.now.url);
  }, []);

  useEffect(() => {
    if (!coreOn) {
      setSetup(null);
      return;
    }
    window.silence?.rpc("sandbox.setup").then(
      (r) => take(r as SandboxSetupState),
      () => undefined, // the page then only has no buttons
    );
  }, [coreOn, take]);
  useEffect(
    () =>
      window.silence?.onEvent((payload) => {
        const { sandbox_changed: s } = payload as { sandbox_changed?: SandboxSetupState };
        if (s) take(s);
      }),
    [take],
  );

  const order = async (method: string, params: Record<string, unknown>) => {
    setRefused("");
    setAsking(true);
    try {
      take((await window.silence.rpc(method, params)) as SandboxSetupState);
    } catch (e) {
      opens.current = false;
      setRefused(text(e));
    }
    setAsking(false);
  };
  return {
    now: setup?.now ?? null,
    last: setup?.last ?? null,
    program: setup?.program ?? null,
    refused,
    asking,
    install: () => order("sandbox.install", {}),
    signIn: (cli: JobCli) => {
      opens.current = true;
      return order("sandbox.sign_in", { cli });
    },
    cancel: () => {
      opens.current = false;
      void window.silence.rpc("sandbox.cancel").catch((e: unknown) => setRefused(text(e)));
    },
  };
}
