import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
for (const key of ["window", "document", "customElements", "localStorage", "HTMLElement", "Element", "Node", "CustomEvent", "Document", "CSSStyleSheet", "ShadowRoot"]) {
  globalThis[key] = dom.window[key];
}
await import("../simple-timer-card.js");
afterEach(() => localStorage.clear());
after(() => dom.window.close());

const LIST = "sensor.simple_timer_card_timers";
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeCard(config = {}, { companion = true, states = {} } = {}) {
  const card = document.createElement("simple-timer-card");
  card.setConfig(config);
  const subs = [];
  const calls = [];
  const ws = [];
  const warnings = [];
  card.addEventListener("hass-notification", (ev) => warnings.push(ev.detail.message));
  card.hass = {
    user: { id: "tester", is_admin: false },
    config: { version: "2026.11.2" },
    connection: {
      subscribeMessage(callback, message) { subs.push({ callback, message }); return Promise.resolve(() => Promise.resolve()); },
      addEventListener() {},
      removeEventListener() {},
    },
    states: {
      ...(companion ? { [LIST]: { state: "0", attributes: { friendly_name: "Simple Timer Card Timers", supported_features: 255, simple_timer_card_api: 1 } } } : {}),
      "fan.air_purifier": { state: "on", attributes: { friendly_name: "Air purifier" } },
      ...states,
    },
    services: {
      fan: {
        turn_on: { target: { entity: [{ domain: ["fan"] }] }, fields: {} },
        turn_off: { target: { entity: [{ domain: ["fan"] }] }, fields: {} },
        set_percentage: { target: { entity: [{ domain: ["fan"] }] }, fields: { percentage: { required: true } } },
        reload: { fields: {} },
      },
    },
    localize: () => "",
    callService: (...args) => { calls.push(args); return Promise.resolve(); },
    callWS: (msg) => { ws.push(msg); return Promise.resolve({ response: { [LIST]: { timer_id: "c1" } } }); },
  };
  return { card, subs, calls, ws, warnings };
}

function item(overrides = {}) {
  return { timer_id: "c1", name: null, status: "active", created_duration: 600, total_duration: 600, created_at: new Date().toISOString(), remaining: 500, action: null, metadata: {}, source: "card", ...overrides };
}

test("the companion list is a timer list that uses its own websocket and actions", async () => {
  const { card, subs, calls } = makeCard({ entities: [LIST] });
  card._updateTimers();
  await flush();
  assert.deepEqual(subs[0].message, { type: "simple_timer_card/item/subscribe", entity_id: LIST });
  subs[0].callback({ type: "timers", timers: [item()] });
  card._updateTimers();
  const [timer] = card._timers;
  assert.equal(timer.source, "timer_list");
  card._handlePause(timer);
  card._handleSnooze({ ...timer, id: "other" });
  card._lastActionTime.clear();
  card._handleRestart(timer);
  assert.deepEqual(calls.map(([domain, service, data]) => [domain, service, data.duration]), [
    ["simple_timer_card", "pause_timer", undefined],
    ["simple_timer_card", "restart_timer", "00:05:00"],
    ["simple_timer_card", "restart_timer", undefined],
  ]);
});

test("a timer that ended while no dashboard was open is dismissed, so the integration stops counting it", async () => {
  const old = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  const recent = new Date(Date.now() - 10 * 1000).toISOString();
  const feed = [
    item({ timer_id: "stale", status: "finished", remaining: 0, ended_at: old }),
    item({ timer_id: "ringing", status: "finished", remaining: 0, ended_at: recent }),
  ];
  const { card, subs, calls } = makeCard({ entities: [LIST] });
  card._updateTimers();
  await flush();
  subs[0].callback({ type: "timers", timers: feed });
  card._updateTimers();
  card._updateTimers();
  assert.deepEqual(card._timers.map((t) => t.timer_list_timer_id), ["ringing"]);
  assert.deepEqual(calls.map(([, service, data]) => [service, data.timer_id]), [["remove_timer", "stale"]], "once, and only the stale one");

  const keep = makeCard({ entities: [LIST], expire_action: "dismiss" });
  keep.card._updateTimers();
  await flush();
  keep.subs[0].callback({ type: "timers", timers: feed });
  keep.card._updateTimers();
  assert.equal(keep.card._timers.length, 2, "with expire_action: dismiss it waits for someone to dismiss it");
  assert.deepEqual(keep.calls, []);
});

