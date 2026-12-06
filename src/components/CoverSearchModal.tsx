import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Search, Loader2, AlertCircle } from "lucide-react";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { useFocusTrap } from "../lib/useFocusTrap";
import { CoverImage } from "./CoverImage";
import { IndexTabCloseButton, IndexTabPanel } from "./IndexTabPanel";
import type { StagedCoverImport } from "../lib/image-service";
import {
  getCoverSearchAvailability,
  getCoverSearchProviderName,
  searchCoverArt,
  stageCoverFromUrl,
  type CoverCandidate,
} from "../lib/cover-search";

interface CoverSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  entryType: string;
  initialQuery: string;
  onStaged: (staged: StagedCoverImport, candidate?: CoverCandidate) => void;
}

type SearchStatus = "idle" | "loading" | "results" | "empty" | "error";

export function CoverSearchModal({
  isOpen,
  onClose,
  entryType,
  initialQuery,
  onStaged,
}: CoverSearchModalProps) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<SearchStatus>("idle");
  const [results, setResults] = useState<CoverCandidate[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [stagingId, setStagingId] = useState<string | null>(null);
  const searchRequestRef = useRef(0);
  const modalRef = useRef<HTMLDivElement>(null);

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  const availability = getCoverSearchAvailability(entryType);
  const provider = getCoverSearchProviderName(entryType);

  const runSearch = async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return;
    const requestId = ++searchRequestRef.current;
    setStatus("loading");
    setSearchError(null);
    setPickError(null);
    try {
      const found = await searchCoverArt(trimmed, entryType);
      if (searchRequestRef.current !== requestId) return;
      setResults(found);
      setStatus(found.length > 0 ? "results" : "empty");
    } catch (error) {
      if (searchRequestRef.current !== requestId) return;
      setSearchError(error instanceof Error ? error.message : String(error));
      setStatus("error");
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    // Bump the request id so a search from a previous open can't resolve into
    // this one's result grid.
    searchRequestRef.current += 1;
    setQuery(initialQuery);
    setResults([]);
    setStatus("idle");
    setSearchError(null);
    setPickError(null);
    setStagingId(null);
    if (initialQuery.trim() && getCoverSearchAvailability(entryType) === "ready") {
      void runSearch(initialQuery);
    }
  }, [isOpen, initialQuery, entryType]);

  const handlePick = async (candidate: CoverCandidate) => {
    if (stagingId) return;
    setStagingId(candidate.id);
    setPickError(null);
    try {
      const staged = await stageCoverFromUrl(candidate.originalUrl);
      onStaged(staged, candidate);
      onClose();
    } catch (error) {
      setPickError(error instanceof Error ? error.message : String(error));
      setStagingId(null);
    }
  };

  if (!isOpen) return null;

  const busy = status === "loading" || stagingId !== null;

  // Portalled to <body> so a parent's `space-y-*` margin can't offset the
  // fixed overlay — see the note in EntryForm.
  return createPortal(
    <div
      className="bf-overlay fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <IndexTabPanel
        ref={modalRef}
        tab="Cover Search"
        tone="sky"
        onClick={(e) => e.stopPropagation()}
        className="ix-enter w-full max-w-4xl"
        panelClassName="flex max-h-[85vh] flex-col"
      >
        {/* The search is the subject, so it leads the panel. */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query);
          }}
          className="flex items-center gap-3 px-5 pt-5"
        >
          <label className="ix-search flex-1">
            <Search size={17} className="shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search for cover art"
              placeholder={`Search ${provider || "providers"} for cover art…`}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <button
            type="submit"
            disabled={!query.trim() || busy}
            className="bf-submit flex items-center gap-2"
          >
            {status === "loading" && <Loader2 size={14} className="spin" />}
            Search
          </button>
          <IndexTabCloseButton onClick={onClose} />
        </form>
        <p className="truncate px-6 pt-2.5 text-[12.5px] text-white/40">
          {provider} · {entryType}
        </p>

        {/* Results */}
        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-4">
          {availability === "needs-key" ? (
            <CoverSearchNote tone="amber">
              <p className="text-[14px] font-semibold text-white">
                {provider} needs an API key before it can search.
              </p>
              <p className="max-w-md text-[12.5px] leading-relaxed text-white/45">
                Add it in Settings → Cover Art.{" "}
                {provider === "IGDB"
                  ? "IGDB needs a Client ID and Client Secret from a free Twitch developer app."
                  : `${provider} offers a free API key after creating a developer account.`}
              </p>
            </CoverSearchNote>
          ) : status === "loading" ? (
            <div aria-busy="true" className="grid grid-cols-3 items-start gap-4 sm:grid-cols-4 md:grid-cols-5">
              {Array.from({ length: 10 }).map((_, index) => (
                <div key={index}>
                  <div className="aspect-[2/3] rounded-[12px] bg-white/[0.04] shadow-[0_0_0_1px_rgba(255,255,255,0.06)]" />
                  <div className="mt-2 h-2.5 w-3/4 rounded-full bg-white/[0.05]" />
                </div>
              ))}
            </div>
          ) : status === "empty" ? (
            <CoverSearchNote>
              <p className="text-[14px] font-medium text-white/80">No covers found for “{query.trim()}”.</p>
              <p className="text-[12.5px] text-white/40">Try a shorter or more exact title.</p>
            </CoverSearchNote>
          ) : status === "error" ? (
            <CoverSearchNote tone="red">
              <p className="max-w-md text-[13.5px] leading-relaxed text-white/75">{searchError}</p>
              <button type="button" onClick={() => void runSearch(query)} className="ix-pill mt-2">
                Try again
              </button>
            </CoverSearchNote>
          ) : status === "idle" ? (
            <CoverSearchNote>
              <p className="text-[14px] font-medium text-white/60">Type a title and press Search.</p>
            </CoverSearchNote>
          ) : (
            // Candidates render at their natural aspect ratio — posters
            // portrait, RAWG screenshots wide, album art square — because the
            // media cards themselves are wide object-cover blocks and the
            // picker should preview exactly what will be imported.
            <div className="grid grid-cols-3 items-start gap-x-4 gap-y-5 sm:grid-cols-4 md:grid-cols-5">
              {results.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  onClick={() => void handlePick(candidate)}
                  disabled={stagingId !== null}
                  className="ix-cover"
                >
                  <div className="ix-cover-art">
                    <CoverImage
                      path={candidate.thumbnailUrl}
                      alt={candidate.title}
                      variant="original"
                      priority="low"
                      containerClassName="w-full"
                      imageClassName="w-full h-auto"
                    />
                    {stagingId === candidate.id && (
                      <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/60">
                        <Loader2 size={20} className="spin text-white" />
                      </div>
                    )}
                  </div>
                  <p className="mt-2 truncate text-[12.5px] font-semibold text-white/85">{candidate.title}</p>
                  {candidate.subtitle && (
                    <p className="truncate text-[11.5px] text-white/40">{candidate.subtitle}</p>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {pickError && (
          <p role="alert" className="px-6 pb-2 text-[12.5px] text-red-400">
            {pickError}
          </p>
        )}

        {/* Credit */}
        <p className="truncate px-6 pb-4 text-[11px] text-white/30">
          {provider === "TMDB"
            ? "This product uses the TMDB API but is not endorsed or certified by TMDB."
            : `Cover images provided by ${provider}.`}
        </p>
      </IndexTabPanel>
    </div>,
    document.body,
  );
}

/** A centred message in place of results. */
function CoverSearchNote({ tone, children }: { tone?: "amber" | "red"; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {tone && (
        <AlertCircle size={22} className={tone === "amber" ? "text-amber-400" : "text-red-400"} />
      )}
      {children}
    </div>
  );
}
