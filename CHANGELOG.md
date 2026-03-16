# Changelog

All notable changes to this project will be documented in this file.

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
