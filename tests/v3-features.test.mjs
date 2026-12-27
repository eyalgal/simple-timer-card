import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { parse } from "yaml";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
for (const key of ["window", "document", "customElements", "localStorage", "HTMLElement", "Element", "Node", "CustomEvent", "Document", "CSSStyleSheet", "ShadowRoot"]) {
  globalThis[key] = dom.window[key];
}
await import("../simple-timer-card.js");
afterEach(() => localStorage.clear());
after(() => dom.window.close());

const KITCHEN = "timer_list.kitchen_timers";
const BEDROOM = "timer_list.bedroom_timers";
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();

function makeConnection() {
  const subs = [];
  return {
    subs,
    subscribeMessage(callback, message) {
      subs.push({ callback, message });
      return Promise.resolve(() => Promise.resolve());
    },
    addEventListener() {},
    removeEventListener() {},
  };
}

function makeCard(config = {}, { states = {}, registry = true } = {}) {
  const card = document.createElement("simple-timer-card");
  card.setConfig(config);
  const connection = makeConnection();
  const calls = [];
  const ws = [];
  const warnings = [];
  card.addEventListener("hass-notification", (ev) => warnings.push(ev.detail.message));
  card.hass = {
    user: { id: "tester", is_admin: true },
    config: { version: "2026.12.0" },
    connection,
    states: {
      [KITCHEN]: { state: "1", attributes: { friendly_name: "Kitchen Timers", supported_features: 63 } },
      [BEDROOM]: { state: "0", attributes: { friendly_name: "Bedroom Timers", supported_features: 63 } },
      ...states,
    },
    ...(registry ? {
      entities: { [KITCHEN]: { device_id: "d1" }, [BEDROOM]: { device_id: "d2" } },
      devices: { d1: { name: "Kitchen Voice", area_id: "kitchen" }, d2: { name: "Bedroom Voice", area_id: "bedroom" } },
      areas: { kitchen: { name: "Kitchen" }, bedroom: { name: "Bedroom" } },
    } : {}),
    callService: (...args) => { calls.push(args); return Promise.resolve(); },
    callWS: (msg) => { ws.push(msg); return Promise.resolve({ response: {} }); },
  };
  return { card, connection, calls, ws, warnings };
}

function listItem(overrides = {}) {
  return { timer_id: "t", name: null, status: "active", created_duration: 300, total_duration: 300, created_at: iso(), remaining: 200, ...overrides };
}

async function withTimers(config, timersByList, options) {
  const ctx = makeCard(config, options);
  ctx.card._updateTimers();
  await flush();
  for (const sub of ctx.connection.subs) {
    const timers = timersByList[sub.message.entity_id];
    if (timers) sub.callback({ type: "timers", timers });
  }
  ctx.card._updateTimers();
  return ctx;
}

test("ringing rows get the configured animation class", async () => {
  const { card } = makeCard({ ring_animation: "shake" });
  assert.equal(card._ringAnimationClass(), " ring-shake");
  card.setConfig({ ring_animation: "spin" });
  assert.equal(card._ringAnimationClass(), "");
});

test("max_rows shows the first timers and a +N chip with a chevron", async () => {
  const timers = { [KITCHEN]: [listItem({ timer_id: "a" }), listItem({ timer_id: "b" }), listItem({ timer_id: "c" })] };
  const chipOf = (root) => ({ text: root.textContent.trim(), icon: root.querySelector("ha-icon")?.getAttribute("icon") });
  const { card } = await withTimers({ entities: [KITCHEN], max_rows: 2 }, timers);
  document.body.appendChild(card);
  await card.updateComplete;
  assert.equal(card.shadowRoot.querySelectorAll("li.item").length, 2);
  const badge = card.shadowRoot.querySelector(".active-head .more-badge");
  assert.deepEqual(chipOf(badge), { text: "+1", icon: "mdi:chevron-down" });
  badge.click();
  await card.updateComplete;
  assert.equal(card.shadowRoot.querySelectorAll("li.item").length, 3);
  assert.deepEqual(chipOf(card.shadowRoot.querySelector(".active-head .more-badge")), { text: "", icon: "mdi:chevron-up" });
  card.remove();

  const titled = (await withTimers({ entities: [KITCHEN], max_rows: 2, show_active_header: false, title: "Kitchen" }, timers)).card;
  document.body.appendChild(titled);
  await titled.updateComplete;
  assert.equal(chipOf(titled.shadowRoot.querySelector(".card-header .more-badge")).text, "+1");
  titled.remove();

  const bare = (await withTimers({ entities: [KITCHEN], max_rows: 2, show_active_header: false }, timers)).card;
  document.body.appendChild(bare);
  await bare.updateComplete;
  assert.equal(chipOf(bare.shadowRoot.querySelector(".more-below .more-badge")).text, "+1");
  assert.equal(bare.shadowRoot.querySelector("li.item .more-badge"), null, "not attached to a timer");
  bare.remove();
});

