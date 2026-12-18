import { Component } from "react";
import { FileX, Loader2, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PdfPagePreviewProps {
  /** Workflow name forwarded to the `/api/prep/pdf-page` query. */
  workflow: string;
  parentRunId: string;
  /** 1-indexed page number. */
  page: number;
  fileId?: string;
  className?: string;
  onStatusChange?: (page: number, status: "loading" | "ok" | "error") => void;
  /**
   * Bypass the near-viewport deferral and fetch immediately. Set by the
   * operator's explicit "Load all pages" action in the OCR review — the
   * approval gate requires every source page to have rendered, and scrolling
   * a 30+ page pile by hand to satisfy it is busywork.
   */
  eagerLoad?: boolean;
}

// Pre-render N pages above + below the viewport so scrolling feels instant.
const VIEWPORT_PRELOAD_MARGIN_PX = 800;
const VIEWPORT_PRELOAD_MARGIN = `${VIEWPORT_PRELOAD_MARGIN_PX}px`;

type RectLike = Pick<DOMRect, "top" | "bottom" | "left" | "right">;
type LocationLike = Pick<Location, "protocol" | "hostname" | "port">;

export function isPreviewNearViewport(
  rect: RectLike,
  viewport: { width: number; height: number },
  marginPx = VIEWPORT_PRELOAD_MARGIN_PX,
): boolean {
  return (
    rect.bottom >= -marginPx &&
    rect.top <= viewport.height + marginPx &&
    rect.right >= -marginPx &&
    rect.left <= viewport.width + marginPx
  );
}

export function resolveDashboardApiSrc(path: string, locationLike?: LocationLike): string {
  const loc = locationLike ?? (typeof window === "undefined" ? undefined : window.location);
  if (!loc) return path;
  if (loc.port !== "5173") return path;
  const protocol = loc.protocol || "http:";
  const hostname = loc.hostname || "localhost";
  return `${protocol}//${hostname}:3838${path}`;
}

/**
 * <img> wrapper that pulls a single PDF page render from the
 * `/api/prep/pdf-page` endpoint. Three states (always visible — no
 * silent loading/error). White background so the actual page render
 * (typically dark text on white paper) is clearly distinguishable
 * from the dark dashboard chrome around it.
 *
 * The parentRunId already changes per OCR run so caching is naturally
 * scoped per upload — no extra cache-buster needed.
 */
export function PdfPagePreview(props: PdfPagePreviewProps) {
  const { workflow, parentRunId, page, fileId } = props;
  const srcPath = fileId
    ? `/api/files/${encodeURIComponent(fileId)}/pages/${page}`
    : `/api/prep/pdf-page?workflow=${encodeURIComponent(workflow)}&parentRunId=${encodeURIComponent(parentRunId)}&page=${page}`;
  const src = resolveDashboardApiSrc(srcPath);
  return <PreviewPage key={src} {...props} src={src} />;
}

type Status = "loading" | "ok" | "error";
type PageProps = PdfPagePreviewProps & { src: string };

function requestWhenNear(node: HTMLElement, load: () => void) {
  function near() {
    return isPreviewNearViewport(node.getBoundingClientRect(), { width: innerWidth, height: innerHeight });
  }
  if (near()) {
    load();
    return;
  }
  const observer = typeof IntersectionObserver === "function"
    ? new IntersectionObserver(check, { rootMargin: VIEWPORT_PRELOAD_MARGIN }) : undefined;
  let active = true;
  function stop() {
    active = false;
    observer?.disconnect();
    window.removeEventListener("scroll", check, true);
    window.removeEventListener("resize", check);
  }
  function check() {
    if (!active || !near()) return;
    stop();
    load();
  }
  observer?.observe(node);
  window.addEventListener("scroll", check, { capture: true, passive: true });
  window.addEventListener("resize", check);
  return stop;
}

export function watchPageImage(image: HTMLImageElement, report: (status: Status) => void) {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    active = false;
    clearTimeout(timer);
    image.removeEventListener("load", loaded);
    image.removeEventListener("error", failed);
  }
  function finish(status: Status) {
    if (!active) return;
    stop();
    report(status);
  }
  function loaded() {
    if (image.complete && image.naturalWidth > 0) finish("ok");
  }
  function failed() {
    finish("error");
  }
  function check() {
    if (image.complete && image.naturalWidth > 0) finish("ok");
    else failed();
  }
  if (image.complete) check();
  else {
    image.addEventListener("load", loaded);
    image.addEventListener("error", failed);
    timer = setTimeout(check, 15000);
  }
  return stop;
}

class PreviewPage extends Component<PageProps, { status: Status; requested: boolean }> {
  state = { status: "loading" as Status, requested: false };
  container = null as HTMLDivElement | null;
  stopWaiting?: () => void;

  request = () => {
    this.stopWaiting?.();
    this.stopWaiting = undefined;
    this.setState({ requested: true });
  };

  componentDidMount() {
    this.props.onStatusChange?.(this.props.page, "loading");
    if (this.props.eagerLoad || this.state.requested) this.request();
    else if (this.container) this.stopWaiting = requestWhenNear(this.container, this.request);
  }

  componentDidUpdate(previous: PageProps) {
    if (this.props.eagerLoad && !this.state.requested) this.request();
    if (previous.onStatusChange !== this.props.onStatusChange) {
      this.props.onStatusChange?.(this.props.page, this.state.status);
    }
  }

  componentWillUnmount() {
    this.stopWaiting?.();
  }

  containerRef = (node: HTMLDivElement | null) => { this.container = node; };

  imgRef = (node: HTMLImageElement | null) => {
    if (!node) return;
    return watchPageImage(node, status => {
      this.setState({ status });
      this.props.onStatusChange?.(this.props.page, status);
    });
  };

  render() {
    const { src, page, className } = this.props;
    const { status: state, requested: shouldLoad } = this.state;
    const { containerRef, imgRef } = this;
    return (
      <div
        ref={containerRef}
        className={cn(
          "relative w-full overflow-hidden rounded-md border border-border bg-white",
          "aspect-[8.5/11]",
          className,
        )}
        data-pdf-page={page}
      >
        <PageStatus page={page} src={src} state={state} />
        {shouldLoad && (
          <img
            ref={imgRef}
            src={src}
            srcSet={src}
            sizes="100vw"
            alt={`PDF page ${page}`}
            decoding="async"
            fetchPriority="high"
            className={cn("h-full w-full object-contain", state !== "ok" && "opacity-0")}
          />
        )}
      </div>
    );
  }
}

function PageStatus({ state, page, src }: { state: Status; page: number; src: string }) {
  return (
    <>
      {state === "loading" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted text-xs text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" />
          <span>Loading page {page}…</span>
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[10px] underline opacity-60 hover:opacity-100"
            title="Open the PDF page request directly to debug"
          >
            <ExternalLink className="h-3 w-3" /> open URL
          </a>
        </div>
      )}
      {state === "error" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground bg-muted">
          <FileX className="h-8 w-8 opacity-60" aria-hidden />
          <span className="font-medium">PDF preview unavailable</span>
          <span className="font-mono opacity-60">page {page}</span>
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[10px] underline opacity-80 hover:opacity-100"
          >
            <ExternalLink className="h-3 w-3" /> try the URL directly
          </a>
        </div>
      )}
    </>
  );
}
