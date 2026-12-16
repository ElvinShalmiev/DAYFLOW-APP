"use strict";
const iso = (d) =>
  [
    String(d.getFullYear()).padStart(4, "0"),
    ...[d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")),
  ].join("-");
const date = (s) => new Date(s + "T12:00:00");
function shift(s, n = 1) {
  const d = date(s);
  d.setDate(d.getDate() + n);
  return iso(d);
}
function nextDay(db, s) {
  for (let i = 1; i <= 7; i++) {
    const next = shift(s, i);
    if (db.days.includes(date(next).getDay())) return next;
  }
  throw Error("Choose a working day");
}
function eventFor(db, t, kind, day) {
  db.events.push({ id: t.id, title: t.title, kind, day });
}
function create(db, title, day, scheduled = day) {
  if (!title.trim() || title.length > 240) throw Error("Enter a task title");
  const t = {
    id: crypto.randomUUID(),
    title: title.trim(),
    description: "",
    notes: "",
    category: "",
    priority: "Normal",
    created: day,
    scheduled,
    original: scheduled,
    done: null,
    count: 0,
    carried: false,
  };
  db.tasks.push(t);
  eventFor(db, t, "created", day);
  eventFor(db, t, "planned", scheduled);
  return t;
}
function move(db, t, target, day) {
  if (t.scheduled === target) return;
  if (t.scheduled >= day) eventFor(db, t, "removed", t.scheduled);
  t.scheduled = target;
  t.carried = false;
  eventFor(db, t, "planned", target);
}
function toggle(db, t, day) {
  if (t.done) {
    t.done = null;
    if (t.scheduled < day) move(db, t, day, day);
    eventFor(db, t, "reopened", day);
  } else {
    move(db, t, day, day);
    t.done = day;
    eventFor(db, t, "completed", day);
  }
}
function removeTask(db, t, day) {
  if (t.scheduled >= day) eventFor(db, t, "removed", t.scheduled);
  db.tasks.splice(db.tasks.indexOf(t), 1);
}
function rollover(db, day) {
  if (!db.days.includes(date(day).getDay())) return false;
  let changed = false;
  for (const t of db.tasks) {
    if (t.done || t.scheduled >= day) continue;
    while (t.scheduled < day) {
      if (db.events.length > 120000)
        throw Error("History limit reached. Export your workspace.");
      eventFor(db, t, "forwarded", t.scheduled);
      t.scheduled = nextDay(db, t.scheduled);
      t.count++;
      t.carried = true;
      eventFor(db, t, "carried", t.scheduled);
      changed = true;
    }
  }
  return changed;
}
function summary(db, day) {
  const planned = new Map(),
    completed = new Map(),
    created = new Map(),
    forwarded = new Map(),
    carried = new Map();
  for (const e of db.events) {
    if (e.day !== day) continue;
    const { kind, id, title } = e;
    if (kind === "removed") {
      planned.delete(id);
      completed.delete(id);
    }
    if (kind === "reopened") completed.delete(id);
    if (kind === "planned" || kind === "carried" || kind === "completed")
      planned.set(id, title);
    const list = { completed, created, forwarded, carried }[kind];
    if (list) list.set(id, title);
  }
  return { planned, completed, created, forwarded, carried };
}
if (typeof module !== "undefined")
  module.exports = {
    create,
    move,
    toggle,
    removeTask,
    rollover,
    summary,
    nextDay,
  };
