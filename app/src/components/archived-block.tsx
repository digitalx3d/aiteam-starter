"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChevronDown, ChevronRight, Maximize2, Wrench, X } from "lucide-react";
import { DateDivider, OwnerRow, SystemPill, TeamRow, reportLabel } from "./chat-rows";
import { MarkdownText, ToolCallTrace } from "./message-bubble";
import { useOwner } from "./owner-context";
import {
  parseArchive,
  ownerOnly,
  localDayKey,
  type ArchiveItem,
} from "@/lib/archive-parse";
import { teamMember } from "@/lib/team-members";

export interface ArchivedTranscript {
  /** Full markdown of the archived transcript, straight from the vault
   *  (frontmatter included; the parser skips everything before the first message). */
  markdown: string;
  messageCount: number;
  vaultPath: string;
  /** epoch ms: when the archive was written. */
  endedAt: number;
}

// Only the recap at the bottom still renders as loose markdown.
const recapMarkdownComponents: Components = {
  p: ({ ...props }) => <p className="my-2 leading-relaxed" {...props} />,
  ul: ({ ...props }) => <ul className="list-disc pl-5 my-2 space-y-0.5" {...props} />,
  ol: ({ ...props }) => <ol className="list-decimal pl-5 my-2 space-y-0.5" {...props} />,
  li: ({ ...props }) => <li className="leading-relaxed" {...props} />,
  h1: ({ ...props }) => <h1 className="text-sm font-semibold mt-3 mb-1.5" {...props} />,
  h2: ({ ...props }) => <h2 className="text-sm font-semibold mt-3 mb-1.5" {...props} />,
  h3: ({ ...props }) => <h3 className="text-xs font-semibold mt-2 mb-1" {...props} />,
  strong: ({ ...props }) => <strong className="font-semibold" {...props} />,
  em: ({ ...props }) => <em className="italic" {...props} />,
  blockquote: ({ ...props }) => (
    <blockquote className="border-l-2 border-border pl-3 my-2 text-foreground/70" {...props} />
  ),
  a: ({ ...props }) => (
    <a
      className="text-accent underline underline-offset-2 hover:opacity-80 break-all"
      target="_blank"
      rel="noopener noreferrer"
      {...props}
    />
  ),
  table: ({ ...props }) => (
    <div className="my-2 overflow-x-auto">
      <table className="border-collapse text-xs" {...props} />
    </div>
  ),
  th: ({ ...props }) => (
    <th className="border border-border px-2 py-1 text-left font-medium bg-muted-bg" {...props} />
  ),
  td: ({ ...props }) => <td className="border border-border px-2 py-1 align-top" {...props} />,
};

// ---------------- Rows ----------------
// Bubbles, pills and dividers come from chat-rows.tsx, shared with the live chat.

function OwnerBubble({
  item,
  continued,
  projectSlug,
}: {
  item: Extract<ArchiveItem, { kind: "message" }>;
  continued: boolean;
  projectSlug?: string | null;
}) {
  // Same rule as the live chat: a single Enter is a line break, not a run-on.
  const text = item.text.replace(/(?<!\n)\n(?!\n)/g, "\n\n");
  return (
    <OwnerRow at={item.at} continued={continued}>
      <MarkdownText text={text} projectSlug={projectSlug} />
    </OwnerRow>
  );
}

function TeamBubble({
  item,
  continued,
  projectSlug,
}: {
  item: Extract<ArchiveItem, { kind: "message" }>;
  continued: boolean;
  projectSlug?: string | null;
}) {
  return (
    <TeamRow
      member={teamMember(item.who)}
      at={item.at}
      continued={continued}
      label={item.report ? reportLabel(item.report) : undefined}
    >
      {item.text ? (
        <MarkdownText text={item.text} projectSlug={projectSlug} />
      ) : (
        <p className="my-2 text-muted italic">(no text)</p>
      )}
    </TeamRow>
  );
}

function SystemRow({ item }: { item: Extract<ArchiveItem, { kind: "system" }> }) {
  return <SystemPill label={item.label} detail={item.detail} at={item.at} />;
}

