/**
 * Where the server's `/api` lives. The website and desktop use their own origin. The Android app (Vite mode
 * `android`) has no server of its own: it uses `VITE_SERVER_URL` when the build sets one (native HTTP, no CORS), and
 * otherwise stays on its own origin, where every `/api` call fails and the app runs offline.
 */
const PHONE_SERVER: string | undefined = import.meta.env.MODE === 'android' ? import.meta.env.VITE_SERVER_URL : undefined;

export const API_BASE = PHONE_SERVER ? PHONE_SERVER.replace(/\/$/, '') : window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '');
