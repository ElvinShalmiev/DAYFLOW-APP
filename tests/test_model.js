const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  create,
  move,
  toggle,
  removeTask,
  rollover,
  summary,
  nextDay,
} = require("../static/model");
const fresh = () => ({ tasks: [], events: [], days: [0, 1, 2, 3, 4] });
const thu = "2026-01-01",
  fri = "2026-01-02",
  sun = "2026-01-04",
  wed = "2026-01-07";
test("empty workspace", () => {
  const d = fresh();
  assert.equal(rollover(d, sun), false);
  assert.equal(summary(d, sun).planned.size, 0);
});
test("create, edit, complete, reopen and delete", () => {
  const d = fresh(),
    t = create(d, "Example", thu);
  t.title = "Updated";
  toggle(d, t, thu);
  assert.equal(summary(d, thu).completed.get(t.id), "Updated");
  toggle(d, t, thu);
  assert.equal(summary(d, thu).completed.size, 0);
  removeTask(d, t, thu);
  assert.equal(d.tasks.length, 0);
  assert.throws(() => create(d, "   ", thu));
});
test("weekend and custom workweek", () => {
  const d = fresh(),
    t = create(d, "Test", thu);
  assert.equal(nextDay(d, thu), sun);
  assert.equal(rollover(d, fri), false);
  assert.equal(t.scheduled, thu);
  d.days = [1, 2, 3, 4, 5];
  rollover(d, fri);
  assert.equal(t.scheduled, fri);
});
test("missed days, repeat, completed and future exclusions", () => {
  const d = fresh(),
    t = create(d, "Example", thu),
    done = create(d, "Finished", thu),
    later = create(d, "Later", thu, wed);
  Object.assign(t, { notes: "keep", description: "test", priority: "High" });
  toggle(d, done, thu);
  rollover(d, "2026-01-06");
  const copy = structuredClone(d);
  rollover(d, "2026-01-06");
  assert.deepEqual(copy, d);
  assert.deepEqual(
    [t.count, t.created, t.original, t.notes, t.description, t.priority],
    [3, thu, thu, "keep", "test", "High"],
  );
  assert.deepEqual(
    [done.scheduled, later.scheduled, d.tasks.length],
    [thu, wed, 3],
  );
  assert.equal(summary(d, thu).forwarded.size, 1);
  assert.equal(summary(d, sun).carried.size, 1);
});
test("past statistics survive later changes", () => {
  const d = fresh(),
    t = create(d, "Before", thu);
  toggle(d, t, thu);
  toggle(d, t, sun);
  rollover(d, sun);
  t.title = "After";
  move(d, t, wed, sun);
  assert.equal(summary(d, thu).completed.get(t.id), "Before");
  assert.equal(summary(d, sun).planned.size, 0);
  assert.equal(summary(d, wed).planned.size, 1);
});
