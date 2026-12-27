"use client";

import { memo, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChevronRight, ChevronDown, Circle, Check, X } from "lucide-react";
import { ChatImage } from "./chat-image";
import { OwnerRow, SystemPill, TeamRow, reportLabel } from "./chat-rows";
import { chatImageSrcToUrl } from "@/lib/chat-image-url";
import { teamMember } from "@/lib/team-members";
import { isMessageShown, messageText, workerReportOf } from "@/lib/live-chat-layout";
import type { ChatMessage, ContentBlock, TraceEvent } from "@/lib/types";

// ---------------- Trace (terminal-style rendering of a turn's tool activity) ----------------

interface TurnSummary {
  cost?: number;
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
}

function extractTurnSummary(events: TraceEvent[] | undefined): TurnSummary | null {
  if (!events || events.length === 0) return null;
  // Walk backwards — the `result` event is emitted last for a turn.
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i].event as Record<string, unknown> | null;
    if (!ev || typeof ev !== "object") continue;
    if (ev.type !== "result") continue;
    const usage = (ev as { usage?: Record<string, unknown> }).usage ?? {};
    return {
      cost: typeof ev.total_cost_usd === "number" ? ev.total_cost_usd : undefined,
      durationMs: typeof ev.duration_ms === "number" ? ev.duration_ms : undefined,
      inputTokens:
        typeof usage.input_tokens === "number"
          ? (usage.input_tokens as number)
          : undefined,
      outputTokens:
        typeof usage.output_tokens === "number"
          ? (usage.output_tokens as number)
          : undefined,
      cacheReadTokens:
        typeof usage.cache_read_input_tokens === "number"
          ? (usage.cache_read_input_tokens as number)
          : undefined,
    };
  }
  return null;
}

function summarizeToolInput(input: unknown): string {
  if (typeof input === "string") return input.length > 80 ? input.slice(0, 77) + "..." : input;
  if (input && typeof input === "object") {
    const obj = input as Record<string, unknown>;
    // Prefer common identifier-style keys
    for (const key of ["file_path", "path", "command", "pattern", "url", "query"]) {
      if (typeof obj[key] === "string" && (obj[key] as string).length > 0) {
        const s = obj[key] as string;
        return s.length > 100 ? s.slice(0, 97) + "..." : s;
      }
    }
    // Fallback: shortened JSON
    const json = JSON.stringify(obj);
    if (json.length <= 80) return json;
    return json.slice(0, 77) + "...";
  }
  return "";
}

