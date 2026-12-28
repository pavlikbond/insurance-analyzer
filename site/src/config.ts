// Build-time settings. Set these as env vars in Render (static site) so the page matches the app.
const env = import.meta.env;

/** Where the React app lives, e.g. https://app.example.com or the onrender.com URL. No trailing slash. */
export const APP_URL = (env.PUBLIC_APP_URL || "http://localhost:5173").replace(/\/$/, "");
export const REVIEW_PRICE = Number(env.PUBLIC_REVIEW_PRICE_CENTS || 25000) / 100;
export const CALL_PRICE = Number(env.PUBLIC_CALL_PRICE_CENTS || 10000) / 100;
export const TURNAROUND = env.PUBLIC_TURNAROUND_TEXT || "3–5 business days";
export const SITE_NAME = "Insurance Analyzer";

export const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
