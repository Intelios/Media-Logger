import { useState, useEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Search, Plus, Layers, UserRound } from "lucide-react";
import { awardsLogic, suggestsPersonCredit, type AwardTemplate } from "../lib/awards-logic";
import { getEntryTypeIcon, getTypeAccentHex, getVisibleEntryTypeOptions } from "../lib/media-config";
import { cn } from "../lib/utils_ui";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { useFocusTrap } from "../lib/useFocusTrap";
import { IndexTabPanel } from "./IndexTabPanel";

interface CategoryPickerProps {
    isOpen: boolean;
    onClose: () => void;
    onSelectExisting: (templateId: number) => void;
    onCreateNew: (name: string, entryType: string | null, creditsPerson: boolean) => void;
    year: number;
}

/** The Awards gold, for the "General" award type. */
const AWARD_GOLD = "#d6ab5c";

// Add an award to a year: pick one used in other years, or create a new one.
// Dressed in the Awards gold rather than the theme colour.
export function CategoryPicker({
    isOpen,
    onClose,
    onSelectExisting,
    onCreateNew,
    year
}: CategoryPickerProps) {
    const [query, setQuery] = useState("");
    const [templates, setTemplates] = useState<AwardTemplate[]>([]);
    const [filteredTemplates, setFilteredTemplates] = useState<AwardTemplate[]>([]);
    const [showNewInput, setShowNewInput] = useState(false);
    const [newName, setNewName] = useState("");
    const [newType, setNewType] = useState<string | null>(null);
    const [newCreditsPerson, setNewCreditsPerson] = useState(false);
    // Once the user flips the switch themselves, stop guessing from the name.
    const [creditsPersonTouched, setCreditsPersonTouched] = useState(false);
    const modalRef = useRef<HTMLDivElement>(null);

    useEscapeToClose(isOpen, onClose);
    useFocusTrap(isOpen, modalRef);

    useEffect(() => {
        if (isOpen) {
            setQuery("");
            setShowNewInput(false);
            setNewName("");
            setNewType(null);
            setNewCreditsPerson(false);
            setCreditsPersonTouched(false);
            // Load templates not already used in this year
            awardsLogic.getTemplatesNotUsedInYear(year).then(setTemplates);
        }
    }, [isOpen, year]);

    useEffect(() => {
        if (!query) {
            setFilteredTemplates(templates);
            return;
        }
        const q = query.toLowerCase();
        setFilteredTemplates(templates.filter(t => t.name.toLowerCase().includes(q)));
    }, [query, templates]);

    const handleCreateNew = () => {
        if (newName.trim()) {
            onCreateNew(newName.trim(), newType, newCreditsPerson);
            onClose();
        }
    };

    const handleNameChange = (value: string) => {
        setNewName(value);
        // "Best Actor", "Best Director"… pre-tick the person credit until the
        // user decides for themselves.
        if (!creditsPersonTouched) setNewCreditsPerson(suggestsPersonCredit(value));
    };

    if (!isOpen) return null;

    const typeOptions = [
        { value: null as string | null, label: "General", Icon: Layers, color: AWARD_GOLD },
        ...getVisibleEntryTypeOptions().map(o => ({
            value: o.value as string | null,
            label: o.value,
            Icon: getEntryTypeIcon(o.value),
            color: getTypeAccentHex(o.value),
        })),
    ];

    // Portalled to <body> so a parent's `space-y-*` margin can't offset the
    // fixed overlay — see the note in EntryForm.
    return createPortal(
        <div className="bf-overlay fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
            <IndexTabPanel
                ref={modalRef}
                tab="Add Award"
                tone="gold"
                title={`${year} Awards`}
                onClose={onClose}
                className="ix-gold ix-enter w-full max-w-lg"
                panelClassName="flex max-h-[75vh] flex-col"
            >
                <div className="px-5 pt-4">
                    <label className="ix-search">
                        <Search size={17} className="shrink-0" aria-hidden="true" />
                        <input
                            autoFocus
                            aria-label="Search existing awards"
                            placeholder="Search existing awards…"
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                        />
                    </label>
                </div>

                <div className="custom-scrollbar min-h-0 flex-1 space-y-2 overflow-y-auto px-5 pb-5 pt-4">
                    {/* Create New Option */}
                    {!showNewInput ? (
                        <button
                            type="button"
                            onClick={() => setShowNewInput(true)}
                            className="ix-row is-draft w-full px-4 text-left text-[14px] font-semibold text-[#f0d391] hover:bg-[#d6ab5c]/[0.06]"
                        >
                            <Plus size={17} strokeWidth={2.4} className="shrink-0" />
                            Create New Award
                        </button>
                    ) : (
                        <div
                            className="space-y-4 rounded-[16px] p-4"
                            style={{
                                background: "rgba(214, 171, 92, 0.05)",
                                boxShadow: "inset 0 0 0 1px rgba(214, 171, 92, 0.22)",
                            }}
                        >
                            <input
                                autoFocus
                                type="text"
                                aria-label="New award name"
                                className="ix-name"
                                placeholder="Enter new award name..."
                                value={newName}
                                onChange={e => handleNameChange(e.target.value)}
                                onKeyDown={e => e.key === "Enter" && handleCreateNew()}
                            />
                            <div>
                                <div className="bf-label">Award type</div>
                                <div className="mt-2.5 flex flex-wrap gap-1.5">
                                    {typeOptions.map(({ value, label, Icon, color }) => (
                                        <button
                                            key={label}
                                            type="button"
                                            onClick={() => setNewType(value)}
                                            aria-pressed={value === newType}
                                            className={cn("ix-chip", value === newType && "is-on")}
                                            style={{ "--ix-chip": color } as CSSProperties}
                                        >
                                            <Icon size={13} strokeWidth={2.2} />
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <button
                                type="button"
                                role="switch"
                                aria-checked={newCreditsPerson}
                                onClick={() => {
                                    setCreditsPersonTouched(true);
                                    setNewCreditsPerson(on => !on);
                                }}
                                className={cn("ix-switch", newCreditsPerson && "is-on")}
                            >
                                <UserRound size={16} className={cn("shrink-0", newCreditsPerson ? "text-[#f0d391]" : "text-white/40")} />
                                <span className="min-w-0 flex-1">
                                    <span className={cn("block text-[13.5px] font-semibold", newCreditsPerson ? "text-[#f5e3b5]" : "text-white/80")}>
                                        Credit a person
                                    </span>
                                    <span className="block text-[12px] text-white/40">
                                        Name who won it alongside the entry, like the actor for Best Actor
                                    </span>
                                </span>
                                <span aria-hidden className="ix-switch-track" />
                            </button>
                            <div className="flex items-center justify-end gap-2">
                                <button type="button" onClick={() => setShowNewInput(false)} className="bf-ghost">
                                    Cancel
                                </button>
                                <button type="button" onClick={handleCreateNew} disabled={!newName.trim()} className="bf-submit">
                                    Create
                                </button>
                            </div>
                        </div>
                    )}

                    {templates.length > 0 && (
                        <div className="bf-label pb-1 pt-4">Or use existing</div>
                    )}

                    {/* Existing Templates */}
                    {filteredTemplates.map(template => {
                        const uses = template.usage_count || 0;
                        const TypeIcon = template.entry_type ? getEntryTypeIcon(template.entry_type) : null;
                        return (
                            <button
                                key={template.id}
                                type="button"
                                onClick={() => {
                                    onSelectExisting(template.id);
                                    onClose();
                                }}
                                className="ix-row group w-full px-4 py-2.5 text-left"
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[14px] font-semibold text-white transition-colors group-hover:text-[#f5e3b5]">
                                        {template.name}
                                    </span>
                                    <span className="mt-0.5 flex items-center gap-2.5 text-[12.5px] text-white/40">
                                        <span>Used in {uses} year{uses !== 1 ? 's' : ''}</span>
                                        {TypeIcon && template.entry_type && (
                                            <span
                                                className="inline-flex items-center gap-1 font-semibold"
                                                style={{ color: getTypeAccentHex(template.entry_type) }}
                                            >
                                                <TypeIcon size={12} strokeWidth={2.2} />
                                                {template.entry_type}
                                            </span>
                                        )}
                                        {template.credits_person === 1 && (
                                            <span className="inline-flex items-center gap-1 text-[#f0d391]/75">
                                                <UserRound size={12} />
                                                Credits a person
                                            </span>
                                        )}
                                    </span>
                                </span>
                                <span className="ix-pill is-accent h-8 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                                    <Plus size={14} strokeWidth={2.4} />
                                    Add
                                </span>
                            </button>
                        );
                    })}

                    {filteredTemplates.length === 0 && templates.length > 0 && (
                        <p className="py-8 text-center text-[13.5px] text-white/40">No matching awards found</p>
                    )}

                    {templates.length === 0 && (
                        <p className="py-8 text-center text-[13.5px] text-white/40">No unused awards available</p>
                    )}
                </div>
            </IndexTabPanel>
        </div>,
        document.body
    );
}
