/**
 * X Unfollower — Content Script
 * Injected on x.com / twitter.com pages.
 * Extracts authentication tokens and the logged-in user's ID,
 * then forwards them to the background service worker.
 */

(function () {
  'use strict';

  // Avoid running multiple times
  if (window.__xUnfollowerInjected) return;
  window.__xUnfollowerInjected = true;

  // ─── Cookie Helpers ─────────────────────────────────────────────────────
  function getCookieRaw(name) {
    // Returns the raw cookie value WITHOUT decoding
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? match[1] : null;
  }

  function getCookieDecoded(name) {
    const raw = getCookieRaw(name);
    if (!raw) return null;
    try { return decodeURIComponent(raw); } catch (e) { return raw; }
  }

  // ─── Token Extraction ───────────────────────────────────────────────────
  function extractTokens() {
    const csrf = getCookieRaw('ct0');
    // X uses a fixed bearer token for logged-in sessions
    const bearer = 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs=1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
    const cookie = document.cookie;

    if (!csrf) return null;
    return { csrf, bearer, cookie };
  }

  // ─── User ID Extraction ─────────────────────────────────────────────────
  function extractUserId() {
    // Method 1: from twid cookie (RAW — still URL-encoded as u%3D<id>)
    const twidRaw = getCookieRaw('twid');
    if (twidRaw) {
      // Raw form: u%3D1234567890
      const matchEncoded = twidRaw.match(/u%3D(\d+)/i);
      if (matchEncoded) return matchEncoded[1];
      // Decoded form: u=1234567890
      const matchDecoded = twidRaw.match(/u=(\d+)/);
      if (matchDecoded) return matchDecoded[1];
    }

    // Method 2: from twid cookie decoded
    const twidDecoded = getCookieDecoded('twid');
    if (twidDecoded) {
      const match = twidDecoded.match(/u=(\d+)/);
      if (match) return match[1];
    }

    // Method 3: scan ALL cookies for patterns containing user ID
    const allCookies = document.cookie;
    // Look for twid anywhere in cookie string
    const twidMatch = allCookies.match(/twid=u(?:%3D|=)(\d+)/i);
    if (twidMatch) return twidMatch[1];

    // Method 4: from the page's React state / __NEXT_DATA__
    try {
      const nextData = document.getElementById('__NEXT_DATA__');
      if (nextData) {
        const json = JSON.parse(nextData.textContent);
        const uid = json?.props?.pageProps?.viewer?.id_str;
        if (uid) return uid;
      }
    } catch (e) { /* ignore */ }

    // Method 5: from the page's meta tags or inline scripts
    try {
      const scripts = document.querySelectorAll('script[type="application/json"]');
      for (const script of scripts) {
        const text = script.textContent;
        if (text.includes('"id_str"') || text.includes('"rest_id"')) {
          const idMatch = text.match(/"(?:id_str|rest_id)"\s*:\s*"(\d+)"/);
          if (idMatch) return idMatch[1];
        }
      }
    } catch (e) { /* ignore */ }

    // Method 6: intercept from XHR responses (look at cookies one more time with different pattern)
    const cookieMatch = allCookies.match(/(?:^|; )twid="?u(?:%3D|=)(\d+)"?/i);
    if (cookieMatch) return cookieMatch[1];

    return null;
  }

  // ─── Send tokens to background ──────────────────────────────────────────
  function sendTokens() {
    const tokens = extractTokens();
    const userId = extractUserId();

    console.log('[X Unfollower] Token check:', {
      hasCsrf: !!tokens?.csrf,
      hasUserId: !!userId,
    });

    if (tokens && userId) {
      tokens.userId = userId;
      chrome.runtime.sendMessage({ type: 'AUTH_TOKENS', tokens }, () => {
        if (chrome.runtime.lastError) { /* popup not open yet, that's fine */ }
      });
      return true;
    }
    return false;
  }

  // Send immediately
  if (!sendTokens()) {
    // If failed, retry a few times with delays (page might still be loading)
    let retries = 0;
    const retryInterval = setInterval(() => {
      retries++;
      if (sendTokens() || retries >= 10) {
        clearInterval(retryInterval);
      }
    }, 2000);
  }

  // Periodic refresh (tokens may rotate)
  setInterval(sendTokens, 30000);

  // Also respond to direct requests from popup
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'REQUEST_TOKENS') {
      const tokens = extractTokens();
      const userId = extractUserId();
      if (tokens && userId) {
        tokens.userId = userId;
        sendResponse({ ok: true, tokens });
      } else {
        sendResponse({
          ok: false,
          error: 'Not logged in or tokens not found',
        });
      }
    }
  });
})();
