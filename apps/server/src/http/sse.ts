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

const SSE_KEEPALIVE_MS = 30_000;

function finish(cleanup?: SseCleanup) {
  try {
    void cleanup?.();
  } catch {
    return;
  }
}

function streamLifecycle() {
  const encoder = new TextEncoder();
  let cleanup: SseCleanup | undefined;
  let cleaned = false;
  let keepAlive: NodeJS.Timeout | undefined;

  const runCleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    if (keepAlive) clearInterval(keepAlive);
    activeHonoSseStreams = Math.max(0, activeHonoSseStreams - 1);
    finish(cleanup);
  };

  return {
    get cleaned() { return cleaned; },
    setCleanup(value: SseCleanup | undefined) {
      cleanup = value;
      if (cleaned) finish(cleanup);
    },
    runCleanup,
    ping(enqueue: (payload: string) => void) {
      keepAlive = setInterval(() => enqueue(":ka\n\n"), SSE_KEEPALIVE_MS);
      keepAlive.unref?.();
    },
    encoder,
  };
}

function frameWriter(controller: ReadableStreamDefaultController<Uint8Array>, lifecycle: ReturnType<typeof streamLifecycle>) {
  const { runCleanup, encoder } = lifecycle;
  return function enqueue(payload: string) {
    if (lifecycle.cleaned) return;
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
  };
}

export function sseResponse(
  start: (send: SseSend) => SseCleanup | void | Promise<SseCleanup | void>,
  request?: Request,
): Response {
  const lifecycle = streamLifecycle();
  const { runCleanup } = lifecycle;
  let acceptingInitialFrames = true;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      activeHonoSseStreams += 1;

      if (request?.signal) {
        request.signal.addEventListener("abort", () => runCleanup(), { once: true });
      }

      const enqueue = frameWriter(controller, lifecycle);
      const send: SseSend = (data, event) => {
        if (lifecycle.cleaned) return;
        const prefix = event ? "event: " + event + "\n" : "";
        enqueue(prefix + "data: " + JSON.stringify(data) + "\n\n");
      };

      lifecycle.ping(enqueue);

      try {
        const started = start(send);
        acceptingInitialFrames = false;
        lifecycle.setCleanup((await started) ?? undefined);
      } catch (err) {
        send({ ok: false, error: err instanceof Error ? err.message : String(err) });
        try {
          controller.close();
        } catch {
          return;
        } finally {
          runCleanup();
        }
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
