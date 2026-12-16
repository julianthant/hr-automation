import { activeCaptureSseSubscribers as activeCaptureSseSubscribersBinding } from "./topics-emitters.js";

export type SseSend = (data: unknown, event?: string) => void;
export type SseCleanup = () => void | Promise<void>;

let activeHonoSseStreams = 0;

export function getActiveHonoSseStreamCountForTests(): number {
  return activeHonoSseStreams;
}

export function getActiveHonoCaptureSseSubscriberCountForTests(): number {
  return activeCaptureSseSubscribersBinding;
}

const SSE_BUFFER_BYTES = 8 * 1024 * 1024;
const MIN_FRAME_CHARGE = SSE_BUFFER_BYTES / 512;

/** Comment ping cadence — keeps proxies (vite dev, ngrok) from reaping streams
 *  that go quiet under change-gated topics. EventSource ignores comments. */
const SSE_KEEPALIVE_MS = 30_000;

export function sseResponse(
  start: (send: SseSend) => SseCleanup | void | Promise<SseCleanup | void>,
  request?: Request,
): Response {
  const encoder = new TextEncoder();
  let cleanup: SseCleanup | undefined;
  let cleaned = false;
  let keepAlive: NodeJS.Timeout | undefined;

  const runCleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    if (keepAlive) clearInterval(keepAlive);
    activeHonoSseStreams = Math.max(0, activeHonoSseStreams - 1);
    try {
      void cleanup?.();
    } catch {
      /* tolerate cleanup failures during aborted streams */
    }
  };

  let acceptingInitialFrames = true;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      activeHonoSseStreams += 1;

      // Defensive cleanup on HTTP disconnect. request.signal fires "abort"
      // when the underlying TCP socket closes in @hono/node-server + Node 26.
      // This is a safety net: the ReadableStream cancel() callback should also
      // fire, but this covers cases where the pipe teardown doesn't propagate.
      if (request?.signal) {
        request.signal.addEventListener("abort", () => runCleanup(), { once: true });
      }

      function enqueue(payload: string) {
        if (cleaned) return;
        try {
          const available = controller.desiredSize ?? 0;
          if (available <= 0) {
            runCleanup();
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(payload));
        } catch {
          runCleanup();
        }
      }

      const send: SseSend = (data, event) => {
        if (cleaned) return;
        const prefix = event ? "event: " + event + "\n" : "";
        enqueue(prefix + "data: " + JSON.stringify(data) + "\n\n");
      };

      keepAlive = setInterval(() => enqueue(":ka\n\n"), SSE_KEEPALIVE_MS);
      keepAlive.unref?.();

      try {
        const started = start(send);
        acceptingInitialFrames = false;
        cleanup = (await started) ?? undefined;
        // The stream can be torn down (slow-client kick, abort) while start()
        // is still resolving — run the late-registered cleanup immediately so
        // its topic intervals don't leak.
        if (cleaned) {
          try {
            void cleanup?.();
          } catch {
            /* tolerate cleanup failures on an already-dead stream */
          }
        }
      } catch (err) {
        send({ ok: false, error: err instanceof Error ? err.message : String(err) });
        try {
          controller.close();
        } catch {
          /* already closed */
        }
        runCleanup();
      }
    },
    cancel() {
      runCleanup();
    },
  }, {
    highWaterMark: SSE_BUFFER_BYTES,
    size: chunk => Math.max(MIN_FRAME_CHARGE,
      acceptingInitialFrames ? Math.min(chunk.byteLength, SSE_BUFFER_BYTES / 8) : chunk.byteLength),
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
