# Security Policy

## Overview

X Unfollower is a client-side Chrome extension that runs entirely in your browser. It does **NOT** transmit any data to external servers.

## What This Extension Accesses

| Data | Purpose | Sent Externally? |
|---|---|---|
| `ct0` cookie (CSRF token) | Authenticate API requests to x.com | **No** — only sent to x.com |
| `twid` cookie (User ID) | Identify your account | **No** — only used locally |
| Session cookies | Make authenticated requests | **No** — only sent to x.com |
| Following list data | Display in the UI | **No** — cached locally via `chrome.storage` |

## What This Extension Does NOT Do

- Does NOT collect or transmit personal data to any third party
- Does NOT store passwords or login credentials
- Does NOT modify your X.com session or cookies
- Does NOT inject ads or tracking scripts
- Does NOT make requests to any domain other than `x.com` and `twitter.com`
- Does NOT use `eval()`, `Function()`, or any dynamic code execution
- Does NOT require any permissions beyond what's strictly necessary

## Permissions Explained

| Permission | Why It's Needed |
|---|---|
| `storage` | Save settings, whitelist, and cached following data locally |
| `activeTab` | Detect the active X.com tab to extract auth tokens |
| `tabs` | Find all open X.com tabs for connection |
| `scripting` | Inject content script into existing X.com tabs on install |
| `sidePanel` | Open the extension as a sidebar |
| `host_permissions: x.com, twitter.com` | Make API calls to X's internal endpoints |

## Security Audit

This extension has been audited for:
- [x] No data exfiltration
- [x] No remote code execution
- [x] No external network requests (all traffic goes to x.com only)
- [x] No obfuscated code
- [x] No excessive permissions
- [x] No insecure token storage (tokens held in memory only, never persisted)
- [x] No account takeover vectors

## Reporting a Vulnerability

If you discover a security vulnerability, please:

1. **Do NOT** open a public issue
2. Contact [@KysooG on X](https://x.com/KysooG) via DM
3. Include a description of the vulnerability and steps to reproduce

I will respond within 48 hours and work on a fix promptly.

## Verify It Yourself

This extension is fully open-source. You can:

1. Read every line of code before installing
2. Use Chrome DevTools to monitor all network requests
3. Check `chrome://extensions` to review permissions
4. Run the extension in an isolated Chrome profile for testing
