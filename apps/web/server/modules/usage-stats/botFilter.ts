const BOT_RE = new RegExp(
  [
    'bot', 'crawl', 'spider', 'slurp', 'scrape', 'preview', 'headless', 'phantom', 'lighthouse',
    'monitor', 'uptime', 'pingdom', 'check', 'facebookexternalhit', 'whatsapp', 'telegram',
    'curl', 'wget', 'python', 'java/', 'okhttp', 'libwww', 'httpclient', 'axios', 'node-fetch',
    'undici', 'go-http', 'postman', 'insomnia', 'feed', 'fetch', 'validator', 'archive',
  ].join('|'),
  'i',
);

/** True for empty/very short user agents and common bot, crawler, preview, headless and http-library agents. */
export function isBot(ua: string | undefined): boolean {
  if (!ua || ua.trim().length < 10) return true;
  return BOT_RE.test(ua);
}

export function deviceOf(ua: string): 'phone' | 'tablet' | 'computer' {
  if (/ipad|tablet|kindle|silk|playbook/i.test(ua)) return 'tablet';
  if (/android/i.test(ua) && !/mobile/i.test(ua)) return 'tablet';
  if (/iphone|ipod|android|mobile|windows phone|blackberry|opera mini/i.test(ua)) return 'phone';
  return 'computer';
}
