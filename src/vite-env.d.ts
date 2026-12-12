/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** e.g. https://<project ref>.supabase.co. Leave unset to run without sign-in or sync. */
  readonly VITE_SUPABASE_URL?: string;
  /** The project's publishable (or legacy anon) key. Safe to ship to browsers; RLS protects data. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** "true" once the hosted sign-in emails use supabase/templates, which include a 6-digit code. */
  readonly VITE_AUTH_EMAIL_CODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** The tesseract.js version, which names the folder its files are served from (vite.config.ts). */
declare const __OCR_VERSION__: string;
