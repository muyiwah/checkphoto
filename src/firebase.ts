/**
 * Firebase bootstrap: app, App Check (reCAPTCHA Enterprise / Fraud Defense; debug token on localhost)
 * and the AI Logic instance (Gemini Developer API backend).
 *
 * Config comes from Vite env vars (see `.env.example`). The web config is
 * public by design; App Check is what protects the AI Logic endpoint.
 */
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';

// Read each variable by name. Referring to `import.meta.env` as a whole makes Vite
// copy EVERY VITE_ value into the public bundle, including the App Check debug token.
export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};

export const CLOUD_MODEL: string = (import.meta.env.VITE_CLOUD_MODEL as string | undefined) || 'gemini-3.5-flash-lite';

/** True once `.env.local` holds a Firebase web config. */
export const isFirebaseConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);

let app: FirebaseApp | null = null;
let ai: AI | null = null;

export function getFirebase(): { app: FirebaseApp; ai: AI } {
  if (app && ai) return { app, ai };
  if (!isFirebaseConfigured) throw new Error('Firebase is not configured: copy .env.example to .env.local and fill it in.');

  app = initializeApp(firebaseConfig);

  const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY as string | undefined;
  if (siteKey) {
    // The condition is a build-time constant, so production builds drop the token entirely.
    const debug = import.meta.env.DEV ? (import.meta.env.VITE_APPCHECK_DEBUG as string | undefined) : undefined;
    if (debug && debug !== 'false') {
      // "true": the SDK makes a token and prints it in the console. A UUID: use that token
      // (kept in the git-ignored .env.local). Either way, register it in App Check → Manage debug tokens.
      (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
        debug === 'true' ? true : debug;
    }
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
  } else {
    console.warn('App Check is off: set VITE_RECAPTCHA_SITE_KEY. AI Logic calls fail once App Check is enforced.');
  }

  ai = getAI(app, { backend: new GoogleAIBackend() });
  return { app, ai };
}