test("an end time timer on the integration keeps its mark and moves its end with add or subtract time", async () => {
  const { card, subs, calls, ws } = makeCard({ entities: [LIST] });
  card._createAndSaveTimer(3600, "", { endTime: true });
  await flush();
  assert.equal(ws[0].service_data.metadata.end_time, true);
  card._updateTimers();
  await flush();
  subs[0].callback({ type: "timers", timers: [item({ remaining: 3600, metadata: { end_time: true } })] });
  card._updateTimers();
  const [timer] = card._timers;
  assert.equal(timer.end_time, true);
  card._setTimerEndTime(timer, Date.now() + 5400 * 1000);
  card._setTimerEndTime(timer, Date.now() + 1800 * 1000);
  assert.deepEqual(calls.map(([, service, data]) => [service, data.duration]),
    [["add_time", "00:30:00"], ["subtract_time", "00:30:00"]]);
});

test("a typed command becomes a companion timer, once", async () => {
  const { card, ws } = makeCard();
  card._setActionDraft({ mode: "command", command: "turn off the air purifier" });
  assert.equal(card._createAndSaveTimer(1800, ""), true);
  await flush();
  assert.equal(ws[0].domain, "simple_timer_card");
  assert.deepEqual(ws[0].target, { entity_id: LIST });
  assert.equal(ws[0].service_data.command, "turn off the air purifier");
  assert.equal(ws[0].service_data.metadata.source, "card");
  assert.equal(card._actionDraft.mode, "none");
  card._lastActionTime.clear();
  card._createAndSaveTimer(60, "");
  await flush();
  assert.equal(ws.length, 1, "a plain timer afterwards does not go to the companion");
});

test("the action list only offers actions the device supports and the card can fill in", () => {
  const climate = (features) => [{ domain: ["climate"], supported_features: features }];
  const { card } = makeCard({}, {
    states: {
      "climate.upstairs": { state: "heat_cool", attributes: { supported_features: 399, hvac_modes: ["off", "heat", "cool", "heat_cool"] } },
      "climate.basic": { state: "heat", attributes: { supported_features: 1 } },
      "cover.blinds": { state: "open", attributes: { supported_features: 15 } },
      "media_player.tv": { state: "on", attributes: { supported_features: 0x30000 | 0x180 } },
      "scene.movie": { state: "scening", attributes: {} },
      "lock.door": { state: "locked", attributes: { supported_features: 0 } },
    },
  });
  card.hass.services = {
    climate: {
      turn_on: { target: { entity: climate([256]) }, fields: {} },
      turn_off: { target: { entity: climate([128]) }, fields: {} },
      toggle: { target: { entity: climate([128, 256]) }, fields: {} },
      set_hvac_mode: { target: { entity: [{ domain: ["climate"] }] }, fields: { hvac_mode: { selector: { state: {} } } } },
      set_temperature: { target: { entity: climate([1, 2]) }, fields: { temperature: { selector: { number: {} } } } },
      set_fan_mode: { target: { entity: climate([8]) }, fields: { fan_mode: { required: true, selector: { text: {} } } } },
    },
    cover: {
      open_cover: { target: { entity: [{ domain: ["cover"], supported_features: [1] }] }, fields: {} },
      open_cover_tilt: { target: { entity: [{ domain: ["cover"], supported_features: [16] }] }, fields: {} },
    },
    media_player: {
      turn_off: { target: { entity: [{ domain: ["media_player"], supported_features: [256] }] }, fields: {} },
      browse_media: { target: { entity: [{ domain: ["media_player"], supported_features: [131072] }] }, fields: {}, response: { optional: false } },
      select_sound_mode: { target: { entity: [{ domain: ["media_player"], supported_features: [65536] }] }, fields: { sound_mode: {} } },
    },
    scene: {
      turn_on: { target: { entity: [{ domain: ["scene"] }] }, fields: {} },
      delete: { target: { entity: [{ integration: "homeassistant", domain: ["scene"] }] }, fields: {} },
    },
    lock: {
      lock: { target: { entity: [{ domain: ["lock"] }] }, fields: {} },
      open: { target: { entity: [{ domain: ["lock"], supported_features: [1] }] }, fields: {} },
    },
  };
  assert.deepEqual(card._servicesForEntity("climate.upstairs"),
    ["climate.turn_on", "climate.turn_off", "climate.toggle", "climate.set_hvac_mode", "climate.set_temperature"],
    "values the card can ask for are offered; free text (the fan mode here) is not");
  assert.deepEqual(card._servicesForEntity("climate.basic"), ["climate.set_temperature"],
    "no turn on/off support, no mode list, and no generic fallback that would do nothing");
  assert.deepEqual(card._servicesForEntity("cover.blinds"), ["cover.open_cover"], "no tilt actions without tilt");
  assert.deepEqual(card._servicesForEntity("media_player.tv"), ["media_player.turn_off"]);
  assert.deepEqual(card._servicesForEntity("scene.movie"), ["scene.turn_on"]);
  assert.deepEqual(card._servicesForEntity("lock.door"), ["lock.lock"]);
});

