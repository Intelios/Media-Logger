import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { BarChart3, ChevronLeft, Plus, RectangleHorizontal, RectangleVertical } from "lucide-react";
import type { MediaAward } from "../MediaCard";
import { ScoreRing } from "../ScoreRing";
import { useHoverTooltip } from "../HoverTooltip";
import { VirtualizedCardGrid, type VirtualizedCardGridHandle } from "../VirtualizedCardGrid";
import { CollectionCard, type CollectionCardActions } from "./CollectionCard";
import { CollectionHand } from "./CollectionHand";
import { CollectionMoreMenu } from "./CollectionMoreMenu";
import { DeckGroupCard } from "./DeckGroupCard";
import type { Collection, CollectionItemView, Era } from "../../lib/collections-logic";
import {
  ADD_TILE,
  DECK_PAD_BOTTOM,
  DECK_PAD_TOP,
  DECK_PAD_X,
  DECK_TOOLBAR_HEIGHT,
  averageScore,
  buildDeckTiles,
  collectionHasEras,
  fitDeckWithAdd,
  fitHeadline,
  layoutHand,
  shortTitles,
  type DeckTile,
} from "../../lib/collections/deck";
import type { DeckGrouping, DeckShape } from "../../lib/collections/deck-options";
import { useCoverPalette } from "../../lib/cover-palette";
import { formatDate } from "../../lib/dates";
import { getContextInfo } from "../../lib/entry-context";
import { FALLBACK_ACCENT, FALLBACK_SHADOW } from "../../lib/poster-scrims";
import {
  getCollectionGrouping,
  getCollectionsShape,
  setCollectionGrouping,
  setCollectionsShape,
} from "../../lib/settings";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { cn } from "../../lib/utils_ui";

const LazyMediaCardDialogs = lazy(() => import("../MediaCardDialogs"));

const GROUPINGS: { value: DeckGrouping; label: string }[] = [
  { value: "eras", label: "Eras" },
  { value: "score", label: "Score" },
  { value: "year", label: "Year" },
  { value: "off", label: "Off" },
];

const tileKey = (tile: DeckTile) => tile.key;
/** A 10/10 lights its neighbours here too, dividers excepted. */
const tileCastsLight = (tile: DeckTile) => tile.kind === "title" && tile.entry.review_score === 10;

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface CollectionDeckProps extends Omit<CollectionCardActions, "onPick"> {
  collection: Collection;
  items: CollectionItemView[];
  eras: Era[];
  awardsMap: Map<number, MediaAward[]>;
  profileKeys: Set<string>;
  /** Title to open on, when a cover was clicked on the index. */
  initialPick: number | null;
  onBack: () => void;
  onAddTitles: () => void;
  onStats: () => void;
  onEditCollection: () => void;
  onReorder: () => void;
  onManageEras: () => void;
  onDeleteCollection: () => void;
}

/**
 * A collection as a deck of cards. Its titles are laid out as trading cards
 * sized so the whole collection fits the window, behind divider cards for its
 * eras; the header holds the same cards as a hand. Picking a title pulls its
 * card out of the hand and turns the header over to it.
 *
 * The page fills <main> exactly and scrolls its own grid, so the header stays
 * put however long the collection is.
 */
