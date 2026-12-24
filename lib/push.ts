// Expo push service client: plain fetch, no SDK, no database.
// https://docs.expo.dev/push-notifications/sending-notifications/

const SEND_URL = "https://exp.host/--/api/v2/push/send";
const RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const SEND_MAX = 100;
const RECEIPTS_MAX = 1000;
const TIMEOUT_MS = 10_000;

/** Off unless the deployment says otherwise. While off, nothing is queued
 *  and nothing is sent. */
export function pushSendingEnabled(): boolean {
  return process.env.PUSH_SENDING === "on";
}

export const isExpoToken = (token: string) => /^Expo(nent)?PushToken\[[^\]\s]+\]$/.test(token);

export interface PushMessage {
  title: string;
  body: string;
  /** Tells the app which screen to open. Ids only. */
  data: Record<string, string>;
}

export type PushResult =
  | { status: "ok"; ticketId: string }
  /** The app is gone from that device: forget the token. */
  | { status: "gone" }
  /** Refused for good; trying again would not help. */
  | { status: "refused" }
  /** The service could not be reached or was busy; try again later. */
  | { status: "retry" };

function headers(): Record<string, string> {
  const token = process.env.EXPO_ACCESS_TOKEN;
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

interface Ticket {
  status?: string;
  id?: string;
  details?: { error?: string };
}

/** One result per input, in the same order. Never throws. */
export async function sendPushes(items: { token: string; message: PushMessage }[]): Promise<PushResult[]> {
  const results: PushResult[] = [];
  for (let i = 0; i < items.length; i += SEND_MAX) {
    const chunk = items.slice(i, i + SEND_MAX);
    results.push(...(await sendChunk(chunk)));
  }
  return results;
}

async function sendChunk(chunk: { token: string; message: PushMessage }[]): Promise<PushResult[]> {
  const all = (result: PushResult) => chunk.map(() => result);
  try {
    const res = await fetch(SEND_URL, {
      method: "POST",
      headers: headers(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify(
        chunk.map(({ token, message }) => ({ to: token, sound: "default", channelId: "default", ...message })),
      ),
    });
    if (!res.ok) {
      // The message carries no token or text, so it is safe to log.
      console.error(`push send failed: HTTP ${res.status}`);
      return all({ status: "retry" });
    }
    const body = (await res.json()) as { data?: Ticket[] };
    if (!Array.isArray(body.data) || body.data.length !== chunk.length) return all({ status: "retry" });
    return body.data.map((ticket): PushResult => {
      if (ticket.status === "ok" && ticket.id) return { status: "ok", ticketId: ticket.id };
      if (ticket.details?.error === "DeviceNotRegistered") return { status: "gone" };
      return { status: "refused" };
    });
  } catch {
    console.error("push send failed: network error");
    return all({ status: "retry" });
  }
}

/** Which of these tickets have a receipt, and which say the app is gone.
 *  Null when the service could not be asked. */
export async function readReceipts(ticketIds: string[]): Promise<{ done: string[]; gone: string[] } | null> {
  const done: string[] = [];
  const gone: string[] = [];
  for (let i = 0; i < ticketIds.length; i += RECEIPTS_MAX) {
    try {
      const res = await fetch(RECEIPTS_URL, {
        method: "POST",
        headers: headers(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({ ids: ticketIds.slice(i, i + RECEIPTS_MAX) }),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { data?: Record<string, Ticket> };
      for (const [id, receipt] of Object.entries(body.data ?? {})) {
        done.push(id);
        if (receipt.details?.error === "DeviceNotRegistered") gone.push(id);
      }
    } catch {
      return null;
    }
  }
  return { done, gone };
}