function valueCard() {
  const { card, ws } = makeCard({}, {
    states: {
      "climate.upstairs": { state: "heat_cool", attributes: {
        friendly_name: "Upstairs", supported_features: 3, hvac_modes: ["off", "heat", "cool", "heat_cool"],
        min_temp: 45, max_temp: 92, target_temp_low: 68, target_temp_high: 74 } },
      "cover.blinds": { state: "open", attributes: { friendly_name: "Blinds", supported_features: 4, current_position: 40 } },
      "media_player.tv": { state: "on", attributes: { friendly_name: "TV", supported_features: 4, volume_level: 0.25 } },
    },
  });
  card.hass.config.unit_system = { temperature: "°F" };
  card.hass.formatEntityState = (st, v) => ({ cool: "Cool", heat: "Heat", heat_cool: "Heat/Cool" })[v] || v;
  card.hass.services = {
    climate: {
      set_hvac_mode: { name: "Set HVAC mode", target: { entity: [{ domain: ["climate"] }] }, fields: { hvac_mode: { selector: { state: { hide_states: ["unavailable"] } } } } },
      set_temperature: { target: { entity: [{ domain: ["climate"], supported_features: [1, 2] }] }, fields: {} },
    },
    cover: { set_cover_position: { target: { entity: [{ domain: ["cover"], supported_features: [4] }] },
      fields: { position: { required: true, selector: { number: { min: 0, max: 100, unit_of_measurement: "%" } } } } } },
    media_player: { volume_set: { target: { entity: [{ domain: ["media_player"], supported_features: [4] }] },
      fields: { volume_level: { required: true, selector: { number: { min: 0, max: 1, step: 0.01 } } } } } },
  };
  return { card, ws };
}

test("actions that need a value take their choices and range from the device", () => {
  const { card } = valueCard();
  const mode = card._serviceValueSpec("climate.upstairs", "climate.set_hvac_mode");
  assert.deepEqual(mode.options.map((o) => o.value), ["off", "heat", "cool", "heat_cool"]);
  assert.equal(card._actionValueText("climate.upstairs", "climate.set_hvac_mode", { hvac_mode: "cool" }), "Cool");
  const temp = card._serviceValueSpec("climate.upstairs", "climate.set_temperature");
  assert.deepEqual([temp.min, temp.max, temp.step], [45, 92, 1]);
  assert.deepEqual(card._initialValueData(temp, "climate.upstairs"), { target_temp_low: 68, target_temp_high: 74 }, "Heat/Cool keeps a range");
  assert.equal(card._climateUsesRange(temp, "cool", "climate.upstairs"), false, "Cool uses one temperature");
  assert.equal(card._actionValueText("climate.upstairs", "climate.set_temperature", { hvac_mode: "cool", temperature: 72 }), "Cool to 72 °F");
  assert.equal(card._actionValueText("climate.upstairs", "climate.set_temperature", { target_temp_low: 68, target_temp_high: 74 }), "68–74 °F");
  assert.equal(card._serviceValueSpec("cover.blinds", "cover.set_cover_position").initial, 40, "starts at the current position");
  assert.equal(card._actionValueText("cover.blinds", "cover.set_cover_position", { position: 30 }), "30%");
  assert.equal(card._actionValueText("media_player.tv", "media_player.volume_set", { volume_level: 0.3 }), "30%", "volume shows as a percentage");
});

test("the wizard asks for the value and the timer carries it", async () => {
  const { card, ws } = valueCard();
  card._setActionDraft({ mode: "device", entity: "climate.upstairs" });
  card._openActionWizard("custom", "action");
  card._pickService("climate.set_hvac_mode");
  assert.equal(card._actionWizard.step, "value");
  card._setDraftValue({ hvac_mode: "cool" }, true);
  assert.equal(card._actionWizard, null);
  assert.equal(card._actionPillText(card._actionDraftSpec()), "Set HVAC mode: Cool · Upstairs");
  card._createAndSaveTimer(600, "");
  await flush();
  assert.deepEqual(ws[0].service_data.actions,
    [{ action: "climate.set_hvac_mode", target: { entity_id: "climate.upstairs" }, data: { hvac_mode: "cool" } }]);

  card._setActionDraft({ mode: "device", entity: "cover.blinds" });
  card._pickService("cover.set_cover_position");
  assert.deepEqual(card._actionDraft.data, { position: 40 }, "a number starts at the current value");
  assert.equal(card._actionSummary({ type: "actions", actions: [{ action: "cover.set_cover_position", target: { entity_id: ["cover.blinds"] }, data: { position: 40 } }] }),
    "Set cover position Blinds: 40%");
});