test("hide_when_empty hides the card and asks hui-card to keep it connected", async () => {
  const { card } = makeCard({ entities: [KITCHEN], hide_when_empty: true });
  const events = [];
  card.addEventListener("card-visibility-changed", (ev) => events.push(ev.detail.value));
  assert.equal(card.connectedWhileHidden, true);
  document.body.appendChild(card);
  await card.updateComplete;
  assert.equal(card.hidden, true);
  assert.deepEqual(events, [false]);

  card.preview = true;
  card.requestUpdate();
  await card.updateComplete;
  assert.equal(card.hidden, false);
  card.remove();
});

test("timers from several devices show the device, and grouping adds headers", async () => {
  const timers = { [KITCHEN]: [listItem({ timer_id: "a" })], [BEDROOM]: [listItem({ timer_id: "b", name: "nap" })] };
  const labelled = await withTimers({ entities: [KITCHEN, BEDROOM] }, timers);
  const byId = Object.fromEntries(labelled.card._timers.map((t) => [t.timer_list_timer_id, t]));
  assert.equal(byId.a.context_label, "Kitchen Voice");
  assert.equal(byId.a.label, labelled.card._formatTimerLabel(300));
  assert.equal(byId.b.context_label, "Bedroom Voice");
  assert.equal(byId.b.label, "nap");

  const grouped = await withTimers({ entities: [KITCHEN, BEDROOM], group_by: "area" }, timers);
  const items = grouped.card._groupTimersForDisplay(grouped.card._timers);
  assert.deepEqual(items.filter((i) => i.header).map((i) => i.header).sort(), ["Bedroom", "Kitchen"]);
  assert.equal(grouped.card._timers[0].context_label, undefined);
});

test("default_timer_area starts timers on the timer list in that area", async () => {
  const { card, ws } = makeCard({ default_timer_area: "bedroom" });
  card._createPresetTimer(5);
  await flush();
  assert.deepEqual(ws[0].target, { entity_id: BEDROOM });
});

test("a speaker picked in the panel receives the timer, and clearing it returns to the default", async () => {
  const { card, ws } = makeCard({ entities: [KITCHEN, BEDROOM], default_timer_entity: KITCHEN });
  card._updateTimers();
  assert.equal(card._showTargetPicker(), true);
  card._targetChoice = `list:${BEDROOM}`;
  card._createAndSaveTimer(60, "Tea");
  await flush();
  assert.deepEqual(ws.map((m) => [m.target.entity_id, m.service_data.name]), [[BEDROOM, "Tea"]]);

  card._targetChoice = null;
  card._lastActionTime.clear();
  card._createAndSaveTimer(60, "Soup");
  await flush();
  assert.deepEqual(ws.map((m) => m.target.entity_id), [BEDROOM, KITCHEN]);
});

test("browser voice satellites show running and paused timers read-only", () => {
  const now = Date.now();
  const sat = "assist_satellite.hall_tablet";
  const { card } = makeCard({ auto_discover_voice_satellites: true }, {
    states: { [sat]: { state: "idle", attributes: { friendly_name: "Hall tablet", active_timers: [
      { id: "x", name: "pizza", total_seconds: 600, started_at: now / 1000 - 60, start_minutes: 10, is_active: true },
      { id: "y", total_seconds: 120, started_at: now / 1000 - 500, start_minutes: 5, is_active: false },
    ] } } },
  });
  card.hass.entities[sat] = { platform: "voice_satellite" };
  card._updateTimers();
  const byId = Object.fromEntries(card._timers.map((t) => [t.id, t]));
  const running = byId[`voice_satellite:${sat}:x`];
  const paused = byId[`voice_satellite:${sat}:y`];
  assert.equal(running.label, "pizza");
  assert.ok(running.remaining_ms > 535000 && running.remaining_ms <= 540000);
  assert.equal(paused.paused, true);
  assert.equal(paused.remaining_ms, 120000);
  assert.equal(paused.duration_ms, 300000);
  assert.equal(card._getTimerRenderState(running, "bar_horizontal").supportsManualControls, false);
});

