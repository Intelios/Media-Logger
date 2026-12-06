import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Plus,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Wrench,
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
  "Recommend 4 Books or Albums that capture the mood of my favorite films and shows.",
  "What patterns separate my highest-rated favorites from my lowest-rated or dropped titles?",
];

interface LiveToolState {
  callId: string;
  name: string;
  label: string;
  done: boolean;
  ok: boolean;
  summary: string;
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
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [streamText, setStreamText] = useState("");
  const [streamThinking, setStreamThinking] = useState("");
  const [streamTools, setStreamTools] = useState<LiveToolState[]>([]);
  const [streamCards, setStreamCards] = useState<DiscoverRecommendation[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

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

  const { data: threadDetail } = useQuery({
    queryKey: mediaQueryKeys.discoverThread(activeThreadId ?? ""),
    queryFn: () => (activeThreadId ? getDiscoverThread(activeThreadId) : Promise.resolve(null)),
    enabled: isOpen && Boolean(activeThreadId),
  });

  const messages: ChatMessageRecord[] = threadDetail?.messages ?? [];

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, streamText, streamTools.length, streamCards.length, pendingUserText]);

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
    setIsStreaming(true);

    let resolvedThreadId = activeThreadId;

    const handleEvent = (event: DiscoverChatEvent) => {
      switch (event.type) {
        case "textDelta":
          setStreamText((prev) => prev + event.text);
          break;
        case "thinkingDelta":
          setStreamThinking((prev) => prev + event.text);
          break;
        case "toolStart":
          setStreamTools((prev) => [
            ...prev,
            {
              callId: event.callId,
              name: event.name,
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
    const created = await createDiscoverThread();
    setActiveThreadId(created.id);
    setStreamError(null);
    void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.discoverThreads() });
    inputRef.current?.focus();
  };

  const handleDeleteThread = async () => {
    if (!activeThreadId || isStreaming) return;
    await deleteDiscoverThread(activeThreadId);
    const remaining = threads.filter((t) => t.id !== activeThreadId);
    setActiveThreadId(remaining[0]?.id ?? null);
    void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.discoverThreads() });
  };

  if (!isOpen) return null;

  return (
    <aside className="ds-drawer" aria-label="Discover AI assistant">
      <div className="ds-drawer-head">
        <div className="flex min-w-0 items-center gap-2">
          <span className="ds-drawer-badge">
            <Sparkles size={14} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white">Discover AI</h2>
            <p className="truncate text-[11px] text-white/45">
              {aiConfig?.isReady ? aiConfig.model : "Configure an endpoint in Settings"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="ds-drawer-icon-btn"
            onClick={() => navigate("/settings?section=ai")}
            aria-label="Open AI settings"
            {...bindTooltip("AI settings", { side: "bottom", group: "discover-drawer" })}
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            className="ds-drawer-icon-btn"
            onClick={onClose}
            aria-label="Close AI drawer"
            {...bindTooltip("Close drawer", { side: "bottom", group: "discover-drawer" })}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Saved thread bar */}
      <div className="ds-drawer-threads">
        <select
          className="ds-thread-select"
          value={activeThreadId ?? ""}
          disabled={isStreaming || threads.length === 0}
          aria-label="Saved AI conversations"
          onChange={(e) => {
            setActiveThreadId(e.target.value || null);
            setStreamError(null);
          }}
        >
          {threads.length === 0 ? (
            <option value="">New conversation</option>
          ) : (
            threads.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.messageCount})
              </option>
            ))
          )}
        </select>
        <button
          type="button"
          className="ds-drawer-icon-btn"
          disabled={isStreaming}
          onClick={() => void handleNewChat()}
          aria-label="New conversation"
          {...bindTooltip("New conversation", { side: "bottom", group: "discover-drawer" })}
        >
          <Plus size={14} />
        </button>
        {activeThreadId && (
          <button
            type="button"
            className="ds-drawer-icon-btn hover:text-red-300"
            disabled={isStreaming}
            onClick={() => void handleDeleteThread()}
            aria-label="Delete conversation"
            {...bindTooltip("Delete conversation", { side: "bottom", group: "discover-drawer" })}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      {/* Body */}
      <div ref={scrollRef} className="ds-drawer-messages custom-scrollbar">
        {aiConfig && !aiConfig.isReady ? (
          <div className="ds-drawer-setup">
            <Sparkles size={22} className="text-white/75" />
            <h3>Connect your own AI</h3>
            <p>
              Point Discover AI at any OpenAI-compatible Chat Completions URL (OpenAI, OpenRouter,
              Ollama, LM Studio). It reads your library natively, queries live catalogs, and can use
              public-only <code>web_fetch</code> for up-to-date details.
            </p>
            <button
              type="button"
              className="bf-submit mt-2"
              onClick={() => navigate("/settings?section=ai")}
            >
              Configure in Settings → AI
            </button>
          </div>
        ) : messages.length === 0 && !pendingUserText ? (
          <div className="space-y-3 py-4">
            <p className="text-xs leading-relaxed text-white/55">
              Ask for deep cuts, triangulate across mediums, or ask about anything on your Discover
              grid. Your dismissed titles and low ratings are factored in automatically.
            </p>
            <div className="space-y-2">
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
          <div className="space-y-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={cn("ds-msg", msg.role === "user" ? "is-user" : "is-assistant")}
              >
                {msg.role === "assistant" && msg.toolEvents.length > 0 && (
                  <ToolEventList events={msg.toolEvents} />
                )}
                {msg.content && (
                  <div className="ds-msg-prose">
                    {msg.role === "user" ? (
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    ) : (
                      <Markdown remarkPlugins={[remarkGfm]}>{msg.content}</Markdown>
                    )}
                  </div>
                )}
                {msg.cards.length > 0 && (
                  <div className="mt-2.5 space-y-2">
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
            ))}

            {pendingUserText && (
              <div className="ds-msg is-user">
                <div className="ds-msg-prose">
                  <p className="whitespace-pre-wrap">{pendingUserText}</p>
                </div>
              </div>
            )}

            {isStreaming && (
              <div className="ds-msg is-assistant">
                {streamTools.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {streamTools.map((tool) => (
                      <span
                        key={tool.callId}
                        className={cn(
                          "ds-tool-pill",
                          tool.done && !tool.ok && "is-error",
                        )}
                      >
                        {tool.done ? (
                          <CheckCircle2 size={11} className={tool.ok ? "text-emerald-400" : "text-red-400"} />
                        ) : (
                          <Loader2 size={11} className="animate-spin text-white/60" />
                        )}
                        <span>{tool.label}</span>
                        {tool.done && tool.summary && (
                          <span className="text-white/40">· {tool.summary}</span>
                        )}
                      </span>
                    ))}
                  </div>
                )}

                {streamThinking && (
                  <details className="mb-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[11.5px] text-white/50">
                    <summary className="cursor-pointer select-none font-medium text-white/60">
                      Reasoning…
                    </summary>
                    <p className="mt-1.5 whitespace-pre-wrap leading-relaxed">{streamThinking}</p>
                  </details>
                )}

                {streamText ? (
                  <div className="ds-msg-prose">
                    <Markdown remarkPlugins={[remarkGfm]}>{streamText}</Markdown>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-white/50">
                    <Loader2 size={13} className="animate-spin" />
                    <span>Thinking…</span>
                  </div>
                )}

                {streamCards.length > 0 && (
                  <div className="mt-2.5 space-y-2">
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
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200">
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <span>{streamError}</span>
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        className="ds-drawer-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
      >
        <textarea
          ref={inputRef}
          rows={2}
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
              ? "Ask for deep cuts, moods, or about any card…"
              : "Configure Discover AI in Settings → AI first"
          }
          disabled={!aiConfig?.isReady || isStreaming}
          aria-label="Message Discover AI"
        />
        {isStreaming ? (
          <button
            type="button"
            className="ds-composer-btn is-stop"
            onClick={() => void cancelDiscoverChatRun(activeThreadId)}
            aria-label="Stop response"
            {...bindTooltip("Stop", { side: "top", group: "discover-drawer" })}
          >
            <Square size={13} className="fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            className="ds-composer-btn"
            disabled={!aiConfig?.isReady || !input.trim()}
            aria-label="Send message"
            {...bindTooltip("Send (Enter)", { side: "top", group: "discover-drawer" })}
          >
            <Send size={14} />
          </button>
        )}
      </form>
    </aside>
  );
}

function ToolEventList({ events }: { events: ToolEventSummary[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="mb-2">
      <button
        type="button"
        className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-0.5 text-[11px] text-white/55 transition hover:border-white/15 hover:text-white/80"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <Wrench size={11} />
        <span>
          Used {events.length} {events.length === 1 ? "tool" : "tools"}
        </span>
        <ChevronDown
          size={11}
          className={cn("transition-transform", expanded && "rotate-180")}
        />
      </button>
      {expanded && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {events.map((ev) => (
            <span key={ev.callId} className={cn("ds-tool-pill", !ev.ok && "is-error")}>
              <span>{ev.label}</span>
              {ev.summary && <span className="text-white/40">· {ev.summary}</span>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
