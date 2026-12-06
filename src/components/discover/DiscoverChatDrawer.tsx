import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertCircle,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  MessageSquare,
  Settings,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import {
  cancelDiscoverChatRun,
  createDiscoverThread,
  deleteDiscoverThread,
  getDiscoverAiConfig,
  getDiscoverThread,
  listDiscoverThreads,
  sendDiscoverChatMessage,
  type ChatMessageRecord,
  type DiscoverChatEvent,
  type DiscoverRecommendation,
  type DismissReason,
  type ToolEventSummary,
} from "../../lib/discover";
import { mediaQueryKeys } from "../../lib/query-client";
import { useHoverTooltip } from "../HoverTooltip";
import { DiscoverCompactCard } from "./DiscoverCard";
import { cn } from "../../lib/utils_ui";

const STARTER_PROMPTS = [
  "Give me 5 deep cuts across my library — skip the obvious mainstream picks.",
  "Look at my current Discover grid and tell me which 2 fit my taste best and why.",
  "Recommend 4 Books or Albums that match the mood of my favorite films and shows.",
  "What patterns separate my highest-rated favorites from my lowest-rated or dropped titles?",
];

interface ActivityStep {
  callId: string;
  label: string;
  done: boolean;
  ok: boolean;
  summary: string;
}

function shortModelName(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return "";
  const slashIdx = trimmed.lastIndexOf("/");
  return slashIdx >= 0 && slashIdx < trimmed.length - 1 ? trimmed.slice(slashIdx + 1) : trimmed;
}

export interface DiscoverChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  visibleFeed: DiscoverRecommendation[];
  queuedPrompt: { id: number; text: string } | null;
  onConsumeQueuedPrompt: () => void;
  backlogKeys: Set<string>;
  addingBacklogKey: string | null;
  onAddToBacklog: (item: DiscoverRecommendation) => void;
  onDismiss: (item: DiscoverRecommendation, reason: DismissReason) => void;
}

