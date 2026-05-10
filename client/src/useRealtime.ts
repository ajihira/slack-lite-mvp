import { useEffect, useRef } from "react";
import { getToken } from "./api";

type WsEvent =
  | { type: "hello"; payload: { ok: boolean } }
  | { type: "message.created"; payload: Record<string, unknown> }
  | { type: "message.updated"; payload: Record<string, unknown> }
  | { type: "message.deleted"; payload: Record<string, unknown> };

export function useRealtime(onEvent: (e: WsEvent) => void) {
  const cb = useRef(onEvent);
  cb.current = onEvent;

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const host = window.location.host;
    const url = `${proto}//${host}/ws?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(url);

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data as string) as WsEvent;
        cb.current(data);
      } catch {
        /* ignore */
      }
    };

    return () => {
      ws.close();
    };
  }, []);
}
