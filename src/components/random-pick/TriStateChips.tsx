import { useMemo, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "../../lib/utils_ui";
import type { ChipState } from "../../lib/random-pick/filters";

const STATE_LABEL: Record<ChipState, string> = {
  off: "not filtered",
  include: "included",
  exclude: "excluded",
};

interface TriStateChipsProps {
  options: string[];
  include: string[];
  exclude: string[];
  onCycle: (value: string) => void;
  emptyHint?: string;
  renderIcon?: (value: string) => ReactNode;
}

/**
 * Chips that cycle off → include → exclude → off. Included chips take the
 * theme accent with a plus; excluded chips turn red, struck through, with a
 * minus — so both sets read at a glance in one list.
 */
export function TriStateChips({ options, include, exclude, onCycle, emptyHint, renderIcon }: TriStateChipsProps) {
  const includeSet = useMemo(() => new Set(include), [include]);
  const excludeSet = useMemo(() => new Set(exclude), [exclude]);

  if (options.length === 0) {
    return emptyHint ? <p className="text-xs italic text-gray-600">{emptyHint}</p> : null;
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((option) => {
        const state: ChipState = includeSet.has(option) ? "include" : excludeSet.has(option) ? "exclude" : "off";
        return (
          <button
            key={option}
            type="button"
            onClick={() => onCycle(option)}
            aria-label={`${option}: ${STATE_LABEL[state]}`}
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
              state === "off" && "border-transparent bg-white/5 text-gray-400 hover:bg-white/10 hover:text-gray-200",
              state === "include" && "text-white",
              state === "exclude" && "border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/15",
            )}
            style={
              state === "include"
                ? {
                    backgroundColor: "color-mix(in srgb, var(--color-primary) 20%, transparent)",
                    borderColor: "color-mix(in srgb, var(--color-primary) 50%, transparent)",
                  }
                : undefined
            }
          >
            {state === "include" && <Plus size={11} strokeWidth={3} style={{ color: "var(--color-primary)" }} />}
            {state === "exclude" && <Minus size={11} strokeWidth={3} />}
            {renderIcon?.(option)}
            <span className={cn(state === "exclude" && "line-through decoration-red-400/70")}>{option}</span>
          </button>
        );
      })}
    </div>
  );
}
