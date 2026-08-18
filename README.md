# AVSAge-SwoopShield Chrome Extension

**Author:** Ashish Verma (vermax@arise.com)

## Description

A Chrome extension that conditionally hides Swoop dashboard table elements based on search term validation. The extension only reveals matching records when the user searches with a supported identifier (phone, job ID, or case ID), and keeps results hidden for blank/invalid search.

## Features

- **Automatic Element Hiding**: Hides 7 dashboard table divs by default
- **Blank Search Lockdown**: Keeps all target dashboard sections hidden when search is empty
- **Phone Validation**: Recognizes US phone numbers in multiple formats
- **Job/Case ID Support**: Accepts both labeled and direct Job ID / Case ID patterns
- **Row-Level Filtering**: Shows only matching rows for the current search term
- **Real-time Monitoring**: Continuously watches for search term and DOM changes

## Installation

### Load as Unpacked Extension (Developer Mode)

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable "Developer mode" using the toggle in the top-right corner
3. Click "Load unpacked"
4. Select the `AgeAVS-SwoopShield` folder
5. The extension will now be active

## How It Works

### Target Website
- Runs on:
  - `https://app.joinswoop.com/dashboard*`
  - `http://localhost:3000/*`

### Hidden Elements (by ID)
The extension hides the following div elements:
- `dashboardTable-Drafts`
- `dashboardTable-Scheduled`
- `dashboardTable-Pending`
- `dashboardTable-InProgress`
- `dashboardTable-Escalations`
- `dashboardTable-Monitoring`
- `dashboardTable-Done`

### Search Term Detection
The extension reads search term from common search inputs and framework-rendered search containers (including `<div role="searchterm">` fallback).

**Valid formats include:**
- `(555) 123-4567`
- `555-123-4567`
- `555.123.4567`
- `5551234567`
- `1-555-123-4567`
- `+1 (555) 123-4567`

**Validation rules:**
- 10 digits = valid US phone number
- 11 digits starting with "1" = valid US phone number with country code
- Job ID must be numeric and exactly 9 or 10 digits (example: `912345678`, `1012345678`)
- Case ID must be exact format `C` + 8 digits (example: `C94257618`)
- All other formats = invalid (divs remain hidden)

### Behavior
- **Default / Blank Search**: All target divs are hidden
- **With Valid Phone / Job ID / Case ID**: Target divs are shown, then filtered so only matching rows remain visible
- **With Invalid Search**: All target divs remain hidden
- The extension continuously monitors for changes and updates visibility in real-time

## Technical Details

- **Manifest Version**: 3
- **Permissions**: None (uses host_permissions only)
- **Host Permissions**: `https://app.joinswoop.com/*`, `http://localhost:3000/*`
- **Content Script**: Runs at `document_end`
- **Monitoring Method**: MutationObserver + polling fallback (500ms)

## Files

- `manifest.json` - Extension configuration
- `content.js` - Main content script logic
- `README.md` - This file
- `icon16.png`, `icon48.png`, `icon128.png` - Extension icons (need to be added)

## Notes

- You'll need to add icon files (16x16, 48x48, and 128x128 pixels) or remove the icons section from the manifest.json
- The extension uses both MutationObserver and periodic polling to ensure reliable detection
- All phone number validation is done client-side for performance

## Support

For issues or questions, contact Keith Myers at KMyers@Arise.com