test("count-up rows show elapsed time, never ring, and turn amber past the goal", () => {
  const fed = "input_datetime.baby_fed";
  const { card } = makeCard({ entities: [{ entity: fed, mode: "count_up", goal: "2h" }] }, {
    states: { [fed]: { state: "x", attributes: { friendly_name: "Baby fed", timestamp: Date.now() / 1000 - 3 * 3600, has_date: true } } },
  });
  card._updateTimers();
  const [row] = card._timers;
  assert.equal(row.source, "count_up");
  assert.ok(row.remaining_ms >= 3 * 3600 * 1000);
  assert.equal(row.percent, 100);
  assert.equal(card._ringingTimers.size, 0);
  const state = card._getTimerRenderState(row, "bar_horizontal");
  assert.equal(state.ring, false);
  assert.equal(state.color, "var(--warning-color)");
  assert.match(state.timeStr, / ago$/);
});

test("template rows subscribe to render_template and become read-only timers", async () => {
  const template = "{{ [] | tojson }}";
  const { card, connection } = makeCard({ timers_template: template });
  card._updateTimers();
  await flush();
  const sub = connection.subs.find((s) => s.message.type === "render_template");
  assert.deepEqual(sub.message, { type: "render_template", template, report_errors: true });
  const now = Date.now();
  sub.callback({ result: JSON.stringify([
    // One clock reading, so the duration is exact.
    { name: "Printer", start: new Date(now - 600000).toISOString(), end: new Date(now + 3000000).toISOString() },
    { name: "Old", end: iso(-3600000) },
    { name: "Since", since: iso(-60000) },
    "junk",
  ]) });
  card._updateTimers();
  const labels = card._timers.map((t) => t.label).sort();
  assert.deepEqual(labels, ["Printer", "Since"]);
  const printer = card._timers.find((t) => t.label === "Printer");
  assert.equal(printer.duration_ms, 3600000);
});

test("the timer list blueprint watches every event type and filters by name", () => {
  const customTags = [{ tag: "!input", resolve: (value) => ({ input: value }) }];
  const text = readFileSync(new URL("../blueprints/automation/simple_timer_card/timer_list_event.yaml", import.meta.url), "utf8");
  const blueprint = parse(text, { customTags });
  const options = blueprint.blueprint.input.events.selector.select.options.map((o) => o.value).sort();
  assert.deepEqual(blueprint.triggers.map((t) => t.id).sort(), options);
  for (const trigger of blueprint.triggers) {
    assert.equal(trigger.trigger, `timer_list.timer_${trigger.id}`);
    assert.deepEqual(trigger.target, { input: "timer_lists" });
  }
  assert.match(blueprint.conditions[1].value_template, /trigger\.timer\.name/);
});


test("flipdown shows minutes and seconds, adds hours and days as needed", () => {
  const { card } = makeCard({ style: "flipdown" });
  assert.equal(card._config.style, "flipdown_vertical", "flipdown from the v3.2.0 pre-release still works");
  const units = (ms) => card._flipGroups(ms).map((g) => `${g.unit}${g.text}`).join(" ");
  assert.equal(units(65000), "m01 s05");
  assert.equal(units(2 * 3600000 + 25 * 60000 + 7000), "h02 m25 s07");
  assert.equal(units(3 * 86400000 + 4 * 3600000 + 59 * 60000), "d3 h04 m59");
});

test("a flipdown digit folds when it changes, once per change", async () => {
  const timers = { [KITCHEN]: [listItem({ timer_id: "a", name: "Pasta", remaining: 125.5 })] };
  const { card, connection } = await withTimers({ entities: [KITCHEN], style: "flipdown_vertical" }, timers);
  document.body.appendChild(card);
  await card.updateComplete;
  const row = () => card.shadowRoot.querySelector("li.item.flip");
  assert.ok(row(), "renders the flipdown row");
  assert.equal(row().querySelector(".fd-clock").getAttribute("aria-label"), "2m 5s");
  assert.equal(row().querySelectorAll(".fd-leaf-top").length, 0, "nothing folds on the first render");

  connection.subs[0].callback({ type: "timers", timers: [listItem({ timer_id: "a", name: "Pasta", remaining: 124.5 })] });
  card._updateTimers();
  card.requestUpdate();
  await card.updateComplete;
  const leaves = row().querySelectorAll(".fd-leaf-top");
  assert.equal(leaves.length, 1, "only the digit that changed folds");
  assert.equal(leaves[0].textContent.trim(), "5", "the old digit folds away");

  card.requestUpdate();
  await card.updateComplete;
  assert.equal(row().querySelector(".fd-leaf-top"), leaves[0], "a render during the fold keeps it running");
  card.remove();
});

