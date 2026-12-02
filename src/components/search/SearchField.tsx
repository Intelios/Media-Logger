import { useEffect, useRef, type KeyboardEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Dices, Search as SearchIcon, X } from "lucide-react";
import { cn } from "../../lib/utils_ui";
import { useHoverTooltip } from "../HoverTooltip";

interface SearchFieldProps {
  variant: "landing" | "bar";
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  onRandomPick: () => void;
}

/** Caret kept across the landing → results move, so typing never loses its place. */
const caret = { focused: false, start: null as number | null, end: null as number | null };

const fieldTransition = { type: "spring", stiffness: 280, damping: 30 } as const;

/**
 * The one search field. On the landing it is a wide pill with the dice inside
 * it; once results show it moves up into the bar, with the dice beside it. The
 * two are separate mounts sharing a layoutId, so the field glides between them
 * and keeps focus and caret across the swap.
 */
export function SearchField({ variant, value, onChange, onClear, onRandomPick }: SearchFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const reducedMotion = useReducedMotion();
  const { bindTooltip } = useHoverTooltip();

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    // The landing focuses itself; the bar only takes focus the field had.
    if (variant === "landing" || caret.focused) {
      input.focus();
      if (caret.start !== null && caret.end !== null) {
        try {
          input.setSelectionRange(caret.start, caret.end);
        } catch {
          // Some input types reject selection ranges; the caret stays at the end.
        }
      }
    }
  }, [variant]);

  const rememberCaret = () => {
    const input = inputRef.current;
    if (!input) return;
    caret.start = input.selectionStart;
    caret.end = input.selectionEnd;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && value) {
      event.preventDefault();
      event.stopPropagation();
      onClear();
    }
  };

  const dice = (
    <button
      type="button"
      onClick={onRandomPick}
      aria-label="Random Pick"
      {...bindTooltip("Random Pick")}
      className={cn("sr-dice", variant === "bar" && "is-standalone")}
    >
      <Dices size={variant === "landing" ? 19 : 18} />
    </button>
  );

  return (
    <div className={cn("sr-field-row", variant === "landing" ? "is-landing" : "is-bar")}>
      <motion.label
        layoutId="search-field"
        transition={reducedMotion ? { duration: 0 } : fieldTransition}
        className={cn("sr-field", variant === "landing" ? "is-landing" : "is-bar")}
      >
        <SearchIcon size={variant === "landing" ? 20 : 18} className="shrink-0 text-[#a1a1a6]" aria-hidden="true" />
        <span className="sr-only">Search</span>
        <input
          ref={inputRef}
          type="text"
          value={value}
          spellCheck={false}
          autoComplete="off"
          placeholder="Search your log"
          onChange={(event) => {
            onChange(event.target.value);
            caret.start = event.target.selectionStart;
            caret.end = event.target.selectionEnd;
          }}
          onFocus={() => {
            caret.focused = true;
          }}
          onBlur={() => {
            caret.focused = false;
          }}
          onSelect={rememberCaret}
          onKeyDown={handleKeyDown}
          className="sr-input"
        />
        {variant === "bar" && value && (
          <button type="button" onClick={onClear} aria-label="Clear search" className="sr-clear">
            <X size={14} strokeWidth={2.6} />
          </button>
        )}
        {variant === "landing" && dice}
      </motion.label>
      {variant === "bar" && dice}
    </div>
  );
}
