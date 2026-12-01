/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** e.g. https://<project ref>.supabase.co. Leave unset to run without sign-in or sync. */
  readonly VITE_SUPABASE_URL?: string;
  /** The project's publishable (or legacy anon) key. Safe to ship to browsers; RLS protects data. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
