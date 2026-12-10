// After sign-out, no copy of the app in this browser may still look signed in.
// 1. Other open tabs: sign-out tells them, and they sign out too.
// 2. Back button: the browser can bring back an older copy of a page from its
//    back/forward cache, with the old sign-in still in memory. Such a page
//    reloads, so it asks the server again and shows sign-in if the session ended.

import { setAccessToken } from '../api/token.ts';

const CHANNEL_NAME = 'devtrack-auth';
const SIGNED_OUT = 'signed-out';

// One channel per tab. A tab does not receive its own messages on it, so the tab
// that signs out is not signed out a second time.
let channel: BroadcastChannel | null = null;

interface PageLocation {
  pathname: string;
  assign(url: string): void;
  reload(): void;
}

interface PageWindow {
  location: PageLocation;
  addEventListener(type: 'pageshow', listener: (event: Event) => void): void;
  removeEventListener(type: 'pageshow', listener: (event: Event) => void): void;
}

// Forget the token here and open the login page.
export function signOutHere(location: PageLocation): void {
  setAccessToken(null);
  if (location.pathname !== '/login') {
    location.assign('/login');
  }
}

// Called by logout(): tell the other tabs.
export function announceSignOut(): void {
  channel?.postMessage(SIGNED_OUT);
}

// Started once in main.tsx. Returns a function that stops watching (for tests).
export function watchForSignOut(win: PageWindow = window): () => void {
  const onPageShow = (event: Event) => {
    if ((event as PageTransitionEvent).persisted) {
      win.location.reload();
    }
  };
  win.addEventListener('pageshow', onPageShow);

  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent) => {
      if (event.data === SIGNED_OUT) {
        signOutHere(win.location);
      }
    };
  }

  return () => {
    win.removeEventListener('pageshow', onPageShow);
    channel?.close();
    channel = null;
  };
}