test("any device action becomes a Home Assistant action list", async () => {
  const { card, ws } = makeCard();
  assert.deepEqual(card._servicesForEntity("fan.air_purifier"), ["fan.turn_on", "fan.turn_off"]);
  card._setActionDraft({ mode: "device", entity: "fan.air_purifier", service: "fan.turn_off" });
  card._createAndSaveTimer(600, "Purifier");
  await flush();
  assert.deepEqual(ws[0].service_data.actions, [{ action: "fan.turn_off", target: { entity_id: "fan.air_purifier" } }]);
  assert.equal(ws[0].service_data.name, "Purifier");
});

test("quick actions and pinned on_finish accept devices, commands and raw actions", async () => {
  const { card, ws } = makeCard({
    device_timers: [{ entity: "fan.air_purifier" }, { command: "lock the front door", name: "Lock up" }, { entity: "bad id" }],
    pinned_timers: [{ id: "p", name: "Purifier 30m", duration: "30m", on_finish: { entity: "fan.air_purifier", service: "turn_on" } }],
  });
  const favorites = card._favoriteActions();
  assert.deepEqual(favorites.map((f) => f.key), ["fan.air_purifier:fan.turn_off", "command:lock the front door"]);
  card._handleStart(card._getPinnedTimers()[0]);
  await flush();
  assert.deepEqual(ws[0].service_data.actions, [{ action: "fan.turn_on", target: { entity_id: "fan.air_purifier" } }]);
  assert.equal(ws[0].service_data.name, "Purifier 30m");
  assert.match(ws[0].service_data.metadata.pinned_id, /:p$/);
});

test("without the companion, actions are not offered and cannot start", () => {
  const { card, ws, warnings } = makeCard({}, { companion: false });
  assert.equal(card._actionPickerEnabled(), false);
  assert.equal(card._createActionTimer(card._normalizeActionSpec({ command: "turn off the fan" }), 60000, ""), false);
  assert.equal(ws.length, 0);
  assert.equal(warnings.length, 1);
});

test("action timers are labelled with what they will do", async () => {
  const { card, subs } = makeCard({ entities: [LIST] });
  card._updateTimers();
  await flush();
  subs[0].callback({ type: "timers", timers: [
    item({ timer_id: "a", action: { type: "command", command: "turn off the lights" }, source: "voice" }),
    item({ timer_id: "b", name: "Purifier", action: { type: "actions", actions: [{ action: "fan.turn_off", target: { entity_id: ["fan.air_purifier"] } }] } }),
  ] });
  card._updateTimers();
  const byId = Object.fromEntries(card._timers.map((t) => [t.timer_list_timer_id, t]));
  assert.equal(byId.a.label, "Turn off the lights");
  assert.equal(byId.a.icon, "mdi:microphone-message");
  assert.equal(byId.a.context_label, undefined);
  assert.equal(byId.b.label, "Purifier");
  assert.equal(byId.b.context_label, "then Turn off Air purifier");
  const style = card._config.style;
  assert.match(card._getTimerRenderState(byId.b, style).timeStr, /then Turn off Air purifier$/);
  assert.doesNotMatch(card._getTimerRenderState({ ...byId.b, remaining: 0 }, style).timeStr, /then/, "an ended timer drops it");
});

