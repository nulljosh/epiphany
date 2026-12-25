// New Pilots filings as browser notifications, checked while Epiphany is open. Mirrors AlertWatcher.swift.
// ponytail: polling from the page, not Web Push. A closed tab hears nothing.
import { useVisibilityPolling } from './useVisibilityPolling';

export const FILING_ALERTS_KEY = 'epiphany_filing_alerts';
const SEEN_KEY = 'epiphany_filings_seen';

// Android browsers have Notification but refuse to show one from a page, so no switch there.
export const canNotify = () => typeof Notification !== 'undefined' && !/Android/i.test(navigator.userAgent);
export const filingAlertsOn = () => {
  try { return canNotify() && Notification.permission === 'granted' && localStorage.getItem(FILING_ALERTS_KEY) === '1'; } catch { return false; }
};

const readSeen = () => {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || {}; } catch { return {}; }
};

// Records the filings already out, so only later ones notify. An investor missing from a partial
// answer keeps their old record.
export function rememberFilings(pilots) {
  const seen = readSeen();
  for (const p of pilots) seen[p.id] = p.filing;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* private mode */ }
}

// Investors whose filing changed. One with no record yet is a first sight, not news.
export function newFilings(pilots, seen) {
  return pilots.filter(p => seen[p.id] && seen[p.id] !== p.filing);
}

export async function checkFilings() {
  if (!filingAlertsOn()) return;
  try {
    const r = await fetch('/api/pilots');
    if (!r.ok) return;
    const { pilots = [] } = await r.json();
    for (const p of newFilings(pilots, readSeen())) {
      new Notification(`${p.name}: new filing`, { body: `See the latest top holdings of ${p.fund} in Portfolio.`, tag: `filing-${p.id}`, icon: '/icon-192.svg' });
    }
    rememberFilings(pilots);
  } catch { /* offline: the next check tries again */ }
}

export function useFilingAlerts() {
  useVisibilityPolling(checkFilings, 60 * 60 * 1000);
}
