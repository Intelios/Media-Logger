import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Globe, Loader2 } from "lucide-react";
import type { BacklogItem } from "../../lib/db";
import { CoverImage } from "../CoverImage";
import { IndexTabPanel } from "../IndexTabPanel";
import { useCoverPalette } from "../../lib/cover-palette";
import { getEntryTypeIcon } from "../../lib/media-config";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { useFocusTrap } from "../../lib/useFocusTrap";
import {
  fetchSynopsis,
  getCoverSearchProviderName,
  getSynopsisAvailability,
  type MediaSynopsis,
} from "../../lib/cover-search";
import { openWebSearch } from "../../lib/web-search";
import { getTypeGradient } from "./backlog-visuals";
import { cn } from "../../lib/utils_ui";

/** Glow behind a cover with no palette yet. */
const FALLBACK_GLOW = "rgba(255, 255, 255, 0.22)";

interface BacklogAboutModalProps {
  item: BacklogItem | null;
  onClose: () => void;
}

type SynopsisState =
  | { kind: "loading" }
  | { kind: "found"; synopsis: MediaSynopsis }
  | { kind: "none" }
  | { kind: "error"; message: string };

// "What was this about again?" — the provider synopsis when Cover Art can
// fetch one for this type, and a web search that always works as a fallback.
// Nothing here is saved to the item.
export function BacklogAboutModal({ item, onClose }: BacklogAboutModalProps) {
  const isOpen = item !== null;
  const modalRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<SynopsisState>({ kind: "loading" });
  const [webError, setWebError] = useState<string | null>(null);

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);
  const palette = useCoverPalette(item?.image_url ?? null);

  const availability = item ? getSynopsisAvailability(item.entry_type) : "unsupported";

  useEffect(() => {
    if (!item || availability !== "ready") return;
    let cancelled = false;
    setState({ kind: "loading" });
    setWebError(null);
    fetchSynopsis(item.name, item.entry_type)
      .then((synopsis) => {
        if (!cancelled) setState(synopsis ? { kind: "found", synopsis } : { kind: "none" });
      })
      .catch((error) => {
        if (!cancelled) {
          setState({ kind: "error", message: error instanceof Error ? error.message : String(error) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [item, availability]);

  if (!item) return null;

  const provider = getCoverSearchProviderName(item.entry_type);

  const handleWebSearch = () => {
    setWebError(null);
    openWebSearch(item.name, item.entry_type).catch(() =>
      setWebError("Couldn't open your browser.")
    );
  };

  const unavailableMessage =
    availability === "disabled"
      ? "Turn on Cover Art in Settings to show a synopsis here."
      : availability === "needs-key"
        ? `${provider} needs an API key before it can look this up. Add it in Settings → Cover Art.`
        : `There's no synopsis source for ${item.entry_type} entries.`;

  const TypeIcon = getEntryTypeIcon(item.entry_type);
  const credit =
    webError ??
    (state.kind === "found" && state.synopsis.provider === "TMDB"
      ? "This product uses the TMDB API but is not endorsed or certified by TMDB."
      : "");

  return createPortal(
    <div
      className="bf-overlay fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <IndexTabPanel
        ref={modalRef}
        tab="About"
        title={item.name}
        meta={`${item.entry_type}${item.genre ? ` · ${item.genre}` : ""}`}
        onClose={onClose}
        onClick={(e) => e.stopPropagation()}
        className="ix-enter w-full max-w-2xl"
        panelClassName="flex max-h-[85vh] flex-col"
      >
        <div className="flex min-h-0 flex-1 gap-6 px-5 pt-5">
          {/* The cover, lit by its own colour. */}
          <div
            className="relative h-[198px] w-[132px] shrink-0 overflow-hidden rounded-[14px]"
            style={{
              boxShadow: `0 0 0 1px rgba(255, 255, 255, 0.1), 0 22px 44px -16px color-mix(in srgb, ${palette?.accent ?? FALLBACK_GLOW} 70%, transparent)`,
            }}
          >
            {item.image_url ? (
              <CoverImage
                path={item.image_url}
                variant="small"
                alt={item.name}
                sizes="132px"
                priority="high"
                containerClassName="absolute inset-0"
                imageClassName="h-full w-full object-cover"
              />
            ) : (
              <div className={cn("flex h-full w-full items-center justify-center bg-gradient-to-br", getTypeGradient(item.entry_type))}>
                <TypeIcon size={34} strokeWidth={1.6} className="text-white/45" />
              </div>
            )}
          </div>

          {/* Synopsis */}
          <div className="custom-scrollbar min-h-[198px] min-w-0 flex-1 overflow-y-auto pb-2 pr-1">
            {availability !== "ready" ? (
              <Muted>{unavailableMessage}</Muted>
            ) : state.kind === "loading" ? (
              <div className="flex items-center gap-2 text-[13.5px] text-white/45">
                <Loader2 size={14} className="spin" />
                <span>Looking it up on {provider}…</span>
              </div>
            ) : state.kind === "found" ? (
              <div>
                <p className="mb-3 text-[12.5px] text-white/40">
                  Matched{" "}
                  <span className="font-semibold text-white/70">{state.synopsis.title}</span>
                  {state.synopsis.subtitle ? ` · ${state.synopsis.subtitle}` : ""} on{" "}
                  {state.synopsis.provider}
                </p>
                <div className="space-y-3 text-[14px] leading-relaxed text-white/80">
                  {state.synopsis.overview.split("\n\n").map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
                </div>
              </div>
            ) : state.kind === "none" ? (
              <Muted>{provider} has no synopsis for “{item.name}”. Try a web search instead.</Muted>
            ) : (
              <Muted>{state.message}</Muted>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-4 px-5 pb-5 pt-4">
          <p className={cn("min-w-0 truncate text-[11px]", webError ? "text-red-400" : "text-white/30")}>
            {credit}
          </p>
          <button type="button" onClick={handleWebSearch} className="ix-pill">
            <Globe size={14} />
            Search the web
          </button>
        </div>
      </IndexTabPanel>
    </div>,
    document.body
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <p className="text-[13.5px] leading-relaxed text-white/45">{children}</p>;
}