test("every localized key exists in every language", () => {
  const source = readFileSync(new URL("../src/simple-timer-card.js", import.meta.url), "utf8");
  const used = new Set([...source.matchAll(/_localize\("([a-z0-9_]+)"\)/g)].map((m) => m[1]));
  const block = source.slice(source.indexOf("const TRANSLATIONS = {"), source.indexOf("\n};", source.indexOf("const TRANSLATIONS = {")));
  const languages = [...block.matchAll(/\n  ([a-z]{2}|"[a-z-]+"): \{/g)].map((m) => m[1]);
  assert.equal(languages.length, 14);
  const placeholders = (text) => [...text.matchAll(/([a-z_]+): "([^"\\]*\{[^"]*)"/g)].map(([, key, value]) => `${key}:${[...value.matchAll(/\{\w+\}/g)].sort().join()}`).sort();
  let english;
  for (const [index, lang] of languages.entries()) {
    const start = block.indexOf(`\n  ${lang}: {`);
    const end = index + 1 < languages.length ? block.indexOf(`\n  ${languages[index + 1]}: {`) : block.length;
    const text = block.slice(start, end);
    const missing = [...used].filter((key) => !new RegExp(`[\\s,{]${key}:`).test(text));
    assert.deepEqual(missing, [], `${lang} is missing keys`);
    english ||= placeholders(text);
    assert.deepEqual(placeholders(text), english, `${lang} changes a placeholder`);
  }
});

test("the wizard picks a device and action, and closing it keeps the previous choice", () => {
  const { card } = makeCard({}, { states: { "fan.bedroom": { state: "off", attributes: { friendly_name: "Air purifier" } } } });
  card._openActionWizard("horizontal", "type");
  card._setActionDraft({ mode: "device", query: "air" });
  assert.deepEqual(card._searchActionEntities("air").sort(), ["fan.air_purifier", "fan.bedroom"]);
  card._setActionDraft({ entity: "fan.air_purifier", service: "fan.turn_off", query: "" });
  card._closeActionWizard(true);
  assert.equal(card._actionWizard, null);
  assert.equal(card._actionDraftSpec().key, "fan.air_purifier:fan.turn_off");

  card._openActionWizard("horizontal", "command");
  card._setActionDraft({ mode: "command", command: "turn on the lights" });
  card._closeActionWizard(false);
  assert.equal(card._actionDraftSpec().key, "fan.air_purifier:fan.turn_off");
});

test("integration storage sends every new timer to the companion and shows its timers unlisted", async () => {
  const { card, ws, calls } = makeCard({ storage: "integration", entities: ["timer.kitchen"] },
    { states: { "timer.kitchen": { state: "idle", attributes: { friendly_name: "Kitchen" } } } });
  card._updateTimers();
  assert.ok(card._knownTimerLists.includes(LIST));
  card._createPresetTimer(5);
  card._lastActionTime.clear();
  card._createAndSaveTimer(120, "Tea");
  await flush();
  assert.deepEqual(ws.map((m) => [m.domain, m.target.entity_id]), [["simple_timer_card", LIST], ["simple_timer_card", LIST]]);
  assert.equal(calls.length, 0, "the listed native timer is not used");
  assert.equal(card._loadTimersFromStorage_local().length, 0);
});

test("integration storage falls back to this browser without the companion", () => {
  const { card, ws } = makeCard({ storage: "integration" }, { companion: false });
  card._createAndSaveTimer(120, "Tea");
  assert.equal(ws.length, 0);
  card._updateTimers();
  assert.deepEqual(card._timers.map((t) => [t.source, t.label]), [["local", "Tea"]]);
});

test("the companion as default target is not mistaken for MQTT storage", () => {
  const { card } = makeCard({ default_timer_entity: LIST });
  assert.equal(card._config.storage, "local");
  assert.equal(card._config.mqtt.sensor_entity, null);
});

test("Put on a speaker lists only speakers, by kind and area, and hides the action link once picked", () => {
  const speakers = {};
  const entities = {};
  for (const [id, area] of [["office", "office"], ["kitchen", "kitchen"], ["bedroom", "bedroom"]]) {
    speakers[`timer_list.${id}`] = { state: "0", attributes: { friendly_name: `${id} timers`, supported_features: 63 } };
    entities[`timer_list.${id}`] = { area_id: area, platform: "esphome" };
  }
  const { card } = makeCard({ storage: "integration", auto_discover_timer_lists: true }, { states: speakers });
  card.hass.entities = entities;
  card.hass.areas = { office: { name: "Office" }, kitchen: { name: "Kitchen" }, bedroom: { name: "Bedroom" } };
  card._updateTimers();
  assert.deepEqual(card._targetDestinations().map((d) => d.value),
    ["list:timer_list.bedroom", "list:timer_list.kitchen", "list:timer_list.office"]);
  assert.equal(card._currentSpeaker(), null, "the integration is the default, not a speaker");
  entities["timer_list.office"].platform = "mobile_app";
  assert.deepEqual(card._targetDestinations().map((d) => d.group), ["speakers", "speakers", "phones"]);
  card._targetChoice = "list:timer_list.kitchen";
  assert.equal(card._currentSpeaker(), "timer_list.kitchen");
  assert.equal(card._renderTargetPicker("horizontal").strings.join("").includes("action-entry"), false);
  card._targetQuery = "kitch";
  card._closeActionWizard(false);
  assert.equal(card._targetQuery, "");
});

test("announce on a speaker lists speakers that can speak and goes through the companion", async () => {
  const { card, ws } = makeCard({}, { states: {
    "assist_satellite.kitchen": { state: "idle", attributes: { friendly_name: "Kitchen satellite", supported_features: 1 } },
    "media_player.echo": { state: "idle", attributes: { friendly_name: "Kitchen Echo", supported_features: 318399 } },
    "media_player.sonos": { state: "idle", attributes: { friendly_name: "Dining Sonos", supported_features: 512 } },
    "media_player.spotify": { state: "idle", attributes: { friendly_name: "Spotify", supported_features: 2048 } },
    "tts.home_assistant_cloud": { state: "unknown", attributes: {} },
  } });
  card.hass.entities = { "media_player.echo": { platform: "alexa_media" }, "tts.home_assistant_cloud": { platform: "cloud" }, [LIST]: { platform: "simple_timer_card" } };
  card.hass.services.notify = { alexa_media: {} };
  assert.deepEqual(card._searchAnnounceSpeakers("").sort(), ["assist_satellite.kitchen", "media_player.echo", "media_player.sonos"]);
  assert.deepEqual(card._announceActions("media_player.sonos", "hi"),
    [{ action: "simple_timer_card.announce", data: { entity_id: "media_player.sonos", message: "hi" } }]);
  delete card.hass.states["tts.home_assistant_cloud"];
  assert.equal(card._canAnnounceOn("media_player.sonos"), false, "needs a TTS engine");
  assert.equal(card._canAnnounceOn("media_player.echo"), true, "Alexa announces without TTS");
  card.hass.states["tts.home_assistant_cloud"] = { state: "unknown", attributes: {} };

  card._setActionDraft({ mode: "announce", speaker: "media_player.sonos" });
  assert.equal(card._actionSummary(card._actionDraftSpec()), "Announce on Dining Sonos");
  card._createAndSaveTimer(300, "Laundry");
  await flush();
  assert.deepEqual(ws[0].service_data.actions, [{ action: "simple_timer_card.announce", data: { entity_id: "media_player.sonos", message: "Laundry is done" } }]);
});

test("a pinned timer announces its name on the chosen speaker", async () => {
  const { card, ws } = makeCard({ pinned_timers: [{ id: "laundry", name: "Laundry", duration: "10m", on_finish: { announce: "media_player.garage" } }] },
    { states: { "media_player.garage": { state: "idle", attributes: { friendly_name: "Garage", supported_features: 512 } }, "tts.piper": { state: "unknown", attributes: {} } } });
  const pinned = card._config.pinned_timers[0];
  card._createPresetTimer(pinned.duration, null, { label: pinned.name, on_finish: pinned.on_finish });
  await flush();
  assert.deepEqual(ws[0].service_data.actions, [{ action: "simple_timer_card.announce", data: { entity_id: "media_player.garage", message: "Laundry is done" } }]);
  assert.equal(ws[0].service_data.name, "Laundry");
});

test("a browser-storage card follows the action timers it started on the companion, and only those", async () => {
  const { card, subs, ws } = makeCard({ storage_namespace: "kitchen" });
  card._setActionDraft({ mode: "device", entity: "fan.air_purifier", service: "fan.turn_off" });
  card._createAndSaveTimer(60, "Purifier");
  await flush();
  assert.equal(ws[0].service_data.metadata.card, "kitchen");
  card._updateTimers();
  await flush();
  assert.deepEqual(subs.map((s) => s.message.entity_id), [LIST]);
  subs[0].callback({ type: "timers", timers: [
    item({ timer_id: "mine", name: "Purifier", metadata: { source: "card", card: "kitchen" } }),
    item({ timer_id: "other", name: "Elsewhere", metadata: { source: "card", card: "office" } }),
    item({ timer_id: "voice", name: "Lights", source: "voice" }),
  ] });
  card._updateTimers();
  assert.deepEqual(card._timers.map((t) => t.label), ["Purifier"]);
  const [own] = card._timers;
  assert.ok(own.remaining > 0, "it counts down");
  card._timerLists.get(LIST).timers.set("mine", { ...card._timerLists.get(LIST).timers.get("mine"), status: "finished", remaining: 0 });
  card._updateTimers();
  assert.equal(card._timers[0].remaining, 0, "and reaches its ringing state");
});

test("the editor moves running and paused MQTT timers to the integration", async () => {
  const now = Date.now();
  const sensor = "sensor.timer_store";
  const calls = [];
  const ws = [];
  const editor = document.createElement("simple-timer-card-editor");
  editor.hass = {
    user: { id: "u", is_admin: true }, config: { version: "2026.11.2" }, language: "en", services: {}, localize: () => "",
    states: {
      [LIST]: { state: "0", attributes: { supported_features: 255, simple_timer_card_api: 1 } },
      [sensor]: { state: String(now), last_updated: new Date(now).toISOString(), attributes: { lastUpdated: now, timers: [
        { id: "a", label: "Pasta", name: "Pasta", source: "mqtt", start_ts: now - 1000, end_ts: now + 600000, duration: 601000, icon: "mdi:pasta", rev: 1 },
        { id: "b", label: "Tea", name: "Tea", source: "mqtt", paused: true, remaining_ms: 120000, end_ts: null, duration: 300000, rev: 2 },
        { id: "c", label: "Done", name: "Done", source: "mqtt", end_ts: now - 1000, duration: 60000, rev: 3 },
      ] } },
    },
    connection: { subscribeMessage() { return Promise.resolve(() => Promise.resolve()); }, addEventListener() {}, removeEventListener() {} },
    callService: (...args) => { calls.push(args); return Promise.resolve(); },
    callWS: (msg) => { ws.push(msg); return Promise.resolve({ response: { [LIST]: { timer_id: `new${ws.length}` } } }); },
  };
  editor.setConfig({ type: "custom:simple-timer-card", storage: "integration", mqtt: { sensor_entity: sensor } });
  assert.equal(editor._mqttTimersWaiting(), 2);

  await editor._moveMqttTimers();
  assert.equal(editor._mqttMoveResult, 2);
  assert.deepEqual(ws.map((m) => [m.service_data.name, m.service_data.duration, m.service_data.icon]),
    [["Pasta", "00:10:00", "mdi:pasta"], ["Tea", "00:02:00", undefined]]);
  assert.deepEqual(calls.filter(([domain]) => domain === "simple_timer_card").map(([, service, data]) => [service, data.timer_id]), [["pause_timer", "new2"]]);
  const published = calls.filter(([domain, service, data]) => domain === "mqtt" && service === "publish" && data.topic === "simple_timer_card/timers").at(-1)?.[2];
  const left = JSON.parse(published.payload).timers.map((t) => t.id);
  assert.deepEqual(left, ["c"], "moved timers are removed from MQTT; finished ones stay");
  assert.equal(calls.some(([, , data]) => String(data?.topic || "").includes("/events/")), false, "no MQTT started events");
});

test("after switching to integration storage, MQTT timers keep showing until moved or finished", () => {
  const now = Date.now();
  const sensor = "sensor.timer_store";
  const { card } = makeCard({ storage: "integration", mqtt: { sensor_entity: sensor } }, {
    states: { [sensor]: { state: String(now), attributes: { lastUpdated: now, timers: [
      { id: "a", label: "Pasta", name: "Pasta", source: "mqtt", start_ts: now, end_ts: now + 600000, duration: 600000 },
    ] } } },
  });
  card._updateTimers();
  assert.deepEqual(card._timers.filter((t) => t.source === "mqtt").map((t) => t.label), ["Pasta"]);
});

test("a new card uses the integration as storage only when it is installed", () => {
  const Card = customElements.get("simple-timer-card");
  const companion = { [LIST]: { state: "0", attributes: { simple_timer_card_api: 1 } } };
  assert.deepEqual(Card.getStubConfig({ states: companion }), { type: "custom:simple-timer-card", storage: "integration" });
  assert.deepEqual(Card.getStubConfig({ states: {} }), { type: "custom:simple-timer-card" });
  assert.deepEqual(Card.getStubConfig(), { type: "custom:simple-timer-card" });
});

test("an unnamed companion timer gets the card's usual name, not the list's", async () => {
  const { card, subs } = makeCard({ storage: "integration" });
  card._updateTimers();
  await flush();
  subs[0].callback({ type: "timers", timers: [item({ created_duration: 7200, total_duration: 7200, remaining: 7000 })] });
  card._updateTimers();
  assert.equal(card._timers[0].label, "2h Timer");
});

// Kiosk Satellite stops filtering updates for the whole view when a card lists
// every state, so hass.states may only be read by ID.
function unlistable(states) {
  return new Proxy(states, { ownKeys() { throw new Error("listed every state"); } });
}

async function renderUnlistable(config, { states, entities }) {
  const { card, subs } = makeCard(config, { companion: false });
  card.hass = { ...card.hass, states: unlistable(states), entities, devices: {}, areas: {} };
  document.body.append(card);
  await card.updateComplete;
  card._discoveryCache = null;
  card._updateTimers();
  await card.updateComplete;
  card.remove();
  return { card, subs };
}

const COMPANION_STATE = { state: "0", attributes: { friendly_name: "Simple Timer Card Timers", supported_features: 255, simple_timer_card_api: 1 } };
const KITCHEN_LIST = { state: "0", attributes: { friendly_name: "Kitchen Timers", supported_features: 63 } };

test("rendering and discovery never list every state", async () => {
  const config = { storage: "integration", auto_discover_timer_lists: true };
  const RENAMED = "sensor.my_house_timers";
  const kitchen = { "timer_list.kitchen": KITCHEN_LIST };
  const registered = { "timer_list.kitchen": { platform: "esphome" }, "timer_list.gone": { platform: "esphome" } };

  const { card } = await renderUnlistable(config, {
    states: { ...kitchen, [RENAMED]: COMPANION_STATE },
    entities: { ...registered, [RENAMED]: { platform: "simple_timer_card" }, "sensor.other": { platform: "mqtt" } },
  });
  assert.equal(card._companionList(), RENAMED, "a renamed companion is found");
  assert.deepEqual(card._knownTimerLists, [RENAMED, "timer_list.kitchen"], "a registered list without a state is skipped");

  const without = await renderUnlistable(config, { states: kitchen, entities: registered });
  assert.equal(without.card._companionList(), null, "no companion is not a reason to list every state");
  assert.deepEqual(without.card._knownTimerLists, ["timer_list.kitchen"]);

  without.card.hass = { ...without.card.hass, states: unlistable({ ...kitchen, [RENAMED]: COMPANION_STATE }), entities: { ...registered, [RENAMED]: { platform: "simple_timer_card" } } };
  assert.equal(without.card._companionList(), RENAMED, "a companion installed later is found");
});

test("Alexa, Google, satellites and announcing on a speaker never list every state", async () => {
  const { card } = await renderUnlistable({
    auto_discover_alexa: true, auto_discover_google: true, auto_discover_voice_satellites: true,
    pinned_timers: [{ id: "p", name: "Laundry", duration: "5m", on_finish: { announce: "media_player.sonos" } }],
  }, {
    states: {
      "sensor.echo_next_timer": { state: "unknown", attributes: { sorted_active: "[]" } },
      "sensor.echo_temperature": { state: "20", attributes: {} },
      "sensor.nest_timers": { state: "unknown", attributes: { timers: [{ timer_id: "g1", fire_time: 1, duration: "0:05:00" }] } },
      "assist_satellite.tablet": { state: "idle", attributes: { active_timers: [] } },
      "assist_satellite.other": { state: "idle", attributes: {} },
      "media_player.sonos": { state: "idle", attributes: { friendly_name: "Sonos", supported_features: 512 } },
      "tts.piper": { state: "unknown", attributes: {} },
    },
    entities: {
      "sensor.echo_next_timer": { platform: "alexa_media" }, "sensor.echo_temperature": { platform: "alexa_media" },
      "sensor.nest_timers": { platform: "google_home" }, "assist_satellite.tablet": { platform: "voice_satellite" },
      "assist_satellite.other": { platform: "esphome" }, "media_player.sonos": { platform: "sonos" }, "tts.piper": { platform: "wyoming" },
    },
  });
  card._discoveryCache = null;
  assert.deepEqual(card._discoverTimerEntities().map((e) => [e.entity, e.mode]).sort(), [
    ["assist_satellite.tablet", "voice_satellite"], ["sensor.echo_next_timer", "alexa"], ["sensor.nest_timers", "google"],
  ]);
  assert.equal(card._canAnnounceOn("media_player.sonos"), true);
});

test("without an entity registry the card still finds everything in the states", () => {
  const { card } = makeCard({ storage: "integration", auto_discover_timer_lists: true }, { states: { "timer_list.kitchen": KITCHEN_LIST } });
  assert.equal(card.hass.entities, undefined);
  card._updateTimers();
  assert.equal(card._companionList(), LIST);
  assert.deepEqual(card._knownTimerLists, [LIST, "timer_list.kitchen"]);
});

test("regional language codes pick the right Portuguese and Chinese", () => {
  const { card } = makeCard();
  for (const [language, expected] of [["pt", "Guardar"], ["pt-PT", "Guardar"], ["pt-BR", "Salvar"], ["zh", "保存"], ["zh-Hans", "保存"], ["zh-CN", "保存"], ["zh-Hant", "儲存"], ["zh-TW", "儲存"], ["zh_HK", "儲存"]]) {
    card.hass = { ...card.hass, language };
    assert.equal(card._localize("save"), expected, language);
  }
});