function ResultPreview({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const MAX_LINES = 8;
  const lines = text.split("\n");
  if (lines.length <= MAX_LINES) {
    return (
      <pre className="whitespace-pre-wrap break-words text-[11px] font-mono text-foreground/75">
        {text}
      </pre>
    );
  }
  if (expanded) {
    return (
      <div>
        <pre className="whitespace-pre-wrap break-words text-[11px] font-mono text-foreground/75 max-h-72 overflow-auto">
          {text}
        </pre>
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="mt-1 text-[11px] text-muted hover:text-foreground/80 font-mono"
        >
          collapse
        </button>
      </div>
    );
  }
  return (
    <div>
      <pre className="whitespace-pre-wrap break-words text-[11px] font-mono text-foreground/75">
        {lines.slice(0, MAX_LINES).join("\n")}
      </pre>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="mt-1 text-[11px] text-muted hover:text-foreground/80 font-mono"
      >
        ... +{lines.length - MAX_LINES} more lines
      </button>
    </div>
  );
}

export function ToolCallTrace({ call }: { call: Extract<ContentBlock, { kind: "tool_use" }> }) {
  const arg = summarizeToolInput(call.input);
  const hasResult = call.result !== undefined;
  const isError = call.resultIsError === true;

  return (
    <div className="py-1.5">
      <div className="flex items-baseline gap-2 font-mono text-xs">
        <Circle className="h-2 w-2 fill-current text-foreground/70 shrink-0 translate-y-0.5" />
        <div className="min-w-0">
          <span className="font-semibold">{call.name}</span>
          {arg && (
            <span className="text-muted">
              (<span className="text-foreground/80 break-all">{arg}</span>)
            </span>
          )}
          {!hasResult && (
            <span className="ml-2 text-muted">running...</span>
          )}
          {isError && <span className="ml-2 text-error">error</span>}
        </div>
      </div>
      {hasResult && (
        <div className="mt-1 ml-4 pl-3 border-l border-border">
          <ResultPreview text={call.result ?? ""} />
        </div>
      )}
    </div>
  );
}

function TurnSummaryFooter({ summary }: { summary: TurnSummary }) {
  const parts: string[] = [];
  if (typeof summary.durationMs === "number") {
    parts.push(`${(summary.durationMs / 1000).toFixed(1)}s`);
  }
  if (typeof summary.cost === "number") {
    parts.push(`$${summary.cost.toFixed(4)}`);
  }
  if (
    typeof summary.inputTokens === "number" ||
    typeof summary.outputTokens === "number"
  ) {
    const i = summary.inputTokens ?? 0;
    const o = summary.outputTokens ?? 0;
    parts.push(`${i} in / ${o} out`);
  }
  if (typeof summary.cacheReadTokens === "number" && summary.cacheReadTokens > 0) {
    parts.push(`${summary.cacheReadTokens} cached`);
  }
  if (parts.length === 0) return null;
  return (
    <div className="pt-2 mt-2 border-t border-border/50 text-[11px] text-muted font-mono">
      {parts.join(" · ")}
    </div>
  );
}

function TraceDisclosure({ message }: { message: ChatMessage }) {
  const [open, setOpen] = useState(false);
  const toolCalls = message.blocks.filter(
    (b): b is Extract<ContentBlock, { kind: "tool_use" }> => b.kind === "tool_use"
  );
  const summary = extractTurnSummary(message.traceEvents);
  if (toolCalls.length === 0 && !summary) return null;

  const labelParts: string[] = [];
  if (toolCalls.length > 0) {
    labelParts.push(
      `${toolCalls.length} tool call${toolCalls.length > 1 ? "s" : ""}`
    );
  }
  if (summary?.durationMs !== undefined) {
    labelParts.push(`${(summary.durationMs / 1000).toFixed(1)}s`);
  }
  if (summary?.cost !== undefined) {
    labelParts.push(`$${summary.cost.toFixed(4)}`);
  }

  return (
    <div className="mt-1.5 px-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 text-[11px] text-muted hover:text-foreground/80 font-mono max-md:min-h-9"
      >
        {open ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3" />
        )}
        <span>trace · {labelParts.join(" · ")}</span>
      </button>
      {open && (
        <div className="mt-2 rounded-md border border-tool-border bg-tool-bg/50 px-3 py-2">
          {toolCalls.length === 0 ? (
            <div className="text-[11px] text-muted font-mono py-1">
              No tool calls on this turn.
            </div>
          ) : (
            <div className="divide-y divide-border/40">
              {toolCalls.map((c, i) => (
                <ToolCallTrace key={`${c.id}-${i}`} call={c} />
              ))}
            </div>
          )}
          {summary && <TurnSummaryFooter summary={summary} />}
        </div>
      )}
    </div>
  );
}