test("flipdown keeps a timer two rows tall with many custom buttons", async () => {
  const buttons = [{ action: "add", amount: "5m" }, { action: "reduce", amount: "1m" }, { action: "restart" }, { action: "finish" }, { action: "add", amount: "1h" }];
  const timers = { [KITCHEN]: [listItem({ timer_id: "a", name: "Pasta" })] };
  for (const [count, split] of [[1, false], [5, true]]) {
    const { card } = await withTimers({ entities: [KITCHEN], style: "flipdown_vertical", buttons: buttons.slice(0, count) }, timers);
    document.body.appendChild(card);
    await card.updateComplete;
    const actions = card.shadowRoot.querySelector(".fd-actions");
    assert.equal(actions.querySelectorAll(".action-btn").length, count + 2);
    if (!split) {
      assert.equal(actions.querySelector(".fd-custom"), null, "three buttons stack in one column");
    } else {
      assert.equal(actions.querySelector(".fd-custom").style.getPropertyValue("--fd-rows"), "3", "at most three per column");
      assert.equal(actions.querySelector(".fd-builtin").querySelectorAll(".action-btn").length, 2, "pause and cancel stay together at the edge");
    }
    card.remove();
  }
});

test("flipdown options: unit labels, progress line and status placement; horizontal fill and button order", async () => {
  const timers = { [KITCHEN]: [listItem({ timer_id: "a", name: "Pasta", status: "paused" })] };
  const render = async (config) => {
    const { card } = await withTimers({ entities: [KITCHEN], ...config }, timers);
    document.body.appendChild(card);
    await card.updateComplete;
    return card;
  };

  let card = await render({ style: "flipdown_vertical" });
  let root = card.shadowRoot;
  assert.equal(root.querySelector(".fd-unit"), null, "no unit labels by default");
  assert.equal(root.querySelector(".fd-progress"), null, "no progress line by default");
  assert.ok(root.querySelector(".fd-head .fd-meta"), "status next to the name by default");
  const biggest = parseFloat(root.querySelector("li.flip").style.getPropertyValue("--fd-wmax"));
  card.remove();

  card = await render({ style: "flipdown_vertical", flipdown_units: true, flipdown_progress: true, flipdown_subtitle: "below" });
  root = card.shadowRoot;
  assert.equal(root.querySelectorAll(".fd-unit").length, 2);
  assert.ok(root.querySelector(".fd-progress"));
  assert.equal(root.querySelector(".fd-head .fd-meta"), null);
  assert.ok(root.querySelector(".fd-main > .fd-sub"), "status below the digits");
  assert.ok(parseFloat(root.querySelector("li.flip").style.getPropertyValue("--fd-wmax")) < biggest, "digits shrink to make room");
  card.remove();

  card = await render({ style: "flipdown_horizontal", flipdown_units: true });
  root = card.shadowRoot;
  assert.equal(root.querySelector(".progress-fill"), null, "no background fill by default");
  assert.equal(root.querySelector(".fd-unit"), null, "horizontal never shows unit labels");
  let order = [...root.querySelector(".flip-h .card-content").children].map((el) => el.className);
  assert.ok(order.indexOf("fd-clock") < order.indexOf("actions"), "buttons after the digits by default");
  card.remove();

  card = await render({ style: "flipdown_horizontal", flipdown_fill: true, flipdown_buttons: "before_digits" });
  root = card.shadowRoot;
  assert.ok(root.querySelector(".flip-h .progress-fill"));
  order = [...root.querySelector(".flip-h .card-content").children].map((el) => el.className);
  assert.ok(order.indexOf("actions") < order.indexOf("fd-clock"), "buttons before the digits");
  card.remove();
});

test("flipdown separates days from hours with a space, not a colon", async () => {
  const timers = { [KITCHEN]: [listItem({ timer_id: "a", name: "Trip", created_duration: 3 * 86400, total_duration: 3 * 86400, remaining: 2 * 86400 + 5 * 3600 + 1800 })] };
  const { card } = await withTimers({ entities: [KITCHEN], style: "flipdown_vertical" }, timers);
  document.body.appendChild(card);
  await card.updateComplete;
  const seps = [...card.shadowRoot.querySelectorAll(".fd-sep")].map((el) => el.classList.contains("fd-sep-day"));
  assert.deepEqual(seps, [true, false]);
  card.remove();
});

