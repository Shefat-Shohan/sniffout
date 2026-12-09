export const money = (cents: number): string =>
  "$" + (cents / 100).toLocaleString("en-US", { maximumFractionDigits: cents % 100 ? 2 : 0 });

export const dateLabel = (iso: string | null | undefined): string =>
  iso ? new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";

export const cleanName = (name: string): string => name;

export const pct = (n: number | null): string => (n === null ? "" : `${n}%`);

export const year = (): number => new Date().getFullYear();

/** The year the page's prices are for: next year from December on, as search titles go. */
export const pageYear = (now = new Date()): number => (now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear());
