// Severity routing now lives in site/src/lib/severity.ts so the /match page can show the same fixed
// notices live in the browser. Re-exported here so the Functions and their tests keep one import path.
export * from "../../site/src/lib/severity.ts";