test("a picker left open in the timer list does not come back after the card was empty", async () => {
  const timers = { [KITCHEN]: [listItem({ timer_id: "a", name: "Pasta" })] };
  const { card } = await withTimers({ entities: [KITCHEN] }, timers);
  document.body.appendChild(card);
  await card.updateComplete;
  card._toggleActivePicker("bar");
  await card.updateComplete;
  const running = card._timers;
  card._timers = [];
  card.requestUpdate();
  await card.updateComplete;
  card._timers = running;
  card.requestUpdate();
  await card.updateComplete;
  assert.equal(card._ui.activeBarOpen, false);
  assert.equal(card.shadowRoot.querySelector('[data-duration-picker="bar"]').getAttribute("aria-hidden"), "true");
  card.remove();
});

test("the card picker and editor preview show sample timers, never a dashboard", async () => {
  const states = { "light.kitchen": { state: "on", attributes: { friendly_name: "Kitchen light" } } };
  const dialog = document.createElement("hui-dialog-edit-card");
  document.body.appendChild(dialog);
  const { card, calls } = makeCard({ style: "flipdown_vertical" }, { states });
  dialog.appendChild(card);
  await card.updateComplete;
  const rows = [...card.shadowRoot.querySelectorAll("li.item")];
  assert.equal(rows.length, 2, "a running and a ringing sample");
  assert.ok(rows.some((li) => li.classList.contains("ended")));
  assert.match(card.shadowRoot.textContent, /then Turn off Kitchen light/);
  assert.ok(card.shadowRoot.querySelector("ul.list").hasAttribute("inert"), "sample buttons do nothing");
  assert.ok(card.shadowRoot.querySelector(".sample-note"));
  assert.equal(card._timers.length, 0, "samples are never real timers");
  assert.equal(calls.length, 0);
  card.remove();

  const picker = document.createElement("hui-card-picker");
  document.body.appendChild(picker);
  const { card: picked } = await withTimers({ entities: [KITCHEN] }, { [KITCHEN]: [listItem({ timer_id: "a", name: "Pasta" })] });
  picker.appendChild(picked);
  await picked.updateComplete;
  const [alexa, heater] = picked.shadowRoot.querySelectorAll(".picker-preview > simple-timer-card");
  await alexa.updateComplete;
  await heater.updateComplete;
  const ringing = alexa.shadowRoot.querySelector("li.item");
  assert.ok(ringing.classList.contains("ring-shake"), "a ringing Alexa timer that shakes");
  assert.match(ringing.textContent, /Kitchen Echo/);
  assert.ok(ringing.querySelector("ha-svg-icon"), "with the Alexa logo");
  assert.ok(heater.shadowRoot.querySelector(".fd-unit") && heater.shadowRoot.querySelector(".fd-progress"));
  assert.match(heater.shadowRoot.querySelector(".fd-sub").textContent, /then Turn off Space heater/);
  assert.equal(picked.shadowRoot.querySelector(".sample-note"), null);
  picker.remove();

  const { card: onDashboard } = makeCard({ style: "flipdown_vertical" }, { states });
  onDashboard.preview = true;
  document.body.appendChild(onDashboard);
  await onDashboard.updateComplete;
  assert.equal(onDashboard.shadowRoot.querySelector(".sample-note"), null, "not in dashboard edit mode");
  onDashboard.remove();
  dialog.remove();
});

test("the editor preview shows real timers, or samples with the editor switch on", async () => {
  const dialog = document.createElement("hui-dialog-edit-card");
  document.body.appendChild(dialog);
  const { card } = await withTimers({ entities: [KITCHEN], style: "flipdown_vertical" }, { [KITCHEN]: [listItem({ timer_id: "a", name: "Pasta" })] });
  dialog.appendChild(card);
  await card.updateComplete;
  assert.equal(card.shadowRoot.querySelector(".sample-note"), null);
  assert.match(card.shadowRoot.querySelector(".fd-title").textContent, /Pasta/);

  const editor = document.createElement("simple-timer-card-editor");
  editor._setPreviewSamples(true);
  await card.updateComplete;
  assert.ok(card.shadowRoot.querySelector(".sample-note"));
  assert.equal(card.shadowRoot.querySelectorAll("li.item").length, 2);
  editor._setPreviewSamples(false);
  await card.updateComplete;
  assert.equal(card.shadowRoot.querySelector(".sample-note"), null);
  card.remove();
  dialog.remove();
});
