import { describe, expect, it } from 'vitest';
import { deviceOf, isBot } from '../botFilter.js';

const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';
const ANDROID_TAB = 'Mozilla/5.0 (Linux; Android 14; SM-X900) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';

describe('isBot', () => {
  it('rejects empty and short agents', () => {
    expect(isBot(undefined)).toBe(true);
    expect(isBot('')).toBe(true);
    expect(isBot('abc')).toBe(true);
  });
  it.each([
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'curl/8.4.0 something',
    'python-requests/2.31.0',
    'Mozilla/5.0 HeadlessChrome/120.0 Safari/537.36',
    'Slackbot-LinkExpanding 1.0',
    'UptimeRobot/2.0 monitor',
  ])('flags %s', (ua) => expect(isBot(ua)).toBe(true));
  it('passes real browsers', () => {
    for (const ua of [CHROME, IPHONE, IPAD, ANDROID_PHONE]) expect(isBot(ua)).toBe(false);
  });
});

describe('deviceOf', () => {
  it('classifies', () => {
    expect(deviceOf(CHROME)).toBe('computer');
    expect(deviceOf(IPHONE)).toBe('phone');
    expect(deviceOf(ANDROID_PHONE)).toBe('phone');
    expect(deviceOf(IPAD)).toBe('tablet');
    expect(deviceOf(ANDROID_TAB)).toBe('tablet');
  });
});
