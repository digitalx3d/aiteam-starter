// Client-safe team directory for chat rendering: display names, avatar files
// and accent colours, keyed by the stable persona slug. The live chat bubbles
// and the archived-conversation view both read this, so a teammate looks the
// same in both places. Colour names map to Tailwind classes in agent-avatar.tsx.
//
// "owner" is the stable internal slug for the owner. Their display name comes
// from the owner-name config (useOwner), so it is not stored here.

export interface ChatTeamMember {
  slug: string;
  full: string;
  first: string;
  color: string;
  imageUrl: string;
}

const MEMBERS: Record<string, Omit<ChatTeamMember, "slug" | "first">> = {
  owner: { full: "Owner", color: "purple", imageUrl: "/avatars/owner.webp" },
  claude: { full: "Claude Von Braun", color: "cyan", imageUrl: "/avatars/claude.webp" },
  maya: { full: "Maya Solo", color: "blue", imageUrl: "/avatars/maya.webp" },
  devin: { full: "Devin McClane", color: "green", imageUrl: "/avatars/devin.webp" },
  casey: { full: "Casey Ripley", color: "yellow", imageUrl: "/avatars/casey.webp" },
};

/** Persona slugs that are teammates (everyone but the owner). */
export const TEAM_SLUGS = Object.keys(MEMBERS).filter((s) => s !== "owner");

/** Normalise a name or slug ("Devin", "casey", "Claude Von Braun") to a slug,
 *  or null when it is not a known teammate. */
export function teamSlug(name: string): string | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  if (n === "cvb" || n === "von braun") return "claude";
  if (MEMBERS[n]) return n;
  for (const [slug, m] of Object.entries(MEMBERS)) {
    if (slug === "owner") continue;
    const full = m.full.toLowerCase();
    if (full === n || full.split(" ")[0] === n) return slug;
  }
  return null;
}

/** Display info for a slug. Unknown slugs fall back to Claude's look with the
 *  slug itself as the name, which is what the live chat has always done. */
export function teamMember(slug: string): ChatTeamMember {
  const key = teamSlug(slug) ?? slug.toLowerCase();
  const m = MEMBERS[key];
  if (m) return { slug: key, first: m.full.split(" ")[0], ...m };
  const label = key.charAt(0).toUpperCase() + key.slice(1);
  return { ...MEMBERS.claude, slug: key, full: label, first: label };
}

// Accent text and border classes per colour, written out literally so the
// Tailwind compiler sees them. The dark shades clear 4.5:1 on the dashboard's
// #4d4d4d base (rose needs the 200 shade to get there).
const ACCENT_TEXT: Record<string, string> = {
  blue: "text-blue-700 dark:text-blue-300",
  green: "text-emerald-700 dark:text-emerald-300",
  yellow: "text-amber-700 dark:text-amber-300",
  red: "text-rose-700 dark:text-rose-200",
  purple: "text-violet-700 dark:text-violet-300",
  orange: "text-orange-700 dark:text-orange-300",
  pink: "text-pink-700 dark:text-pink-300",
  teal: "text-teal-700 dark:text-teal-300",
  cyan: "text-cyan-700 dark:text-cyan-300",
};

const ACCENT_BORDER: Record<string, string> = {
  blue: "border-l-blue-500",
  green: "border-l-emerald-500",
  yellow: "border-l-amber-500",
  red: "border-l-rose-500",
  purple: "border-l-violet-500",
  orange: "border-l-orange-500",
  pink: "border-l-pink-500",
  teal: "border-l-teal-500",
  cyan: "border-l-cyan-500",
};

// Same colours on the right edge, for the owner's right-aligned bubble.
const ACCENT_BORDER_RIGHT: Record<string, string> = {
  blue: "border-r-blue-500",
  green: "border-r-emerald-500",
  yellow: "border-r-amber-500",
  red: "border-r-rose-500",
  purple: "border-r-violet-500",
  orange: "border-r-orange-500",
  pink: "border-r-pink-500",
  teal: "border-r-teal-500",
  cyan: "border-r-cyan-500",
};

export function accentTextClass(color: string): string {
  return ACCENT_TEXT[color] ?? ACCENT_TEXT.cyan;
}

export function accentBorderClass(color: string): string {
  return ACCENT_BORDER[color] ?? ACCENT_BORDER.cyan;
}

export function accentBorderRightClass(color: string): string {
  return ACCENT_BORDER_RIGHT[color] ?? ACCENT_BORDER_RIGHT.cyan;
}