function StepsRow({ item }: { item: Extract<ArchiveItem, { kind: "steps" }> }) {
  const [open, setOpen] = useState(false);
  const m = teamMember(item.who);
  const who = m.slug === "claude" ? "CVB" : m.first;
  const n = item.steps.length;
  return (
    // Indented past the avatar column so it reads as part of the thread, not a message.
    <div className="mt-1 ml-10 sm:ml-11">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 text-[11px] text-foreground/70 hover:text-foreground max-md:min-h-9"
      >
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        <Wrench className="h-3 w-3" />
        <span>
          {who} worked: {n} {n === 1 ? "step" : "steps"}
        </span>
      </button>
      {open && (
        <div className="mt-1 rounded-md border border-tool-border bg-tool-bg/50 px-3 py-1 divide-y divide-border/40">
          {item.steps.map((s, i) => (
            <ToolCallTrace
              key={i}
              call={{
                kind: "tool_use",
                id: `${item.id}-${i}`,
                name: s.tool,
                input: s.input,
                result: s.result ?? "",
                resultIsError: s.isError,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------- The conversation ----------------

function ArchiveConversation({
  items,
  onlyOwner,
  projectSlug,
}: {
  items: ArchiveItem[];
  onlyOwner: boolean;
  projectSlug?: string | null;
}) {
  const shown = onlyOwner ? ownerOnly(items) : items;
  if (shown.length === 0) {
    return (
      <div className="py-6 text-center text-sm text-muted">
        {onlyOwner ? "You didn't post anything in this conversation." : "Nothing to show."}
      </div>
    );
  }
  const rows: ReactNode[] = [];
  let day = "";
  // The last message's speaker and time, for grouping back-to-back messages
  // under one name. A teammate's own steps don't break the group.
  let prev: { who: string; at: number } | null = null;
  for (const item of shown) {
    const key = localDayKey(item.at);
    if (key !== day) {
      rows.push(<DateDivider key={`d-${item.id}`} at={item.at} />);
      day = key;
      prev = null;
    }
    if (item.kind === "message") {
      const continued =
        prev !== null && prev.who === item.who && !item.report && item.at - prev.at < 10 * 60_000;
      rows.push(
        item.who === "owner" ? (
          <OwnerBubble key={item.id} item={item} continued={continued} projectSlug={projectSlug} />
        ) : (
          <TeamBubble key={item.id} item={item} continued={continued} projectSlug={projectSlug} />
        )
      );
      prev = { who: item.who, at: item.at };
    } else if (item.kind === "steps") {
      rows.push(<StepsRow key={item.id} item={item} />);
      if (prev && prev.who !== item.who) prev = null;
    } else {
      rows.push(<SystemRow key={item.id} item={item} />);
      prev = null;
    }
  }
  return <div className="pb-4">{rows}</div>;
}

function OwnerToggle({
  on,
  onChange,
  count,
  ownerFirst,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  count: number;
  ownerFirst: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="inline-flex items-center gap-2 text-xs text-foreground/80 hover:text-foreground max-md:min-h-9"
    >
      <span
        aria-hidden
        className={`relative inline-block h-4 w-7 rounded-full transition-colors ${
          on ? "bg-violet-600 dark:bg-violet-500" : "bg-border"
        }`}
      >
        <span
          className={`absolute left-0 top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${
            on ? "translate-x-3.5" : "translate-x-0.5"
          }`}
        />
      </span>
      <span>
        Only {ownerFirst}&rsquo;s messages <span className="text-muted">({count})</span>
      </span>
    </button>
  );
}

function FullView({
  title,
  onClose,
  children,
  toolbar,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  toolbar: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex flex-col bg-background">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-muted-bg px-4 py-2">
        <span className="text-sm font-semibold">{title}</span>
        {toolbar}
        <button
          type="button"
          onClick={onClose}
          autoFocus
          className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-foreground max-md:min-h-9"
        >
          <X className="h-3.5 w-3.5" />
          <span>Close</span>
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-3 sm:px-6">{children}</div>
      </div>
    </div>
  );
}

export function ArchivedBlock({
  archive,
  recapText,
  recapGaveUp,
  onDismiss,
  projectSlug,
}: {
  archive: ArchivedTranscript;
  recapText: string | null;
  /** True once the recap poll has timed out, so we stop claiming it's coming. */
  recapGaveUp?: boolean;
  onDismiss: () => void;
  /** Resolves relative chat-images paths in the archived messages. */
  projectSlug?: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const [onlyOwner, setOnlyOwner] = useState(false);
  const [fullView, setFullView] = useState(false);
  const owner = useOwner();

  // Parsed lazily: a long archive is thousands of lines and most visits never expand it.
  const items = useMemo(
    () => (expanded || fullView ? parseArchive(archive.markdown) : []),
    [archive.markdown, expanded, fullView]
  );
  const ownerCount = useMemo(() => ownerOnly(items).length, [items]);

  const toolbar = (
    <OwnerToggle on={onlyOwner} onChange={setOnlyOwner} count={ownerCount} ownerFirst={owner.first} />
  );

  return (
    <div className="mx-3 sm:mx-6 my-2 rounded-md border border-border bg-background shadow-sm">
      {/* Sticky so the collapse/dismiss controls stay reachable while you scroll
       *  down through the expanded content (or the newer messages below it);
       *  you shouldn't have to scroll all the way back up just to close this. */}
      {/* Solid background is load-bearing here, not cosmetic: once this bar is
       *  "stuck," the outer wrapper's own background no longer sits behind it
       *  (that box has scrolled elsewhere), so a translucent background lets
       *  message text scrolling underneath show straight through it. */}
      <div className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 rounded-t-md bg-muted-bg border-b border-border/50">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-foreground/80 max-md:min-h-9 max-md:-my-2"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <span>
            Previous conversation, archived ({archive.messageCount}{" "}
            {archive.messageCount === 1 ? "message" : "messages"})
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (
              confirm(
                "Dismiss this archived conversation from view? It's already saved; this only hides it here, it doesn't delete anything."
              )
            ) {
              onDismiss();
            }
          }}
          className="ml-auto shrink-0 whitespace-nowrap inline-flex items-center gap-1 text-[11px] text-muted hover:text-error max-md:min-h-9 max-md:-my-2 max-md:px-2 max-md:-mr-2"
          title="Dismiss"
        >
          <X className="h-3 w-3" />
          <span>Dismiss</span>
        </button>
      </div>
      {expanded && (
        <div className="border-b border-border/50">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 border-b border-border/50">
            {toolbar}
            <button
              type="button"
              onClick={() => setFullView(true)}
              className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-foreground max-md:min-h-9"
            >
              <Maximize2 className="h-3 w-3" />
              <span>Open full view</span>
            </button>
          </div>
          <div className="max-h-[75vh] overflow-y-auto px-3 sm:px-4">
            <ArchiveConversation items={items} onlyOwner={onlyOwner} projectSlug={projectSlug} />
          </div>
        </div>
      )}
      {fullView && (
        <FullView title="Previous conversation" onClose={() => setFullView(false)} toolbar={toolbar}>
          <ArchiveConversation items={items} onlyOwner={onlyOwner} projectSlug={projectSlug} />
        </FullView>
      )}
      <div className="chat-prose px-3 py-2 text-sm">
        {recapText ? (
          <>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted mb-1">
              Here&rsquo;s where we left off
            </div>
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={recapMarkdownComponents}>
              {recapText}
            </ReactMarkdown>
          </>
        ) : recapGaveUp ? (
          <div className="text-xs text-muted italic">
            The recap is taking longer than expected. The full conversation is archived above and
            in the vault; reload this page in a minute to pick the recap up.
          </div>
        ) : (
          <div className="text-xs text-muted italic">Generating a recap of where you left off...</div>
        )}
      </div>
    </div>
  );
}
