export const money = (cents: number): string =>
  "$" + (cents / 100).toLocaleString("en-US", { maximumFractionDigits: cents % 100 ? 2 : 0 });

export const dateLabel = (iso: string | null | undefined): string =>
  iso ? new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";

export const cleanName = (name: string): string => name;

export const pct = (n: number | null): string => (n === null ? "" : `${n}%`);

export const year = (): number => new Date().getFullYear();

/** The year the page's prices are for: next year from December on, as search titles go. */
export const pageYear = (now = new Date()): number => (now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear());

/** Two-letter monogram for a business without a photo ("[Sample] Birch Bark" -> "BB"). */
export const initials = (name: string): string =>
  name.replace(/^\[Sample\]\s*/, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

const AVATAR_COLOURS = ["#1f5c4a", "#e07a3f", "#3c6e91", "#8a5a9e", "#b8733a", "#2f8a6c"];
/** A stable colour per trainer, so a monogram looks the same on every page. */
export const avatarColour = (key: string): string => {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLOURS[h % AVATAR_COLOURS.length];
};
