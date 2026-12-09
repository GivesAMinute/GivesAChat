import { describe, it, expect } from "vitest";

/* ---------------------------------------------------------
   The goals payload, verbatim from a live call on
   10 Dec 2026, trimmed to the fields the mapping reads.

   Velora documents this endpoint's path and scope but not its
   response, so the first mapping was guesswork and was wrong:
   it looked for `current` on the outer object, found nothing,
   and would have drawn "0 / 2" with an empty fill. A bar that
   is confidently wrong is worse than no bar, so the real shape
   is pinned here.

   The logic under test is inlined rather than imported because
   it lives inside the worker's fetch handler. If that moves to
   its own module, point this at it instead — the assertions
   are the valuable part.
--------------------------------------------------------- */

const REAL = {
  goals: [
    {
      id: "b56fa489-aeea-4890-bdb8-80cbf4d2ef99",
      kind: "goal",
      name: "Can we DOUBLE our subs?",
      target: 2,
      periodStartValue: 1,
      showOnChannel: true,
      timerMode: "subathon",
      state: {
        goal: { value: 1, target: 2, progress: 0.5, completed: false },
        subathon: null
      }
    }
  ]
};

function mapGoals(data) {
  const list = Array.isArray(data?.goals)
    ? data.goals
    : Array.isArray(data)
      ? data
      : Array.isArray(data?.items)
        ? data.items
        : data && typeof data === "object"
          ? [data]
          : [];

  const goals = list.filter(
    (g) => g && typeof g === "object" && (g.kind === undefined || g.kind === "goal")
  );

  const active =
    goals.find((x) => x?.state?.goal?.completed === false) || goals[0];

  if (!active) return null;

  const g = active.state?.goal || {};
  const current = Number(g.value ?? active.periodStartValue ?? 0);
  const target = Number(g.target ?? active.target ?? 0);

  const goal = {
    title: active.name || active.title || "Goal",
    current: Number.isFinite(current) ? current : 0,
    target: Number.isFinite(target) && target > 0 ? target : 0,
    completed: g.completed === true
  };

  const fraction = Number.isFinite(Number(g.progress))
    ? Number(g.progress)
    : goal.target > 0
      ? goal.current / goal.target
      : 0;

  goal.percent = Math.max(0, Math.min(100, fraction * 100));

  /* No target, nothing to draw — see the worker for why a bare
     {} reaches this point at all. */
  if (!goal.target) return null;

  return goal;
}

describe("goals payload mapping", () => {
  it("reads the real payload correctly", () => {
    expect(mapGoals(REAL)).toEqual({
      title: "Can we DOUBLE our subs?",
      current: 1,
      target: 2,
      completed: false,
      percent: 50
    });
  });

  /* ⭐ THE BUG THIS REPLACED. */
  it("does not report 0 when the value is nested in state.goal", () => {
    expect(mapGoals(REAL).current).toBe(1);
  });

  it("treats progress as a fraction, not a percentage", () => {
    /* progress 0.5 must become 50%, never 0.5% — and it must
       never be mistaken for the current VALUE. */
    const out = mapGoals(REAL);
    expect(out.percent).toBe(50);
    expect(out.current).not.toBe(0.5);
  });

  /* ⭐ This endpoint returns the channel's whole widget set.
     The payload carries timerMode, showPolls, showPredictions
     and showGiveaways, so other kinds can share the list and
     list[0] would eventually put a poll in the sub goal bar. */
  it("ignores widgets that are not goals", () => {
    const mixed = {
      goals: [
        { kind: "poll", name: "Which game next?", state: {} },
        REAL.goals[0]
      ]
    };
    expect(mapGoals(mixed).title).toBe("Can we DOUBLE our subs?");
  });

  it("prefers a running goal over a completed one", () => {
    const two = {
      goals: [
        { kind: "goal", name: "Done", target: 5,
          state: { goal: { value: 5, target: 5, progress: 1, completed: true } } },
        REAL.goals[0]
      ]
    };
    expect(mapGoals(two).title).toBe("Can we DOUBLE our subs?");
  });

  it("still shows a completed goal when it is the only one", () => {
    const done = {
      goals: [
        { kind: "goal", name: "Done", target: 5,
          state: { goal: { value: 5, target: 5, progress: 1, completed: true } } }
      ]
    };
    const out = mapGoals(done);
    expect(out.completed).toBe(true);
    expect(out.percent).toBe(100);
  });

  it("clamps a progress value beyond the target", () => {
    const over = {
      goals: [
        { kind: "goal", name: "Smashed it", target: 2,
          state: { goal: { value: 7, target: 2, progress: 3.5, completed: true } } }
      ]
    };
    expect(mapGoals(over).percent).toBe(100);
  });

  it("returns null when there are no goals", () => {
    expect(mapGoals({ goals: [] })).toBe(null);
    expect(mapGoals({})).toBe(null);
  });
});