function makeMarkdownComponents(projectSlug?: string | null): Components {
  return {
  p: ({ ...props }) => <p className="my-2 leading-relaxed" {...props} />,
  ul: ({ ...props }) => <ul className="list-disc pl-5 my-2 space-y-0.5" {...props} />,
  ol: ({ ...props }) => <ol className="list-decimal pl-5 my-2 space-y-0.5" {...props} />,
  li: ({ ...props }) => <li className="leading-relaxed" {...props} />,
  code: ({ children, className, ...props }) => {
    // Inline code (no className means inline). Block code has language-* className.
    const isBlock = typeof className === "string" && className.startsWith("language-");
    if (isBlock) {
      return (
        <code className={`${className ?? ""} font-mono text-xs`} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code
        className="px-1 py-0.5 rounded bg-tool-bg border border-tool-border text-xs font-mono"
        {...props}
      >
        {children}
      </code>
    );
  },
  pre: ({ ...props }) => (
    <pre
      className="my-2 p-3 bg-tool-bg border border-tool-border rounded-md overflow-x-auto text-xs"
      {...props}
    />
  ),
  h1: ({ ...props }) => <h1 className="text-base font-semibold mt-4 mb-2" {...props} />,
  h2: ({ ...props }) => <h2 className="text-sm font-semibold mt-3 mb-2" {...props} />,
  h3: ({ ...props }) => <h3 className="text-sm font-semibold mt-3 mb-1" {...props} />,
  h4: ({ ...props }) => <h4 className="text-sm font-medium mt-2 mb-1" {...props} />,
  a: ({ ...props }) => (
    <a className="underline hover:opacity-80" target="_blank" rel="noreferrer" {...props} />
  ),
  strong: ({ ...props }) => <strong className="font-semibold" {...props} />,
  em: ({ ...props }) => <em className="italic" {...props} />,
  hr: ({ ...props }) => <hr className="my-3 border-border" {...props} />,
  blockquote: ({ ...props }) => (
    <blockquote
      className="border-l-2 border-border pl-3 my-2 text-foreground/75"
      {...props}
    />
  ),
  table: ({ ...props }) => (
    <div className="my-3 overflow-x-auto">
      <table className="border-collapse text-xs" {...props} />
    </div>
  ),
  th: ({ ...props }) => (
    <th
      className="border border-border px-2 py-1 text-left font-medium bg-muted-bg"
      {...props}
    />
  ),
  td: ({ ...props }) => <td className="border border-border px-2 py-1 align-top" {...props} />,
  img: ({ src, alt }) => (
    <ChatImage
      src={typeof src === "string" ? src : undefined}
      alt={alt}
      projectSlug={projectSlug}
    />
  ),
  };
}

// react-markdown's default urlTransform strips URLs whose protocol isn't
// http(s) / mailto / tel / etc. Windows absolute paths like
// `C:\Code\<project>\chat-images\foo.png` get filtered to "" because `C:`
// reads as an unknown protocol. We keep the safety net for anchors (so agent-
// emitted text can't sneak `javascript:` URLs into <a href>) but rewrite our
// own chat-images paths into served URLs before the default filter sees them.
const SAFE_PROTOCOL = /^(https?|mailto|tel|xmpp):/i;
function makeUrlTransform(projectSlug?: string | null) {
  return (url: string, key: string): string => {
    // For images we always pass through chatImageSrcToUrl, which handles
    // Windows absolute paths, relative chat-images/ paths, and HTTP(S).
    if (key === "src") return chatImageSrcToUrl(url, projectSlug);
    // For anchor hrefs, keep the safe-protocol filter intact.
    if (key === "href") {
      if (!url) return "";
      const colon = url.indexOf(":");
      if (colon < 0) return url; // relative / fragment / etc.
      if (SAFE_PROTOCOL.test(url.slice(0, colon + 1))) return url;
      return "";
    }
    return url;
  };
}

export function MarkdownText({ text, projectSlug }: { text: string; projectSlug?: string | null }) {
  const components = useMemo(
    () => makeMarkdownComponents(projectSlug),
    [projectSlug]
  );
  const urlTransform = useMemo(
    () => makeUrlTransform(projectSlug),
    [projectSlug]
  );
  if (!text) return null;
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components}
        urlTransform={urlTransform}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

function ApprovalPanel({
  block,
  onApprove,
  onDeny,
}: {
  block: Extract<ContentBlock, { kind: "tool_use" }>;
  onApprove: (toolUseId: string) => void;
  onDeny: (toolUseId: string) => void;
}) {
  const arg = summarizeToolInput(block.input);
  const status = block.approvalStatus ?? "pending";

  if (status === "approved") {
    return (
      <div className="mt-2 px-1 flex items-center gap-1.5 text-xs text-muted">
        <Check className="h-3 w-3 text-accent" />
        <span>
          Approved <span className="font-mono">{block.name}</span>
        </span>
      </div>
    );
  }
  if (status === "denied") {
    return (
      <div className="mt-2 px-1 flex items-center gap-1.5 text-xs text-muted">
        <X className="h-3 w-3 text-error" />
        <span>
          Denied <span className="font-mono">{block.name}</span>
        </span>
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-md border border-accent-2/40 bg-accent-2/5 px-3 py-2">
      <div className="text-xs text-foreground/85">
        <span className="font-semibold font-mono">{block.name}</span> wants to run:
      </div>
      {arg && (
        <pre className="mt-1 text-[11px] font-mono text-foreground/75 whitespace-pre-wrap break-words bg-tool-bg/60 border border-tool-border rounded px-2 py-1 max-h-32 overflow-auto">
          {arg}
        </pre>
      )}
      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          onClick={() => onApprove(block.id)}
          className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg hover:opacity-90"
        >
          <Check className="h-3 w-3" />
          <span>Approve</span>
        </button>
        <button
          type="button"
          onClick={() => onDeny(block.id)}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted hover:text-foreground hover:border-foreground/30"
        >
          <X className="h-3 w-3" />
          <span>Deny</span>
        </button>
      </div>
      <div className="mt-1.5 text-[10px] text-muted">
        Approving will allow <span className="font-mono">{block.name}</span> for the rest of this session.
      </div>
    </div>
  );
}

function MessageBubbleInner({
  message,
  continued = false,
  at,
  onApprove,
  onDeny,
  projectSlug,
  selectable = false,
  selected = false,
  onToggleSelect,
}: {
  message: ChatMessage;
  /** Sits under the previous message's name and avatar (worked out by the list). */
  continued?: boolean;
  /** The time to stamp; the list fills it in for a message with no createdAt. */
  at?: number;
  onApprove?: (toolUseId: string) => void;
  onDeny?: (toolUseId: string) => void;
  projectSlug?: string | null;
  /** Selection mode for moving messages to another project chat. */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
}) {
  // Same test the list uses for grouping, so the two never disagree.
  if (!isMessageShown(message)) return null;

  const isUser = message.role === "user";
  const isSystem = message.role === "system";
  const stamp = at ?? message.createdAt;
  const combinedText = messageText(message);

  let row: ReactNode;
  if (isSystem) {
    // Short notices read in full; a long one shows its first line and opens on click.
    const short = combinedText.length <= SHORT_NOTICE && !combinedText.includes("\n");
    row = (
      <SystemPill
        tone="warning"
        label={short ? combinedText : combinedText.split("\n")[0]}
        detail={short ? undefined : combinedText}
        detailStyle="prose"
        at={stamp}
      />
    );
  } else if (isUser) {
    // User-typed single newlines are normalised to double so they survive
    // markdown's paragraph rules ("Enter == new line"). Markdown also lets
    // pasted images (![](path)) display inline as thumbnails.
    row = (
      <OwnerRow at={stamp} continued={continued}>
        <MarkdownText
          text={combinedText.replace(/(?<!\n)\n(?!\n)/g, "\n\n")}
          projectSlug={projectSlug}
        />
      </OwnerRow>
    );
  } else {
    const report = workerReportOf(message, combinedText);
    const body = report ? report.body : combinedText;
    const approvals =
      onApprove && onDeny
        ? message.blocks.filter(
            (b): b is Extract<ContentBlock, { kind: "tool_use" }> =>
              b.kind === "tool_use" && b.needsApproval === true
          )
        : [];
    const showTrace =
      !message.pending &&
      (message.blocks.some((b) => b.kind === "tool_use") || (message.traceEvents?.length ?? 0) > 0);
    row = (
      <TeamRow
        member={teamMember(message.personaName ?? "claude")}
        at={stamp}
        continued={continued}
        label={report ? reportLabel(report) : undefined}
        below={
          approvals.length > 0 || showTrace ? (
            <>
              {approvals.map((b) => (
                <ApprovalPanel key={`approval-${b.id}`} block={b} onApprove={onApprove!} onDeny={onDeny!} />
              ))}
              {showTrace && <TraceDisclosure message={message} />}
            </>
          ) : undefined
        }
      >
        {body ? <MarkdownText text={body} projectSlug={projectSlug} /> : null}
      </TeamRow>
    );
  }

  if (!selectable) return row;

  // Selection mode: the whole row is the target, with the checkbox in a left
  // gutter so it lines up for both sides of the conversation.
  return (
    <div
      onClick={() => onToggleSelect?.(message.id)}
      className={
        "flex items-start gap-2 -mx-2 px-2 pb-1 rounded-lg cursor-pointer " +
        (selected ? "ring-1 ring-inset ring-accent bg-accent/5" : "hover:bg-accent/5")
      }
    >
      <span
        aria-hidden
        className={`shrink-0 h-4 w-4 rounded border flex items-center justify-center text-[10px] ${
          isSystem ? "mt-4" : continued ? "mt-2" : "mt-11"
        } ${selected ? "bg-accent border-accent text-accent-fg" : "border-border bg-background"}`}
      >
        {selected ? "✓" : ""}
      </span>
      <div className="min-w-0 flex-1">{row}</div>
    </div>
  );
}

/** Up to this many characters, on one line, a notice shows in full. */
const SHORT_NOTICE = 120;

// Memoize so typing in the textarea doesn't re-render every bubble on every
// keystroke. Props (message ref, onApprove, onDeny) are stable across renders
// because the chat-store creates new message objects only on real change and
// the callbacks are wrapped in useCallback upstream.
export const MessageBubble = memo(MessageBubbleInner);
