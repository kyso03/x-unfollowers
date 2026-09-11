# Changelog

All notable changes to this project will be documented in this file.

## [1.2.0] - 2026-09-11

### Added
- **Interaction protection** — optionally scans your replies, mentions, likes & DMs and auto-locks those accounts out of the unfollow list (opt-in in Settings)
- **Search box** to find any account by name or @handle
- **Combined filter chips** (Inactive · No tweets · Non-mutual · Verified · Interacted) that stack with AND logic — e.g. "inactive AND non-mutual" in one view
- **Re-follow / undo** — a history of unfollowed accounts with one-click follow-back
- **Daily unfollow cap** (default 200) that pauses the batch to reduce account-restriction risk
- **Light / dark theme** toggle
- Per-row whitelist star and "open profile" shortcut, plus verified badges and a "Select all visible" action

### Changed
- Batch unfollow now persists its queue/progress to storage and resumes automatically if the service worker is suspended (large batches no longer stall silently)
- Auth tokens are cached so the worker stays authenticated across restarts

### Fixed
- Bounded exponential backoff with a max-retry limit on 429s (was unbounded recursion)
- Auth failures during a batch now pause and prompt to reconnect instead of burning through the queue

## [1.1.0] - 2026-03-16

### Changed
- Switched from GraphQL to REST v1.1 API (much more stable — no more 404 errors from outdated endpoint IDs)
- Improved token extraction with multiple fallback methods
- Removed debug cookie logging from content script for better security

### Added
- Side panel support — click the icon to open as a sidebar
- Cache system — data persists when closing/reopening the extension
- Non-Mutual tab to filter accounts that don't follow you back
- "Made by @KysooG" credit in footer

### Fixed
- Fixed `twid` cookie parsing after `decodeURIComponent` (was causing "Not connected" on some setups)
- Fixed connection detection when x.com redirects to x.com/home

## [1.0.0] - 2026-03-15

### Added
- Initial release
- Load following list with pagination
- Inactive account detection (no tweets / last activity > X days)
- Mutual follow check
- Batch unfollow with configurable random delays
- Pause/Cancel during unfollow
- Whitelist protection
- CSV export
- Dark theme matching X.com UI
- Settings modal for delay and threshold configuration
- Confirmation dialog with safety warning before unfollow