export function DiscoverChatDrawer({
  isOpen,
  onClose,
  visibleFeed,
  queuedPrompt,
  onConsumeQueuedPrompt,
  backlogKeys,
  addingBacklogKey,
  onAddToBacklog,
  onDismiss,
}: DiscoverChatDrawerProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { bindTooltip } = useHoverTooltip();

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [streamText, setStreamText] = useState("");
  const [streamThinking, setStreamThinking] = useState("");
  const [streamTools, setStreamTools] = useState<ActivityStep[]>([]);
  const [streamCards, setStreamCards] = useState<DiscoverRecommendation[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [livePanelManual, setLivePanelManual] = useState<boolean | null>(null);

  const needsThinkingBreakRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const threadMenuRef = useRef<HTMLDivElement>(null);

  const { data: aiConfig } = useQuery({
    queryKey: mediaQueryKeys.discoverAiConfig(),
    queryFn: getDiscoverAiConfig,
    enabled: isOpen,
  });

  const { data: threads = [] } = useQuery({
    queryKey: mediaQueryKeys.discoverThreads(),
    queryFn: listDiscoverThreads,
    enabled: isOpen,
  });

  useEffect(() => {
    if (!isOpen) return;
    if (activeThreadId == null && threads.length > 0) {
      setActiveThreadId(threads[0].id);
    }
  }, [isOpen, activeThreadId, threads]);

  useEffect(() => {
    if (!threadMenuOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      if (threadMenuRef.current && !threadMenuRef.current.contains(event.target as Node)) {
        setThreadMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setThreadMenuOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [threadMenuOpen]);

  const { data: threadDetail } = useQuery({
    queryKey: mediaQueryKeys.discoverThread(activeThreadId ?? ""),
    queryFn: () => (activeThreadId ? getDiscoverThread(activeThreadId) : Promise.resolve(null)),
    enabled: isOpen && Boolean(activeThreadId),
  });

  const messages: ChatMessageRecord[] = threadDetail?.messages ?? [];
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;

  // Auto-grow composer textarea smoothly up to 112px.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input]);

  // Keep conversation anchored to the newest bubble / step while streaming.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [
    messages.length,
    streamText,
    streamThinking,
    streamTools.length,
    streamCards.length,
    pendingUserText,
    isStreaming,
  ]);

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isStreaming) return;
    setInput("");
    setStreamError(null);
    setPendingUserText(trimmed);
    setStreamText("");
    setStreamThinking("");
    setStreamTools([]);
    setStreamCards([]);
    setLivePanelManual(null);
    needsThinkingBreakRef.current = false;
    setIsStreaming(true);

    let resolvedThreadId = activeThreadId;

    const handleEvent = (event: DiscoverChatEvent) => {
      switch (event.type) {
        case "textDelta":
          setStreamText((prev) => prev + event.text);
          break;
        case "thinkingDelta":
          setStreamThinking((prev) => {
            if (needsThinkingBreakRef.current && prev.trim().length > 0) {
              needsThinkingBreakRef.current = false;
              return `${prev.trimEnd()}\n\n${event.text}`;
            }
            needsThinkingBreakRef.current = false;
            return prev + event.text;
          });
          break;
        case "draftCleared":
          // Discard intermediate narration streamed before tool calls so only
          // the final reply appears in the assistant bubble.
          setStreamText("");
          needsThinkingBreakRef.current = true;
          break;
        case "toolStart":
          setStreamText("");
          needsThinkingBreakRef.current = true;
          setStreamTools((prev) => [
            ...prev,
            {
              callId: event.callId,
              label: event.label,
              done: false,
              ok: true,
              summary: "",
            },
          ]);
          break;
        case "toolEnd":
          setStreamTools((prev) =>
            prev.map((tool) =>
              tool.callId === event.callId
                ? { ...tool, done: true, ok: event.ok, summary: event.summary }
                : tool,
            ),
          );
          break;
        case "cards":
          setStreamCards((prev) => {
            const merged = [...prev];
            for (const card of event.cards) {
              if (
                !merged.some(
                  (c) => c.provider === card.provider && c.externalId === card.externalId,
                )
              ) {
                merged.push(card);
              }
            }
            return merged;
          });
          break;
        case "done":
          resolvedThreadId = event.threadId;
          setActiveThreadId(event.threadId);
          break;
        case "error":
          setStreamError(event.message);
          break;
      }
    };

    try {
      await sendDiscoverChatMessage(
        {
          threadId: activeThreadId,
          message: trimmed,
          visibleFeed,
        },
        handleEvent,
      );
    } catch (error) {
      setStreamError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsStreaming(false);
      setPendingUserText(null);
      setStreamText("");
      setStreamThinking("");
      setStreamTools([]);
      setStreamCards([]);
      setLivePanelManual(null);
      void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.discoverThreads() });
      if (resolvedThreadId) {
        void queryClient.invalidateQueries({
          queryKey: mediaQueryKeys.discoverThread(resolvedThreadId),
        });
      }
    }
  };

  // Auto-submit prompts queued from "Ask AI" on Discover cards.
  useEffect(() => {
    if (!isOpen || !queuedPrompt) return;
    onConsumeQueuedPrompt();
    if (aiConfig?.isReady) {
      void sendMessage(queuedPrompt.text);
    } else {
      setInput(queuedPrompt.text);
    }
  }, [isOpen, queuedPrompt, aiConfig?.isReady]);

  const handleNewChat = async () => {
    if (isStreaming) return;
    setThreadMenuOpen(false);
    const created = await createDiscoverThread();
    setActiveThreadId(created.id);
    setStreamError(null);
    void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.discoverThreads() });
    inputRef.current?.focus();
  };

  const handleDeleteThread = async (threadId: string) => {
    if (isStreaming) return;
    await deleteDiscoverThread(threadId);
    const remaining = threads.filter((t) => t.id !== threadId);
    if (activeThreadId === threadId) {
      setActiveThreadId(remaining[0]?.id ?? null);
    }
    void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.discoverThreads() });
  };

  if (!isOpen) return null;

  const hasActiveTools = streamTools.some((t) => !t.done);
  const showLiveBubble = isStreaming && !hasActiveTools && streamText.trim().length > 0;
  // Expanded while working so the user sees reasoning + every tool step live;
  // gently folds into a 1-line summary once the final answer starts writing
  // (unless the user explicitly toggled it).
  const liveActivityOpen = livePanelManual ?? !showLiveBubble;

  return (
    <aside className="ds-drawer" aria-label="Discover AI assistant">
      {/* Compact Messages-style top bar */}
      <header className="ds-chat-head">
        <div className="relative min-w-0 flex-1" ref={threadMenuRef}>
          <button
            type="button"
            className="ds-chat-switcher"
            disabled={isStreaming}
            aria-haspopup="menu"
            aria-expanded={threadMenuOpen}
            onClick={() => setThreadMenuOpen((prev) => !prev)}
          >
            <span className="ds-chat-avatar" aria-hidden="true">
              <Sparkles size={13} />
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="flex items-center gap-1">
                <span className="truncate text-[13.5px] font-semibold text-white">
                  {activeThread && activeThread.title !== "New conversation"
                    ? activeThread.title
                    : "Discover AI"}
                </span>
                <ChevronDown
                  size={13}
                  className={cn(
                    "shrink-0 text-white/45 transition-transform duration-150",
                    threadMenuOpen && "rotate-180",
                  )}
                />
              </span>
              <span
                className="block truncate text-[11px] text-white/45"
                {...(aiConfig?.isReady
                  ? bindTooltip(aiConfig.model, { side: "bottom", group: "discover-drawer" })
                  : {})}
              >
                {aiConfig?.isReady
                  ? shortModelName(aiConfig.model)
                  : "Set up in Settings → AI"}
              </span>
            </span>
          </button>

          {threadMenuOpen && (
            <div className="reel-menu ds-thread-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className="reel-menu-item font-semibold text-white"
                onClick={() => void handleNewChat()}
              >
                <SquarePen size={14} className="text-[var(--color-primary)]" />
                <span>New conversation</span>
              </button>

              {threads.length > 0 && (
                <>
                  <div className="my-1.5 h-px bg-white/[0.08]" />
                  <div className="px-2.5 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/40">
                    Recent chats
                  </div>
                  <div className="max-h-60 overflow-y-auto custom-scrollbar">
                    {threads.map((thread) => {
                      const isCurrent = thread.id === activeThreadId;
                      return (
                        <div key={thread.id} className="ds-thread-row group/thread">
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={isCurrent}
                            className="ds-thread-pick"
                            onClick={() => {
                              setActiveThreadId(thread.id);
                              setStreamError(null);
                              setThreadMenuOpen(false);
                            }}
                          >
                            <MessageSquare size={13} className="shrink-0 text-white/40" />
                            <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                            {isCurrent && (
                              <Check size={13} className="shrink-0 text-[var(--color-primary)]" />
                            )}
                          </button>
                          <button
                            type="button"
                            className="ds-thread-del"
                            aria-label={`Delete ${thread.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteThread(thread.id);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="ds-chat-icon-btn"
            disabled={isStreaming}
            onClick={() => void handleNewChat()}
            aria-label="New conversation"
            {...bindTooltip("New conversation", { side: "bottom", group: "discover-drawer" })}
          >
            <SquarePen size={14} />
          </button>
          <button
            type="button"
            className="ds-chat-icon-btn"
            onClick={() => navigate("/settings?section=ai")}
            aria-label="Open AI settings"
            {...bindTooltip("AI settings", { side: "bottom", group: "discover-drawer" })}
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            className="ds-chat-icon-btn"
            onClick={onClose}
            aria-label="Close AI drawer"
            {...bindTooltip("Close", { side: "bottom", group: "discover-drawer" })}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {/* Message transcript */}
      <div ref={scrollRef} className="ds-drawer-messages custom-scrollbar">
        {aiConfig && !aiConfig.isReady ? (
          <div className="ds-drawer-setup">
            <span className="ds-chat-avatar is-lg" aria-hidden="true">
              <Sparkles size={20} />
            </span>
            <h3>Connect your own AI</h3>
            <p>
              Add any OpenAI-compatible endpoint (OpenAI, OpenRouter, Ollama, LM Studio) in
              Settings. It reads your library natively and pulls real picks without generic lists.
            </p>
            <button
              type="button"
              className="reel-primary mt-2"
              onClick={() => navigate("/settings?section=ai")}
            >
              Configure in Settings → AI
            </button>
          </div>
        ) : messages.length === 0 && !pendingUserText ? (
          <div className="ds-chat-empty">
            <span className="ds-chat-avatar is-lg" aria-hidden="true">
              <Sparkles size={19} />
            </span>
            <h3>What are you in the mood for?</h3>
            <p>
              Ask for deep cuts, moods, or questions about any poster. Your scores and dismissed
              titles are already factored in.
            </p>
            <div className="mt-4 w-full space-y-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="ds-starter-chip"
                  onClick={() => void sendMessage(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="ds-msg-list">
            {messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div
                  key={msg.id}
                  className={cn("ds-msg-row", isUser ? "is-user" : "is-assistant")}
                >
                  {!isUser && (msg.toolEvents.length > 0 || Boolean(msg.reasoning)) && (
                    <SavedActivityDisclosure
                      toolEvents={msg.toolEvents}
                      reasoning={msg.reasoning}
                    />
                  )}

                  {msg.content && (
                    <div className={cn("ds-bubble", isUser ? "is-user" : "is-assistant")}>
                      {isUser ? (
                        <p className="whitespace-pre-wrap text-[13.5px] leading-[1.45]">
                          {msg.content}
                        </p>
                      ) : (
                        <ChatMarkdown content={msg.content} />
                      )}
                    </div>
                  )}

                  {!isUser && msg.cards.length > 0 && (
                    <div className="ds-msg-cards">
                      {msg.cards.map((card) => {
                        const key = `${card.provider}:${card.externalId}`;
                        return (
                          <DiscoverCompactCard
                            key={key}
                            item={card}
                            isInBacklog={backlogKeys.has(key)}
                            isAddingToBacklog={addingBacklogKey === key}
                            onAddToBacklog={onAddToBacklog}
                            onDismiss={onDismiss}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {pendingUserText && (
              <div className="ds-msg-row is-user">
                <div className="ds-bubble is-user">
                  <p className="whitespace-pre-wrap text-[13.5px] leading-[1.45]">
                    {pendingUserText}
                  </p>
                </div>
              </div>
            )}

            {isStreaming && (
              <div className="ds-msg-row is-assistant">
                <LiveActivityPanel
                  steps={streamTools}
                  reasoning={streamThinking}
                  isWritingFinal={showLiveBubble}
                  expanded={liveActivityOpen}
                  onToggle={() => setLivePanelManual(!liveActivityOpen)}
                />

                {showLiveBubble && (
                  <div className="ds-bubble is-assistant">
                    <ChatMarkdown content={streamText} />
                  </div>
                )}

                {streamCards.length > 0 && (
                  <div className="ds-msg-cards">
                    {streamCards.map((card) => {
                      const key = `${card.provider}:${card.externalId}`;
                      return (
                        <DiscoverCompactCard
                          key={key}
                          item={card}
                          isInBacklog={backlogKeys.has(key)}
                          isAddingToBacklog={addingBacklogKey === key}
                          onAddToBacklog={onAddToBacklog}
                          onDismiss={onDismiss}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {streamError && (
          <div className="mt-3 flex items-start gap-2 rounded-2xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <span>{streamError}</span>
          </div>
        )}
      </div>

      {/* iMessage-style pill composer */}
      <form
        className="ds-drawer-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
      >
        <div className="ds-composer-pill">
          <textarea
            ref={inputRef}
            rows={1}
            className="ds-composer-input custom-scrollbar"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder={
              aiConfig?.isReady
                ? "Message Discover AI…"
                : "Configure Discover AI in Settings → AI"
            }
            disabled={!aiConfig?.isReady || isStreaming}
            aria-label="Message Discover AI"
          />

          {isStreaming ? (
            <button
              type="button"
              className="ds-send-circle is-stop"
              onClick={() => void cancelDiscoverChatRun(activeThreadId)}
              aria-label="Stop response"
              {...bindTooltip("Stop", { side: "top", group: "discover-drawer" })}
            >
              <Square size={11} className="fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              className="ds-send-circle"
              disabled={!aiConfig?.isReady || !input.trim()}
              aria-label="Send message"
              {...bindTooltip("Send", { side: "top", group: "discover-drawer" })}
            >
              <ArrowUp size={15} strokeWidth={2.5} />
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}

function LiveActivityPanel({
  steps,
  reasoning,
  isWritingFinal,
  expanded,
  onToggle,
}: {
  steps: ActivityStep[];
  reasoning: string;
  isWritingFinal: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const reasoningRef = useRef<HTMLDivElement>(null);
  const stepsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expanded) return;
    if (reasoningRef.current) {
      reasoningRef.current.scrollTop = reasoningRef.current.scrollHeight;
    }
  }, [reasoning, expanded]);

  useEffect(() => {
    if (!expanded) return;
    if (stepsRef.current) {
      stepsRef.current.scrollTop = stepsRef.current.scrollHeight;
    }
  }, [steps.length, expanded]);

  const activeStep = [...steps].reverse().find((s) => !s.done) ?? null;
  const hasReasoning = reasoning.trim().length > 0;
  const hasDetails = steps.length > 0 || hasReasoning;

  const heading = isWritingFinal
    ? formatActivityLabel(steps.length, hasReasoning)
    : activeStep
      ? `${activeStep.label}…`
      : hasReasoning
        ? "Reasoning…"
        : steps.length > 0
          ? "Synthesizing recommendations…"
          : "Thinking…";

  return (
    <div className={cn("ds-activity", !isWritingFinal && "is-live")}>
      <button
        type="button"
        className="ds-activity-head"
        disabled={!hasDetails}
        onClick={onToggle}
        aria-expanded={hasDetails ? expanded : undefined}
      >
        <span className="flex min-w-0 items-center gap-2">
          {isWritingFinal ? (
            <Brain size={13} className="shrink-0 text-white/45" />
          ) : (
            <Loader2 size={13} className="shrink-0 animate-spin text-[var(--color-primary)]" />
          )}
          <span className="truncate font-medium text-white/80">{heading}</span>
        </span>
        {hasDetails && (
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-white/40">
            {steps.length > 0 && !isWritingFinal && (
              <span>
                {steps.length} {steps.length === 1 ? "step" : "steps"}
              </span>
            )}
            <ChevronRight
              size={13}
              className={cn("transition-transform duration-150", expanded && "rotate-90")}
            />
          </span>
        )}
      </button>

      {expanded && hasDetails && (
        <div className={cn("ds-activity-body", isWritingFinal && "is-card")}>
          {steps.length > 0 && (
            <div ref={stepsRef} className="ds-step-list custom-scrollbar">
              {steps.map((step) => (
                <StepTimelineRow key={step.callId} step={step} />
              ))}
            </div>
          )}

          {hasReasoning && (
            <div className={cn("ds-reasoning-block", steps.length > 0 && "has-border")}>
              <div className="ds-reasoning-label">
                <Brain size={11} />
                <span>Reasoning</span>
              </div>
              <div ref={reasoningRef} className="ds-reasoning-text custom-scrollbar">
                {reasoning}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SavedActivityDisclosure({
  toolEvents,
  reasoning,
}: {
  toolEvents: ToolEventSummary[];
  reasoning: string | null;
}) {
  const [open, setOpen] = useState(false);
  const hasReasoning = Boolean(reasoning && reasoning.trim().length > 0);
  const label = formatActivityLabel(toolEvents.length, hasReasoning);

  return (
    <div className="ds-activity is-saved">
      <button
        type="button"
        className="ds-activity-disclosure"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Brain size={12} className="shrink-0 text-white/40" />
        <span>{label}</span>
        <ChevronRight
          size={12}
          className={cn("transition-transform duration-150", open && "rotate-90")}
        />
      </button>

      {open && (
        <div className="ds-activity-body is-card">
          {toolEvents.length > 0 && (
            <div className="ds-step-list custom-scrollbar">
              {toolEvents.map((ev) => (
                <StepTimelineRow
                  key={ev.callId}
                  step={{
                    callId: ev.callId,
                    label: ev.label,
                    done: true,
                    ok: ev.ok,
                    summary: ev.summary,
                  }}
                />
              ))}
            </div>
          )}

          {hasReasoning && (
            <div className={cn("ds-reasoning-block", toolEvents.length > 0 && "has-border")}>
              <div className="ds-reasoning-label">
                <Brain size={11} />
                <span>Reasoning</span>
              </div>
              <div className="ds-reasoning-text custom-scrollbar">{reasoning}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StepTimelineRow({ step }: { step: ActivityStep }) {
  const { bindTooltip } = useHoverTooltip();
  return (
    <div
      className={cn("ds-step-row", !step.done && "is-running", step.done && !step.ok && "is-error")}
      {...(step.done && step.summary.length > 26
        ? bindTooltip(`${step.label} — ${step.summary}`, { side: "left", group: "discover-steps" })
        : {})}
    >
      <span className="ds-step-icon" aria-hidden="true">
        {!step.done ? (
          <Loader2 size={11} className="animate-spin text-[var(--color-primary)]" />
        ) : step.ok ? (
          <Check size={11} className="text-emerald-400" strokeWidth={2.5} />
        ) : (
          <AlertCircle size={11} className="text-red-400" />
        )}
      </span>
      <span className="ds-step-label">{step.label}</span>
      {step.done && step.summary && (
        <span className="ds-step-summary">{step.summary}</span>
      )}
    </div>
  );
}

function formatActivityLabel(stepCount: number, hasReasoning: boolean): string {
  const stepWord = stepCount === 1 ? "1 step" : `${stepCount} steps`;
  if (hasReasoning && stepCount > 0) return `Thought · ${stepWord}`;
  if (hasReasoning) return "Reasoning";
  return stepWord;
}

function ChatMarkdown({ content }: { content: string }) {
  return (
    <div className="ds-msg-prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              onClick={(e) => {
                e.preventDefault();
                if (href && /^https?:\/\//i.test(href)) {
                  void openUrl(href).catch(() => {
                    // Unallowlisted links safely no-op rather than navigating the webview.
                  });
                }
              }}
            >
              {children}
            </a>
          ),
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}