export function CollectionDeck({
  collection,
  items,
  eras,
  awardsMap,
  profileKeys,
  initialPick,
  onBack,
  onAddTitles,
  onStats,
  onEditCollection,
  onReorder,
  onManageEras,
  onDeleteCollection,
  onNavigateToParent,
  onEdit,
  onDelete,
  onDuplicate,
  onRemove,
  onAssignEra,
}: CollectionDeckProps) {
  const { bindTooltip } = useHoverTooltip();
  const pageRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<VirtualizedCardGridHandle>(null);
  const [page, setPage] = useState({ width: 0, height: 0 });
  const [pickedId, setPickedId] = useState(initialPick);
  const [shape, setShape] = useState<DeckShape>(getCollectionsShape);
  const [chosenGrouping, setChosenGrouping] = useState(() => getCollectionGrouping(collection.id));
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const [detailsOpen, setDetailsOpen] = useState(false);

  useLayoutEffect(() => {
    const node = pageRef.current;
    if (!node) return;
    const measure = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (width === 0 || height === 0) return;
      setPage((current) => (current.width === width && current.height === height ? current : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const hasEras = useMemo(() => collectionHasEras(items), [items]);
  const fallbackGrouping: DeckGrouping = hasEras ? "eras" : "off";
  const grouping = chosenGrouping === null || (chosenGrouping === "eras" && !hasEras) ? fallbackGrouping : chosenGrouping;
  const horizontal = shape === "horizontal";

  const cards = useMemo(() => buildDeckTiles(items, grouping, folded), [items, grouping, folded]);
  const titles = useMemo(() => shortTitles(collection.name, items), [collection.name, items]);
  const { layout, hasAddTile } = useMemo(
    () => fitDeckWithAdd(cards.length, page.width, page.height, shape),
    [cards.length, page.width, page.height, shape],
  );
  const tiles = useMemo(() => (hasAddTile ? [...cards, ADD_TILE] : cards), [cards, hasAddTile]);
  const hand = useMemo(() => layoutHand(page.width, layout), [page.width, layout]);
  // Stepped, so a window being resized doesn't redraw every card per pixel.
  const sizes = `${Math.ceil(layout.tileWidth / 48) * 48}px`;

  const pickedIndex = pickedId === null ? -1 : items.findIndex((item) => item.id === pickedId);
  const picked = pickedIndex === -1 ? null : items[pickedIndex];
  const pickedPalette = useCoverPalette(picked?.image_url);

  const togglePick = useCallback((id: number) => setPickedId((current) => (current === id ? null : id)), []);
  const clearPick = useCallback(() => setPickedId(null), []);
  useEscapeToClose(picked !== null, clearPick);

  const toggleGroup = useCallback((key: string) => {
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  // From the hand or the arrow keys, the title may be scrolled away or folded.
  const pickAndReveal = useCallback(
    (id: number) => {
      togglePick(id);
      setFolded((current) => {
        const key = buildDeckTiles(items, grouping, new Set()).find((tile) => tile.kind === "title" && tile.entry.id === id);
        if (!key || key.kind !== "title" || !key.groupKey || !current.has(key.groupKey)) return current;
        const next = new Set(current);
        next.delete(key.groupKey);
        return next;
      });
      requestAnimationFrame(() => {
        gridRef.current?.scrollToKey(`title:${id}`, {
          align: "auto",
          behavior: prefersReducedMotion() ? "auto" : "smooth",
        });
      });
    },
    [grouping, items, togglePick],
  );

  // Left and right step through the cards while one is picked. On the window,
  // not the page: WebKit doesn't focus a clicked button, so nothing inside the
  // page need have focus. Anything open over the page keeps its own arrows.
  const pickedKey = picked?.id ?? null;
  useEffect(() => {
    if (pickedKey === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      // Not `defaultPrevented`: the overscroll guard cancels these keys whenever
      // the page can't scroll sideways, which here is always.
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if ((event.target as Element | null)?.closest?.('input, textarea, select, [role="menu"]')) return;
      if (document.querySelector('.bf-overlay, [aria-modal="true"], [role="menu"]')) return;
      const order = tiles.flatMap((tile) => (tile.kind === "title" ? [tile.entry.id] : []));
      const next = order[order.indexOf(pickedKey) + (event.key === "ArrowLeft" ? -1 : 1)];
      if (next === undefined) return;
      event.preventDefault();
      pickAndReveal(next);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pickAndReveal, pickedKey, tiles]);

  const changeShape = (next: DeckShape) => {
    setShape(next);
    setCollectionsShape(next);
  };
  const changeGrouping = (next: DeckGrouping) => {
    setChosenGrouping(next);
    setCollectionGrouping(collection.id, next);
  };

  const renderTile = (tile: DeckTile, index: number) => {
    if (tile.kind === "group") {
      return (
        <DeckGroupCard
          group={tile.group}
          folded={tile.folded}
          horizontal={horizontal}
          showAverage={grouping !== "score"}
          sizes={sizes}
          onToggle={toggleGroup}
        />
      );
    }
    if (tile.kind === "add") {
      return (
        <button type="button" onClick={onAddTitles} className="deck-add">
          <Plus size={22} strokeWidth={2.4} />
          Add titles
        </button>
      );
    }
    return (
      <CollectionCard
        entry={tile.entry}
        color={tile.color}
        horizontal={horizontal}
        sizes={sizes}
        selected={tile.entry.id === pickedId}
        eager={index < layout.columns * 2}
        eras={eras}
        awards={awardsMap.get(tile.entry.id)}
        profileKeys={profileKeys}
        onPick={togglePick}
        onEdit={onEdit}
        onDelete={onDelete}
        onDuplicate={onDuplicate}
        onNavigateToParent={onNavigateToParent}
        onRemove={onRemove}
        onAssignEra={onAssignEra}
      />
    );
  };

  const controls = (
    <>
      <div className="flex items-center gap-2.5">
        <div role="group" aria-label="Group titles by" className="deck-segments">
          {GROUPINGS.filter(({ value }) => value !== "eras" || hasEras).map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={grouping === value}
              onClick={() => changeGrouping(value)}
              className="deck-segment"
            >
              {label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Card direction" className="deck-segments">
          <button
            type="button"
            aria-pressed={!horizontal}
            onClick={() => changeShape("vertical")}
            className="deck-segment is-icon"
            {...bindTooltip("Vertical cards")}
          >
            <RectangleVertical size={16} />
            <span className="sr-only">Vertical cards</span>
          </button>
          <button
            type="button"
            aria-pressed={horizontal}
            onClick={() => changeShape("horizontal")}
            className="deck-segment is-icon"
            {...bindTooltip("Horizontal cards")}
          >
            <RectangleHorizontal size={16} />
            <span className="sr-only">Horizontal cards</span>
          </button>
        </div>
      </div>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onStats}
          disabled={items.length === 0}
          className="reel-round"
          {...bindTooltip("Stats")}
        >
          <BarChart3 size={17} />
          <span className="sr-only">Stats</span>
        </button>
        <CollectionMoreMenu
          canReorder={items.length > 1}
          onEdit={onEditCollection}
          onReorder={onReorder}
          onEras={onManageEras}
          onDelete={onDeleteCollection}
        />
        <button type="button" onClick={onAddTitles} className="reel-primary">
          <Plus size={15} strokeWidth={2.6} />
          Add titles
        </button>
      </div>
    </>
  );

  const average = averageScore(items);
  const facts = `${items.length} ${items.length === 1 ? "title" : "titles"}${average === null ? "" : `, ${average.toFixed(1)} average`}.`;
  const pickedName = picked ? titles?.get(picked.id) ?? picked.name : "";
  const headline = picked
    ? fitHeadline(pickedName, hand.textWidth, (layout.roomy ? 100 : 54) * Math.min(hand.scale, 1.7), layout.roomy ? 44 : 26)
    : fitHeadline(collection.name, hand.textWidth, (layout.roomy ? 84 : 50) * Math.min(hand.scale, 1.5), layout.roomy ? 44 : 30);
  const pickedParentId = picked?.is_expansion === 1 && picked.parent_name ? picked.parent_entry_id ?? null : null;
  const pickedFacts = picked
    ? [
        `${pickedIndex + 1} of ${items.length}`,
        picked.era_name,
        // An expansion's link to its game needs the room more than these do.
        ...(pickedParentId === null
          ? [picked.entry_type, ...getContextInfo(picked).map((info) => (info.lead ? `${info.lead} ${info.value}` : info.value))]
          : []),
      ].filter(Boolean).join(" · ")
    : "";
  const gridWidth = layout.columns * layout.tileWidth + (layout.columns - 1) * layout.columnGap;

  return (
    <div ref={pageRef} className="deck-page">
      {page.width > 0 && (
        <>
          <header
            className={cn("deck-head", picked && "is-picked")}
            style={{
              height: layout.headerHeight,
              "--deck-accent": pickedPalette?.accent ?? FALLBACK_ACCENT,
            } as CSSProperties}
          >
            <CollectionHand
              items={items}
              picked={picked ? pickedIndex : null}
              layout={hand}
              roomy={layout.roomy}
              onPick={pickAndReveal}
            />

            <div className="deck-head-text" style={{ left: DECK_PAD_X, width: hand.textWidth }}>
              <nav aria-label="Breadcrumb" className="deck-crumbs">
                <button type="button" onClick={onBack} className="deck-crumb">
                  <ChevronLeft size={15} strokeWidth={2.4} />
                  Collections
                </button>
                {picked && (
                  <>
                    <span aria-hidden>/</span>
                    <button type="button" onClick={clearPick} className="deck-crumb truncate">
                      {collection.name}
                    </button>
                  </>
                )}
              </nav>

              {picked ? (
                <div key={picked.id} className="deck-head-body is-title">
                  <h1 className={cn("deck-headline", headline.wraps && "is-wrapped")} style={{ fontSize: headline.size }}>
                    {pickedName}
                  </h1>
                  <div className="flex min-w-0 items-center gap-3">
                    {picked.review_score !== null && (
                      <ScoreRing
                        score={picked.review_score}
                        shadow={pickedPalette?.shadow ?? FALLBACK_SHADOW}
                        className="h-11 w-11"
                        textClassName="text-[17px]"
                      />
                    )}
                    <div className="mr-1.5 min-w-0 text-[13.5px] leading-[19px]">
                      <p className="truncate font-semibold text-white">
                        {picked.completion_date ? `Finished ${formatDate(picked.completion_date)}` : "No finish date"}
                      </p>
                      <p className="flex min-w-0 gap-1.5 text-white/75">
                        <span className={pickedParentId === null ? "truncate" : "max-w-[60%] shrink-0 truncate"}>{pickedFacts}</span>
                        {pickedParentId !== null && (
                          <button
                            type="button"
                            onClick={() => onNavigateToParent(pickedParentId)}
                            className="deck-parent min-w-0 truncate font-semibold text-sky-200 hover:underline"
                          >
                            Expansion for {picked.parent_name}
                          </button>
                        )}
                      </p>
                    </div>
                    <button type="button" onClick={() => setDetailsOpen(true)} className="deck-pill is-light">
                      Details
                    </button>
                    <button type="button" onClick={() => onEdit(picked)} className="deck-pill">
                      Edit
                    </button>
                  </div>
                </div>
              ) : (
                <div key="collection" className="deck-head-body">
                  <h1 className={cn("deck-headline", headline.wraps && "is-wrapped")} style={{ fontSize: headline.size }}>
                    {collection.name}
                  </h1>
                  <p className="deck-desc">
                    <strong>{items.length === 0 ? "No titles yet." : facts}</strong> {collection.description}
                  </p>
                </div>
              )}
            </div>

            {layout.roomy && <div className="deck-head-controls">{controls}</div>}
          </header>

          {!layout.roomy && (
            <div className="deck-toolbar" style={{ height: DECK_TOOLBAR_HEIGHT, paddingInline: DECK_PAD_X }}>
              {controls}
            </div>
          )}

          <div
            ref={scrollerRef}
            className="deck-scroller"
            style={{
              padding: `${DECK_PAD_TOP}px ${DECK_PAD_X}px ${DECK_PAD_BOTTOM}px`,
              "--deck-tile-height": `${layout.tileHeight}px`,
            } as CSSProperties}
          >
            <VirtualizedCardGrid
              ref={gridRef}
              items={tiles}
              getItemKey={tileKey}
              renderItem={renderTile}
              columns={{ base: layout.columns }}
              gap={layout.rowGap}
              columnGap={layout.columnGap}
              estimatedRowHeight={layout.tileHeight}
              scrollContainerRef={scrollerRef}
              itemClassName="deck-cell"
              style={{ width: gridWidth }}
              lightSource={tileCastsLight}
              ariaLabel={`${collection.name}, ${items.length} ${items.length === 1 ? "title" : "titles"}`}
            />
          </div>
        </>
      )}

      {detailsOpen && picked && (
        <Suspense fallback={null}>
          <LazyMediaCardDialogs
            dialog="details"
            entry={picked}
            onClose={() => setDetailsOpen(false)}
            onConfirmDelete={() => {}}
          />
        </Suspense>
      )}
    </div>
  );
}
