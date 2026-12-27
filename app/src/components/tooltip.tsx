"use client";

import {
  Children,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ElementType,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { placeTooltip } from "@/lib/tooltip-place";

/**
 * The dashboard's hover tooltip, replacing the browser's own title= bubble.
 *
 *   <Tooltip content="Move group up">
 *     <button aria-label="Move Apps up">...</button>
 *   </Tooltip>
 *
 * Wraps exactly one element and adds handlers to it, so no extra box enters
 * the layout. The bubble renders into document.body on a fixed layer, so a
 * row's overflow can't clip it, and placement (lib/tooltip-place.ts) keeps it
 * on screen.
 *
 * - Shows after SHOW_DELAY on mouse hover, or on keyboard focus (focus-visible
 *   only, so a click or tap that focuses a button doesn't pop one).
 * - Touch never opens it: on a phone a tap is a tap.
 * - The bubble ignores the pointer, so it never takes a click or a drop.
 * - Closes on leave, blur, click (unless keepOnClick), Escape, scroll, resize
 *   and drag start. One open at a time; moving straight to a neighbour skips
 *   the wait.
 * - While open the trigger points at it with aria-describedby. The trigger's
 *   own name (text or aria-label) is untouched; give icon-only triggers an
 *   aria-label, since title= no longer names them.
 */

const SHOW_DELAY = 300;
/** Within this long of one closing, the next opens at once. */
const WARM_MS = 400;

let lastHiddenAt = 0;
let hideCurrent: (() => void) | null = null;

interface TriggerProps {
  onPointerOver?: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove?: (e: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (e: PointerEvent<HTMLElement>) => void;
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onBlur?: (e: FocusEvent<HTMLElement>) => void;
  "aria-describedby"?: string;
  "data-tip"?: string;
}

export function Tooltip({
  content,
  children,
  keepOnClick = false,
}: {
  content: ReactNode;
  children: ReactElement<TriggerProps>;
  /** Stay open through a click, for controls whose tooltip shows the value they set. */
  keepOnClick?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const anchorRef = useRef<HTMLElement | null>(null);
  const pointerX = useRef<number | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const arrowRef = useRef<HTMLSpanElement | null>(null);

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (!openRef.current) return;
    openRef.current = false;
    lastHiddenAt = Date.now();
    setOpen(false);
  }, []);

  const show = useCallback(() => {
    timer.current = undefined;
    if (openRef.current) return;
    if (hideCurrent && hideCurrent !== hide) hideCurrent();
    hideCurrent = hide;
    openRef.current = true;
    setOpen(true);
  }, [hide]);

  const schedule = useCallback(
    (el: HTMLElement) => {
      anchorRef.current = el;
      if (openRef.current || timer.current !== undefined) return;
      if (Date.now() - lastHiddenAt < WARM_MS) show();
      else timer.current = window.setTimeout(show, SHOW_DELAY);
    },
    [show]
  );

  // Place the bubble before the browser paints it, and again whenever the
  // content changes while open (the stage tooltip updates as you click).
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const tip = tipRef.current;
    if (!open || !anchor || !tip) return;
    const r = anchor.getBoundingClientRect();
    const p = placeTooltip(
      { left: r.left, top: r.top, width: r.width, height: r.height },
      { width: tip.offsetWidth, height: tip.offsetHeight },
      { width: document.documentElement.clientWidth, height: window.innerHeight },
      pointerX.current
    );
    tip.style.left = `${p.left}px`;
    tip.style.top = `${p.top}px`;
    tip.dataset.side = p.side;
    if (arrowRef.current) arrowRef.current.style.left = `${p.arrowX - 4}px`;
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    document.addEventListener("dragstart", hide, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      document.removeEventListener("dragstart", hide, true);
    };
  }, [open, hide]);

  useEffect(
    () => () => {
      hide();
      if (hideCurrent === hide) hideCurrent = null;
    },
    [hide]
  );

  const child = Children.only(children);
  const p = child.props;
  const described = [p["aria-describedby"], open ? id : null].filter(Boolean).join(" ");

  const handlers: TriggerProps = {
    "data-tip": "",
    "aria-describedby": described || undefined,
    onPointerOver: (e: PointerEvent<HTMLElement>) => {
      p.onPointerOver?.(e);
      if (e.pointerType === "touch") return;
      // A tooltip inside this one (a cell inside a row link) wins while the
      // pointer is over it.
      if ((e.target as Element).closest("[data-tip]") !== e.currentTarget) {
        hide();
        return;
      }
      pointerX.current = e.clientX;
      schedule(e.currentTarget);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      p.onPointerMove?.(e);
      if (!openRef.current && e.pointerType !== "touch") pointerX.current = e.clientX;
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      p.onPointerLeave?.(e);
      hide();
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      p.onPointerDown?.(e);
      if (!keepOnClick || e.pointerType === "touch") hide();
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      p.onFocus?.(e);
      if (e.target !== e.currentTarget) return;
      let keyboard = false;
      try {
        keyboard = e.currentTarget.matches(":focus-visible");
      } catch {
        /* very old browser: treat as pointer focus */
      }
      if (!keyboard) return;
      pointerX.current = null;
      schedule(e.currentTarget);
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      p.onBlur?.(e);
      hide();
    },
  };
  // Re-rendered as JSX rather than cloneElement: same element type and props
  // (ref included, a plain prop in React 19) with the handlers layered on.
  const Trigger = child.type as ElementType;

  return (
    <>
      <Trigger {...p} {...handlers} />
      {open &&
        createPortal(
          <div
            ref={tipRef}
            id={id}
            role="tooltip"
            data-side="top"
            className="group/tip pointer-events-none fixed left-0 top-0 z-[200] w-max max-w-[min(20rem,calc(100vw-16px))] rounded-md border border-border bg-card-bg px-2.5 py-1.5 text-left font-sans text-xs font-normal normal-case tracking-normal leading-snug text-foreground whitespace-pre-line shadow-lg shadow-black/40 motion-safe:animate-[tip-in_120ms_ease-out]"
          >
            {content}
            <span
              ref={arrowRef}
              aria-hidden
              className="absolute h-2 w-2 rotate-45 border-border bg-card-bg group-data-[side=top]/tip:-bottom-[5px] group-data-[side=top]/tip:border-r group-data-[side=top]/tip:border-b group-data-[side=bottom]/tip:-top-[5px] group-data-[side=bottom]/tip:border-l group-data-[side=bottom]/tip:border-t"
            />
          </div>,
          document.body
        )}
    </>
  );
}

/**
 * Label and value pairs with an optional footnote, for the number-heavy
 * tooltips (cost, time, tasks), so the figures line up instead of running on.
 */
export function TipTable({
  rows,
  note,
}: {
  rows: Array<[ReactNode, ReactNode]>;
  note?: ReactNode;
}) {
  return (
    <span className="block">
      <span className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">
        {rows.map(([label, value], i) => (
          <span key={i} className="contents">
            <span className="text-muted">{label}</span>
            <span className="text-right font-mono text-foreground">{value}</span>
          </span>
        ))}
      </span>
      {note && (
        <span className="mt-1.5 block border-t border-border/60 pt-1.5 text-[11px] text-muted">
          {note}
        </span>
      )}
    </span>
  );
}
