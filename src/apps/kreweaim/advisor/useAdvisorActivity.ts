import { useCallback, useEffect, useRef, useState } from "react";
import { isDemoMode } from "../../../shared/auth/demoMode";
import {
  memberAdvisorClient,
  type AdvisorClient,
  type AdvisorEventIn,
  type AdvisorResultIn,
  type AdvisorSessionView,
} from "../../../services/advisorService";
import type { Answers } from "./advisorModel";

const FLUSH_MS = 1200;

/**
 * Saves the person's advisor activity to NOIT (Tammy, 2026-12-18): one session
 * per browser tab, every step batched and sent shortly after it happens. The
 * log is best effort: if saving fails the advisor keeps working, and typed
 * questions (which need the server) show their own error.
 */
export function useAdvisorActivity(answers: Answers, client: AdvisorClient = memberAdvisorClient) {
  const api = useRef(client).current;
  const SESSION_KEY = api.storageKey;
  const [session, setSession] = useState<AdvisorSessionView | null>(null);
  const [ready, setReady] = useState(false);
  const queue = useRef<AdvisorEventIn[]>([]);
  const pendingResult = useRef<AdvisorResultIn | null | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answersRef = useRef(answers);
  const idRef = useRef<string | null>(null);
  answersRef.current = answers;

  useEffect(() => {
    if (isDemoMode) {
      setReady(true);
      return;
    }
    let cancelled = false;
    const begin = async () => {
      let stored: string | null = null;
      try {
        stored = sessionStorage.getItem(SESSION_KEY);
      } catch {
        stored = null;
      }
      let view: AdvisorSessionView | null = null;
      if (stored) view = await api.get(stored).catch(() => null);
      if (!view) view = await api.start(answersRef.current as Record<string, unknown>).catch(() => null);
      if (cancelled) return;
      if (view) {
        idRef.current = view.id;
        try {
          sessionStorage.setItem(SESSION_KEY, view.id);
        } catch {
          // Storage blocked: a reload starts a new session, which is fine.
        }
      }
      setSession(view);
      setReady(true);
    };
    void begin();
    return () => {
      cancelled = true;
    };
  }, []);

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const id = idRef.current;
    if (!id || (!queue.current.length && pendingResult.current === undefined)) return;
    const events = queue.current.splice(0);
    const result = pendingResult.current;
    pendingResult.current = undefined;
    try {
      setSession(await api.events(id, events, answersRef.current as Record<string, unknown>, result));
    } catch {
      // Best effort: the advisor still works when the log cannot be saved.
    }
  }, []);

  /** Record steps. They go out together a moment later, or at once when `now` is set. */
  const log = useCallback(
    (events: AdvisorEventIn[], opts: { result?: AdvisorResultIn | null; now?: boolean } = {}) => {
      if (isDemoMode) return;
      queue.current.push(...events);
      if (opts.result !== undefined) pendingResult.current = opts.result;
      if (timer.current) clearTimeout(timer.current);
      if (opts.now) void flush();
      else timer.current = setTimeout(() => void flush(), FLUSH_MS);
    },
    [flush]
  );

  // Send what is waiting when the person leaves the page or switches tabs.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  const ask = useCallback(
    async (message: string) => {
      const id = idRef.current;
      if (!id) throw new Error("Questions are not available right now. Try reloading the page.");
      await flush(); // the advisor should see the latest answers
      setSession(await api.ask(id, message));
    },
    [flush]
  );

  const rateReply = useCallback(async (turn: number, rating: "helped" | "not_helpful") => {
    if (idRef.current) setSession(await api.rateReply(idRef.current, turn, rating));
  }, []);

  const rate = useCallback(async (helped: boolean, note: string) => {
    if (idRef.current) setSession(await api.rate(idRef.current, helped, note));
  }, []);

  const emailMe = useCallback(async (to?: string) => {
    if (!idRef.current) throw new Error("Emailing is not available right now. Try reloading the page.");
    await flush();
    setSession(await api.email(idRef.current, to));
  }, [flush]);

  /** Replace the session with a newer copy the page got another way (the public contact form). */
  const replace = useCallback((view: AdvisorSessionView) => setSession(view), []);

  return { session, ready, canAsk: !!session, asksForAddress: api.asksForAddress, log, ask, rateReply, rate, emailMe, replace };
}

export type AdvisorActivity = ReturnType<typeof useAdvisorActivity>;
