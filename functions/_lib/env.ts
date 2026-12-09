// Everything the Pages Functions read from Cloudflare settings (secrets) or .dev.vars locally.
export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  SITE_URL?: string;
  METRO_SLUG?: string;
  // Email (Resend)
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  OPS_EMAIL?: string;
  POSTAL_ADDRESS?: string;
  // One-tap check-in links
  CHECKIN_SECRET?: string;
  // Generative search (OpenAI, on our key)
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  // Stripe
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_MONTHLY?: string;   // $39 a month
  STRIPE_PRICE_YEARLY?: string;    // $390 a year
  STRIPE_PRICE_FOUNDING?: string;  // $29 a month, first 50 trainers per metro
  // Error reporting (Sentry). Also read by the site build for the browser loader.
  PUBLIC_SENTRY_DSN?: string;
}
