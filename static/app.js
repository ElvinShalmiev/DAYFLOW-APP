"use strict";
const $ = (s) => document.querySelector(s),
  article = $("article"),
  modal = $("dialog");
const local = location.hostname === "127.0.0.1" && location.pathname === "/";
const paths = {
  Today:
    "M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M12 2v1m0 18v1M2 12h1m18 0h1M5 5l-1-1m16 16-1-1M5 19l-1 1M19 5l1-1",
  Tomorrow:
    "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18m-12 5h6m-3-3 3 3-3 3",
  Carryover: "M4 19v-5a6 6 0 0 1 6-6h10m-5-5 5 5-5 5",
  History: "M3 10a9 9 0 1 1 1 7M3 4v6h6m3-3v6l4 2",
  Settings:
    "M3 7h5m5 0h8M3 17h10m5 0h3M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
  moon: "M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  plus: "M5 12h14m-7-7v14",
  check: "M4 12l5 5L20 6",
  down: "M6 9l6 6 6-6",
  list: "M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  flag: "M5 21V4q4-3 8 0t7 0v10q-3 3-7 0t-8 0",
  sunset: "M2 17h20M6 21h12M6 14a6 6 0 0 1 12 0M12 2v3M3 6l2 2m16-2-2 2",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  filter: "M3 6h18M6 12h12M9 18h6",
};
const icon = (k) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`;
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const fmt = (
  s,
  opts = { weekday: "long", month: "long", day: "numeric", year: "numeric" },
) => date(s).toLocaleDateString("en-US", opts);
const today = () => iso(new Date());
let db,
  rev,
  backups = [],
  day = today(),
  selected = day,
  page = "Today",
  filter = "",
  expanded = false,
  timer,
  busy = false;
const tomorrow = () => nextDay(db, day);
const pages = ["Today", "Tomorrow", "Carryover", "History", "Settings"];
const priorities = ["Normal", "High", "Low"];
function notice(message) {
  clearTimeout(timer);
  $("output").textContent = message;
  timer = setTimeout(() => ($("output").textContent = ""), 5000);
}
function emptyWorkspace() {
  const data = {
    version: 1,
    tasks: [],
    events: [],
    notes: {},
    days: [0, 1, 2, 3, 4],
    name: "",
    dark: false,
  };
  return data;
}

async function api(op, data) {
  if (!local) {
    if (op === "save" || op === "import") return Vault.save(data);
    throw Error("Unsupported operation in browser storage.");
  }
  const r = await fetch("/api", {
    method: "POST",
    headers: sessionHeaders(),
    body: JSON.stringify({ op, rev, data }),
  });
  if (r.status === 401) {
    lock();
    throw Error("Session expired.");
  }
  if (!r.ok)
    throw Error(
      r.status === 409
        ? "Another tab saved changes. Reload before editing."
        : r.status === 400
          ? "Invalid data. Check the file or fields."
          : "Storage unavailable or size limit reached.",
    );
  const result = await r.json();
  ({ rev, backups } = result);
  return Vault.validate(result.data);
}
async function update(action, op = "save", payload) {
  while (busy) await new Promise((resolve) => setTimeout(resolve, 30));
  busy = true;
  const before = structuredClone(db);
  const focused = document.activeElement;
  const field = ["name", "note"].includes(focused.id) ? focused.id : null;
  try {
    if (action) action();
    if (day !== today()) day = today();
    rollover(db, day);
    const saved = await api(op, op === "save" ? db : payload);
    if (locking) return false;
    if (op !== "save") db = saved;
    if (rollover(db, day)) db = await api("save", db);
    return true;
  } catch (e) {
    if (locking) return false;
    db = before;
    alert("Not saved. " + e.message);
    return false;
  } finally {
    busy = false;
    if (!locking && (!field || !focused.isConnected || op !== "save")) render();
  }
}
function checkDay() {
  if (!db || busy || today() === day) return;
  day = today();
  selected = day;
  update();
}
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let pageReveal;
reducedMotion.addEventListener("change", () => pageReveal?.cancel());
function revealPage() {
  pageReveal?.cancel();
  if (reducedMotion.matches || prefs.motion === "Reduced") return;
  pageReveal = article.animate(
    [
      { opacity: 0.65, transform: "translateY(4px)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: 400, easing: "cubic-bezier(0.25, 0.8, 0.3, 1)" },
  );
}
function navigate(p) {
  const changed = page !== p;
  if (changed) previousProgress = null;
  page = p;
  filter = "";
  $("#search").value = "";
  expanded = false;
  render();
  if (changed) revealPage();
}

const systemDark = matchMedia("(prefers-color-scheme: dark)");
const prefs = {
  theme: "",
  motion: "Animated",
  glass: "Balanced",
  layout: "Comfortable",
};
try {
  const saved = JSON.parse(localStorage.getItem("dayflow.appearance"));
  for (const key of Object.keys(prefs))
    if (typeof saved?.[key] === "string") prefs[key] = saved[key];
} catch {}
function appearance() {
  if (prefs.motion === "Reduced") pageReveal?.cancel();
  const dark =
    prefs.theme === "System"
      ? systemDark.matches
      : prefs.theme
        ? prefs.theme === "Dark"
        : !!db?.dark;
  for (const [name, value] of Object.entries({
    dark,
    compact: prefs.layout === "Compact",
    solid: prefs.glass === "High contrast",
    clear: prefs.glass === "Clear",
    still: prefs.motion === "Static",
    reduced: prefs.motion === "Reduced",
  })) {
    document.body.classList.toggle(name, value);
  }
  $("#loginTheme").innerHTML = $("#theme").innerHTML = icon(
    dark ? "Today" : "moon",
  );
  $("#sideTheme").innerHTML =
    icon(dark ? "Today" : "moon") + (dark ? "Light mode" : "Dark mode");
  window.dispatchEvent(new Event("appearance"));
}
function preference(key, value) {
  prefs[key] = value;
  try {
    localStorage.setItem("dayflow.appearance", JSON.stringify(prefs));
  } catch {
    notice("Preferences available for this session only");
  }
  appearance();
  // Keep keyboard focus and scroll position when adjusting motion or theme.
  const control = article.querySelector(`[data-pref="${key}"]`);
  if (control) control.value = value;
}
systemDark.onchange = appearance;
let month = day.slice(0, 7) + "-01";
function calendar() {
  const first = date(month);
  const offset = first.getDay();
  const label = fmt(month, { month: "long", year: "numeric" });
  const grid = $("#month");
  grid.innerHTML = `<div><b>${label}</b><button aria-label="Previous month">‹</button><button aria-label="Next month">›</button></div>
 <section>${[..."SMTWTFS"].map((d) => "<b>" + d + "</b>").join("")}${"<i></i>".repeat(offset)}
 ${Array.from({ length: 31 }, (_, i) => shift(month, i))
   .filter((d) => d.startsWith(month.slice(0, 7)))
   .map(
     (d, i) =>
       `<button class="${d === day ? "now" : ""}" aria-label="${fmt(d)}" data-day="${d}">${i + 1}</button>`,
   )
   .join("")}</section>`;
  grid.querySelectorAll("div button").forEach(
    (b, i) =>
      (b.onclick = () => {
        first.setMonth(first.getMonth() + (i ? 1 : -1));
        month = iso(first);
        calendar();
      }),
  );
  grid.querySelectorAll("[data-day]").forEach(
    (b) =>
      (b.onclick = () => {
        selected = b.dataset.day;
        navigate("History");
      }),
  );
}
let previousProgress = null;
function render() {
  if (!db) return;
  appearance();
  calendar();
  $("#crumb").innerHTML = icon(page) + page;
  $("#finder").hidden = ["Settings", "History"].includes(page);
  const active = db.tasks.filter((t) => !t.done);
  const counts = [
    active.filter((t) => t.scheduled === day).length,
    active.filter((t) => t.scheduled === tomorrow()).length,
    active.filter((t) => t.carried && t.scheduled <= day).length,
  ];
  $("nav").innerHTML = pages
    .map(
      (p, i) =>
        `<button aria-label="${p}" title="${p}" data-page="${p}" class="${p === page ? "active" : ""}">${icon(p)}<span>${p}</span><small>${counts[i] || ""}</small></button>`,
    )
    .join("");
  $("footer").innerHTML =
    icon("lock") + (local ? "Stored locally" : "Saved in this browser");
  article.classList.toggle("sheet", ["Settings", "History"].includes(page));
  if (page === "Settings") return settings();
  if (page === "History") return historyView();
  const isNext = page === "Tomorrow",
    target = isNext ? tomorrow() : day;
  const tasks = db.tasks.filter((t) =>
    page === "Carryover"
      ? t.carried && t.scheduled <= day
      : t.scheduled === target,
  );
  const done = tasks.filter((t) => t.done).length,
    total = tasks.length,
    percent = total ? Math.round((done * 100) / total) : 0;
  const h = new Date().getHours(),
    greeting =
      "Good " +
      (h < 12 ? "morning" : h < 18 ? "afternoon" : "evening") +
      (db.name ? ", " + esc(db.name) : "");
  const draft = $("#quick")?.value || "";
  const schedule = $("#schedule");
  const planned =
    schedule?.dataset.target === target && schedule.value >= day
      ? schedule.value
      : target;
  const when = isNext ? "tomorrow" : "today";
  article.innerHTML = `<section class="heading"><div><span>${fmt(target)}</span><h1>${page === "Today" ? greeting + "." : page}</h1></div>
 <div class="actions">${page === "Today" ? `<button id="end">${icon("sunset")}End of Day</button>` : ""}
 ${!isNext ? `<button class="primary" data-page="Tomorrow">${icon("Tomorrow")}Plan Tomorrow</button>` : ""}</div></section>
 <section class="banner"><div class="stats">${[
   [total, "Total tasks", "list"],
   [done, "Completed", "check"],
   [total - done, "Pending", "History"],
 ]
   .map(
     ([n, label, key]) =>
       `<div><i>${icon(key)}</i><b>${n}</b><span>${label}</span></div>`,
   )
   .join("")}</div>
 <div class="meter"><div class="progress"><b>Daily progress</b><b>${percent}%</b></div><progress aria-label="Daily progress" max="100" value="${previousProgress ?? percent}"></progress></div></section>
  ${page === "Carryover" ? "" : `<form id="add">${icon("plus")}<input id="quick" maxlength="240" required aria-label="Quick Add Task" placeholder="${innerWidth < 600 ? `Add a task for ${when}…` : `What would you like to accomplish ${when}?`}" value="${esc(draft)}"><label class="pick" title="Priority">${icon("flag")}<select id="priority" aria-label="Task priority">${options($("#priority")?.value || "Normal")}</select></label><label class="pick" title="Schedule">${icon("Tomorrow")}<input type="date" min="${day}" max="9999-12-31" id="schedule" aria-label="Schedule date" data-target="${target}" value="${planned}"></label><button class="primary" aria-label="Add task"><span>Add task</span> ${icon("arrow")}</button></form>`}
 <section class="tasks"><div class="bar"><h2>${page === "Today" ? "My tasks" : isNext ? "Next working day" : "Carried tasks"}</h2><label>${icon("filter")}<select id="filter" aria-label="Filter priority"><option value="">All priorities</option>${options(filter)}</select></label></div><div id="rows"></div></section>`;
  if (previousProgress !== null && previousProgress !== percent) {
    const progress = $("progress");
    progress.getBoundingClientRect();
    progress.value = percent;
  }
  previousProgress = percent;
  if ($("#schedule"))
    $("#schedule").onchange = (e) => {
      if (e.target.value && e.target.validity.valid)
        notice("Scheduled for " + fmt(e.target.value));
    };
  if ($("#end"))
    $("#end").onclick = () => {
      selected = day;
      navigate("History");
    };
  if ($("#add"))
    $("#add").onsubmit = async (e) => {
      e.preventDefault();
      const input = $("#quick"),
        value = input.value;
      if (!value.trim()) return;
      const scheduled = $("#schedule").value || target,
        priority = $("#priority").value;
      let added;
      if (
        await update(() => {
          added = create(db, value, day, scheduled);
          added.priority = priority;
        })
      ) {
        $(`.row[data-id="${added.id}"]`)?.classList.add("added");
        if (scheduled !== target) notice("Added to " + fmt(scheduled));
        if ($("#schedule")) $("#schedule").value = target;
        if ($("#quick")?.value === value) $("#quick").value = "";
        if ($("#priority")) $("#priority").value = "Normal";
        $("#quick")?.focus();
      }
    };
  $("#filter").onchange = (e) => {
    filter = e.target.value;
    rows(tasks);
  };
  rows(tasks);
}
function options(value) {
  return priorities
    .map((p) => `<option ${value === p ? "selected" : ""}>${p}</option>`)
    .join("");
}

function rows(tasks) {
  const q = $("#search").value.toLowerCase();
  const visible = (q ? db.tasks : tasks).filter(
    (t) =>
      (!filter || t.priority === filter) &&
      [t.title, t.category, t.description, t.notes]
        .join(" ")
        .toLowerCase()
        .includes(q),
  );
  const group = (label, key, list, collapse = false) => {
    if (!list.length) return "";
    const open = expanded || !!q;
    return `<section><button class="group ${key}" ${collapse ? `id="expand" aria-expanded="${open}"` : "disabled"}>${icon(key)}${label}<small>${list.length}</small>${collapse ? icon("down") : ""}</button>
 ${
   collapse && !open
     ? ""
     : list
         .map(
           (
             t,
             i,
           ) => `<div class="row" data-id="${t.id}" data-before="${list[i - 1]?.id || ""}" data-after="${list[i + 1]?.id || ""}">
 <input type="checkbox" aria-label="Toggle ${esc(t.title)}" ${t.done ? "checked" : ""}>
 <button class="title">${esc(t.title)}${t.description ? `<small class="description">${esc(t.description)}</small>` : ""}${q ? "<small>" + t.scheduled + "</small>" : ""}${t.carried ? `<small>From ${fmt(t.original, { month: "short", day: "numeric" })} · carried ${t.count}×</small>` : ""}</button>
 ${t.category ? `<span class="tag">${esc(t.category)}</span>` : ""}
 <span title="${t.priority} priority" class="${t.priority}">${icon("flag")}</span>
 <button aria-label="Task options" title="Edit or reorder">···</button></div>`,
         )
         .join("")
 }</section>`;
  };
  $("#rows").innerHTML =
    (q
      ? group("Search results", "search", visible)
      : group(
          "Carryover",
          "Carryover",
          visible.filter((t) => !t.done && t.carried),
        ) +
        group(
          page === "Today" ? "Today" : "Scheduled",
          "list",
          visible.filter((t) => !t.done && !t.carried),
        ) +
        group(
          "Completed",
          "check",
          visible.filter((t) => t.done),
          true,
        )) ||
    `<p>${q || filter ? "No matching tasks." : page === "Carryover" ? "Nothing carried over." : "No tasks yet. Add one above to get started."}</p>`;
  if ($("#expand"))
    $("#expand").onclick = () => {
      expanded = !expanded;
      rows(tasks);
    };
  document.querySelectorAll(".row").forEach((row) => {
    const t = db.tasks.find((t) => t.id === row.dataset.id);
    row.querySelector("input").onchange = () =>
      update(() => toggle(db, t, day));
    row
      .querySelectorAll("button")
      .forEach((b) => (b.onclick = () => edit(t, row.dataset)));
  });
}
function edit(t, neighbors) {
  modal.innerHTML = `<form><div class="bar"><h2>Task details</h2><button type="button" id="close" aria-label="Close">×</button></div>
 <label>Title<input name="title" maxlength="240" required value="${esc(t.title)}"></label>
 <label>Description<textarea name="description" maxlength="10000">${esc(t.description)}</textarea></label>
 <label>Notes<textarea name="notes" maxlength="10000">${esc(t.notes)}</textarea></label>
 <div class="actions"><label>Priority<select name="priority">${options(t.priority)}</select></label>
 <label>Category<input name="category" maxlength="60" value="${esc(t.category)}"></label></div>
 <label>Scheduled date<input name="scheduled" type="date" required value="${t.scheduled}" max="9999-12-31" ${t.done ? "readonly" : ""}></label>
 <div class="actions">${t.done ? "" : `<button type="button" id="plan">Plan Tomorrow</button>`}
 <button type="button" id="up" ${neighbors.before ? "" : "disabled"}>↑ Up</button><button type="button" id="down" ${neighbors.after ? "" : "disabled"}>↓ Down</button></div>
 <p>Created ${t.created} · Originally scheduled ${t.original} · Carried ${t.count}× ${t.done ? "· Completed " + t.done : ""}</p>
 <div class="bar"><button type="button" id="delete">Delete</button><button class="primary">Done</button></div></form>`;
  const form = $("dialog form");
  let pending;
  async function save() {
    while (busy) await new Promise((resolve) => setTimeout(resolve, 30));
    clearTimeout(pending);
    const { scheduled, ...fields } = Object.fromEntries(new FormData(form));
    if (!form.checkValidity() || !fields.title.trim()) return false;
    fields.title = fields.title.trim();
    t = db.tasks.find((x) => x.id === t.id);
    if (
      t.scheduled === scheduled &&
      Object.keys(fields).every((k) => fields[k] === t[k])
    )
      return true;
    return update(() => {
      Object.assign(t, fields);
      move(db, t, scheduled, day);
    });
  }
  form.oninput = () => {
    clearTimeout(pending);
    pending = setTimeout(save, 600);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (await save()) modal.close();
  };
  function closeEditor() {
    if (!form.checkValidity() || !form.elements.title.value.trim()) {
      if (confirm("Discard invalid edits?")) {
        clearTimeout(pending);
        modal.close();
      }
    } else form.requestSubmit();
  }
  $("#close").onclick = closeEditor;
  modal.oncancel = (e) => {
    e.preventDefault();
    closeEditor();
  };
  if ($("#plan"))
    $("#plan").onclick = () => {
      form.elements.scheduled.value = tomorrow();
      form.requestSubmit();
    };
  for (const [id, key] of [
    ["up", "before"],
    ["down", "after"],
  ]) {
    $("#" + id).onclick = async () => {
      if (!(await save())) return;
      await update(() => {
        const a = db.tasks,
          i = a.findIndex((x) => x.id === t.id),
          j = a.findIndex((x) => x.id === neighbors[key]);
        if (i >= 0 && j >= 0) [a[i], a[j]] = [a[j], a[i]];
      });
      modal.close();
    };
  }
  $("#delete").onclick = async () => {
    if (confirm("Delete this task? Historical activity will remain.")) {
      clearTimeout(pending);
      if (
        await update(() =>
          removeTask(
            db,
            db.tasks.find((x) => x.id === t.id),
            day,
          ),
        )
      )
        modal.close();
    }
  };
  modal.showModal();
}
function historyView() {
  const s = summary(db, selected),
    n = s.planned.size,
    c = s.completed.size;
  const list = (title, m) =>
    `<h3>${title} · ${m.size}</h3>${[...m].map(([id, v]) => `<button class="historic" data-task="${id}">${esc(v)}</button>`).join("")}`;
  article.innerHTML = `<section class="heading"><div><span>${fmt(selected)}</span><h1>Daily review</h1></div><button class="primary" data-page="Tomorrow">Plan Tomorrow</button></section>
 <label>Choose a day <input type="date" id="calendar" value="${selected}" max="9999-12-31"></label>
 <h2>${c} of ${n} completed · ${n ? Math.round((100 * c) / n) : 0}%</h2>
 ${list("Completed", s.completed)}${list("Scheduled", s.planned)}${list("Created", s.created)}${list("Carried in", s.carried)}${list("Carried forward", s.forwarded)}
 <label>End-of-day notes<textarea id="note" maxlength="10000">${esc(db.notes[selected] || "")}</textarea></label>`;
  $("#calendar").onchange = (e) => {
    if (e.target.value && e.target.validity.valid) {
      selected = e.target.value;
      render();
    }
  };
  const noteDay = selected;
  $("#note").onchange = (e) =>
    update(() => (db.notes[noteDay] = e.target.value));
  document.querySelectorAll(".historic").forEach((b) => {
    const t = db.tasks.find((t) => t.id === b.dataset.task);
    b.disabled = !t;
    b.onclick = () => edit(t, {});
  });
}
function settings() {
  article.innerHTML = `<h1>Settings</h1><label>Your name<input id="name" maxlength="60" value="${esc(db.name)}"></label>
 <h3>Working days and automatic rollover</h3><p>Unfinished tasks move forward on selected days.</p><div class="actions">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) => `<label><input type="checkbox" value="${i}" ${db.days.includes(i) ? "checked" : ""}> ${d}</label>`).join("")}</div>
 <p>Next working day · ${fmt(tomorrow())}</p>
 <h3>Appearance</h3><div class="preferences">${[
   ["theme", "Theme", ["Light", "Dark", "System"]],
   ["motion", "Background motion", ["Animated", "Static", "Reduced"]],
   ["glass", "Glass opacity", ["Clear", "Balanced", "High contrast"]],
   ["layout", "Layout", ["Comfortable", "Compact"]],
 ]
   .map(
     ([key, label, values]) =>
       `<label>${label}<select data-pref="${key}">${values.map((v) => `<option ${v === (prefs[key] || (db.dark ? "Dark" : "Light")) ? "selected" : ""}>${v}</option>`).join("")}</select></label>`,
   )
   .join("")}</div>
 <h3>Data and backups</h3>${
   local
     ? `<div class="actions"><button id="export">Export encrypted</button><button id="import">Import backup</button><input type="file" hidden id="file" accept=".json,.dayflow"><button id="backup">Create backup</button></div>
 <p>Encrypted backups in ~/.dayflow/backups</p>${backups.map((name) => `<button class="restore" data-file="${esc(name)}">Restore ${esc(name)}</button>`).join("")}`
     : '<p>Encrypted in this browser only. Export a copy before clearing site data or changing devices.</p><div class="actions"><button id="export">Export encrypted</button><button id="import">Import backup</button><input type="file" hidden id="file" accept=".json,.dayflow"></div>'
 }`;
  article.insertAdjacentHTML(
    "beforeend",
    '<button id="logout">Log out</button>',
  );
  $("#logout").onclick = lock;
  $("#name").onchange = (e) => update(() => (db.name = e.target.value.trim()));
  article
    .querySelectorAll("[data-pref]")
    .forEach(
      (el) => (el.onchange = () => preference(el.dataset.pref, el.value)),
    );
  article.querySelectorAll("[type=checkbox]").forEach(
    (b) =>
      (b.onchange = () => {
        const days = [...article.querySelectorAll("input:checked")].map(
          (b) => +b.value,
        );
        if (!days.length) {
          b.checked = true;
          notice("Keep at least one working day");
          return;
        }
        update(() => (db.days = days));
      }),
  );
  $("#export").onclick = () => transfer();
  if (local) $("#backup").onclick = () => update(null, "backup");
  const replace = (op, data) =>
    confirm(
      "Replace all current data? A safety backup will be created first.",
    ) && update(null, op, data);
  $("#import").onclick = () => $("#file").click();
  $("#file").onchange = async (e) => {
    try {
      const f = e.target.files[0];
      if (!f) return;
      e.target.value = "";
      if (f.size > 24 * 1024 * 1024) throw Error();
      const record = JSON.parse(await f.text());
      if (record.format === "DAYFLOW-2") transfer(record);
      else if (local) replace("import", Vault.validate(record));
      else alert("Select an encrypted DAYFLOW export. Import legacy JSON in the Python app.");
    } catch {
      alert("Invalid or oversized backup file");
    }
  };
  article
    .querySelectorAll(".restore")
    .forEach((b) => (b.onclick = () => replace("restore", b.dataset.file)));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-page]");
  if (db && b) navigate(b.dataset.page);
});
$("#finder").insertAdjacentHTML("afterbegin", icon("search"));
$("#theme").onclick = () =>
  db &&
  preference(
    "theme",
    document.body.classList.contains("dark") ? "Light" : "Dark",
  );
$("#sideTheme").onclick = () => $("#theme").click();
$("#search").oninput = () => render();
document.onkeydown = (e) => {
  if (
    e.key === "/" &&
    !modal.open &&
    !$("#finder").hidden &&
    !e.target.matches("input,textarea,select")
  ) {
    e.preventDefault();
    $("#search").focus();
  }
};
window.addEventListener("focus", checkDay);
document.addEventListener("visibilitychange", checkDay);
setInterval(checkDay, 30000);
// Per-document session. No password or bearer token in persistent storage.
const idleLimit = 15 * 60 * 1000;
let token = "",
  lastActivity = 0,
  lastPing = 0,
  idleTimer,
  locking = false;
const sessionHeaders = () => ({
  "Content-Type": "application/json",
  "X-Dayflow-Session": token,
});
const password = $("#password");
$(".brand").append($("aside strong").cloneNode(true));
$("#loginTheme").onclick = () =>
  preference(
    "theme",
    document.body.classList.contains("dark") ? "Light" : "Dark",
  );
appearance();

function mask(show) {
  password.type = show ? "text" : "password";
  $("#reveal").setAttribute(
    "aria-label",
    show ? "Hide password" : "Show password",
  );
  $("#reveal").innerHTML = icon("eye");
}
paths.eye = "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0";
mask(false);
$("#reveal").onclick = () => {
  mask(password.type === "password");
  if (password.type === "text")
    $("#reveal path").setAttribute("d", paths.eye + "M3 3L21 21");
  password.focus();
};
password.oninput = () => ($("#error").textContent = "");

let vaultMode;
async function authenticate(value, confirmation) {
  if (local) {
    const response = await fetch("/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: value }),
    });
    if (response.status === 429)
      throw Error("Too many attempts. Try again shortly.");
    if (response.status === 401) return false;
    if (!response.ok) throw Error("Cannot connect to DAYFLOW.");
    token = (await response.json()).token;
    return true;
  }
  if (vaultMode !== "unlock") Vault.newPassphrase(value, confirmation);
  db = await Vault.unlock(value, vaultMode, emptyWorkspace);
  if (vaultMode !== "unlock") setGate("unlock");
  return true;
}

function setGate(mode) {
  vaultMode = mode;
  const setup = mode !== "unlock";
  $("#setup").hidden = !setup;
  $("#confirmPassword").disabled = !setup;
  $("#confirmPassword").required = setup;
  password.autocomplete = setup ? "new-password" : "current-password";
  $("#login h1").textContent = !setup ? "Welcome back" :
    mode === "migrate" ? "Protect your tasks" : "Welcome to DAYFLOW";
  $("#login p").textContent = !setup ? "Enter your password to open DAYFLOW." :
    (mode === "migrate" ? "Encrypt your existing tasks in this browser. " :
      "Create an encrypted workspace in this browser. ") +
    "Choose a new passphrase of at least 14 characters. It cannot be recovered.";
  $("#login label").textContent = setup ? "New passphrase" : "Password";
  password.placeholder = setup ? "Enter new passphrase" : "Enter password";
  $("#unlock").textContent = setup ? (mode === "migrate" ? "Encrypt existing tasks" : "Create workspace") : "Unlock";
  password.disabled = false;
  $("#unlock").disabled = false;
}

function revoke() {
  if (!token) return;
  fetch("/logout", {
    method: "POST",
    headers: sessionHeaders(),
    body: "{}",
    keepalive: true,
  }).catch(() => {});
  token = "";
}
function lock() {
  if (locking) return;
  locking = true;
  Vault.lock();
  db = null;
  backups = [];
  $(".app").hidden = true;
  modal.close();
  article.replaceChildren();
  modal.replaceChildren();
  $("#search").value = "";
  $("output").textContent = "";
  revoke();
  location.reload();
}
function checkIdle() {
  if (!lastActivity || locking) return;
  const remaining = idleLimit - (Date.now() - lastActivity);
  if (remaining <= 0) return lock();
  clearTimeout(idleTimer);
  idleTimer = setTimeout(checkIdle, remaining);
}
function activity(event) {
  if (!event.isTrusted || !lastActivity || locking) return;
  const now = Date.now();
  if (now - lastActivity >= idleLimit) return lock();
  lastActivity = now;
  if (token && now - lastPing >= 15000) {
    lastPing = now;
    fetch("/activity", {
      method: "POST",
      headers: sessionHeaders(),
      body: "{}",
    })
      .then((r) => {
        if (!r.ok) lock();
      })
      .catch(lock);
  }
}
for (const event of [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "touchstart",
])
  window.addEventListener(event, activity, { capture: true, passive: true });
window.addEventListener("focus", checkIdle, true);
document.addEventListener("visibilitychange", checkIdle, true);
window.addEventListener("pagehide", () => {
  $(".app").hidden = true;
  modal.close();
  password.value = "";
  $("#confirmPassword").value = "";
  Vault.lock();
  revoke();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) lock();
});

$("#login").onsubmit = async (e) => {
  e.preventDefault();
  if ($("#unlock").disabled) return;
  $("#unlock").disabled = true;
  $("#error").textContent = "";
  try {
    const attempt = authenticate(password.value, $("#confirmPassword").value);
    $("#confirmPassword").value = "";
    password.value = "";
    mask(false);
    if (!(await attempt)) throw Error("Incorrect password. Try again.");
    day = selected = today();
    month = day.slice(0, 7) + "-01";
    if (local) db = await api("load");
    if (rollover(db, day)) db = await api("save", db);
    render();
    lastActivity = lastPing = Date.now();
    checkIdle();
    $("#gate").hidden = true;
    $(".app").hidden = false;
    revealPage();
    $("#quick")?.focus();
  } catch (error) {
    revoke();
    Vault.lock();
    db = null;
    $("#error").textContent = error.message;
    password.focus();
  } finally {
    $("#unlock").disabled = false;
  }
};

// Never enable the form before the login handler and storage mode are ready.
if (local) setGate("unlock");
else Vault.prepare().then(setGate).catch(error => {
  $("#error").textContent = error.message;
});

// Portable encrypted exports use a separate passphrase so a backup can be
// opened in a different browser or a fresh local installation.
function transfer(record) {
  const importing = !!record;
  if (importing && !local && (db.tasks.length || db.events.length || Object.keys(db.notes).length)) {
    notice("Import into an empty browser workspace, or use the Python app for a protected replacement.");
    return;
  }
  modal.innerHTML = `<form><h2>${importing ? "Import encrypted backup" : "Export encrypted backup"}</h2>
    <p>${importing ? "Enter the passphrase used for this backup." : "Choose a separate passphrase of at least 14 characters. Keep it safe to restore your tasks."}</p>
    <label>Backup passphrase<input id="backupPass" type="password" maxlength="256" autocomplete="off" required></label>
    ${importing ? "" : '<label>Confirm passphrase<input id="backupConfirm" type="password" maxlength="256" autocomplete="off" required></label>'}
    <p id="transferError" role="alert"></p>
    <div class="bar"><button type="button" id="cancelTransfer">Cancel</button>
    <button class="primary" id="submitTransfer">${importing ? "Decrypt" : "Download"}</button></div></form>`;
  const form = modal.querySelector("form");
  modal.oncancel = null;
  const submit = $("#submitTransfer");
  $("#cancelTransfer").onclick = () => modal.close();
  modal.addEventListener("close", () => form.reset(), { once: true });
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const value = $("#backupPass").value;
      if (importing) {
        const restored = await Vault.unpack(value, record);
        if (!modal.open || !form.isConnected || locking) return;
        const prompt = local ? "Replace the workspace? A safety backup will be created first." :
          "Replace your empty browser workspace and its profile with this backup?";
        if (!confirm(prompt) || !(await update(null, "import", restored))) return;
        notice("Encrypted backup imported.");
      } else {
        Vault.newPassphrase(value, $("#backupConfirm").value);
        const encrypted = await Vault.pack(value, db);
        if (!modal.open || !form.isConnected || locking) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([JSON.stringify(encrypted)], { type: "application/json" }));
        a.download = "dayflow-" + day + ".dayflow";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      if (form.isConnected) modal.close();
    } catch (error) {
      if (form.isConnected) $("#transferError").textContent = error.message;
    } finally {
      form.reset();
      submit.disabled = false;
    }
  };
  modal.showModal();
}
