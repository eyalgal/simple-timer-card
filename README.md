# ⏱️ Simple Timer Card for Home Assistant

[![GitHub Release](https://img.shields.io/github/v/release/eyalgal/simple-timer-card)](https://github.com/eyalgal/simple-timer-card/releases)
[![Downloads](https://img.shields.io/github/downloads/eyalgal/simple-timer-card/total.svg)](https://github.com/eyalgal/simple-timer-card/releases)
[![Community Forum](https://img.shields.io/badge/Community-Forum-5294E2.svg)](https://community.home-assistant.io/t/simple-timer-card-a-clean-way-to-track-timers-in-home-assistant/928813)
[![Buy Me A Coffee](https://img.shields.io/badge/buy_me_a-coffee-yellow)](https://www.buymeacoffee.com/eyalgal)

<img width="1000" alt="hero image" src="https://raw.githubusercontent.com/eyalgal/simple-timer-card/main/assets/readme-hero.webp" />


A **clean timer card for Home Assistant** that shows every timer you have in
one place: native `timer.*` entities, voice satellites, Alexa, Google Home,
helpers, MQTT, or timers the card creates itself.

**Simple by default, powerful when you need it.**

---

## 🆕 New in v3

* **Do something when a timer ends.** Turn off the air purifier, set the AC to
  Cool at 72°, say a command, or announce "Laundry is done" on any speaker. Home
  Assistant runs it, even with every dashboard closed. Needs the optional
  [companion integration](https://github.com/eyalgal/simple-timer-card-integration).

  <img width="1000" alt="Setting up an action when a timer ends, and timers that will turn off a purifier and announce on a speaker" src="https://raw.githubusercontent.com/eyalgal/simple-timer-card/main/assets/release-v3-actions.png" />

* **End at a set time.** Besides Buttons and Keypad, pick the date and time a
  timer should end, such as turning the heater off at 1:15 PM or watering the
  garden tomorrow at 6:30 AM. The timer shows when it ends, and you can tap it
  to change the time. See [End time](CONFIGURATION.md#end-time).

  <img width="1000" alt="Picking an end time for a Heater off timer, the timers showing when they end, and changing a timer's end time" src="https://raw.githubusercontent.com/eyalgal/simple-timer-card/main/assets/release-v3.1-end-time.png" />

* **Every voice timer, automatically.** Voice PE and other ESPHome, Wyoming and
  VoIP satellites get Home Assistant timer lists, and the card finds them on its
  own: start, pause, extend and cancel them, or start a timer on a specific
  speaker. No custom firmware, no template sensors.
  Voice PE and other ESPHome satellites have timer lists from Home Assistant
  2026.12. Wyoming satellites are expected in 2027.1, and VoIP and phones are
  still in review ([follow the progress](https://github.com/home-assistant/core/pulls?q=is%3Apr+label%3A%22integration%3A+timer_list%22+%22Add+timer+lists+to%22+in%3Atitle)).
  Alexa, Google Home and the
  [legacy Voice PE setup](CONFIGURATION.md#-voice-pe-integration) keep working.

* **Flip-clock digits.** Two flipdown styles: vertical, with big digits in two
  rows per timer, and horizontal, in one row. Add unit labels, a progress line
  or a background fill if you like. See [Flipdown](CONFIGURATION.md#flipdown).

  <img width="1000" alt="Timers in the flipdown style, in light and dark: an Alexa timer on the Kitchen Echo, and a Heater timer that will turn off the space heater when it ends" src="https://raw.githubusercontent.com/eyalgal/simple-timer-card/main/assets/release-v3.2-flipdown.webp" />

---

## 🚀 Highlights

* **Every timer in one card**: native timers, voice satellites, Alexa, Google
  Home, helpers, MQTT, timestamps and the card's own timers
* **Actions when timers end**: devices (with a mode, temperature or level),
  commands and announcements, with the
  [companion integration](https://github.com/eyalgal/simple-timer-card-integration)
* **Three ways to set a timer**: +/- buttons, a keypad, or the time it should end
* **Auto-discovery**: voice, Alexa and Google Home timers without listing
  every device
* **Styles**: bars, fills, circles and flip-clock digits, with drain, fill or
  milestone progress
* **Simple editor**: the essentials up front, everything else under
  **Advanced**
* **Theme aware and multilingual**: English, German, Spanish, Danish, Italian,
  French, Hebrew (RTL), Polish, Dutch, Swedish, Portuguese
  (Portugal and Brazil) and Chinese (Simplified and Traditional)

---

## 📦 Installation

### Marketplace (fka HACS) (recommended)

Simple Timer Card is available in **Marketplace (fka HACS)**.

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=eyalgal&repository=simple-timer-card)

For actions when timers end, also install the
[companion integration](https://github.com/eyalgal/simple-timer-card-integration).

### Manual

1. Download `simple-timer-card.js` from the latest release
2. Copy it to `config/www`
3. Add it to Lovelace resources:

```yaml
resources:
  - url: /local/simple-timer-card.js
    type: module
```

---

## 🚦 Quick start

Just add it. Timers you start are kept in this browser, or in Home Assistant
when the [companion integration](https://github.com/eyalgal/simple-timer-card-integration)
is installed:

```yaml
type: custom:simple-timer-card
```

See every timer in your home:

```yaml
type: custom:simple-timer-card
auto_discover_timer_lists: true
auto_discover_alexa: true
auto_discover_google: true
```

> Alexa and Google Home timers can be snoozed and dismissed on the card, but
> not started or paused from it. Dismissing a Google Home timer also stops the
> speaker.

Want timers that do something when they end, and keep running with every
dashboard closed? Install the [companion integration](https://github.com/eyalgal/simple-timer-card-integration).
New cards then use it automatically; for an existing card, set:

```yaml
type: custom:simple-timer-card
storage: integration
```

Everything else, including styles, presets, pinned timers, sounds,
notifications and tap actions, is in the editor's **Advanced** mode and in
[`CONFIGURATION.md`](CONFIGURATION.md).

**Guides:** [Voice timers](CONFIGURATION.md#-voice-timers-timer-lists) ·
[Companion integration](CONFIGURATION.md#-companion-integration) ·
[Moving from MQTT](CONFIGURATION.md#-moving-from-mqtt-to-the-integration) ·
[MQTT storage](mqtt-hybrid-model.md) · Legacy:
[Voice PE](voice-pe/voice-pe.md) and
[Voice PE with ESPHome](voice-pe/voice-pe-esphome.md)

**Using an AI assistant to write your card?** Point it at
[`llms.txt`](https://raw.githubusercontent.com/eyalgal/simple-timer-card/main/llms.txt),
a short, exact summary of the options.

---

## ⬆️ Updating to v3

Nothing breaks: every v2 option means the same, and browser and MQTT storage
work as before. To use the new features:

* **Actions when timers end:** install the
  [companion integration](https://github.com/eyalgal/simple-timer-card-integration) and set **Save new timers in** to it in the
  editor. Coming from MQTT? The editor can
  [move your running timers](CONFIGURATION.md#-moving-from-mqtt-to-the-integration).
* **Voice timers:** once your speaker has a *Timers* entity on its device page
  (Voice PE and other ESPHome satellites from Home Assistant 2026.12), turn on
  **Auto-discover voice timers**. The custom-firmware Voice PE setup
  (`mode: voice_pe`, `auto_voice_pe`) then becomes legacy; see the
  [migration steps](CONFIGURATION.md#moving-from-the-legacy-voice-pe-setup).

Everything else in v3 is in the
[release notes](https://github.com/eyalgal/simple-timer-card/releases).

---

## 🔒 Security

Input validation and sanitization, safe audio URL handling, rate limiting for actions, and graceful handling of corrupted storage. See [`SECURITY.md`](SECURITY.md) for details.

---

## ❤️ Support

If you enjoy this card and want to support its development:

<a href="https://coff.ee/eyalgal" target="_blank">
  <img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="60">
</a>
