[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20Me-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/zaazu)


# Gemini Usage Monitor

A userscript for **Tampermonkey** and **Violentmonkey** that integrates your Gemini plan usage limits (**Session** 5-hour limit and **Weekly** limit) into a slim, native-styled bar directly underneath the chat input box on `gemini.google.com`.

![Close-up of the Gemini Usage Monitor bar beneath the chat input box](https://raw.githubusercontent.com/Zaazu/Gemini-Usage-Monitor/main/assets/screenshot-bar.png)

> **Fork notice:** This project is a heavily modified fork of [ZeroCool22/Gemini-HUD-Limit-Monitor](https://github.com/ZeroCool22/Gemini-HUD-Limit-Monitor) ([original Greasy Fork listing](https://greasyfork.org/es/scripts/608166-gemini-hud-limit-monitor)), licensed under the MIT License. See [What changed from upstream](#what-changed-from-upstream) below.

![Full Gemini page showing the usage bar integrated at the bottom](https://raw.githubusercontent.com/Zaazu/Gemini-Usage-Monitor/main/assets/screenshot-full.png)

## Features

- **Native inline bar:** Docks directly below the chat input box instead of floating over the page, inherits Gemini's native CSS design tokens (light and dark theme aware), and matches the input box width automatically via `ResizeObserver`.
- **Session and weekly limits at a glance:** Shows animated progress bars, percentages, and live reset countdowns (for example `↻ 4h 40m` and `↻ 6d 1h`) that tick every 30 seconds. Hovering either meter displays the full reset time and last-seen timestamp.
- **Threshold highlights:** Progress bars shift to yellow at `80%` and red at `100%`.
- **Automatic and manual refreshing:**
  - Fetches `/usage` silently in the background via SSR HTML parsing, with an automatic background-tab fallback if needed.
  - Refreshes automatically after Gemini finishes generating a response.
  - Refreshes automatically when a session or weekly reset countdown reaches zero.
  - Refreshes every 5 minutes while the tab is visible, when returning to the tab, or on demand with the `⟳` button.
- **Stale-regression protection:** Ignores older or lower cached percentages within the same active reset window so values never jump backward.
- **Cross-tab sync:** Shares the latest usage state across open Gemini tabs using `GM_addValueChangeListener` and `localStorage`.
- **Lightweight and safe:** Uses Shadow DOM with zero `innerHTML` calls (CSP and Trusted Types compatible), scoped observers with zero overhead during token streaming, and automatic English/Spanish localization matching Gemini's interface language.
- **Cleaner footer:** Hides Gemini's `hallucination-disclaimer` below the input box so the usage bar sits cleanly in its place.

## What changed from upstream

Compared to [ZeroCool22/Gemini-HUD-Limit-Monitor](https://github.com/ZeroCool22/Gemini-HUD-Limit-Monitor), this fork completely reworks the UI and runtime architecture:

- Replaced the draggable floating overlay (along with its zoom, opacity, minimize, and emoji controls) with a slim, pill-shaped bar embedded directly inside Gemini's `input-container` using Gemini's own design tokens.
- Added responsive width matching (`ResizeObserver`) and compact wrapping on narrow viewports (`<= 580px`).
- Switched from static reset timestamps to live ticking countdowns (`↻ Xh Ym` / `↻ Xd Yh`) with automatic refresh when a reset window expires.
- Added stale-window regression protection so delayed or cached scrapes cannot overwrite newer usage data within the same reset window.
- Replaced broad DOM watching with scoped observers (`input-container`, direct-child route containers, and History API hooks) to avoid overhead during streaming responses.
- Restricted injection to top-level frames (`@noframes`) and removed the `GM_addStyle` dependency.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) in your browser.
2. Install **Gemini Usage Monitor** from either source:
   - [**Install from Greasy Fork**](https://greasyfork.org/en/scripts/612679-gemini-usage-monitor) (recommended for automatic updates)
   - [**Install directly from GitHub (`gemini-usage-monitor.user.js`)**](https://github.com/Zaazu/Gemini-Usage-Monitor/releases/latest/download/gemini-usage-monitor.user.js)
3. Open [gemini.google.com](https://gemini.google.com/). The usage bar will appear beneath the chat input box and populate automatically.

## Credits

- Original script and concept by **ZeroCool22**: [Gemini-HUD-Limit-Monitor](https://github.com/ZeroCool22/Gemini-HUD-Limit-Monitor) ([Greasy Fork](https://greasyfork.org/es/scripts/608166-gemini-hud-limit-monitor))
- Redesign and fork maintenance by **Zaazu**

## License

Licensed under the [MIT License](LICENSE).
