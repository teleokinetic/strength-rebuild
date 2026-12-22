/* Strength Rebuild — v2: one gym surface, one-press set (silent timer).
   No per-set logging: tracked slots capture one working weight (prefilled
   from last session), menu slots take a note. Sets are counted, never
   logged — on "N×" slots the ring banks a set per tap and each tap starts
   that exercise's rest itself; the dock stays for manual rests. */

'use strict';

/* ============================== state ============================== */

const STORE_KEY = 'sr-state-v2';
const V1_KEY = 'sr-state-v1';        // read-only: migration source, never written
const APP_VERSION = '4.1.0';

let state = null;

function slug(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function defaultState() {
  return {
    version: 2,
    settings: {
      unit: 'lb', theme: 'auto', restNormal: 105, restHeavy: 170, lastExport: null,
      recalDate: '2026-08-29', targetsOpen: false,
    },
    program: JSON.parse(JSON.stringify(SEED_PROGRAM)),
    sessions: [],
    offdays: [],
    active: null,
  };
}

function validState(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (obj.version !== 2) return false;
  const s = obj.settings;
  if (!s || typeof s !== 'object') return false;
  if (s.unit == null || s.theme == null || !(s.restNormal > 0) || !(s.restHeavy > 0)) return false;
  if (!obj.program || !Array.isArray(obj.program.days)) return false;
  if (!Array.isArray(obj.sessions)) return false;
  return true;
}

// v1 → v2: per-set logs collapse to one working weight (the heaviest set),
// but the raw sets ride along under `sets` so nothing is lost for export
// analysis. The v1 blob itself is left in localStorage untouched as a backup.
function migrateV1Sessions(v1) {
  const out = [];
  const collapse = (entry) => {
    let w = '';
    for (const set of entry.sets || []) {
      const n = parseFloat(set.w);
      if (Number.isFinite(n) && (w === '' || n > w)) w = n;
    }
    return {
      exerciseId: entry.exerciseId || slug(entry.name),
      name: entry.name,
      weight: w,
      note: entry.note || '',
      sets: entry.sets || [],
    };
  };
  for (const sess of v1.sessions || []) {
    out.push({
      id: sess.id, v: 1,
      dayId: sess.dayId, dayName: sess.dayName,
      startedAt: sess.startedAt, endedAt: sess.endedAt,
      note: sess.note || '',
      entries: (sess.entries || []).map(collapse),
    });
  }
  // A v1 session left mid-flight still holds real logged sets — keep them.
  if (v1.active && v1.active.entries) {
    const entries = [];
    for (const slotId in v1.active.entries) {
      const e = v1.active.entries[slotId];
      const done = (e.sets || []).filter((s) => s.done);
      if (done.length) entries.push(collapse({ exerciseId: e.exerciseId, name: e.exerciseId, note: e.note, sets: done }));
    }
    if (entries.length) {
      out.push({
        id: 'v1-active', v: 1,
        dayId: v1.active.dayId, dayName: v1.active.dayId,
        startedAt: v1.active.startedAt, endedAt: v1.active.startedAt,
        note: '(recovered mid-session log)',
        entries,
      });
    }
  }
  return out;
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (validState(parsed)) {
        state = parsed;
        // settings added after v2 shipped — backfill on existing devices
        if (state.settings.recalDate == null) state.settings.recalDate = '2026-08-29';
        if (state.settings.targetsOpen == null) state.settings.targetsOpen = false;
        return;
      }
    }
  } catch (e) { /* corrupted → fall through */ }

  state = defaultState();
  try {
    const rawV1 = localStorage.getItem(V1_KEY);
    if (rawV1) {
      const v1 = JSON.parse(rawV1);
      if (v1 && v1.version === 1) {
        state.sessions = migrateV1Sessions(v1);
        if (v1.settings) {
          if (v1.settings.theme) state.settings.theme = v1.settings.theme;
          if (v1.settings.unit) state.settings.unit = v1.settings.unit;
        }
      }
    }
  } catch (e) { /* v1 unreadable → fresh start */ }
  save();
}

// One-time program updates for installed devices — the seed only reaches
// fresh installs; the live program sits in localStorage. Staged by
// specVersion so each patch runs once and in-app edits afterward stick.
function patchProgram() {
  const p = state.program;
  if (!p) return;
  const v = parseFloat(p.specVersion) || 0;
  if (v >= 3.93) return;

  // 0.4: Bulgarian split squat becomes Stork squat; both days open
  // with a no-weight Prep slot (wrist prep + passive/active hangs).
  if (v < 0.4) {
    for (const day of p.days) {
      const bsq = day.slots.find((s) => slug(s.name) === 'bulgarian-split-squat-rfe');
      if (bsq) bsq.name = 'Stork squat';
      if (!day.slots.some((s) => slug(s.name) === 'prep')) {
        day.slots.unshift({
          id: 'prep-' + day.id, name: 'Prep', target: '~4 min',
          track: false, rest: 'normal',
          menu: [
            'Wrist circles — slow, through the end-ranges',
            'Quadruped rocking on palms — fingers forward, out, back toward knees',
            'Back-of-hand rocking, light',
            'Passive hang → active hang × 2',
          ],
          cue: 'Wake the wrists and shoulders — easy loading, wide angles, nothing near effort',
        });
      }
    }
  }

  // 0.5: Day A prep drops the hangs — that day already closes on them.
  if (v < 0.5) {
    const dayA = p.days.find((d) => d.id === 'dayA');
    const prepA = dayA && dayA.slots.find((s) => slug(s.name) === 'prep');
    if (prepA && prepA.menu) {
      prepA.menu = prepA.menu.filter((m) => !/passive hang/i.test(m));
      if (prepA.target === '~4 min') prepA.target = '~3 min';
      if (/wrists and shoulders/.test(prepA.cue || '')) {
        prepA.cue = 'Wake the wrists — easy loading, wide angles, nothing near effort';
      }
    }
  }

  // 0.6: he's been back-squatting — rename the slot AND relabel the
  // logged history, since those loads were back-squat loads all along.
  // Prefill follows the history rewrite automatically.
  if (v < 0.6) {
    for (const day of p.days) {
      const sq = day.slots.find((s) => slug(s.name) === 'front-squat');
      if (sq) sq.name = 'Back squat';
    }
    for (const sess of state.sessions) {
      for (const e of sess.entries || []) {
        if (e.exerciseId === 'front-squat') { e.exerciseId = 'back-squat'; e.name = 'Back squat'; }
      }
    }
  }

  // 0.7: row progression made explicit — reps before load.
  if (v < 0.7) {
    for (const day of p.days) {
      const row = day.slots.find((s) => slug(s.name) === 'one-arm-db-row');
      if (row) row.cue = 'Reps first — build to 3×8–10, then +5 · bench support, lead with the shoulder blade';
    }
  }

  // 0.8: working-reps capture on reps-first slots (row, chins), plus a
  // one-time backfill of entry.reps from v1 per-set history so prefill
  // and the board have honest numbers on day one.
  if (v < 0.8) {
    for (const sess of state.sessions) {
      for (const e of sess.entries || []) {
        if (e.reps == null && Array.isArray(e.sets)) {
          let best = '';
          for (const set of e.sets) {
            const n = parseInt(set.r, 10);
            if (Number.isFinite(n) && (best === '' || n > best)) best = n;
          }
          if (best !== '') e.reps = best;
        }
      }
    }
  }

  // 0.9: reps tracking on every double-progression slot — anything with a
  // rep RANGE (the range is the trigger mechanism; fixed-rep and distance
  // slots have no rep dial and stay weight-only).
  if (v < 0.9) {
    const DOUBLE_PROGRESSION = [
      'one-arm-db-row', 'chin-up-strict',
      'db-bench-press', 'stork-squat', 'pallof-press',
      'db-romanian-deadlift', 'db-standing-overhead-press',
    ];
    for (const day of p.days) {
      for (const s of day.slots) {
        if (DOUBLE_PROGRESSION.indexOf(slug(s.name)) !== -1) s.reps = true;
      }
    }
  }

  // 1.0: dead-hang time test on the Day A hang slot — occasional, logged
  // via the note button, read at recalibrations.
  if (v < 1.0) {
    for (const day of p.days) {
      const hang = day.slots.find((s) => slug(s.name) === 'hang-grip');
      if (hang && hang.menu && !hang.menu.some((m) => /Dead-hang max/.test(m))) {
        hang.menu.push('Dead-hang max — occasional test: 60 s solid · 90 s strong (log it in a note)');
      }
    }
  }

  // 1.1: deep-flexion reclaim (his 8/1 ask) — active knee flexion at short
  // muscle length, the semiT+gracilis harvest deficit; opposite end from the
  // slider curl's long-length eccentrics, so knee-flexion work lands both days.
  if (v < 1.1) {
    const dayB = p.days.find((d) => d.id === 'dayB');
    if (dayB && !dayB.slots.some((s) => slug(s.name) === 'heel-to-butt-curl')) {
      dayB.slots.push({
        id: 'b7', name: 'Heel-to-butt curl', target: '2×5–8 /side',
        track: false, rest: 'normal',
        menu: [
          'Prone curl — pause 3–5 s at max closure',
          'Standing pull — hip extended, no back arch',
          'Assisted overpressure — hand or strap closes the last bit, hold against it',
          'Any of these with toes turned in — medial-hamstring bias',
        ],
        cue: 'Right leads, rep-matched — the last 20° of closure is the exercise; clicking OK, sharp pinch = back off',
      });
    }
  }

  // 1.2: single-leg calf closes Day B (pulled forward from the 8/29 recal
  // agenda at his ask) — soleus-biased bent-knee work, ACL-side capacity;
  // also supports the dorsiflexion strategy that quiets the knee click.
  if (v < 1.2) {
    const dayB = p.days.find((d) => d.id === 'dayB');
    if (dayB && !dayB.slots.some((s) => slug(s.name) === 'calf-single-leg')) {
      dayB.slots.push({
        id: 'b8', name: 'Calf, single-leg', target: '2×8–15 /side',
        track: true, reps: true, rest: 'normal',
        menu: [
          'Split Squat Iso w Calf Raise — front foot off a box edge, nothing moves but the heel',
          '3D Calf Raise — drive the roller into the wall, find the angles',
        ],
        cue: 'Right leads, rep-matched — bent knee, full range, slow heel drop; ribs down, weight forward',
      });
    }
  }

  // 1.3: hollow body replaces the hanging leg raise — shared slot with
  // Carolina's Forte program so they can do it together; anti-extension
  // work the week was otherwise missing (Pallof covers rotation, carry
  // covers lateral). Same position in the Day B order.
  if (v < 1.3) {
    const dayB = p.days.find((d) => d.id === 'dayB');
    const hlr = dayB && dayB.slots.find((s) => slug(s.name) === 'hanging-leg-raise');
    if (hlr) {
      hlr.name = 'Hollow body';
      hlr.target = '3×20–30 s';
      hlr.menu = [
        'Tuck hollow — low back pressed into the floor',
        'One leg extended',
        'Full hollow — arms overhead last',
        'Rocking hollow — once the shape is solid',
      ];
      hlr.cue = 'Low back glued down — shrink the shape before it breaks';
    }
  }

  // 1.4: the slider curl becomes the Nordic ladder — the loose variant menu
  // becomes ordered rungs (Forte's rung-pill pattern). Tap today's rung; it
  // carries forward like a weight, and the board's Nordic row reads it live.
  // Old slider-leg-curl note entries stay put — they really were slider curls.
  if (v < 1.4) {
    const dayA = p.days.find((d) => d.id === 'dayA');
    const s = dayA && dayA.slots.find((x) => slug(x.name) === 'slider-leg-curl');
    if (s && !s.rungs) {
      s.name = 'Nordic ladder';
      s.target = '3×4–8';
      delete s.menu;
      s.rungs = [
        'Bilateral slider', 'Single-leg slider', 'Shallow negative',
        'Full negative', 'Band assist', 'Full Nordic',
      ];
      s.cue = 'Slow 3–5 s eccentric; right leads, rep-matched — own a rung crisp, then move up';
    }
  }

  // 1.5: the anti-extension package (his call, 2026-08-07). The Pallof after
  // bench was pressing on spent muscles — four buffer slots didn't save it,
  // so it moves to the bench-free day: Day B, after the transitional squats
  // and BEFORE the walkout ladder (the light press-out goes first, walkouts
  // would wreck it in return). Hollow body folds in as the ladder's floor
  // rung; the hanging leg raise returns as a hang-slot option — its limits
  // are grip and hip flexors, so it lives with the hangs, not the ladder.
  if (v < 1.5) {
    const dayA = p.days.find((d) => d.id === 'dayA');
    const dayB = p.days.find((d) => d.id === 'dayB');
    if (dayA && dayB) {
      const i = dayA.slots.findIndex((s) => slug(s.name) === 'pallof-press');
      if (i !== -1 && !dayB.slots.some((s) => slug(s.name) === 'pallof-press')) {
        const pallof = dayA.slots.splice(i, 1)[0];
        pallof.cue = "Resist rotation, don't create it — moved off bench day, fresh shoulders";
        const j = dayB.slots.findIndex((s) => slug(s.name) === 'transitional-squats');
        dayB.slots.splice(j === -1 ? dayB.slots.length : j + 1, 0, pallof);
      }
    }
    const hb = dayB && dayB.slots.find((s) => slug(s.name) === 'hollow-body');
    if (hb && !hb.rungs) {
      hb.name = 'Anti-extension ladder';
      hb.target = '1–2×5–8';
      delete hb.menu;
      hb.rungs = [
        'Hollow body — 45 s',
        'All-fours → plank',
        'Accordion walk — down dog → plank',
        'Elbow accordion — knees ↔ elbows',
        'Kneeling walkout — reach is the dial',
        'Kneeling rollout — wheel or sliders',
        'Standing rollout',
      ];
      hb.cue = 'Pass a rung: full reps, no low-back sag, breath never stops — then reach further';
    }
    const hang = dayA && dayA.slots.find((s) => slug(s.name) === 'hang-grip');
    if (hang && hang.menu && !hang.menu.some((m) => /leg raise/i.test(m))) {
      hang.menu.splice(4, 0, 'Hanging leg raise — knees or toes-to-bar; curl the pelvis first, no swing');
    }
  }

  // 1.6: the pairing map (his 8/12 call — Forte's pair model, ported).
  // Same-letter slots within a day are done together, alternating sets; a
  // group can carry its own rest (pairRest) — press + chins at 1:30, the
  // Day B finisher trio at 1:00. The Pallof stands alone before the trio.
  if (v < 1.6) {
    const set = (day, key, fields) => {
      const s = day && day.slots.find((x) => slug(x.name) === key);
      if (s) Object.assign(s, fields);
    };
    const dayA = p.days.find((d) => d.id === 'dayA');
    set(dayA, 'db-bench-press', { pair: 'a', short: 'the bench' });
    set(dayA, 'one-arm-db-row', { pair: 'a', short: 'the row' });
    set(dayA, 'nordic-ladder', { pair: 'b', short: 'Nordics' });
    set(dayA, 'suitcase-carry', { pair: 'b', short: 'the carry' });
    const dayB = p.days.find((d) => d.id === 'dayB');
    set(dayB, 'db-standing-overhead-press', { pair: 'a', short: 'the press', pairRest: 90 });
    set(dayB, 'chin-up-strict', { pair: 'a', short: 'chins', pairRest: 90 });
    set(dayB, 'anti-extension-ladder', { pair: 'b', short: 'the ladder', pairRest: 60 });
    set(dayB, 'heel-to-butt-curl', { pair: 'b', short: 'heel curls', pairRest: 60 });
    set(dayB, 'calf-single-leg', { pair: 'b', short: 'calves', pairRest: 60 });
  }

  // 1.7: press range widens to 6–10 (his 8/15 call) — a little joint room;
  // he waves load up and down inside the range rather than riding the top.
  if (v < 1.7) {
    const dayB = p.days.find((d) => d.id === 'dayB');
    const press = dayB && dayB.slots.find((s) => slug(s.name) === 'db-standing-overhead-press');
    if (press) press.target = '3×6–10 · RIR 2–3';
  }

  // 1.8: the quiet program (his 9/30 call). He knows the work now, so the
  // cues and warm-up lines come off everything but the hang, the prep and
  // jump menus go, and the Day B finishers read in short names. Ladder
  // rungs are renamed in the logged history too so the rail and the board
  // keep their place. Transitional squats get a set count so the ring
  // counts them like the other lifts.
  if (v < 1.8) {
    const RUNGS = {
      'Hollow body — 45 s': 'Hollow body',
      'All-fours → plank': 'All-fours to plank',
      'Accordion walk — down dog → plank': 'Accordion walk',
      'Elbow accordion — knees ↔ elbows': 'Elbow accordion',
      'Kneeling walkout — reach is the dial': 'Kneeling walkout',
      'Kneeling rollout — wheel or sliders': 'Kneeling rollout',
    };
    const MENUS = {
      'Prone curl — pause 3–5 s at max closure': 'Prone curl',
      'Standing pull — hip extended, no back arch': 'Standing pull',
      'Assisted overpressure — hand or strap closes the last bit, hold against it': 'Assisted overpressure',
      'Any of these with toes turned in — medial-hamstring bias': 'Toes turned in',
      'Split Squat Iso w Calf Raise — front foot off a box edge, nothing moves but the heel': 'Split squat iso + calf raise',
      '3D Calf Raise — drive the roller into the wall, find the angles': '3D calf raise',
    };
    for (const day of p.days) {
      for (const s of day.slots) {
        const k = slug(s.name);
        if (k !== 'hang-grip') { delete s.cue; delete s.warmup; }
        if (k === 'prep' || k === 'jump-to-targets') delete s.menu;
        if (k === 'transitional-squats' && /shapes/.test(s.target || '')) s.target = '3 sets · one per shape';
        if (k === 'anti-extension-ladder' && Array.isArray(s.rungs)) s.rungs = s.rungs.map((r) => RUNGS[r] || r);
        if ((k === 'heel-to-butt-curl' || k === 'calf-single-leg') && Array.isArray(s.menu)) {
          s.menu = s.menu.map((m) => MENUS[m] || m);
        }
      }
    }
    for (const sess of state.sessions) {
      for (const e of sess.entries || []) {
        if (e.exerciseId === 'anti-extension-ladder' && RUNGS[e.rung]) e.rung = RUNGS[e.rung];
      }
    }
    if (state.active && state.active.entries) {
      for (const id in state.active.entries) {
        const e = state.active.entries[id];
        if (e && RUNGS[e.rung]) e.rung = RUNGS[e.rung];
      }
    }
  }

  // 1.9: press and chins come apart (his 10/4 call) — each done on its own
  // with full rest between sets, no alternating. The pair and its 1:30
  // group rest go; both fall back to the normal tier.
  if (v < 1.9) {
    const dayB = p.days.find((d) => d.id === 'dayB');
    for (const s of (dayB ? dayB.slots : [])) {
      const k = slug(s.name);
      if (k === 'db-standing-overhead-press' || k === 'chin-up-strict') {
        delete s.pair; delete s.pairRest;
      }
    }
  }

  // 2.0: and both take the heavy tier (his 10/4 follow-up).
  if (v < 2.0) {
    const dayB = p.days.find((d) => d.id === 'dayB');
    for (const s of (dayB ? dayB.slots : [])) {
      const k = slug(s.name);
      if (k === 'db-standing-overhead-press' || k === 'chin-up-strict') s.rest = 'heavy';
    }
  }

  // 2.1: Day A (his 10/7 call) — the jumps come off the front, and the
  // hamstring curl machine takes the Nordic ladder's place, still paired
  // with the carry. Old Nordic entries stay in the log as they were.
  if (v < 2.1) {
    const dayA = p.days.find((d) => d.id === 'dayA');
    if (dayA) {
      dayA.slots = dayA.slots.filter((s) => slug(s.name) !== 'jump-to-targets');
      const i = dayA.slots.findIndex((s) => slug(s.name) === 'nordic-ladder');
      const curl = {
        id: 'a10', name: 'Hamstring curl machine', target: '3×8–12 · RIR 2–3',
        track: true, reps: true, rest: 'normal', pair: 'b', short: 'curls',
      };
      if (!dayA.slots.some((s) => slug(s.name) === 'hamstring-curl-machine')) {
        if (i !== -1) dayA.slots.splice(i, 1, curl);
        else dayA.slots.push(curl);
      }
    }
  }

  // 3.0: three days (his 10/17 call) — Day C (Monday, the light day),
  // Day A (Wednesday, still squat + horizontal) and Day B (Saturday, still
  // hinge + vertical). The days are rebuilt whole from the seed; slot ids
  // and exercise names carry over wherever a lift continues, so history,
  // prefill and the Gym Log read straight through. The old program is kept
  // under programBackup. A slot's `start` is a one-time Week 1 prefill,
  // stamped now and used until that lift is next logged.
  if (v < 3.0) {
    state.programBackup = {
      at: Date.now(), specVersion: p.specVersion || '',
      days: JSON.parse(JSON.stringify(p.days)),
    };
    const now = Date.now();
    p.days = JSON.parse(JSON.stringify(SEED_PROGRAM.days));
    for (const d of p.days) for (const s of d.slots) if (s.start != null) s.startAt = now;
  }

  // 3.2: focus names (his 10/22 call). Each day keeps its name ("Day B")
  // as the subtitle and in the log, so history and the Gym Log read
  // straight through; the title is display only.
  if (v < 3.2) {
    for (const d of p.days) {
      const seed = SEED_PROGRAM.days.find((x) => x.id === d.id);
      if (seed && seed.title && !d.title) d.title = seed.title;
    }
  }

  // 3.3: back squat gets the reps picker (his 10/28 ask) — the Gym Log
  // showed squat loads with no reps, so the trend couldn't be read.
  if (v < 3.3) {
    for (const d of p.days) {
      for (const s of d.slots) if (slug(s.name) === 'back-squat') s.reps = true;
    }
  }

  // 3.4: back squat goes double-progression (his 10/28 call) — load-only
  // +5s stalled at 175–185, so reps climb 5→8, then +5 lb and back to 5.
  if (v < 3.4) {
    for (const d of p.days) {
      for (const s of d.slots) {
        if (slug(s.name) !== 'back-squat') continue;
        s.target = '4×5–8 · top + 3 back-off';
        s.cue = 'Top set ~2 RIR · reps first — top set hits 8, then +5 lb';
      }
    }
  }

  // 3.5: the v3.5 spec (his 11/22 call). Days rebuilt whole from the seed,
  // old program kept under programBackup. History carries only where the
  // lift is near-identical: chin-up → weighted pull-up, reverse crunch →
  // incline reverse crunch — those log entries are relabelled (the old name
  // kept under `was`), so prefill and Progression read straight through.
  // Everything else that changed starts its own line; the old lines stay.
  if (v < 3.5) {
    state.programBackup = {
      at: Date.now(), specVersion: p.specVersion || '',
      days: JSON.parse(JSON.stringify(p.days)),
    };
    const CARRY = {
      'chin-up-strict': 'Weighted pull-up',
      'reverse-crunch-knee-raise': 'Incline reverse crunch',
    };
    const relabel = (e) => {
      const to = e && CARRY[e.exerciseId];
      if (!to) return;
      e.was = e.name; e.exerciseId = slug(to); e.name = to;
    };
    for (const sess of state.sessions) for (const e of sess.entries || []) relabel(e);
    const now = Date.now();
    p.days = JSON.parse(JSON.stringify(SEED_PROGRAM.days));
    for (const d of p.days) for (const s of d.slots) if (s.start != null) s.startAt = now;
    // The old Week 1 hip-thrust start is long since logged past — keep it quiet.
    for (const d of p.days) for (const s of d.slots) if (slug(s.name) === 'smith-hip-thrust') { delete s.start; delete s.startAt; }
  }

  // 3.6: Day A's finish (his 11/25 call). The single-leg curl goes solo —
  // pairing it never works in their gym — and the day ends on a triplet:
  // calves, hang, then the ab wheel last, all on the group's 1:00.
  if (v < 3.6) {
    const dayA = p.days.find((d) => d.id === 'dayA');
    if (dayA) {
      const is = (s, id, name) => s.id === id || slug(s.name) === name;
      const curl = dayA.slots.find((s) => is(s, 'a11', 'single-leg-curl'));
      if (curl) { delete curl.pair; delete curl.short; delete curl.pairRest; }
      const i = dayA.slots.findIndex((s) => is(s, 'a12', 'ab-wheel-rollout'));
      if (i !== -1) {
        const [ab] = dayA.slots.splice(i, 1);
        ab.pair = 'c'; ab.pairRest = 60;
        dayA.slots.push(ab);
      }
    }
  }

  // 3.7: the Bulgarian split squat comes back on Day B (his 11/28 ask),
  // right after the press. Same name as before, so its history prefills.
  if (v < 3.7) {
    const dayB = p.days.find((d) => d.id === 'dayB');
    const seedB = SEED_PROGRAM.days.find((d) => d.id === 'dayB');
    const bsq = seedB && seedB.slots.find((s) => s.id === 'b10');
    if (dayB && bsq && !dayB.slots.some((s) => slug(s.name) === 'bulgarian-split-squat-rfe')) {
      const i = dayB.slots.findIndex((s) => s.id === 'b15' || slug(s.name) === 'see-saw-kb-press');
      const slot = JSON.parse(JSON.stringify(bsq));
      if (i !== -1) dayB.slots.splice(i + 1, 0, slot);
      else {
        const core = dayB.slots.findIndex((s) => s.id === 'b11');
        dayB.slots.splice(core !== -1 ? core : dayB.slots.length, 0, slot);
      }
    }
  }

  // 3.8: Bulgarians + incline reverse crunch become a pair on Day B
  // (his 11/28 call), on the normal rest, crunch right after the Bulgarians.
  if (v < 3.8) {
    const dayB = p.days.find((d) => d.id === 'dayB');
    if (dayB) {
      const is = (s, id, name) => s.id === id || slug(s.name) === name;
      const bsq = dayB.slots.find((s) => is(s, 'b10', 'bulgarian-split-squat-rfe'));
      const rc = dayB.slots.find((s) => is(s, 'b11', 'incline-reverse-crunch'));
      if (bsq && rc) {
        bsq.pair = 'b'; bsq.short = 'Bulgarians'; delete bsq.pairRest;
        rc.pair = 'b'; rc.short = rc.short || 'core'; delete rc.pairRest;
        dayB.slots.splice(dayB.slots.indexOf(rc), 1);
        dayB.slots.splice(dayB.slots.indexOf(bsq) + 1, 0, rc);
      }
    }
  }

  // 3.9: incline reverse crunch is 2 sets (he always does 2) — the old
  // "2–3×" range also left its ring without a set count.
  if (v < 3.9) {
    for (const d of p.days) for (const s of d.slots) {
      if (slug(s.name) === 'incline-reverse-crunch' && s.target === '2–3×8–12') s.target = '2×8–12';
    }
  }

  // 3.91: cue lines tidied (his 11/28 ask). Only a cue still reading
  // exactly as shipped is swapped, so his in-app edits stand.
  if (v < 3.91) {
    const TIDY = new Map([
      ["3 s down, comfortable depth — practice, not a grinder", "3 s down · comfortable depth · practice, not a grinder"],
      ["2 up, 1 down · right first, 3–4 s lowering, hips high", "2 up, 1 down · right first · 3–4 s lowering, hips high"],
      ["Top set ~2 RIR · reps first — top set hits 8, then +5 lb", "Top set ~2 RIR · when it hits 8, add 5 lb and drop to 5"],
      ["Bench on notch 1–2 (15–30°) · elbows ~30–45° from the torso", "Bench notch 1–2 · elbows 30–45° from the torso"],
      ["Same bench, chest down · elbows ~45°, pause at full squeeze", "Same bench, chest down · elbows ~45° · pause at the squeeze"],
      ["Right leg first · lb per leg", "Right leg first · weight is per leg"],
      ["3–5 s in reserve — stop before fingers uncurl or shoulders shrug", "3–5 s in reserve · stop before fingers uncurl or shoulders shrug"],
      ["Exploring rib and pelvis control — no forced progression", "Rib and pelvis control · no forced progression"],
      ["8,8,8 crisp two Saturdays → +5", "8, 8, 8 clean two Saturdays in a row → add 5 lb"],
      ["One bell lowers as the other presses · pull the lowering bell down", "Press one bell as the other lowers · pull the lowering bell down"],
      ["Pause 2 s in the bottom stretch · skip if sprints cooked the calves", "Pause 2 s in the stretch · skip if sprints cooked the calves"],
    ]);
    for (const d of p.days) for (const s of d.slots) {
      if (s.cue && TIDY.has(s.cue)) s.cue = TIDY.get(s.cue);
    }
  }

  // 3.92: the B-stance RDL drops "contralateral" (his 12/12 call — he's
  // been doing the plain version all along). Its log entries are relabelled
  // (old name kept under `was`) so prefill, Progression and the Gym Log read
  // straight through. Name and cue change only if still as shipped.
  if (v < 3.92) {
    const FROM = 'b-stance-db-rdl-contralateral', TO = 'B-stance DB RDL';
    for (const d of p.days) for (const s of d.slots) {
      if (slug(s.name) !== FROM) continue;
      s.name = TO;
      if (s.cue === '~80–85% on the front foot · DB in the opposite hand · hips square') {
        s.cue = '~80–85% on the front foot · hips square';
      }
    }
    for (const sess of state.sessions) for (const e of sess.entries || []) {
      if (e && e.exerciseId === FROM) { e.was = e.name; e.exerciseId = slug(TO); e.name = TO; }
    }
  }

  // 3.93: one Hinge & Pull was trained on a Sunday but saved on the
  // Wednesday, so it was logged under the Wednesday (his 12/21 call). It ends
  // on the day it began; the real finish was never recorded, so an hour is
  // assumed. Runs again if an older backup is restored.
  if (v < 3.93) {
    const x = state.sessions.find((q) => q.id === 'muypiz3ph096b');
    if (x && x.endedAt - x.startedAt > 24 * 3600 * 1000) x.endedAt = x.startedAt + 3600 * 1000;
  }

  p.specVersion = '3.93';
  save();
}

let saveTimer = null;
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('Could not save — storage full?'); }
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}
function flushSave() { clearTimeout(saveTimer); save(); }
window.addEventListener('pagehide', flushSave);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });

/* ============================== helpers ============================== */

const $ = (sel) => document.querySelector(sel);

function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function fmtMMSS(sec) {
  sec = Math.max(0, Math.round(sec));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function greeting() {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  return 'Good evening';
}

function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function relPhrase(ts) {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 11) return 'a week ago';
  return `${Math.round(days / 7)} weeks ago`;
}

// Training weeks start Monday.
function weekStart(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  return d.getTime();
}

function cap(s) { s = String(s); return s.charAt(0).toUpperCase() + s.slice(1); }

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function findDay(dayId) { return state.program.days.find((d) => d.id === dayId); }
function findSlot(day, slotId) { return day ? day.slots.find((s) => s.id === slotId) : null; }
// Kettlebell slots weigh in kg (the bells jump by kilograms); everything
// else uses the app's unit.
function unitOf(slot) { return (slot && slot.unit) || state.settings.unit; }

function applyTheme() {
  const t = state.settings.theme;
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  else document.documentElement.removeAttribute('data-theme');
}

let toastTimer = null;
function toast(msg) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ========================= history & prefill ========================= */

// Most recent recorded weight for an exercise, matched by name-slug so it
// survives program edits and the v1→v2 migration alike.
function lastWeightFor(exerciseId) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const entry = (state.sessions[i].entries || []).find(
      (e) => e.exerciseId === exerciseId && e.weight !== '' && e.weight != null
    );
    if (entry) return entry.weight;
  }
  return '';
}

// Working reps mirror the working weight: one number per exercise per
// session ("what did your work sets hit"), never per-set entry.
function lastRepsFor(exerciseId) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const entry = (state.sessions[i].entries || []).find(
      (e) => e.exerciseId === exerciseId && e.reps > 0
    );
    if (entry) return entry.reps;
  }
  return '';
}

// Ladder position mirrors the working weight: the rung picked (or carried)
// per session, matched by name so ladder edits don't orphan history.
function lastRungFor(exerciseId) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const entry = (state.sessions[i].entries || []).find(
      (e) => e.exerciseId === exerciseId && e.rung
    );
    if (entry) return entry.rung;
  }
  return '';
}

function lastSessionFor(dayId) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    if (state.sessions[i].dayId === dayId) return state.sessions[i];
  }
  return null;
}

// Legacy: sessions older versions banked automatically carry this note. They
// now move out of the log at boot (quarantineAutoSessions), so this filter
// only matters for an old export imported mid-launch.
const AUTO_NOTE = '(auto-saved — session left open)';
function isAutoSession(s) { return s.note === AUTO_NOTE; }
function realSessions() { return state.sessions.filter((s) => !isAutoSession(s)); }

/* ======================= targets board (ledger) =======================
   Treatment 1 "instrument ledger": collapsed = 7-column equalizer,
   expanded = current / target rows. The definition lives in CODE, not
   state — targets change at recalibration sessions (export → redesign),
   which land here as updates. Static `cur`/`pct` entries are calibration
   snapshots (chins, Nordic) refreshed the same way. Targets doc:
   vault → Projects/Strength Rebuild/Project Context, "Targets" section. */

const TARGETS = [
  { key: 'squat',  label: 'Back squat', eq: 'Sqt', ex: 'back-squat',     goal: 230, goalText: '230 ×5' },
  // bench mark is barbell 155×5; DB-equivalent proxy ≈ 70s (155 / 2 / ~1.1)
  { key: 'bench',  label: 'Bench',      eq: 'Bch', ex: 'db-bench-press', goal: 70,  goalText: 'bar 155 ×5', curFmt: (w) => `DB ${w}s` },
  { key: 'dl',     label: 'Deadlift',   eq: 'DL',  locked: true,         goalText: '310 ×5 · later phase' },
  // 10/17: chins build strength by load, not reps — 3×8 strict, then +5 at
  // a time toward +40. Reads the Day B chin-up's added load and reps live.
  { key: 'mu',     label: 'Muscle-up',  eq: 'MU',  addedEx: 'weighted-pull-up', goal: 40,
    cur: 'chins 5', pct: 10, goalText: '+40 chin',
    pips: ['3×8 strict', '+40 chin', 'dips ×10', 'ring MU'], pipNow: 0 },
  { key: 'row',    label: 'Row',        eq: 'Row', ex: 'one-arm-db-row', goal: 75,  goalText: '75 ×8', repsAlong: true },
  // nordic reads live from the Day A ladder once a rung is tapped; the
  // static cur/pct is the calibration fallback until then
  { key: 'nordic', label: 'Nordic',     eq: 'Nrd', rungEx: 'nordic-ladder', cur: 'negs begun', pct: 25, goalText: '5 · R=L' },
  { key: 'carry',  label: 'Carry',      eq: 'Cry', ex: 'suitcase-carry', goal: 80,  goalText: '80 lb' },
];

// The ladder itself lives in the program (editable in-app); the board reads it.
function rungLadderFor(exerciseId) {
  for (const day of state.program.days) {
    for (const s of day.slots) {
      if (slug(s.name) === exerciseId && Array.isArray(s.rungs)) return s.rungs;
    }
  }
  return [];
}

// Latest weight > 0 — a logged 0 is a logging mishap, not a current.
function targetState(item) {
  if (item.locked) return { cur: '', pct: 0 };
  if (item.rungEx) {
    const ladder = rungLadderFor(item.rungEx);
    const i = ladder.indexOf(lastRungFor(item.rungEx));
    if (i !== -1) {
      return {
        cur: ladder[i],
        pct: Math.round(((i + 1) / ladder.length) * 100),
        pips: ladder, pipNow: i,
      };
    }
    return { cur: item.cur, pct: item.pct };
  }
  if (item.addedEx) {
    for (let i = state.sessions.length - 1; i >= 0; i--) {
      const e = (state.sessions[i].entries || []).find((x) => x.exerciseId === item.addedEx && (x.reps > 0 || x.weight > 0));
      if (!e) continue;
      const w = e.weight > 0 ? e.weight : 0;
      const r = e.reps > 0 ? e.reps : 0;
      const cur = (w > 0 ? `+${w}` : 'BW') + (r ? ` ×${r}` : '');
      // Bodyweight phase fills the first quarter (reps toward 8); load the rest.
      const pct = w > 0 ? 25 + Math.round(Math.min(1, w / item.goal) * 75) : Math.round(Math.min(1, r / 8) * 25);
      const pipNow = w >= item.goal ? 2 : (w > 0 || r >= 8) ? 1 : 0;
      return { cur, pct, pipNow };
    }
    return { cur: item.cur, pct: item.pct };
  }
  if (item.repsEx) {
    const r = lastRepsFor(item.repsEx);
    if (r > 0) {
      return {
        cur: item.curFmt ? item.curFmt(r) : String(r),
        pct: Math.max(0, Math.min(100, Math.round((r / item.repsGoal) * 100))),
      };
    }
    return { cur: item.cur, pct: item.pct };
  }
  if (item.ex) {
    for (let i = state.sessions.length - 1; i >= 0; i--) {
      const e = (state.sessions[i].entries || []).find((x) => x.exerciseId === item.ex && x.weight > 0);
      if (e) {
        const pct = Math.max(0, Math.min(100, Math.round((e.weight / item.goal) * 100)));
        let cur = item.curFmt ? item.curFmt(e.weight) : String(e.weight);
        if (item.repsAlong) {
          const r = lastRepsFor(item.ex);
          if (r > 0) cur += ' ×' + r;
        }
        return { cur, pct };
      }
    }
    return { cur: 'log a weight', pct: 0 };
  }
  return { cur: item.cur, pct: item.pct };
}

function ledgerRowsHTML() {
  return TARGETS.map((item) => {
    const s = targetState(item);
    if (item.locked) {
      return `<div class="litem"><div class="lrow dim">
        <span class="lrow-name">${esc(item.label)}</span>
        <span class="lrow-num">/ ${esc(item.goalText)}</span></div></div>`;
    }
    const pipList = s.pips || item.pips;
    const pipNow = s.pipNow != null ? s.pipNow : item.pipNow;
    const pips = pipList
      ? `<div class="pips">${pipList.map((p, i) =>
          `<span class="pip ${i === pipNow ? 'now' : ''}">${esc(p)}</span>` +
          (i < pipList.length - 1 ? '<span class="pip-arrow">›</span>' : '')).join('')}</div>`
      : '';
    const bar = pipList ? '' : `<div class="lbar"><i style="width:${s.pct}%"></i></div>`;
    return `<div class="litem"><div class="lrow">
      <span class="lrow-name">${esc(item.label)}</span>
      <span class="lrow-num"><b>${esc(String(s.cur))}</b> / ${esc(item.goalText)}</span></div>${bar}${pips}</div>`;
  }).join('');
}

function ledgerHTML() {
  const open = !!state.settings.targetsOpen;
  const body = open
    ? `<div class="ledger-rows">${ledgerRowsHTML()}</div>`
    : `<div class="eq">${TARGETS.map((item) => {
        const s = targetState(item);
        return `<div class="eq-col ${item.locked ? 'off' : ''}"><i class="eq-fill" style="height:${s.pct}%"></i></div>`;
      }).join('')}</div>
      <div class="eq-labels">${TARGETS.map((i) => `<span>${esc(i.eq)}</span>`).join('')}</div>`;
  return `
    <div class="ledger">
      <div class="ledger-head">
        <button class="ledger-title" data-action="targets-toggle" aria-expanded="${open}">Targets<span class="caret ${open ? 'up' : ''}">${icon('down', 2.4)}</span></button>
      </div>
      ${body}
    </div>`;
}

/* ==================== progression (motion ledger) ====================
   The board answers "where am I" — this page answers "what's moving".
   One taxonomy, computed from the log alone: ready = last logged reps at
   the top of the slot's rep range (a load goes up next session); holding
   = HOLDING_AFTER sessions of that exercise without a weight, rep, or
   rung change; everything else is climbing. Arcs (rung slots) sort in
   with the lifts — the grouping is the reading. */

const HOLDING_AFTER = 3;
const LOAD_STEP = 5;               // mirrors the chip's ±5 steppers
const WEEK_MS = 7 * 24 * 3600 * 1000;

let progOpen = null;               // one open row; ephemeral like the rest hint

function sessionTs(sess) { return sess.endedAt || sess.startedAt || 0; }

// Top of the slot's rep range, parsed from its target ("3×6–8" → 8).
// Only reps-tracked slots have the rep dial; null = no range to top out.
function repRangeTop(slot) {
  if (!slot.reps) return null;
  const m = /(\d+)\s*[–—-]\s*(\d+)/.exec(slot.target || '');
  return m ? parseInt(m[2], 10) : null;
}

// Every appearance of an exercise in the log, oldest first.
function historyFor(exerciseId) {
  const out = [];
  for (const sess of state.sessions) {
    const e = (sess.entries || []).find((x) => x.exerciseId === exerciseId);
    if (!e) continue;
    out.push({
      t: sessionTs(sess),
      w: Number.isFinite(e.weight) ? e.weight : null,
      r: e.reps > 0 ? e.reps : null,
      rung: e.rung || null,
    });
  }
  return out;
}

// Step-after sparkline as a markup string, like every other view fragment.
// A working number holds until the session it changes — the plateau IS the
// double-progression stair; a smooth slope would be a lie.
function sparkSVG(ptsIn, o) {
  const pts = ptsIn.length === 1 ? [ptsIn[0], ptsIn[0]] : ptsIn;
  const padX = 4, padT = 5, padB = 4;
  let min = Math.min(...pts), max = Math.max(...pts);
  if (o.goal != null) max = Math.max(max, o.goal);
  const span = max - min || 1;
  const X = (i) => padX + i * (o.w - 2 * padX) / Math.max(1, pts.length - 1);
  const Y = (v) => o.h - padB - (v - min) * (o.h - padT - padB) / span;
  let d = `M ${X(0).toFixed(1)} ${Y(pts[0]).toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) d += ` H ${X(i).toFixed(1)} V ${Y(pts[i]).toFixed(1)}`;
  let inner = '';
  if (o.goal != null) {
    inner += `<line x1="${padX}" y1="${Y(o.goal).toFixed(1)}" x2="${o.w - padX - 26}" y2="${Y(o.goal).toFixed(1)}"
      stroke="var(--dim)" stroke-width="1.3" stroke-dasharray="3 4" opacity="0.6"/>
      <text x="${o.w - padX}" y="${(Y(o.goal) + 3.5).toFixed(1)}" text-anchor="end" fill="var(--dim)"
      font-size="10.5" font-family="var(--display)">${o.goal}</text>`;
  }
  inner += `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${o.stroke}"
      stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${X(pts.length - 1).toFixed(1)}" cy="${Y(pts[pts.length - 1]).toFixed(1)}" r="${o.dot}" fill="currentColor"/>`;
  const size = o.cls === 'minispark' ? ` width="${o.w}" height="${o.h}"` : '';
  return `<svg class="${o.cls}" viewBox="0 0 ${o.w} ${o.h}"${size} aria-hidden="true">${inner}</svg>`;
}

function liftItem(slot, ex, all) {
  // A logged 0 is a mishap except on added-load slots, where +0 is bodyweight.
  const wOk = (h) => h.w != null && (h.w > 0 || slot.added);
  const hist = all.filter((h) => wOk(h) || (slot.reps && h.r != null));
  if (!hist.length) return null;
  const wHist = hist.filter(wOk);
  const rHist = hist.filter((h) => h.r != null);
  const cur = wHist.length ? wHist[wHist.length - 1].w : null;
  const first = wHist.length ? wHist[0].w : null;
  const curR = rHist.length ? rHist[rHist.length - 1].r : null;
  const firstR = rHist.length ? rHist[0].r : null;
  const top = repRangeTop(slot);
  const ready = !slot.bw && top != null && curR != null && curR >= top;

  // Change streak: trailing sessions with the same working numbers.
  const key = (h) => `${wOk(h) ? h.w : ''}|${slot.reps ? (h.r == null ? '' : h.r) : ''}`;
  let streak = 1;
  for (let i = hist.length - 2; i >= 0 && key(hist[i]) === key(hist[hist.length - 1]); i--) streak++;
  const lastBumpT = streak < hist.length ? hist[hist.length - streak].t : hist[0].t;

  // Spark: weights when they've moved; else reps (the chin-up case).
  const wPts = wHist.map((h) => h.w);
  const rPts = rHist.map((h) => h.r);
  const wMoved = wPts.length >= 2 && Math.min(...wPts) !== Math.max(...wPts);
  const rMoved = rPts.length >= 2 && Math.min(...rPts) !== Math.max(...rPts);
  const mode = (!wMoved && rMoved) || !wPts.length ? 'r' : 'w';
  const pts = mode === 'r' ? rPts : wPts;

  const tgt = TARGETS.find((x) => x.ex === ex);
  const goal = tgt && mode === 'w' ? tgt.goal : null;
  const delta = cur != null && first != null ? cur - first : 0;
  const weeks = Math.max(1, Math.round((hist[hist.length - 1].t - hist[0].t) / WEEK_MS));
  const label = cur == null ? '' : (slot.added ? '+' : '') + cur;
  const next = (cur == null ? 0 : cur) + (slot.step || LOAD_STEP);
  const nextLabel = (slot.added ? '+' : '') + next;

  let bumps = 0;
  for (let i = 1; i < wHist.length; i++) if (wHist[i].w !== wHist[i - 1].w) bumps++;

  const motion = ready ? 'ready'
    : hist.length >= HOLDING_AFTER && streak >= HOLDING_AFTER ? 'holding' : 'climbing';

  // Collapsed phrase: a journey with a window, never a bare position.
  const reps = curR == null ? '' : ` ×${curR}`;
  let phrase;
  if (motion === 'ready') phrase = (label ? `<b>${label}</b>` : '') + reps.replace(' ', label ? ' ' : '');
  else if (motion === 'holding') phrase = `<b>${label || '×' + curR}</b>${label ? reps : ''} · ${streak} sessions`;
  else if (mode === 'w' && delta !== 0) phrase = `${first} → <b>${label}</b> · ${slot.reps && curR != null ? '×' + curR : weeks + ' wks'}`;
  else if (mode === 'r' && rMoved) phrase = `×${firstR} → <b>×${curR}</b> · ${weeks} wks`;
  else phrase = `<b>${label || '×' + curR}</b>${label ? reps : ''}`;

  return {
    kind: 'lift', ex, slot, motion, phrase, pts, goal, streak, lastBumpT,
    mode, cur, curR, first, firstR, top, delta, weeks, label, nextLabel, bumps,
    histLen: hist.length, tFirst: hist[0].t, tLast: hist[hist.length - 1].t,
  };
}

function arcItem(slot, ex, hist) {
  const ladder = slot.rungs;
  const curRung = hist[hist.length - 1].rung;
  const idx = ladder.indexOf(curRung);
  let streak = 1;
  for (let i = hist.length - 2; i >= 0 && hist[i].rung === curRung; i--) streak++;
  const lastBumpT = streak < hist.length ? hist[hist.length - streak].t : hist[0].t;
  const motion = hist.length >= HOLDING_AFTER && streak >= HOLDING_AFTER ? 'holding' : 'climbing';
  const pts = hist.map((h) => ladder.indexOf(h.rung)).filter((i) => i !== -1).map((i) => i + 1);

  // Last different rung before the current one, for the journey phrase.
  let prevIdx = -1;
  for (let i = hist.length - 1 - streak; i >= 0 && prevIdx === -1; i--) prevIdx = ladder.indexOf(hist[i].rung);

  let phrase;
  if (idx === -1) phrase = `<b>${esc(curRung)}</b>`;   // rung renamed since logging
  else if (motion === 'holding') phrase = `rung <b>${idx + 1}</b> / ${ladder.length} · ${streak} sessions`;
  else if (prevIdx !== -1 && prevIdx !== idx) phrase = `rung ${prevIdx + 1} → <b>${idx + 1}</b> / ${ladder.length}`;
  else phrase = `rung <b>${idx + 1}</b> / ${ladder.length}`;

  return { kind: 'arc', ex, slot, motion, phrase, pts, streak, lastBumpT, idx, ladder, hist, goal: null };
}

function progressionData() {
  const items = [];
  const seen = {};
  for (const day of state.program.days) {
    for (const slot of day.slots) {
      const ex = slug(slot.name);
      if (seen[ex] || slot.light) continue;
      seen[ex] = true;
      if (Array.isArray(slot.rungs) && slot.rungs.length) {
        const hist = historyFor(ex).filter((h) => h.rung);
        if (hist.length) items.push(arcItem(slot, ex, hist));
      } else if (slot.track) {
        const it = liftItem(slot, ex, historyFor(ex));
        if (it) items.push(it);
      }
    }
  }
  return items;
}

function trainStats() {
  const n = state.sessions.length;
  if (!n) return { line: 'No sessions yet', perTxt: '' };
  const t0 = sessionTs(state.sessions[0]);
  const t1 = sessionTs(state.sessions[n - 1]);
  const span = `${fmtDate(t0)} → ${fmtDate(t1)}`;
  if (n < 4) return { line: `${span} · ${n} session${n === 1 ? '' : 's'}`, perTxt: '' };
  const wks = Math.max(1, (t1 - t0) / WEEK_MS);
  const per = Math.round((n / wks) * 2) / 2;
  const perTxt = per >= 1 ? `about ${per} a week` : 'under 1 a week';
  return { line: `${span} · ${n} sessions · ${perTxt}`, perTxt };
}

/* ============================ session core ============================ */

// A session begins lazily: the first weight tweak or note creates it, and only
// Finish → Save puts it in the log. Opening another day parks this draft
// instead of logging it; it comes back when that day is opened again.
function ensureActive(dayId) {
  if (state.active && state.active.dayId === dayId) return state.active;
  parkActive();
  state.active = takeDraft(dayId) || { dayId, startedAt: Date.now(), lastActivityAt: Date.now(), entries: {} };
  return state.active;
}

function parkActive() {
  if (!state.active) return;
  if (!state.drafts) state.drafts = {};
  state.drafts[state.active.dayId] = state.active;
  state.active = null;
}

function takeDraft(dayId) {
  const d = state.drafts && state.drafts[dayId];
  if (d) delete state.drafts[dayId];
  return d || null;
}

// Opening a day (or its finish screen) with a parked draft makes it the
// open session again, so its weights and rings show as they were left.
function resumeDraft(dayId) {
  if (state.active && state.active.dayId === dayId) return;
  if (!(state.drafts && state.drafts[dayId]) || !findDay(dayId)) return;
  parkActive();
  state.active = takeDraft(dayId);
  save();
}

function activeEntry(dayId, slotId) {
  const a = ensureActive(dayId);
  // The session exists now, so it can be discarded from this screen.
  const db = document.querySelector('.discardbtn.off');
  if (db) db.classList.remove('off');
  if (!a.entries[slotId]) a.entries[slotId] = { weight: null, note: '' };
  a.lastActivityAt = Date.now();
  return a.entries[slotId];
}

// A slot's one-time Week 1 load: shown until the lift is logged again after
// the program change that set it, then ordinary prefill takes over.
function startFor(slot) {
  if (slot.start == null || slot.bw) return null;
  const ex = slug(slot.name);
  const since = slot.startAt || 0;
  for (const sess of state.sessions) {
    if (sessionTs(sess) < since) continue;
    if ((sess.entries || []).some((e) => e.exerciseId === ex && e.weight !== '' && e.weight != null)) return null;
  }
  return slot.start;
}

// Effective weight shown on a slot chip: session adjustment wins, else the
// Week 1 start, else prefill. Reps-only slots carry no weight at all.
function effectiveWeight(dayId, slot) {
  if (slot.bw) return '';
  const a = state.active;
  const e = a && a.dayId === dayId ? a.entries[slot.id] : null;
  if (e && e.weight != null && e.weight !== '') return e.weight;
  if (e && e.weight === '') return '';
  const st = startFor(slot);
  if (st != null) return st;
  return lastWeightFor(slug(slot.name));
}

// When a session really happened, read off its ring taps (a.taps). A gap of
// four hours or more starts a new stretch, and the last stretch is the
// workout: peeking at a day the night before no longer starts its clock, and
// a session left unsaved keeps the day it was trained, not the day of Save.
const LULL_MS = 4 * 3600 * 1000;
function sessionSpan(a) {
  const now = Date.now();
  if (!a) return { start: now, end: now };
  const taps = Array.isArray(a.taps) && a.taps.length ? a.taps : null;
  const last = taps ? taps[taps.length - 1] : (a.lastActivityAt || a.startedAt);
  let start = last;
  if (taps) for (let i = taps.length - 2; i >= 0 && start - taps[i] < LULL_MS; i--) start = taps[i];
  if (a.startedAt <= start && start - a.startedAt < LULL_MS) start = a.startedAt;
  return { start, end: now - last < LULL_MS ? now : last };
}

// Build and push the session record for a day's active entries, then clear
// the active session. Navigation, rest, save, and toasts stay with callers.
// Once any ring has been ticked, the rings say what was done, and a lift with
// none ticked is left out (its note still saves). With no ring used at all,
// every lift saves at the numbers shown: a session of zero taps.
const ticked = (e) => !!(e && (e.done || e.sets > 0));
function leftOut(a, day, slot) {
  if (!a || !day.slots.some((s) => ticked(a.entries[s.id]))) return false;
  return !ticked(a.entries[slot.id]);
}

function recordSession(dayId, note) {
  const day = findDay(dayId);
  if (!day) { state.active = null; return; }
  const a = state.active && state.active.dayId === dayId ? state.active : null;
  const entries = [];
  for (const slot of day.slots) {
    const e = a ? a.entries[slot.id] : null;
    const slotNote = e && e.note ? e.note.trim() : '';
    if (leftOut(a, day, slot)) {
      if (slotNote) entries.push({ exerciseId: slug(slot.name), name: slot.name, weight: '', note: slotNote });
      continue;
    }
    const rung = slot.rungs ? effectiveRung(dayId, slot) : '';
    // Counted sets ride along on the record (still no per-set numbers).
    const sets = e && e.sets ? Math.min(e.sets, setTarget(slot) || e.sets) : 0;
    if (slot.track) {
      const w = effectiveWeight(dayId, slot);
      const entry = { exerciseId: slug(slot.name), name: slot.name, weight: w === '' ? '' : parseFloat(w), note: slotNote };
      if (slot.unit) entry.unit = slot.unit;
      if (slot.reps) {
        const banked = bankedReps(e);
        const r = banked.length ? Math.min(...banked) : effectiveReps(dayId, slot);
        entry.reps = r === '' ? '' : parseInt(r, 10);
        if (banked.length) entry.repsBySet = banked;
      }
      if (rung) entry.rung = rung;
      if (sets) entry.sets = sets;
      entries.push(entry);
    } else if (slotNote || rung || sets) {
      const entry = { exerciseId: slug(slot.name), name: slot.name, weight: '', note: slotNote };
      if (rung) entry.rung = rung;
      if (sets) entry.sets = sets;
      entries.push(entry);
    }
  }
  const span = sessionSpan(a);
  // The log runs oldest to newest (prefill reads it from the end), so a
  // session saved late goes in at its own date.
  let at = state.sessions.length;
  while (at > 0 && sessionTs(state.sessions[at - 1]) > span.end) at--;
  state.sessions.splice(at, 0, {
    id: uid(), v: 2,
    dayId: day.id, dayName: `${day.name} — ${day.subtitle}`,
    startedAt: span.start,
    endedAt: span.end,
    note: (note || '').trim(),
    entries,
  });
  state.active = null;
}

/* ---- per-set reps (his 10/17 call) ----
   Each tap on a counting ring banks that set's reps from the chip into
   repsBySet. The chip shows the set about to be banked: set 1 starts from last
   session's set 1; after that it carries forward the set just banked
   (whatever was done or typed) — no per-set numbers from history (10/24). A saved entry keeps `reps` as the LOWEST set,
   so "ready to add weight" still means every set reached the top and
   everything that reads `reps` (progression, targets, Gym Log) keeps
   working; repsBySet rides along for the detail. */
function bankedReps(e) { return e && Array.isArray(e.repsBySet) ? e.repsBySet.filter((r) => r > 0) : []; }

// The newest logged entry with reps: its per-set list, or null if it
// predates per-set logging.
function lastRepsBySetFor(exerciseId) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const en = (state.sessions[i].entries || []).find((x) => x.exerciseId === exerciseId && (x.reps > 0 || Array.isArray(x.repsBySet)));
    if (en) return Array.isArray(en.repsBySet) ? en.repsBySet : null;
  }
  return null;
}

function effectiveReps(dayId, slot) {
  const a = state.active;
  const e = a && a.dayId === dayId ? a.entries[slot.id] : null;
  if (e && e.reps != null && e.reps !== '') return e.reps;
  if (e && e.reps === '') return '';
  const banked = bankedReps(e);
  if (e && e.done && banked.length) return Math.min(...banked);
  // Mid-exercise: carry forward the set just done. Nothing is planned per set.
  if (banked.length) return banked[banked.length - 1];
  // Set 1: where set 1 landed last session.
  const prev = lastRepsBySetFor(slug(slot.name));
  const first = prev ? prev.find((x) => x > 0) : null;
  if (first) return first;
  return lastRepsFor(slug(slot.name));
}

// "Reps done: 9, 8" on its own line once a set is banked — the reps of each
// set so far (it used to ride the target line as "sets 9/8", which read as
// a set count and got cut off).
function setRepsText(dayId, slot) {
  const a = state.active;
  const e = a && a.dayId === dayId ? a.entries[slot.id] : null;
  const b = bankedReps(e);
  return b.length ? `Reps done: ${b.join(', ')}` : '';
}

// Effective rung mirrors effective weight: today's tap wins, else the last
// logged rung carries. An explicit '' means "cleared today" — show none.
function effectiveRung(dayId, slot) {
  const a = state.active;
  const e = a && a.dayId === dayId ? a.entries[slot.id] : null;
  if (e && e.rung != null && e.rung !== '') return e.rung;
  if (e && e.rung === '') return '';
  return lastRungFor(slug(slot.name));
}

function finishSession(dayId, note) {
  if (!findDay(dayId)) return;
  recordSession(dayId, note);
  restCancel();
  save();
  location.replace('#/');   // not a new page: a back-swipe can't return to Save and log it twice
  toast('Session saved');
  syncPush();
}

// Only Finish → Save logs a session, and only Discard drops one. An open
// session waits, however long, as "In progress" until one of the two.
function discardSession(dayId) {
  if (state.active && state.active.dayId === dayId) state.active = null;
  if (state.drafts) delete state.drafts[dayId];
  restCancel();
  save();
  location.replace('#/');
  toast('Session discarded');
}

// Earlier versions logged unfinished sessions automatically (left open 12h,
// or replaced by opening the other day). Those were never submitted, so they
// leave the log for `unsubmitted`: kept in exports, counted nowhere.
function quarantineAutoSessions() {
  const isAuto = (x) => x.auto === true || x.note === '(auto-saved — session left open)';
  const auto = state.sessions.filter(isAuto);
  if (!auto.length) return;
  state.unsubmitted = (state.unsubmitted || []).concat(auto);
  state.sessions = state.sessions.filter((x) => !isAuto(x));
  save();
}


/* ====================== rest engine (silent) ======================
   No audio: any media playback takes the iOS audio session and cuts off
   whatever he's listening to for the whole rest (the v2.0–2.4 baked-WAV
   chime is in git history if it's ever wanted back). End of rest =
   vibration where supported + the dock's visual done state. */

const rest = { running: false, endsAt: 0, total: 0, tier: null, done: false, label: null };
let restTick = null;

function buzz() {
  try { if (navigator.vibrate) navigator.vibrate([220, 120, 220, 120, 320]); } catch (e) {}
}

/* ---- screen wake lock (nice-to-have) ----
   One hold, kept while a rest or the no-hang timer runs. iOS drops it
   whenever the app is left, so it's asked for again on the way back. */
let wakeLock = null;
let wakeAsking = false;
async function keepAwake() {
  const want = () => rest.running || nh.started;
  if (!want()) {
    const l = wakeLock;
    wakeLock = null;
    try { if (l) await l.release(); } catch (e) {}
    return;
  }
  if (wakeLock || wakeAsking || document.hidden || !('wakeLock' in navigator)) return;
  wakeAsking = true;
  try {
    const l = await navigator.wakeLock.request('screen');
    wakeLock = l;
    l.addEventListener('release', () => { if (wakeLock === l) wakeLock = null; });
  } catch (e) { /* refused: the screen sleeps as usual */ }
  wakeAsking = false;
  if (!want()) keepAwake();   // stopped while asking
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });

/* ---- rest control ---- */

// The running rest is kept on the phone, so it carries on if iOS drops the
// app from memory while he's away from it.
const REST_STORE = 'sr-rest';
function restKeep() {
  try {
    if (rest.running) localStorage.setItem(REST_STORE, JSON.stringify({ endsAt: rest.endsAt, total: rest.total, tier: rest.tier, label: rest.label }));
    else localStorage.removeItem(REST_STORE);
  } catch (e) {}
}
function restRecall() {
  let r = null;
  try { r = JSON.parse(localStorage.getItem(REST_STORE) || 'null'); } catch (e) {}
  if (r && r.total > 0 && r.endsAt > Date.now() && r.endsAt - Date.now() <= r.total * 1000) {
    Object.assign(rest, { running: true, done: false, endsAt: r.endsAt, total: r.total, tier: r.tier, label: r.label });
    keepAwake();
    startRestTick();
  } else restKeep();
}

// secs: an exact length (Restart runs the same rest again, whatever lift
// has been looked at since).
function restStart(tier, label, forSlot, secs) {
  stopRestMotion();
  const sec = secs || (tier === 'heavy' ? state.settings.restHeavy : normalRestSec(forSlot));
  rest.running = true;
  rest.done = false;
  rest.tier = tier;
  rest.label = label || null;
  rest.total = sec;
  rest.endsAt = Date.now() + sec * 1000;
  restKeep();
  keepAwake();
  startRestTick();
  renderRestDock();
}

function restCancel() {
  stopRestMotion();
  rest.running = false;
  rest.done = false;
  restKeep();
  keepAwake();
  stopRestTick();
  renderRestDock();
}

function restFinish() {
  rest.running = false;
  rest.done = true;
  restKeep();
  buzz();
  keepAwake();
  stopRestTick();
  playRestMotion('in');
  renderRestDock();
  setTimeout(() => { if (rest.done && !rest.running) restAck(); }, 4000);
}

/* Rest-done motion: the done bar claps in from both screen edges; leaving,
   it drops away and the two timers fall back in from above. One-shot — a
   re-render of the same state later draws it still. */
let restMotion = null;   // 'in' | 'out' | null
let restMotionT = null;
function playRestMotion(kind) {
  clearTimeout(restMotionT);
  restMotion = reducedMotion() ? null : kind;
  if (!restMotion) return;
  // When it's over, draw the dock still — this also clears out the ghosts.
  restMotionT = setTimeout(() => { restMotion = null; renderRestDock(); }, 1100);
}
function stopRestMotion() { clearTimeout(restMotionT); restMotion = null; }
function restAck() {
  rest.done = false;
  playRestMotion('out');
  renderRestDock();
}

function startRestTick() {
  stopRestTick();
  restTick = setInterval(() => {
    if (!rest.running) return;
    const left = (rest.endsAt - Date.now()) / 1000;
    if (left <= 0) { restFinish(); return; }
    updateRestTime(left);
  }, 250);
}
function stopRestTick() { clearInterval(restTick); restTick = null; }

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && rest.running && Date.now() >= rest.endsAt) restFinish();
});


/* ============================== off-days ==============================
   Off-day door-frame no-hangs (Tue/Thu/Sun) and Friday wind sprints (his
   11/22 call). Logged apart from sessions, in state.offdays, so they never
   count toward "of 3", never touch Progression, and never block Finish. */

const NH = { lead: 5, on: 10, off: 50, pulls: 10 };

function offdays() {
  if (!Array.isArray(state.offdays)) state.offdays = [];
  return state.offdays;
}
function lastOff(kind) {
  const l = offdays();
  for (let i = l.length - 1; i >= 0; i--) if (l[i].kind === kind) return l[i];
  return null;
}
function offToday(kind) {
  const x = lastOff(kind);
  return !!x && startOfDay(x.at) === startOfDay(Date.now());
}
function offThisWeek(kind) {
  const ws = weekStart(Date.now());
  return offdays().filter((x) => x.kind === kind && weekStart(x.at) === ws).length;
}
function logOff(entry) {
  offdays().push(Object.assign({ id: uid(), at: Date.now() }, entry));
  save();
  syncPush();
}
function offLabel(x) {
  if (x.kind === 'nohangs') return x.pulls >= NH.pulls ? 'No-hangs' : `No-hangs · ${x.pulls} of ${NH.pulls}`;
  return `Sprints · ${x.sprints}`;
}

// Home: one row, named for today — sprints on Friday, no-hangs otherwise.
function offRowHTML() {
  const fri = new Date().getDay() === 5;
  const kind = fri ? 'sprints' : 'nohangs';
  let when;
  if (offToday(kind)) when = `<span class="day-done">${icon('check', 2.6)}Done today</span>`;
  else if (kind === 'nohangs' && offThisWeek(kind)) when = `<span>${offThisWeek(kind)} this week</span>`;
  else { const l = lastOff(kind); when = `<span>${l ? esc(lastPhrase(l.at)) : 'Not yet'}</span>`; }
  return `
    <a class="dayrow" href="#/offday">
      <span class="dr-name">${fri ? 'Wind sprints' : 'No-hangs'}</span>
      <span class="dr-when">${when}</span>${icon('chev', 2.4)}
    </a>`;
}

// The newest sprint log, if it's recent enough to steer Day B (≤ 3 days).
function recentSprints() {
  const s = lastOff('sprints');
  return s && Date.now() - s.at < 3.5 * 86400000 ? s : null;
}

let pendingOffDel = null;

function viewOffday() {
  const fri = new Date().getDay() === 5;
  const ls = lastOff('sprints');
  const ln = lastOff('nohangs');
  const nWeek = offThisWeek('nohangs');
  const nhMeta = [`${nWeek} of 3 this week`];
  if (ln && !offToday('nohangs')) nhMeta.push(`last ${lastPhrase(ln.at).toLowerCase()}`);
  if (offToday('nohangs')) nhMeta.push('done today');
  const nh = `
    <div class="offcard">
      <div class="off-k">No-hangs</div>
      <div class="off-line">10 pulls · 10 s on, 50 s off · 10 min</div>
      <div class="off-cue">40–60% · feet stay down · open hand, first knuckle on the edge</div>
      <a class="finishbtn solid offgo" href="#/nohangs">Start no-hangs</a>
      <div class="off-meta">${esc(nhMeta.join(' · '))}</div>
    </div>`;
  const sp = `
    <div class="offcard">
      <div class="off-k">Friday sprints</div>
      <div class="off-line">3–5 short, crisp sprint tests</div>
      <div class="edit-row offrow"><span class="edit-tag">runs</span>
        <button class="step" data-action="spr-step" data-d="-1">−1</button>
        <input class="chip-input" id="sprn" type="number" inputmode="numeric" value="${(ls && ls.sprints) || 4}">
        <button class="step" data-action="spr-step" data-d="1">+1</button>
      </div>
      <div class="note-edit"><textarea id="sprnote" rows="2" placeholder="Hamstrings and calves — how did they feel?"></textarea></div>
      <button class="finishbtn solid offgo" data-action="spr-save">Log sprints</button>
      ${ls ? `<div class="off-meta">Last ${esc(lastPhrase(ls.at).toLowerCase())}${ls.note ? ' · ' + esc(ls.note) : ''}</div>` : ''}
    </div>`;
  const recent = offdays().slice(-6).reverse();
  const list = recent.length ? `
    <div class="group-head">Recent</div>
    <div class="group offlist">${recent.map((x) => `
      <div class="setrow">
        <span class="off-row-t"><span class="setlabel">${esc(offLabel(x))}</span>${x.note ? `<span class="off-row-n">${esc(x.note)}</span>` : ''}</span>
        <span class="off-row-r"><span class="off-row-d">${esc(lastPhrase(x.at))}</span>
          <button class="off-del" data-action="off-del" data-id="${esc(x.id)}" aria-label="Remove">${icon('close', 2.2)}</button></span>
      </div>`).join('')}
    </div>` : '';
  return `
    ${topbar('#/')}
    <div class="dayhead">
      <div class="dayhead-name">Off-days</div>
      <div class="dayhead-sub">No-hangs Tue · Thu · Sun · sprints Friday</div>
    </div>
    <div class="offwrap">${fri ? sp + nh : nh + sp}${list}</div>`;
}

/* ---- the no-hang timer ----
   A 5 s lead-in, then ten 10 s pulls with 50 s between, ending on the tenth
   pull. Clock-based, so it stays right through a locked screen. Sound only
   where iOS can mix it with whatever's playing (audioSession 'ambient');
   elsewhere it's silent, with the screen and a buzz. */

const nh = { started: false, startedAt: 0, pausedAt: 0, pausedMs: 0, tick: null, phase: '', sec: -1 };
let nhCtx = null;

function nhSoundOK() { return 'audioSession' in navigator; }
function nhSoundOn() { return nhSoundOK() && state.settings.nhSound !== false; }
function nhAudioInit() {
  if (!nhSoundOn()) return;
  try { navigator.audioSession.type = 'ambient'; } catch (e) {}
  try {
    nhCtx = nhCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (nhCtx.state === 'suspended') nhCtx.resume();
  } catch (e) { nhCtx = null; }
}
function nhTone(freq, dur, vol) {
  if (!nhSoundOn() || !nhCtx) return;
  try {
    const t = nhCtx.currentTime;
    const o = nhCtx.createOscillator();
    const g = nhCtx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.22, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(nhCtx.destination);
    o.start(t); o.stop(t + dur + 0.03);
  } catch (e) {}
}

function nhElapsed() {
  if (!nh.started) return 0;
  return (nh.pausedAt || Date.now()) - nh.startedAt - nh.pausedMs;
}
function nhPhase(ms) {
  const t = ms / 1000 - NH.lead;
  if (t < 0) return { phase: 'ready', left: -t, pull: 1, frac: 1 + t / NH.lead };
  const cyc = NH.on + NH.off;
  const k = Math.floor(t / cyc);
  const w = t - k * cyc;
  if (k >= NH.pulls || (k === NH.pulls - 1 && w >= NH.on)) return { phase: 'done', left: 0, pull: NH.pulls, frac: 1 };
  if (w < NH.on) return { phase: 'pull', left: NH.on - w, pull: k + 1, frac: w / NH.on };
  return { phase: 'rest', left: cyc - w, pull: k + 2, frac: (w - NH.on) / NH.off };
}
// Pulls started so far — what an early end logs.
function nhPullsStarted(ph) {
  if (ph.phase === 'ready') return 0;
  if (ph.phase === 'pull') return ph.pull;
  if (ph.phase === 'rest') return ph.pull - 1;
  return NH.pulls;
}

const NH_R = 104;
const NH_CIRC = 2 * Math.PI * NH_R;

function nhControlsHTML() {
  const ph = nhPhase(nhElapsed());
  if (!nh.started) return `<button class="finishbtn solid" data-action="nh-start">Start</button>`;
  if (ph.phase === 'done') return `<a class="finishbtn solid offgo" href="#/">Done</a>`;
  return `
    <div class="nh-two">
      <button class="finishbtn" data-action="${nh.pausedAt ? 'nh-resume' : 'nh-pause'}">${nh.pausedAt ? 'Resume' : 'Pause'}</button>
      <button class="finishbtn" data-action="nh-end">End</button>
    </div>`;
}

function viewNoHangs() {
  const sound = nhSoundOK()
    ? `<button class="nh-sound" data-action="nh-sound">Sound ${nhSoundOn() ? 'on' : 'off'}</button>` : '';
  return `
    ${topbar('#/offday')}
    <div class="nh" data-nh data-phase="idle">
      <div class="nh-stage">
        <svg class="nh-ring" viewBox="0 0 240 240" aria-hidden="true">
          <circle class="nh-track" cx="120" cy="120" r="${NH_R}"></circle>
          <circle class="nh-arc" data-nh-arc cx="120" cy="120" r="${NH_R}"
            style="stroke-dasharray:${NH_CIRC.toFixed(1)};stroke-dashoffset:${NH_CIRC.toFixed(1)}"></circle>
        </svg>
        <div class="nh-center">
          <div class="nh-phase" data-nh-phase>No-hangs</div>
          <div class="nh-time" data-nh-time>10:00</div>
          <div class="nh-count" data-nh-count>10 pulls</div>
        </div>
      </div>
      <div class="nh-cue">40–60% · feet down · pull straight down · open hand</div>
      <div class="nh-ctl" data-nh-ctl>${nhControlsHTML()}</div>
      ${sound}
    </div>`;
}

function nhPaint() {
  const root = $('[data-nh]');
  if (!root) return;
  const ph = nhPhase(nhElapsed());
  const prev = nh.phase;
  if (nh.started) {
    const sec = Math.ceil(ph.left - 1e-6);
    if (ph.phase !== prev) {
      if (ph.phase === 'pull') { nhTone(880, 0.32, 0.26); buzz(); }
      else if (ph.phase === 'rest' && prev === 'pull') nhTone(523, 0.38, 0.2);
      else if (ph.phase === 'done') { nhTone(660, 0.22, 0.22); setTimeout(() => nhTone(990, 0.4, 0.22), 230); buzz(); }
    } else if ((ph.phase === 'rest' || ph.phase === 'ready') && sec !== nh.sec && sec >= 1 && sec <= 3 && !nh.pausedAt) {
      nhTone(660, 0.09, 0.14);
    }
    nh.sec = sec;
    nh.phase = ph.phase;
  }
  const phaseName = !nh.started ? 'idle' : ph.phase;
  if (root.getAttribute('data-phase') !== phaseName) {
    root.setAttribute('data-phase', phaseName);
    const ctl = $('[data-nh-ctl]');
    if (ctl) ctl.innerHTML = nhControlsHTML();
  }
  root.classList.toggle('paused', !!nh.pausedAt);
  const word = { idle: 'No-hangs', ready: 'Get set', pull: 'Pull', rest: 'Rest', done: 'Done' }[phaseName];
  const time = !nh.started ? '10:00' : ph.phase === 'done' ? '10' : String(Math.ceil(ph.left - 1e-6));
  const count = !nh.started ? '10 pulls'
    : ph.phase === 'done' ? 'Ten pulls'
    : ph.phase === 'pull' ? `${ph.pull} of ${NH.pulls}`
    : `Next: ${ph.pull} of ${NH.pulls}`;
  $('[data-nh-phase]').textContent = word;
  $('[data-nh-time]').textContent = time;
  $('[data-nh-count]').textContent = count;
  const arc = $('[data-nh-arc]');
  const fill = !nh.started ? 0 : ph.phase === 'done' ? 1 : ph.frac;
  arc.style.strokeDashoffset = (NH_CIRC * (1 - Math.max(0, Math.min(1, fill)))).toFixed(1);
  if (nh.started && ph.phase === 'done') nhFinish(NH.pulls);
}

function nhStart() {
  nhAudioInit();
  Object.assign(nh, { started: true, startedAt: Date.now(), pausedAt: 0, pausedMs: 0, phase: 'ready', sec: -1 });
  keepAwake();
  clearInterval(nh.tick);
  nh.tick = setInterval(nhPaint, 100);
  nhPaint();
}
// The buttons are redrawn on pause and resume: nhPaint only redraws them when
// the phase changes, and a paused clock never changes phase (before v4 the
// button kept saying Pause and there was no way back but End).
function nhCtl() { const c = $('[data-nh-ctl]'); if (c) c.innerHTML = nhControlsHTML(); }
function nhPause() { if (nh.started && !nh.pausedAt) { nh.pausedAt = Date.now(); nhPaint(); nhCtl(); } }
function nhResume() {
  if (!nh.pausedAt) return;
  nhAudioInit();
  nh.pausedMs += Date.now() - nh.pausedAt;
  nh.pausedAt = 0;
  nhPaint();
  nhCtl();
}
// Logs what was done (if any pull started) and stops the clock.
function nhFinish(pulls) {
  if (!nh.started) return;
  clearInterval(nh.tick); nh.tick = null;
  nh.started = false;
  keepAwake();
  if (pulls > 0) {
    // Finished behind a locked screen: log when it ended, not when he looked.
    const ran = (NH.lead + (NH.pulls - 1) * (NH.on + NH.off) + NH.on) * 1000;
    logOff({ kind: 'nohangs', pulls, at: Math.min(Date.now(), nh.startedAt + nh.pausedMs + ran) });
    toast(pulls >= NH.pulls ? 'No-hangs logged' : `No-hangs logged · ${pulls} of ${NH.pulls}`);
  }
  // Leave the finished face up; Done goes home.
  const root = $('[data-nh]');
  if (root && pulls >= NH.pulls) {
    root.setAttribute('data-phase', 'done');
    $('[data-nh-phase]').textContent = 'Done';
    $('[data-nh-time]').textContent = '10';
    $('[data-nh-count]').textContent = 'Ten pulls';
    $('[data-nh-arc]').style.strokeDashoffset = '0';
    $('[data-nh-ctl]').innerHTML = `<a class="finishbtn solid offgo" href="#/">Done</a>`;
  }
}
// Leaving the timer (End, Back, or any other route) keeps the pulls done.
function nhLeave() {
  if (!nh.started) return;
  nhFinish(nhPullsStarted(nhPhase(nhElapsed())));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && nh.started) nhPaint(); });

/* ============================== views ============================== */

// The hillside oak — the one ornament (companion to Forte's rose sprig).
// Parts are classed so it can draw itself: the hill, the trunk, the limbs,
// then the crown, then its underside.
const OAK = {
  ground: ['M2 102 C18 94 54 94 70 102'],
  trunk: ['M33 96 C34 86 33 76 31 68', 'M39 96 C38 86 39 76 41 68'],
  limbs: [
    'M31 68 C26 62 20 58 13 56', 'M41 68 C46 62 52 58 59 55', 'M35 72 C35 62 36 52 35 42',
    'M32 70 C29 60 26 52 22 46', 'M40 70 C43 60 46 52 50 46',
  ],
  crown: [
    'M12 60 C4 58 3 46 11 42 C8 32 16 24 25 27', 'M27 24 C31 14 45 13 48 23',
    'M50 24 C60 24 66 34 61 42 C69 46 68 58 60 60',
  ],
  under: ['M18 62 C22 64 26 63 28 61', 'M44 61 C48 64 53 63 56 61'],
};
function oakSVG(cls) {
  const part = (k) => OAK[k].map((d) => `<path class="o-${k}" pathLength="1" d="${d}"/>`).join('');
  return `
    <svg class="oak ${cls || ''}" viewBox="0 10 72 94" aria-hidden="true">
      <g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
        ${part('ground')}${part('trunk')}${part('limbs')}${part('crown')}${part('under')}
      </g>
    </svg>`;
}

// One small stroke-icon set (24-grid, round caps) so every glyph in the
// app is drawn the same way instead of borrowed from whatever font is around.
const ICON_PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M10 2h4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  again: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
  note: '<path d="M14.5 5.5l4 4"/><path d="M4.5 19.5l1-4.5L16 4.5a1.4 1.4 0 0 1 2 0l1.5 1.5a1.4 1.4 0 0 1 0 2L9 18.5z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  dn: '<path d="M12 5v14M6 13l6 6 6-6"/>',
};
function icon(name, sw) {
  return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw || 2}"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
}

// Home: the date over a quiet greeting, and the gear. A session is a sheet
// over home, so it closes downward; every other page steps back.
function topbar(backTo, sheet, right, title) {
  if (!backTo) {
    const now = new Date();
    const date = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    return `<div class="topbar home">
      <div class="greet"><div class="topdate">${esc(date)}</div><h1 class="greet-hi">${esc(greeting())}, Tanner</h1></div>
      <a class="gear" href="${'#/settings'}" aria-label="Settings">${icon('gear', 1.6)}</a></div>`;
  }
  // The session's bar is its title: a chevron that closes it, the day, its letter.
  if (sheet) {
    return `<div class="topbar sheetbar">
      <a class="backlink closer" href="${backTo}" aria-label="Close session, back to home">${icon('down', 2.2)}</a>
      <div class="dayhead-name">${esc(title || '')}</div>${right ? `<span class="top-r">${esc(right)}</span>` : ''}</div>`;
  }
  return `<div class="topbar"><a class="backlink" href="${backTo}">${icon('back', 2.2)}Back</a>${right ? `<span class="top-r">${esc(right)}</span>` : ''}</div>`;
}

// A day's display title ("Hinge & Pull") over its name ("Day B").
function dayTitle(day) { return day.title || day.name; }
function daySub(day) { return day.title ? day.name : day.subtitle; }

/* ---- home ----
   Up next: one decisive card for the day he's on, the other day as a row,
   the Progression strip (with the targets drawn small), and this week at
   the foot. Opens with the greeting, which first plays as its own brief
   screen at launch and then settles into place. Sized to fit one screen. */

// The day he's on: an open session wins. Days with a weekday (dow) follow
// the calendar — today's day until it's done today, then the next one on
// the schedule; a missed day just shows in the rows below. Without
// weekdays, the day trained least recently (never-trained first).
function suggestedDay() {
  if (state.active && findDay(state.active.dayId)) return findDay(state.active.dayId);
  const sched = state.program.days.filter((d) => Number.isInteger(d.dow));
  if (sched.length) {
    const dow = new Date().getDay();
    const ahead = (d) => (d.dow - dow + 7) % 7;
    const order = sched.slice().sort((x, y) => ahead(x) - ahead(y));
    for (const d of order) {
      if (ahead(d) === 0) {
        const last = lastSessionFor(d.id);
        if (last && startOfDay(sessionTs(last)) === startOfDay(Date.now())) continue;
      }
      return d;
    }
    return order[0];
  }
  let best = null;
  let bestT = Infinity;
  for (const day of state.program.days) {
    const last = lastSessionFor(day.id);
    const t = last ? sessionTs(last) : -Infinity;
    if (t < bestT) { best = day; bestT = t; }
  }
  return best;
}

// A day's usual length from his last few finished sessions, to 5 minutes.
function typicalMinutes(dayId) {
  const mins = realSessions().filter((s) => s.dayId === dayId).slice(-6)
    .map((s) => (s.endedAt - s.startedAt) / 60000).filter((m) => m >= 10 && m <= 180);
  if (!mins.length) return null;
  return Math.round(mins.reduce((a, b) => a + b, 0) / mins.length / 5) * 5;
}

// When a day was last trained: "Yesterday", a weekday within the week,
// then the plain relative phrase.
function lastPhrase(ts) {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86400000);
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return new Date(ts).toLocaleDateString(undefined, { weekday: 'long' });
  return cap(relPhrase(ts));
}

function dayStatusHTML(day) {
  if ((state.active && state.active.dayId === day.id) || (state.drafts && state.drafts[day.id])) return '<span class="daycard-live">In progress</span>';
  const last = lastSessionFor(day.id);
  if (last && startOfDay(sessionTs(last)) === startOfDay(Date.now())) {
    return `<span class="day-done">${icon('check', 2.6)}Done today</span>`;
  }
  return `<span>${last ? esc(lastPhrase(sessionTs(last))) : 'Not yet'}</span>`;
}

// When the up-next day falls: "Today", "Tomorrow", or its weekday.
function whenLabel(day) {
  if (!Number.isInteger(day.dow)) return '';
  const ahead = (day.dow - new Date().getDay() + 7) % 7;
  if (ahead === 0) return 'Today';
  if (ahead === 1) return 'Tomorrow';
  const d = new Date(); d.setDate(d.getDate() + ahead);
  return d.toLocaleDateString(undefined, { weekday: 'long' });
}

// The hill the oak stands on: one line across the page, rising to a crest
// under the trunk. Drawn at its own size and anchored right, so the crest
// stays under the oak at any width.
function hillSVG() {
  return `<svg class="hill-line" viewBox="0 0 700 30" width="700" height="30" aria-hidden="true">
    <path pathLength="1" d="M0 24 C 240 24 420 24 508 20.5 C 568 18 598 7 634 7 C 662 7 684 10 700 14"
      fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
}

function viewHome() {
  const next = suggestedDay();
  const st = rhythmStats();
  const rows = (days) => `<div class="homerows">${days.map((d) => `
    <a class="dayrow" href="#/day/${d.id}">
      <span class="dr-name">${esc(dayTitle(d))}</span>
      <span class="dr-when">${dayStatusHTML(d)}</span>${icon('chev', 2.2)}
    </a>`).join('')}${offRowHTML()}${progRowHTML()}</div>`;
  if (!next) return `${topbar()}${weekStripHTML(st)}${rows([])}`;
  const live = !!(state.active && state.active.dayId === next.id);
  const when = whenLabel(next);
  const others = state.program.days.filter((d) => d.id !== next.id);
  return `
    ${topbar()}
    <a class="upnext" href="#/day/${next.id}">
      <span class="upnext-k ${live ? 'live' : ''}">${live ? 'In progress' : `Up next${when ? ' · ' + esc(when) : ''}`}</span>
      <span class="upnext-name">${esc(dayTitle(next))}</span>
      <span class="upnext-sub">${esc(daySub(next))}</span>
      <span class="hill">${oakSVG('upnext-oak')}${hillSVG()}</span>
      <span class="upnext-go">${live ? 'Resume' : 'Start'}</span>
    </a>
    ${weekStripHTML(st)}
    ${rows(others)}`;
}

/* ---- this week ---- */

// Monday-first weeks: sessions per week and the two-a-week run.
function rhythmStats() {
  const real = state.sessions;
  if (!real.length) return null;
  const firstW = weekStart(sessionTs(real[0]));
  const nowW = weekStart(Date.now());
  const weeks = [];
  const d = new Date(nowW);
  while (weeks.length < 12 && d.getTime() >= firstW) {
    const ws = d.getTime();
    weeks.unshift({ start: ws, count: real.filter((s) => weekStart(sessionTs(s)) === ws).length });
    d.setDate(d.getDate() - 7);
  }
  const n = weeklyTarget();
  let streak = 0;
  for (let i = weeks.length - 1; i >= 0; i--) {
    if (weeks[i].start === nowW) { if (weeks[i].count >= n) streak++; continue; }
    if (weeks[i].count >= n) streak++; else break;
  }
  const thisWeek = weeks.length && weeks[weeks.length - 1].start === nowW ? weeks[weeks.length - 1].count : 0;
  return { streak, thisWeek };
}

// Sessions a week: one per scheduled day (three), else the old two.
function weeklyTarget() {
  const n = state.program.days.filter((d) => Number.isInteger(d.dow)).length;
  return n || 2;
}

function weekLine(st) {
  const n = weeklyTarget();
  const word = cap(NUMWORD[n] || String(n));
  if (!st) return `${word} a week is the rhythm`;
  const run = st.streak >= 2 ? ` · ${st.streak} weeks running` : '';
  if (st.thisWeek >= n) return `${st.thisWeek === n ? word : st.thisWeek} this week${run}`;
  return `${st.thisWeek} of ${n} this week${run}`;
}

function weekDays() {
  const ws = weekStart(Date.now());
  const today = startOfDay(Date.now());
  const real = state.sessions;
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(ws);
    d.setDate(d.getDate() + i);
    const t = startOfDay(d.getTime());
    out.push({
      num: d.getDate(),
      letter: d.toLocaleDateString(undefined, { weekday: 'narrow' }),
      days: real.filter((s) => startOfDay(sessionTs(s)) === t).map((s) => findDay(s.dayId)).filter(Boolean),
      off: offdays().some((x) => startOfDay(x.at) === t),
      today: t === today, future: t > today,
    });
  }
  return out;
}

// This week as seven dots, Monday first: filled where he trained, a sky
// ring on a scheduled day still ahead, today's letter set in a capsule.
function weekStripHTML(st) {
  const dows = new Set(state.program.days.filter((d) => Number.isInteger(d.dow)).map((d) => d.dow));
  const n = weeklyTarget();
  const count = st ? st.thisWeek : 0;
  const days = weekDays().map((d, i) => {
    const dow = (i + 1) % 7;
    const kind = d.days.length ? 'done' : (dows.has(dow) && (d.future || d.today)) ? 'plan' : '';
    const off = !d.days.length && d.off;
    const label = d.days.length ? `trained ${d.days.map(dayTitle).join(', ')}` : off ? 'off-day work' : kind === 'plan' ? 'planned' : 'rest';
    return `<div class="wk-day ${d.today ? 'today' : ''}" aria-label="${esc(d.letter)}${d.today ? ', today' : ''}, ${esc(label)}">
      <span class="wk-l">${esc(d.letter)}</span><span class="wk-dot ${kind}${off ? ' off' : ''}"></span></div>`;
  }).join('');
  return `
    <div class="week">
      <div class="week-head"><span class="week-k">This week</span><span class="week-n">${Math.min(count, 99)} of ${n}</span></div>
      <div class="wk-row">${days}</div>
    </div>`;
}

/* ---- greeting splash ----
   At launch the greeting gets the whole screen for a moment: the oak
   draws itself, the words rise, then they glide up into the home greeting
   and the page settles in under them. Tap to skip. Once per launch, from
   home only, never under reduced motion. */

let splashTimer = null;
function showSplash() {
  if (reducedMotion()) return;
  if (!$('.greet-hi')) return;
  const old = $('.splash');
  if (old) old.remove();
  const now = new Date();
  const date = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const el = document.createElement('div');
  el.className = 'splash';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `
    <div class="splash-inner">
      ${oakSVG('grow')}
      <div class="splash-hi">${esc(greeting())}, Tanner</div>
      <div class="splash-date">${esc(date)}</div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('splashing');
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    clearTimeout(splashTimer);
    // The oak walks to its hill; the words step aside and home settles in.
    const oak = el.querySelector('.oak');
    const to = $('#app .upnext-oak');
    oak.classList.add('drawn');   // a tap mid-drawing finishes the drawing first
    if (to) {
      const a = oak.getBoundingClientRect();
      const b = to.getBoundingClientRect();
      oak.style.transform = `translate(${(b.left - a.left).toFixed(1)}px, ${(b.top - a.top).toFixed(1)}px) scale(${(b.width / a.width).toFixed(4)})`;
      oak.style.opacity = getComputedStyle(to).getPropertyValue('--orn') || '0.26';
    } else {
      oak.style.opacity = '0';
    }
    el.classList.add('settling');
    document.body.classList.remove('splashing');
    document.body.classList.add('settle-in');
    setTimeout(() => {
      el.remove();
      document.body.classList.remove('settle-in');
    }, 640);
  };
  el.addEventListener('click', settle);
  // Leaving home mid-splash (a tap can't, but a resume link could) settles too.
  window.addEventListener('hashchange', settle, { once: true });
  splashTimer = setTimeout(settle, 1250);
}

/* ---- progression: home entry row + the page ---- */

// The way into Progression: the last row on home. A pill when lifts are
// ready to move up; a second line only when there's something to do.
function progRowHTML() {
  const items = progressionData();
  const readyCt = items.filter((i) => i.motion === 'ready').length;
  return `
    <a class="dayrow progrow-home" href="#/progression">
      <span class="dr-name">Progression</span>
      ${readyCt ? `<span class="pill">${readyCt} ready</span>` : ''}${icon('chev', 2.4)}
    </a>`;
}

// The open card's closing line — every open row ends in a verdict:
// the load, the pace, or a reset. Suggestions stay hairline, never accent.
function liftVerdictHTML(it) {
  if (it.motion === 'ready') {
    return `<div class="tnext ready">At ×${it.curR} — load ${esc(it.nextLabel)} next session</div>`;
  }
  if (it.motion === 'holding') {
    const stp = it.slot.step || LOAD_STEP;
    const reset = it.top != null && it.cur != null && it.cur - stp > 0
      ? `reset ${it.cur - stp} ×${it.top}, or hold` : 'nudge it, or hold';
    return `<div class="tnext flag">Flat ${it.streak} sessions — ${reset}</div>`;
  }
  if (it.mode === 'r') {
    const trigger = it.top != null && !it.slot.bw ? ` · ×${it.top} triggers the load` : '';
    return `<div class="tnext">Building reps ×${it.firstR} → ×${it.curR}${trigger}</div>`;
  }
  if (it.delta > 0) {
    const cad = it.bumps ? Math.max(1, Math.round(it.histLen / it.bumps)) : 0;
    // The sheet's head already says how far and how long; this line is the pace.
    let line = !cad ? `+${it.delta} in ${it.weeks} wks` : cad === 1 ? 'Goes up most sessions' : `Goes up about every ${cad} sessions`;
    if (it.goal != null && it.cur < it.goal) {
      // Straight-line guess in dim ink; recalibration corrects it.
      const rate = it.delta / Math.max(1, it.tLast - it.tFirst);
      const msLeft = (it.goal - it.cur) / rate;
      if (msLeft > 0 && msLeft < 400 * 24 * 3600 * 1000) {
        line += ` · at this pace ${it.goal} lands ~${new Date(it.tLast + msLeft).toLocaleDateString(undefined, { month: 'short' })}`;
      }
    } else if (it.goal != null && it.cur >= it.goal) {
      line += ` · goal ${it.goal} met`;
    }
    return `<div class="tnext">${line}</div>`;
  }
  return `<div class="tnext">Early days — ${it.histLen} session${it.histLen === 1 ? '' : 's'} logged</div>`;
}

// Every logged session of a lift, oldest first, with what the chart and the
// session list need. Read-only.
function liftSessions(ex, slot) {
  const out = [];
  for (const sess of state.sessions) {
    const e = (sess.entries || []).find((x) => x.exerciseId === ex);
    if (!e) continue;
    const w = Number.isFinite(e.weight) && (e.weight > 0 || slot.added) && !slot.bw ? e.weight : null;
    const sets = Array.isArray(e.repsBySet) ? e.repsBySet.filter((r) => r > 0) : [];
    const r = e.reps > 0 ? e.reps : (sets.length ? Math.min(...sets) : null);
    if (w == null && r == null) continue;
    out.push({ t: sessionTs(sess), w, r, sets, note: (e.note || '').trim(), unit: e.unit || unitOf(slot) });
  }
  return out;
}

// What one session reads as: "180 lb × 6, 5, 5, 5".
function sessionValueText(p, slot) {
  const w = p.w == null ? '' : `${slot.added ? '+' : ''}${p.w} ${p.unit}`;
  const r = p.sets.length ? '× ' + p.sets.join(', ') : p.r != null ? '× ' + p.r : '';
  return [w, r].filter(Boolean).join(' ');
}

/* The trend chart. Time runs true along the bottom (a missed week is a gap),
   months are marked, and every session is a dot. The load is a stair: a
   working weight holds until the session it changes. Under it, on the same
   dates, the reps of the lowest set against the slot's rep range: the climb
   to the top of the range is what earns the next step. One measure per
   panel, never two scales on one. Drag across it, or tap a session below,
   and the line above the chart reads that day out. */
const TR_W = 350;
function trendChartHTML(it, pts) {
  const slot = it.slot;
  const hasW = pts.some((p) => p.w != null);
  const hasR = pts.some((p) => p.r != null);
  const padL = 30, padR = 12;
  const m = slot.reps ? /(\d+)\s*[–—-]\s*(\d+)/.exec(slot.target || '') : null;
  const lo = m ? parseInt(m[1], 10) : null, hi = m ? parseInt(m[2], 10) : null;
  const t0 = startOfDay(pts[0].t);
  const t1 = Math.max(Date.now(), pts[pts.length - 1].t);
  const X = (t) => padL + ((t - t0) / Math.max(t1 - t0, 86400000)) * (TR_W - padL - padR);
  const f = (n) => n.toFixed(1);

  const panels = [];
  if (hasW) panels.push({ key: 'w', h: 96, step: true });
  if (hasR) panels.push({ key: 'r', h: hasW ? 44 : 96, step: false });
  let y = 8;
  for (const pn of panels) {
    const vals = pts.filter((p) => p[pn.key] != null).map((p) => p[pn.key]);
    let min = Math.min(...vals), max = Math.max(...vals);
    if (pn.key === 'r') { if (lo != null) min = Math.min(min, lo); if (hi != null) max = Math.max(max, hi); }
    const ticks = min === max ? [min] : [min, max];
    if (min === max) { min -= 1; max += 1; }
    pn.y0 = y; pn.min = min; pn.max = max; pn.ticks = ticks;
    pn.Y = (v) => pn.y0 + pn.h - 5 - ((v - min) / (max - min)) * (pn.h - 12);
    y += pn.h + 18;
  }
  const bottom = y - 18;
  const H = bottom + 22;

  // one line along the bottom: the first session's date, then a tick and a name where each month starts
  let axis = `<line class="tr-base" x1="${padL}" y1="${bottom + 4}" x2="${TR_W - padR}" y2="${bottom + 4}"/>
    <text class="tr-ax" x="${f(X(t0))}" y="${bottom + 19}">${esc(new Date(t0).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</text>`;
  const d = new Date(t0); d.setDate(1); d.setMonth(d.getMonth() + 1);
  while (d.getTime() <= t1) {
    const x = X(d.getTime());
    axis += `<line class="tr-base" x1="${f(x)}" y1="${bottom + 1}" x2="${f(x)}" y2="${bottom + 7}"/>`;
    if (x - X(t0) > 46 && TR_W - padR - x > 14) axis += `<text class="tr-ax" x="${f(x + 4)}" y="${bottom + 19}">${esc(d.toLocaleDateString(undefined, { month: 'short' }))}</text>`;
    d.setMonth(d.getMonth() + 1);
  }

  let body = '';
  for (const pn of panels) {
    const k = pn.key;
    const ps = pts.filter((p) => p[k] != null);
    // the two ends of the scale as plain numbers at the left; one hairline only, for the top of the rep range
    for (const tv of pn.ticks) {
      body += `<text class="tr-ax" text-anchor="end" x="${padL - 8}" y="${f(pn.Y(tv) + 4)}">${k === 'w' && slot.added ? '+' : ''}${k === 'r' ? '×' : ''}${tv}</text>`;
      if (k === 'r' && hi != null && tv === hi) body += `<line class="tr-grid top" x1="${padL}" y1="${f(pn.Y(tv))}" x2="${TR_W - padR}" y2="${f(pn.Y(tv))}"/>`;
    }
    let path = `M ${f(X(ps[0].t))} ${f(pn.Y(ps[0][k]))}`;
    for (let i = 1; i < ps.length; i++) path += pn.step ? ` H ${f(X(ps[i].t))} V ${f(pn.Y(ps[i][k]))}` : ` L ${f(X(ps[i].t))} ${f(pn.Y(ps[i][k]))}`;
    if (ps.length > 1) body += `<path class="tr-line${pn.step ? '' : ' thin'}" d="${path}"/>`;
    ps.forEach((p, i) => {
      const last = i === ps.length - 1;
      body += `<circle class="tr-dot${last ? ' end' : ''}" cx="${f(X(p.t))}" cy="${f(pn.Y(p[k]))}" r="${last ? 4.5 : 2.4}"/>`;
    });
    body += `<circle class="tr-focus" data-f="${k}" r="7" visibility="hidden"/>`;
  }
  const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const data = pts.map((p) => ({
    x: +f(X(p.t)),
    w: hasW && p.w != null ? +f(panels[0].Y(p.w)) : null,
    r: hasR && p.r != null ? +f(panels[panels.length - 1].Y(p.r)) : null,
    d: fmtDay(p.t), n: p.note,
    a: p.w != null ? `${slot.added ? '+' : ''}${p.w}` : p.r != null ? `×${p.sets.length ? p.sets.join(', ') : p.r}` : '',
    u: p.w != null ? p.unit : '',
    b: p.w != null && (p.sets.length || p.r != null) ? `× ${p.sets.length ? p.sets.join(', ') : p.r}` : '',
  }));
  const label = `${it.slot.name}: ${pts.length} sessions from ${fmtDay(pts[0].t)} to ${fmtDay(pts[pts.length - 1].t)}`;
  return `
    <svg class="tr-svg" viewBox="0 0 ${TR_W} ${H}" role="img" aria-label="${esc(label)}" data-pts="${esc(JSON.stringify(data))}">
      ${axis}${body}
      <line class="tr-x" x1="0" y1="${panels[0].y0}" x2="0" y2="${bottom + 4}" visibility="hidden"/>
    </svg>`;
}

// Drag across the chart or tap a session in the list: the read-out line,
// the hairline and the rings follow. Opens on the newest session.
function trendBind(root) {
  const svg = root && root.querySelector('.tr-svg');
  if (!svg) return;
  let pts = [];
  try { pts = JSON.parse(svg.getAttribute('data-pts')) || []; } catch (e) { pts = []; }
  if (!pts.length) return;
  const read = root.querySelector('.tr-read');
  const line = svg.querySelector('.tr-x');
  const last = pts.length - 1;
  const show = (i) => {
    const p = pts[i];
    // the hairline and rings only while looking at an earlier day; the newest is the resting state
    line.setAttribute('x1', p.x); line.setAttribute('x2', p.x); line.setAttribute('visibility', i === last ? 'hidden' : 'visible');
    svg.querySelectorAll('.tr-focus').forEach((c) => {
      const yv = p[c.getAttribute('data-f')];
      if (yv == null || i === last) { c.setAttribute('visibility', 'hidden'); return; }
      c.setAttribute('cx', p.x); c.setAttribute('cy', yv); c.setAttribute('visibility', 'visible');
    });
    read.querySelector('.tr-a').textContent = p.a;
    read.querySelector('.tr-u').textContent = p.u;
    read.querySelector('.tr-b').textContent = p.b;
    read.querySelector('.tr-d').textContent = p.d;
    root.querySelector('.tr-n').textContent = p.n || '';
    root.querySelectorAll('.tr-row').forEach((r) => r.classList.toggle('on', Number(r.getAttribute('data-i')) === i));
  };
  const at = (ev) => {
    const r = svg.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * TR_W;
    let best = 0, bd = Infinity;
    pts.forEach((p, i) => { const dd = Math.abs(p.x - x); if (dd < bd) { bd = dd; best = i; } });
    show(best);
  };
  svg.addEventListener('pointerdown', at);
  svg.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' || ev.buttons || ev.pressure > 0) at(ev); });
  root.querySelectorAll('.tr-row').forEach((r) => r.addEventListener('click', () => show(Number(r.getAttribute('data-i')))));
  show(last);
}

// One line under the number: act-now first (load next session, or flat),
// otherwise how far it has come, and when the goal lands at this pace.
function trendSummaryHTML(it, pts) {
  if (it.motion === 'ready' || it.motion === 'holding') return liftVerdictHTML(it);
  const first = pts[0], last = pts[pts.length - 1];
  const weeks = Math.max(1, Math.round((last.t - first.t) / WEEK_MS));
  const span = pts.length > 1 ? ` in ${weeks} week${weeks === 1 ? '' : 's'}` : '';
  let line;
  if (last.w != null && first.w != null && last.w !== first.w) line = `${last.w > first.w ? '+' : '−'}${Math.abs(last.w - first.w)} ${esc(last.unit)}${span}`;
  else if (last.r != null && first.r != null && last.r !== first.r) line = `${last.r > first.r ? '+' : '−'}${Math.abs(last.r - first.r)} reps${span}`;
  else line = `${pts.length} session${pts.length === 1 ? '' : 's'}${span}`;
  if (it.goal != null && it.delta > 0 && it.cur < it.goal) {
    const rate = it.delta / Math.max(1, it.tLast - it.tFirst);
    const msLeft = (it.goal - it.cur) / rate;
    if (msLeft > 0 && msLeft < 400 * 24 * 3600 * 1000) line += ` · ${it.goal} lands ~${new Date(it.tLast + msLeft).toLocaleDateString(undefined, { month: 'short' })} at this pace`;
  } else if (it.goal != null && it.cur >= it.goal) line += ` · goal ${it.goal} met`;
  else if (it.mode === 'r' && it.top != null && !it.slot.bw) line += ` · ×${it.top} adds load`;
  return `<div class="tnext">${line}</div>`;
}

function liftCardHTML(it) {
  const slot = it.slot;
  const pts = liftSessions(it.ex, slot);
  if (!pts.length) return `<div class="tcard">${liftVerdictHTML(it)}</div>`;
  const rows = pts.map((p, i) => ({ p, i })).reverse().map(({ p, i }) => `
      <button class="tr-row" data-i="${i}">
        <span class="tr-row-d">${esc(new Date(p.t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))}${p.note ? '<i class="note-dot" aria-label="has a note"></i>' : ''}</span>
        <span class="tr-row-v">${esc(sessionValueText(p, slot))}</span>
      </button>`).join('');
  // Three things, top to bottom: the number (it follows a finger on the
  // chart), one line on what it means, the chart. Every session is one tap
  // away under "All sessions", closed until asked for.
  return `
    <div class="tcard">
      <div class="tr-read" aria-live="polite"><b class="tr-a"></b><i class="tr-u"></i><span class="tr-b"></span><span class="tr-d"></span></div>
      ${trendSummaryHTML(it, pts)}
      <div class="tr-n"></div>
      ${trendChartHTML(it, pts)}
      <details class="tr-all"><summary>All ${pts.length} session${pts.length === 1 ? '' : 's'}</summary><div class="tr-list">${rows}</div></details>
    </div>`;
}

// Expanded arc: the slot's rungs as a vertical rail, read top-down —
// the last rung is the gate, dates mark the rungs already earned.
function arcCardHTML(it) {
  const { ladder, idx, hist } = it;
  const firstAt = (name) => {
    for (const h of hist) if (h.rung === name) return h.t;
    return null;
  };
  const rows = [];
  for (let i = ladder.length - 1; i >= 0; i--) {
    const line = i === 0 ? '' : '<div class="lad-line"></div>';
    let cls = '', dot = '', meta = '';
    if (idx === -1 || i > idx) {
      cls = 'future';
      dot = i === ladder.length - 1 ? ' goal' : ' next';
      if (i === ladder.length - 1) meta = '<span class="lad-meta">goal</span>';
    } else if (i === idx) {
      dot = ' now';
      meta = `<span class="lad-meta live">now · since ${esc(fmtDate(it.lastBumpT))}</span>`;
    } else {
      const t = firstAt(ladder[i]);
      if (t) meta = `<span class="lad-meta">${esc(fmtDate(t))}</span>`;
    }
    rows.push(`
      <div class="lad-row ${cls}">
        <div class="lad-rail"><div class="lad-dot${dot}"></div>${line}</div>
        <div class="lad-body"><span class="lad-name">${esc(ladder[i])}</span>${meta}</div>
      </div>`);
  }
  const cap = it.motion === 'holding'
    ? `${it.streak} sessions on this rung. Rungs are program data — Settings → Program.`
    : 'Rungs are program data — rename, insert, reorder in Settings → Program.';
  return `<div class="lad">${rows.join('')}<div class="lad-cap">${cap}</div></div>`;
}

// One row per lift, built like a session row: the name over a grey second
// line, the thing to look at on the right (the trend, or the next load).
function progRowItemHTML(it) {
  const ready = it.motion === 'ready';
  const spark = ready || !it.pts.length ? ''
    : sparkSVG(it.pts, { w: 72, h: 24, stroke: 1.8, dot: 2.5, cls: 'minispark' });
  const pill = ready ? `<span class="vpill">→ ${esc(it.nextLabel)}</span>` : '';
  return `
    <button class="mrow ${it.motion}" data-action="prog-toggle" data-key="${esc(it.ex)}" aria-haspopup="dialog">
      <span class="m-l"><span class="mname">${esc(it.slot.name)}</span><span class="mnum">${it.phrase}</span></span>
      ${spark}${pill}
    </button>`;
}

// A lift's detail opens as a sheet over the page: the trend drawn large,
// the journey, and the verdict. The page behind stays where it was.
function progSheetHTML(it) {
  const scheme = (it.slot.target || '').split('·')[0].trim();
  return `
    <div class="sheet-head">
      <div class="sheet-title" data-sheet-grab><b>${esc(it.slot.name)}</b><span>${esc(scheme)}</span></div>
      <button class="sheet-x" data-action="sheet-close" aria-label="Close">${icon('close', 2.2)}</button>
    </div>
    ${it.kind === 'arc' ? arcCardHTML(it) : liftCardHTML(it)}`;
}

function viewProgression() {
  const items = progressionData();
  const ready = items.filter((i) => i.motion === 'ready');
  const climbing = items.filter((i) => i.motion === 'climbing').sort((a, b) => b.lastBumpT - a.lastBumpT);
  const holding = items.filter((i) => i.motion === 'holding').sort((a, b) => b.streak - a.streak);
  const section = (word, why, list, cls) => (list.length ? `
    <div class="peyebrow"><span class="peyebrow-word">${word}</span><span class="peyebrow-why">${why}</span></div>
    <div class="mlist ${cls || ''}">${list.map(progRowItemHTML).join('')}</div>` : '');
  const empty = items.length ? ''
    : '<p class="finish-hint">The page fills in as sessions land — log a session and come back.</p>';
  // What to do next comes first; then where the targets stand; then
  // what's moving and what isn't.
  return `
    ${topbar('#/')}
    <div class="dayhead">
      <div class="dayhead-name">Progression</div>
      <div class="dayhead-sub">${esc(trainStats().line)}</div>
    </div>
    ${empty}
    ${section('Next session', 'at the top of their range', ready, 'ready')}
    ${ledgerHTML()}
    ${section('Climbing', 'last bump first', climbing)}
    ${section('Holding', HOLDING_AFTER + '+ sessions without a change', holding, 'holding')}
    <div class="fieldmark">${oakSVG()}</div>`;
}

// Chip face, rebuilt from effective values on every change — a fresh slot
// invites ("add weight") instead of showing the broken-looking "— lb ×—".
function chipInnerHTML(dayId, slot) {
  const w = effectiveWeight(dayId, slot);
  const r = slot.reps ? effectiveReps(dayId, slot) : null;
  if (slot.bw) {
    return r === '' || r == null ? '<span class="chip-add">Reps</span>'
      : `<span class="chip-num">×${esc(String(r))}</span>`;
  }
  const reps = r === '' || r == null ? '' : `<span class="chip-reps">×${esc(String(r))}</span>`;
  if (w === '' || w == null) return `<span class="chip-add">Add</span>${reps}`;
  const label = (slot.added ? '+' : '') + w;
  return `<span class="chip-num">${esc(String(label))}</span><span class="chip-unit">${esc(unitOf(slot))}</span>${slot.reps ? (reps || '<span class="chip-reps">×—</span>') : ''}`;
}

function refreshChip(dayId, slot) {
  const btn = $(`[data-slotcard="${slot.id}"] .chip`);
  if (btn) btn.innerHTML = valInnerHTML(dayId, slot);
  const bo = $(`[data-backoff="${slot.id}"]`);
  if (bo) bo.textContent = backoffText(dayId, slot);
  const sr = $(`[data-setreps="${slot.id}"]`);
  if (sr) sr.textContent = setRepsText(dayId, slot);
}

// Squat back-off sets, read live off the top set and rounded to 5.
function backoffText(dayId, slot) {
  if (!slot.backoff) return '';
  const w = parseFloat(effectiveWeight(dayId, slot));
  return w > 0 ? `back-off ~${Math.round((w * slot.backoff) / 5) * 5}` : 'back-off ~92%';
}

// Optional slots (a "0–2×" add-on) never hold back the trail or Finish.
function requiredSlots(day) { return day.slots.filter((s) => !s.optional); }
function isDone(a, s) { return !!(a && a.entries[s.id] && a.entries[s.id].done); }

// The trail: one pip per slot, filled as rings are tapped — where the
// session is at a glance. Rings are optional; an untouched trail stays quiet.
function trailHTML(day) {
  const a = state.active && state.active.dayId === day.id ? state.active : null;
  const req = requiredSlots(day);
  const done = req.filter((s) => isDone(a, s)).length;
  const pips = day.slots.map((s) => `<span class="trail-pip ${isDone(a, s) ? 'on' : ''}"></span>`).join('');
  const all = done > 0 && done === req.length;
  return `<div class="trail ${all ? 'all' : ''}" data-trail><div class="trail-bar">${pips}</div><span class="trail-count">${done} of ${req.length}</span></div>`;
}

// The last ring of the session sends a ripple down the trail and turns
// Finish solid; unchecking one quietly undoes both.
function updateTrail(dayId) {
  const el = $('[data-trail]');
  const day = findDay(dayId);
  if (!el || !day) return;
  const wasAll = el.classList.contains('all');
  el.outerHTML = trailHTML(day);
  const now = $('[data-trail]');
  const all = now.classList.contains('all');
  if (all && !wasAll) now.classList.add('ripple');
  const fin = $('.finishbtn[data-action="finish"]');
  if (fin) {
    fin.classList.toggle('ready', all);
    fin.classList.toggle('just', all && !wasAll);
  }
}

/* ---- pairs ---- */

// Slots sharing a pair key are done together, alternating sets — the
// normal rest between moves is the point, and the UI says who's paired.
function pairPartners(day, slot) {
  if (!day || !slot || !slot.pair) return [];
  return day.slots.filter((s) => s.pair === slot.pair && s.id !== slot.id);
}

function shortName(slot) {
  return slot.short || String(slot.name).split(/[(—,/]/)[0].trim();
}

function pairNames(day, slot) {
  return pairPartners(day, slot).map(shortName).join(' + ');
}

// A group can carry its own rest (pairRest, seconds). While he's inside
// such a group the normal tier takes that time — dock and mat agree.
function pairRestSec(day, slot) {
  if (day && slot && slot.pair) {
    const g = day.slots.find((s) => s.pair === slot.pair && s.pairRest > 0);
    if (g) return g.pairRest;
  }
  return state.settings.restNormal;
}

// forSlot: the exercise whose set just banked (counting ring) — its group's
// rest wins even when he works out of order. Dock taps pass nothing and
// anchor on the touched slot, same as the dock's tier hint.
function normalRestSec(forSlot) {
  const day = findDay(currentDayId());
  const slot = forSlot || (day && currentSlotId ? findSlot(day, currentSlotId) : null);
  return pairRestSec(day, slot);
}

/* ---- counting ring ---- */

// Sets-per-exercise reads straight off the target string — "4×5" → 4, and
// "2–3 easy sets" → 3 (a range counts to its top; the ring may sit under-
// filled on an easy day — the count is a nudge, not a ledger). No match
// (prep, jumps, the ladders' ranged "N–M×") → the plain one-tap ring.
function setTarget(slot) {
  const t = String(slot.target || '').trim();
  const m = /^(\d+)\s*[×x]/.exec(t) || /^(?:\d+\s*[–-]\s*)?(\d+)\s+(?:\w+\s+)?sets?\b/.exec(t);
  const n = m ? parseInt(m[1], 10) : 0;
  return n >= 2 && n <= 12 ? n : 0;
}

const NUMWORD = ['zero', 'one', 'two', 'three', 'four', 'five', 'six',
  'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

// The rest label coaches the count, tersely. The last set's rest is just
// rest — the checked card already says what happened.
function restLabelFor(n, total) {
  return `Set ${n} of ${total}`;
}

const RING_CIRC = 2 * Math.PI * 12;

// One ring for every kind of slot: a counting ring draws an arc per set;
// done is the same mark everywhere — a soft sky fill with a check.
// `fresh` plays the completion phrase: the fill blooms out of the closed
// ring, then the check writes itself.
function ringHTML(slot, e, fresh) {
  const done = !!(e && e.done);
  const total = setTarget(slot);
  const n = total ? (done ? total : Math.min((e && e.sets) || 0, total - 1)) : 0;
  const off = RING_CIRC * (1 - (total ? n / total : 0));
  const label = total ? (done ? 'Reset sets' : `Count one set, ${n} of ${total} done`) : (done ? 'Done — tap to reopen' : 'Mark done');
  return `
    <button class="ring ${total ? 'counting' : ''} ${done ? 'on' : ''} ${fresh ? 'fresh' : ''}" data-action="ring" data-slot="${slot.id}"
      aria-label="${label}">
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <circle class="ring-track" cx="14" cy="14" r="12"></circle>
        ${total ? `<circle class="ring-arc" cx="14" cy="14" r="12"
          style="stroke-dasharray:${RING_CIRC.toFixed(2)};stroke-dashoffset:${off.toFixed(2)}"></circle>` : ''}
        <circle class="ring-fill" cx="14" cy="14" r="12"></circle>
        <path class="ring-check" pathLength="1" d="M8.8 14.4l3.4 3.4 7-7.6"></path>
      </svg>
      ${total && !done && n ? `<span class="ring-count">${n}</span>` : ''}
    </button>`;
}

// One line per exercise: ring · name over target · today's number. The cue
// shows only on the lift (or pair) he is on, so the whole session reads on
// one screen. Tapping the row opens a sheet with everything adjustable.
function slotCardHTML(day, slot, onMat, g, focus) {
  const a = state.active && state.active.dayId === day.id ? state.active.entries[slot.id] : null;
  const note = a && a.note ? a.note : '';
  const done = !!(a && a.done);
  // On a mat the tag above already says who's paired; the per-card note
  // is only for pair members that sit apart in the list.
  const partners = onMat ? [] : pairPartners(day, slot);
  const pairNote = partners.length
    ? `<div class="pair-note">Pair with ${esc(pairNames(day, slot))} — ${partners.length > 1 ? 'cycle through' : 'alternate sets'}</div>`
    : '';
  const hasMenu = slot.menu && slot.menu.length;
  const hasRungs = Array.isArray(slot.rungs) && slot.rungs.length;
  const sub = [esc(slot.target || '')];
  if (slot.backoff) sub.push(`<span data-backoff="${slot.id}">${esc(backoffText(day.id, slot))}</span>`);
  if (hasMenu) sub.push(`${slot.menu.length} options`);
  const val = slot.track || hasRungs
    ? `<button class="chip" data-action="expand" data-slot="${slot.id}" aria-label="Adjust">${valInnerHTML(day.id, slot)}</button>` : '';
  return `
    <div class="slot ${done ? 'done' : ''} ${a && a.sets && !done ? 'live' : ''} ${note.trim() ? 'has-note' : ''} ${focus ? 'focus' : ''}" data-slotcard="${slot.id}" data-g="${g}">
      <div class="slot-row">
        ${ringHTML(slot, a)}
        <button class="slot-main" data-action="expand" data-slot="${slot.id}" aria-haspopup="dialog">
          <span class="slot-name">${esc(slot.name)}<i class="note-dot" aria-label="has a note"></i></span>
          <span class="slot-sub">${sub.filter(Boolean).join(' · ')}</span>${slot.reps && setTarget(slot) ? `<span class="slot-reps" data-setreps="${slot.id}">${esc(setRepsText(day.id, slot))}</span>` : ''}
        </button>
        ${val}
      </div>
      ${pairNote}
      ${slot.cue ? `<div class="slot-cue"><div class="cue-in">${esc(slot.cue)}</div></div>` : ''}
    </div>`;
}

// The lift's sheet: the cue in full, warm-up and options, weight and reps
// under the thumb, the note, and a button that does what the ring does.
function liftSheetHTML(day, slot) {
  const a = state.active && state.active.dayId === day.id ? state.active.entries[slot.id] : null;
  const note = a && a.note ? a.note : '';
  const done = !!(a && a.done);
  const hasMenu = slot.menu && slot.menu.length;
  const menu = hasMenu
    ? `<ul class="menu">${slot.menu.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : '';
  const hasRungs = Array.isArray(slot.rungs) && slot.rungs.length;
  const effRung = hasRungs ? effectiveRung(day.id, slot) : '';
  const rungs = hasRungs
    ? `<div class="rungs">${slot.rungs.map((rn) =>
        `<button class="rung ${rn === effRung ? 'now' : ''}" data-action="rung" data-slot="${slot.id}" data-rung="${esc(rn)}">${esc(rn)}</button>`).join('')}</div>` : '';
  const warmup = slot.warmup
    ? `<div class="warmup"><span class="warmup-tag">Warm-up</span> ${esc(slot.warmup)}</div>` : '';
  let steppers = '';
  if (slot.track) {
    const w = effectiveWeight(day.id, slot);
    const r = slot.reps ? effectiveReps(day.id, slot) : null;
    const st = slot.step || 5;
    const weightRow = `
        <button class="step" data-action="step" data-slot="${slot.id}" data-d="-${st}">−${st}</button>
        <input class="chip-input" type="number" inputmode="decimal" step="any" aria-label="Weight"
               data-action="weight" data-slot="${slot.id}" value="${w === '' || w == null ? '' : esc(String(w))}">
        <button class="step" data-action="step" data-slot="${slot.id}" data-d="${st}">+${st}</button>`;
    steppers = `
      <div class="chip-edit stacked" data-edit="${slot.id}">
        ${slot.bw ? '' : `<div class="edit-row"><span class="edit-tag">${esc(unitOf(slot))}</span>${weightRow}</div>`}
        ${slot.reps ? `<div class="edit-row"><span class="edit-tag">reps</span>
          <button class="step" data-action="rstep" data-slot="${slot.id}" data-d="-1">−1</button>
          <input class="chip-input" type="number" inputmode="numeric" aria-label="Reps"
                 data-action="reps" data-slot="${slot.id}" value="${r === '' || r == null ? '' : esc(String(r))}">
          <button class="step" data-action="rstep" data-slot="${slot.id}" data-d="1">+1</button>
        </div>` : ''}
      </div>`;
  }
  const sub = [slot.target || ''];
  if (slot.backoff) sub.push(backoffText(day.id, slot));
  const total = setTarget(slot);
  const n = (a && a.sets) || 0;
  const head = `
    <div class="sheet-head">
      <div class="sheet-title" data-sheet-grab><b>${esc(slot.name)}</b><span>${esc(sub.filter(Boolean).join(' · '))}</span></div>
      <button class="sheet-x" data-action="sheet-close" aria-label="Close">${icon('close', 2.2)}</button>
    </div>
    ${slot.cue ? `<p class="sheet-cue">${esc(slot.cue)}</p>` : ''}`;
  // A finished lift is closed for adjusting, as it always was (its editor
  // used to be hidden). Its sheet says what was banked and offers the one
  // thing the check does: clear it.
  if (done) {
    const w = slot.track && !slot.bw ? effectiveWeight(day.id, slot) : '';
    const banked = setRepsText(day.id, slot);
    const line = [w === '' || w == null ? '' : `${slot.added ? '+' : ''}${w} ${unitOf(slot)}`, banked].filter(Boolean).join(' · ');
    return `${head}
      ${warmup}${menu}
      ${line ? `<p class="sheet-done">${esc(line)}</p>` : ''}
      <button class="finishbtn sheet-go" data-action="sheet-log" data-slot="${slot.id}">${total ? 'Clear these sets' : 'Mark not done'}</button>`;
  }
  const go = total ? `Log set ${Math.min(n + 1, total)} of ${total}` : 'Mark done';
  return `${head}
    ${warmup}${rungs}${menu}${steppers}
    <div class="note-edit" data-noteedit="${slot.id}">
      <textarea rows="2" data-action="notetext" data-slot="${slot.id}"
        placeholder="Note for today">${esc(note)}</textarea>
    </div>
    <button class="finishbtn solid sheet-go" data-action="sheet-log" data-slot="${slot.id}">${go}</button>`;
}

function openLiftSheet(slotId) {
  const day = findDay(currentDayId());
  const slot = findSlot(day, slotId);
  if (!slot) return;
  const card = () => $(`#app [data-slotcard="${slotId}"]`);
  openSheet(liftSheetHTML(day, slot), {
    label: slot.name, cls: 'sheet-lift',
    onClose: () => { const c = card(); if (c) c.classList.remove('open'); },
  });
  const c = card();
  if (c) c.classList.add('open');
}

// The row's number: weight (and reps), or today's rung on a ladder.
function valInnerHTML(dayId, slot) {
  if (slot.track) return chipInnerHTML(dayId, slot);
  const r = effectiveRung(dayId, slot);
  return r ? `<span class="chip-rung">${esc(r)}</span>` : '<span class="chip-add">Pick rung</span>';
}

/* The dock's suggestion: every slot already declares its rest tier — once a
   slot is touched (chip, weight, note, rung) the accent follows its tier and
   names the lift. Ephemeral by design: resets on every route render, and
   with no touch yet the dock keeps its old neutral look. */
let currentSlotId = null;

function touchSlot(slotId) {
  const same = slotId === currentSlotId;
  currentSlotId = slotId;
  paintFocus();
  if (same) return;
  if (!rest.running && !rest.done) renderRestDock();
}

function restHint() {
  const dayId = currentDayId();
  if (!dayId || !currentSlotId) return null;
  const slot = findSlot(findDay(dayId), currentSlotId);
  if (!slot) return null;
  return { tier: slot.rest === 'heavy' ? 'heavy' : 'normal', name: slot.name };
}

function restDockHTML() {
  const h = state.settings.restHeavy;
  if (rest.running) {
    const left = (rest.endsAt - Date.now()) / 1000;
    const pct = Math.max(0, Math.min(100, (1 - left / rest.total) * 100));
    return `
      <div class="rest-running">
        <div class="rest-fill" data-rest-fill style="width:${pct}%"></div>
        <div class="rest-row">
          <div class="rest-time" data-rest-time>${fmtMMSS(left)}</div>
          <span class="rest-label">${esc(rest.label || 'Rest')}</span>
          <button class="rest-mini" data-action="rest-restart" aria-label="Restart rest">${icon('again', 2.2)}</button>
          <button class="rest-mini" data-action="rest-cancel" aria-label="Stop rest">${icon('close', 2.2)}</button>
        </div>
      </div>`;
  }
  if (rest.done) {
    if (restMotion !== 'in') return `<button class="rest-done" data-action="rest-ack">Rest done</button>`;
    // The finished clock sinks away while the two halves clap in over it.
    return `
      <div class="rest-running rest-ghost rest-sink" aria-hidden="true">
        <div class="rest-fill" style="width:100%"></div>
        <div class="rest-row">
          <div class="rest-time">0:00</div>
          <span class="rest-label">${esc(rest.label || 'Rest')}</span>
          <span class="rest-mini"></span><span class="rest-mini"></span>
        </div>
      </div>
      <button class="rest-done clap" data-action="rest-ack"><span class="rest-half l"></span><span class="rest-half r"></span><span class="rest-done-t">Rest done</span></button>`;
  }
  // Inside a pair the suggested normal button says who's paired, and a
  // group with its own rest (pairRest) lends the button that duration.
  const hint = restHint();
  const day = findDay(currentDayId());
  const hintSlot = hint && day ? findSlot(day, currentSlotId) : null;
  const pairFor = hintSlot ? pairNames(day, hintSlot) : '';
  const btn = (tier, sec) => {
    const suggested = hint && hint.tier === tier;
    const cls = 'restbtn' + (hint ? (suggested ? '' : ' quiet') : (tier === 'heavy' ? ' heavy' : ''));
    const tag = '';   // the fill alone says which tier fits; no caption
    return `<button class="${cls}" data-action="rest" data-tier="${tier}" aria-label="Rest ${fmtMMSS(sec)}">${icon('clock', 2.2)}<span class="restbtn-t">${fmtMMSS(sec)}</span>${tag}</button>`;
  };
  const out = restMotion === 'out';
  return `${out ? '<div class="rest-done rest-ghost rest-drop" aria-hidden="true">Rest done</div>' : ''}<div class="rest-idle${out ? ' enter' : ''}">${btn('normal', normalRestSec())}${btn('heavy', h)}</div>`;
}

function dockKind(el) {
  if (!el) return '';
  return el.classList.contains('rest-running') ? 'run' : el.classList.contains('rest-idle') ? 'idle' : 'done';
}
function renderRestDock() {
  const dock = $('#restdock');
  if (!dock) return;
  const old = dock.querySelector(':scope > :not(.rest-ghost)');
  const was = dockKind(old);
  dock.classList.toggle('moving', !!restMotion);
  dock.innerHTML = restDockHTML();
  // Timers <-> running clock: a short cross-fade, never a hard cut.
  // (Rest done keeps its own clap and reel.)
  const now = dockKind(dock.querySelector(':scope > :not(.rest-ghost)'));
  if (!restMotion && !reducedMotion() && old && was !== now && was !== 'done' && now !== 'done') {
    const g = old.cloneNode(true);
    g.classList.add('rest-ghost', 'rest-fade');
    g.setAttribute('aria-hidden', 'true');
    g.querySelectorAll('[data-action],[data-rest-time],[data-rest-fill]').forEach((n) => {
      n.removeAttribute('data-action'); n.removeAttribute('data-rest-time'); n.removeAttribute('data-rest-fill');
    });
    g.removeAttribute('data-action');
    dock.appendChild(g);
    const fresh = dock.querySelector(':scope > :not(.rest-ghost)');
    if (fresh) fresh.classList.add('rest-arrive');
    setTimeout(() => g.remove(), 260);
  }
}
function updateRestTime(left) {
  const t = $('[data-rest-time]');
  const f = $('[data-rest-fill]');
  if (t) t.textContent = fmtMMSS(left);
  if (f) f.style.width = Math.max(0, Math.min(100, (1 - left / rest.total) * 100)) + '%';
}

// The session's groups, in order: a pair or trio (consecutive slots sharing
// a pair key) is one group; every other slot is its own.
function sessionGroups(day) {
  const groups = [];
  for (const slot of day.slots) {
    const last = groups[groups.length - 1];
    if (last && last.pair && last.pair === slot.pair) last.slots.push(slot);
    else groups.push({ pair: slot.pair || null, slots: [slot] });
  }
  return groups;
}

// The group he is on: the one he last touched while it still has work in
// it; else one with sets under way; else the first with something left.
// Only that group shows its cues. -1 once everything is done.
function focusGroupIndex(day) {
  const a = state.active && state.active.dayId === day.id ? state.active : null;
  const gs = sessionGroups(day);
  const open = (g) => g.slots.some((s) => !isDone(a, s));
  if (currentSlotId) {
    const i = gs.findIndex((g) => g.slots.some((s) => s.id === currentSlotId));
    if (i !== -1 && open(gs[i])) return i;
  }
  const live = gs.findIndex((g) => g.slots.some((s) => a && a.entries[s.id] && a.entries[s.id].sets && !a.entries[s.id].done));
  if (live !== -1) return live;
  return gs.findIndex((g) => g.slots.some((s) => !s.optional && !isDone(a, s)));
}
function paintFocus() {
  const day = findDay(currentDayId());
  if (!day) return;
  const i = focusGroupIndex(day);
  document.querySelectorAll('#app .slot[data-g]').forEach((el) => {
    el.classList.toggle('focus', Number(el.getAttribute('data-g')) === i);
  });
}

// Consecutive slots sharing a pair key sit together as one block, joined by
// a rail down the rings with one tag saying the deal; scattered pair
// members keep their per-row note instead. The tag goes quiet once every
// member is done. Unpaired neighbours simply follow one another.
function slotsHTML(day) {
  const a = state.active && state.active.dayId === day.id ? state.active : null;
  const gs = sessionGroups(day);
  const fi = focusGroupIndex(day);
  const blocks = [];
  gs.forEach((g, i) => {
    const solo = g.slots.length < 2;
    const prev = blocks[blocks.length - 1];
    if (solo && prev && prev.solo) prev.items.push({ slot: g.slots[0], g: i });
    else blocks.push({ solo, items: g.slots.map((s) => ({ slot: s, g: i })) });
  });
  return blocks.map((b) => {
    if (b.solo) return `<div class="slotgroup">${b.items.map((x) => slotCardHTML(day, x.slot, false, x.g, x.g === fi)).join('')}</div>`;
    const slots = b.items.map((x) => x.slot);
    const allDone = slots.filter((s) => !s.optional).every((s) => isDone(a, s));
    const trio = slots.length > 2;
    const word = trio ? 'Trio · cycle through' : 'Pair · alternate sets';
    return `
      <div class="pairmat ${allDone ? 'done' : ''}">
        <div class="pairtag">
          <span class="pt-live">${tieSVG()}<span>${word}</span><span class="pairtag-rest">${fmtMMSS(pairRestSec(day, slots[0]))} rest</span></span>
          <span class="pt-done">${icon('check', 2.6)}${trio ? 'Trio done' : 'Pair done'}</span>
        </div>
        ${b.items.map((x) => slotCardHTML(day, x.slot, true, x.g, x.g === fi)).join('')}
      </div>`;
  }).join('');
}

function tieSVG() {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 8h13m0 0-3-3m3 3-3 3M17 16H4m0 0 3-3m-3 3 3 3"/></svg>`;
}

function viewDay(dayId) {
  const day = findDay(dayId);
  if (!day) { location.hash = '#/'; return ''; }
  const a = state.active && state.active.dayId === dayId ? state.active : null;
  const allDone = !!a && requiredSlots(day).every((s) => isDone(a, s));
  // Friday's sprints steer the hinge and calf choices — show them on Day B.
  const spr = day.id === 'dayB' ? recentSprints() : null;
  const sprintLine = spr
    ? `<div class="dayhead-off">${esc(new Date(spr.at).toLocaleDateString(undefined, { weekday: 'long' }))} sprints · ${esc(String(spr.sprints))}${spr.note ? ' · ' + esc(spr.note) : ''}</div>` : '';
  return `
    ${topbar('#/', true, daySub(day), dayTitle(day))}
    ${sprintLine}
    <div class="dock">
      ${trailHTML(day)}
      <div id="restdock" class="restdock${restMotion ? ' moving' : ''}">${restDockHTML()}</div>
    </div>
    <div class="slots">${slotsHTML(day)}</div>
    <button class="finishbtn ${allDone ? 'ready' : ''}" data-action="finish" data-day="${day.id}">Finish session</button>
    <button class="discardbtn ${a ? '' : 'off'}" data-action="discard" data-day="${day.id}">Discard session</button>`;
}

// Confirm + recap in one card: the promise ("saves every tracked lift at the
// weight on its chip") stops being a sentence and becomes readable rows, so
// a stale prefill jumps out here — before it's in the log.
function viewFinish(dayId) {
  const day = findDay(dayId);
  if (!day) { location.hash = '#/'; return ''; }
  const a = state.active && state.active.dayId === dayId ? state.active : null;
  const span = sessionSpan(a);
  const mins = a ? Math.max(1, Math.round((span.end - span.start) / 60000)) : 0;
  // Ring count joins the headline only once rings were used — an ignored
  // trail must never read "0 of 9" at the finish.
  let doneCt = 0;
  if (a) for (const slot of requiredSlots(day)) if (isDone(a, slot)) doneCt++;
  const rows = [];
  const extras = [];
  const skipped = [];
  for (const slot of day.slots) {
    const e = a ? a.entries[slot.id] : null;
    const noted = !!(e && e.note && e.note.trim());
    if (leftOut(a, day, slot)) {
      if (slot.track || noted) skipped.push(`${slot.name}${noted ? ' (note kept)' : ''}`);
      continue;
    }
    const rung = slot.rungs ? effectiveRung(dayId, slot) : '';
    if (rung) extras.push(`${slot.name} — ${rung}${noted ? ' · note' : ''}`);
    if (slot.track) {
      const w = effectiveWeight(dayId, slot);
      const wTxt = w === '' || w == null ? '—' : (slot.added ? '+' : '') + w;
      let num = slot.bw ? '' : `<b>${esc(String(wTxt))}</b> ${esc(unitOf(slot))}`;
      if (slot.reps) {
        const e = state.active && state.active.dayId === dayId ? state.active.entries[slot.id] : null;
        const b = bankedReps(e);
        const r = b.length ? b.join('/') : effectiveReps(dayId, slot);
        num += `${num ? ' ' : ''}×${r === '' || r == null ? '—' : esc(String(r))}`;
      }
      rows.push(`<div class="rrow">
        <span class="rrow-name">${esc(slot.name)}${noted ? ` <i class="rrow-note" aria-label="has a note">${icon('note', 2)}</i>` : ''}</span>
        <span class="rrow-num">${num}</span></div>`);
    } else if (noted && !rung) {
      extras.push(`${slot.name} · note`);
    }
  }
  const meta = [dayTitle(day)];
  if (doneCt) meta.push(`${doneCt} of ${requiredSlots(day).length} done`);
  if (mins) meta.push(`${mins} min`);
  // Saving late: say which day it goes under.
  if (startOfDay(span.end) !== startOfDay(Date.now())) {
    meta.push(new Date(span.end).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }));
  }
  // The oak draws itself on the way in: ground, trunk and limbs, crown.
  return `
    ${topbar('#/day/' + dayId)}
    <div class="finish-wrap">
      <div class="finish-hero">
        <div class="oakwrap">${oakSVG('grow')}</div>
        <div class="finish-line">Good work, Tanner</div>
        <div class="finish-meta">${esc(meta.join(' · '))}</div>
      </div>
      <div class="recap">
        <div class="recap-head">Will save</div>
        ${rows.join('')}
        ${extras.length ? `<div class="recap-extra">${esc(extras.join(' · '))}</div>` : ''}
        ${skipped.length ? `<div class="recap-extra">Not ticked, left out: ${esc(skipped.join(' · '))}</div>` : ''}
      </div>
      <textarea id="finishnote" rows="3" data-action="finishnote" data-day="${day.id}" placeholder="Session note (optional)">${esc((a && a.note) || '')}</textarea>
      <button class="finishbtn solid" data-action="finish-save" data-day="${day.id}">Save session</button>
      <button class="discardbtn ${a ? '' : 'off'}" data-action="discard" data-day="${day.id}">Discard session</button>
    </div>`;
}

function viewSettings() {
  const s = state.settings;
  const seg = (name, val, opts) => opts.map(([v, label]) =>
    `<button class="seg ${val === v ? 'on' : ''}" data-action="${name}" data-v="${v}">${label}</button>`
  ).join('');
  return `
    ${topbar('#/')}
    <div class="dayhead-name">Settings</div>
    <div class="settings">
      <div class="group-head">Display</div>
      <div class="group">
        <div class="setrow">
          <div class="setlabel">Theme</div>
          <div class="segwrap">${seg('theme', s.theme, [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']])}</div>
        </div>
        <div class="setrow">
          <div class="setlabel">Unit</div>
          <div class="segwrap">${seg('unit', s.unit, [['lb', 'lb'], ['kg', 'kg']])}</div>
        </div>
      </div>
      <div class="group-head">Rest</div>
      <div class="group">
        <div class="setrow">
          <div class="setlabel">Normal</div>
          <label class="numfield"><input class="setnum" type="number" inputmode="numeric" data-action="rest-normal" value="${s.restNormal}">s</label>
        </div>
        <div class="setrow">
          <div class="setlabel">Heavy</div>
          <label class="numfield"><input class="setnum" type="number" inputmode="numeric" data-action="rest-heavy" value="${s.restHeavy}">s</label>
        </div>
      </div>
      <div class="group-head">Program</div>
      <div class="group">
        <a class="grow-link" href="#/program"><span class="setlabel">Edit program</span>${icon('chev', 2.2)}</a>
      </div>
      ${viewSyncGroup()}
      <div class="group-head">Data</div>
      <div class="group">
        <div class="setrow">
          <div class="setlabel">Backup</div>
          <div class="btnrow">
            <button class="setbtn" data-action="export">Export</button>
            <button class="setbtn" data-action="copy-json">Copy JSON</button>
          </div>
        </div>
        <a class="grow-link" href="#/import"><span class="setlabel">Import</span>${icon('chev', 2.2)}</a>
        <div class="setrow">
          <div class="setlabel">Erase everything</div>
          <button class="setbtn danger" data-action="erase">Erase all data</button>
        </div>
      </div>
      <div class="version">v${APP_VERSION} · ${state.sessions.length} sessions logged</div>
    </div>`;
}

function viewImport() {
  return `
    ${topbar('#/settings')}
    <div class="settings">
      <div class="dayhead-name">Import</div>
      <p class="finish-hint">Paste a Strength Rebuild JSON export. Replaces everything.</p>
      <textarea id="importbox" rows="8" placeholder="{ … }"></textarea>
      <button class="finishbtn solid" data-action="import-load">Load</button>
    </div>`;
}

function viewProgram() {
  const days = state.program.days.map((day) => `
    <div class="group-head">${esc(dayTitle(day))} · ${esc(day.name)}</div>
    <div class="group proglist">
      ${day.slots.map((s) => `
        <a class="progrow" href="#/program/${day.id}/${s.id}">
          <span class="progrow-name">${esc(s.name)}</span>
          <span class="progrow-target">${esc(s.target || '')}</span>${icon('chev', 2.2)}
        </a>`).join('')}
      <button class="grow-link add" data-action="add-slot" data-day="${day.id}">${icon('plus', 2.4)}Add exercise</button>
    </div>`).join('');
  return `${topbar('#/settings')}<div class="dayhead-name">Program</div><div class="settings">${days}</div>`;
}

function viewSlotEdit(dayId, slotId) {
  const day = findDay(dayId);
  const slot = findSlot(day, slotId);
  if (!slot) { location.hash = '#/program'; return ''; }
  const field = (label, action, value, ph) => `
    <label class="editfield"><span>${label}</span>
      <input type="text" data-action="${action}" value="${esc(value || '')}" placeholder="${ph || ''}"></label>`;
  const sw = (label, action, on, sub) => `
      <div class="setrow">
        <div class="setlabel">${label}${sub ? `<span class="setsub">${sub}</span>` : ''}</div>
        <button class="switch ${on ? 'on' : ''}" role="switch" aria-checked="${on ? 'true' : 'false'}"
          aria-label="${label}" data-action="${action}"></button>
      </div>`;
  return `
    ${topbar('#/program')}
    <div class="settings" data-editing-day="${dayId}" data-editing-slot="${slotId}">
      ${field('Name', 'edit-name', slot.name)}
      ${field('Target', 'edit-target', slot.target, 'e.g. 3×6–8 · RIR 2–3')}
      ${field('Cue', 'edit-cue', slot.cue)}
      ${field('Warm-up', 'edit-warmup', slot.warmup)}
      <label class="editfield"><span>Menu (one per line)</span>
        <textarea rows="4" data-action="edit-menu">${esc((slot.menu || []).join('\n'))}</textarea></label>
      <label class="editfield"><span>Rungs (ordered, one per line)</span>
        <textarea rows="3" data-action="edit-rungs">${esc((slot.rungs || []).join('\n'))}</textarea></label>
      ${field('Pair (same letter = done together)', 'edit-pair', slot.pair, 'e.g. a')}
      ${field('Pair rest (seconds — blank = normal tier)', 'edit-pairrest', slot.pairRest, 'e.g. 60')}
      <div class="group">
        ${sw('Track weight', 'edit-track', slot.track)}
        ${sw('Added load (+)', 'edit-added', slot.added)}
        ${sw('Track reps', 'edit-reps', slot.reps)}
        <div class="setrow">
          <div class="setlabel">Rest tier</div>
          <div class="segwrap">
            <button class="seg ${slot.rest !== 'heavy' ? 'on' : ''}" data-action="edit-rest" data-v="normal">Normal</button>
            <button class="seg ${slot.rest === 'heavy' ? 'on' : ''}" data-action="edit-rest" data-v="heavy">Heavy</button>
          </div>
        </div>
      </div>
      <div class="btnrow edit-actions">
        <button class="setbtn" data-action="edit-up">${icon('up', 2.2)}Move up</button>
        <button class="setbtn" data-action="edit-down">${icon('dn', 2.2)}Move down</button>
        <button class="setbtn danger" data-action="edit-delete">Delete</button>
      </div>
    </div>`;
}

/* ============================== router ============================== */

// A session is a sheet over home: it rises from the bottom on the way in
// and drops away on the way out, home easing back up underneath. Other
// routes swap in place. A still copy of the outgoing page (the ghost)
// carries the motion so the real page can render at once.
// Every other page is a push: deeper pages slide in from the right over
// a dimmed parallax of the page before; Back slides them away again.
let lastView = null;
let lastDepth = 0;
const DEPTH = { home: 0, day: 1, settings: 1, progression: 1, offday: 1, finish: 2, program: 2, import: 2, nohangs: 2, slot: 3 };
function navMotion(from, to, fromDepth, toDepth) {
  if (!from || reducedMotion()) return null;
  if (to === 'day' && from !== 'finish' && from !== 'day') return 'in';
  if (from === 'day' && to === 'home') return 'out';
  if (from === to && fromDepth === toDepth) return null;
  if (toDepth > fromDepth) return 'push';
  if (toDepth < fromDepth) return 'pop';
  return null;
}
function makeGhost(app, cls) {
  // Bars pinned to the top (the timers) stay pinned in the copy.
  const PINNED = '.dock, .sheetbar';
  const pins = window.scrollY > 0 ? [...app.querySelectorAll(PINNED)].map((n) => n.getBoundingClientRect().top) : [];
  const g = document.createElement('div');
  g.className = 'ghost ' + cls;
  g.setAttribute('aria-hidden', 'true');
  g.innerHTML = `<div class="ghost-page" data-view="${app.getAttribute('data-view') || ''}" style="transform:translateY(${-window.scrollY}px)">${app.innerHTML}</div>`;
  g.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  // A still copy: no completion phrase or halo replaying inside it.
  g.querySelectorAll('.fresh').forEach((n) => n.classList.remove('fresh'));
  g.querySelectorAll('.halo, .splash').forEach((n) => n.remove());
  document.body.appendChild(g);
  g.querySelectorAll(PINNED).forEach((n, i) => {
    const d = pins[i] == null ? 0 : pins[i] - n.getBoundingClientRect().top;
    if (Math.abs(d) > 0.5) n.style.transform = `translateY(${d.toFixed(1)}px)`;
  });
  setTimeout(() => g.remove(), 700);
  return g;
}

/* ---- sheets ----
   One small sheet at a time, rising from the bottom over a dimmed page that
   stays where it was. Used for a lift's weight and reps, and for a lift's
   trend on Progression. Close: the ✕, a tap on the dimmed page, a pull down
   on the handle, or leaving the page. The curve is the session's own. */
let sheetEl = null;
let sheetOnClose = null;
function openSheet(html, opts) {
  const o = opts || {};
  closeSheet(true);
  document.querySelectorAll('.sheet-root').forEach((n) => n.remove());
  const el = document.createElement('div');
  el.className = 'sheet-root' + (o.cls ? ' ' + o.cls : '');
  el.innerHTML = `<div class="sheet-scrim" data-action="sheet-close"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(o.label || '')}">
      <div class="sheet-grab" data-sheet-grab><i></i></div>
      <div class="sheet-body">${html}</div>
    </div>`;
  document.body.appendChild(el);
  sheetEl = el;
  sheetOnClose = o.onClose || null;
  el.getBoundingClientRect();
  el.classList.add('in');
  sheetDrag(el);
  sheetFit();
}
function closeSheet(now) {
  const el = sheetEl;
  if (!el) return;
  sheetEl = null;
  const cb = sheetOnClose;
  sheetOnClose = null;
  // A typed value is committed first (change fires on blur); the keyboard drops.
  const f = document.activeElement;
  if (f && el.contains(f)) f.blur();
  flushSave();
  const p = el.querySelector('.sheet');
  if (p) { p.style.transition = ''; p.style.transform = ''; }
  el.classList.remove('in');
  el.classList.add('out');
  if (now || reducedMotion()) el.remove();
  else setTimeout(() => el.remove(), 380);
  if (cb) cb();
}
// Pull the handle or the title down to close; let go early and it comes back.
function sheetDrag(root) {
  const panel = root.querySelector('.sheet');
  let y0 = null, dy = 0, t0 = 0;
  const down = (e) => { y0 = e.clientY; dy = 0; t0 = e.timeStamp; panel.style.transition = 'none'; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (x) {} };
  const move = (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); panel.style.transform = `translateY(${dy}px)`; };
  const up = (e) => {
    if (y0 == null) return;
    const v = dy / Math.max(1, e.timeStamp - t0);
    y0 = null;
    panel.style.transition = '';
    if (dy > 90 || (dy > 24 && v > 0.5)) closeSheet();
    else panel.style.transform = '';
  };
  root.querySelectorAll('[data-sheet-grab]').forEach((g) => {
    g.addEventListener('pointerdown', down);
    g.addEventListener('pointermove', move);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  });
}
// The iPhone keyboard covers the bottom of the screen without moving a
// fixed sheet; lift the sheet to sit on top of it.
function sheetFit() {
  if (!sheetEl || !window.visualViewport) return;
  const vv = window.visualViewport;
  const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  const p = sheetEl.querySelector('.sheet');
  if (!p) return;
  p.style.bottom = kb > 1 ? kb + 'px' : '';
  p.style.maxHeight = kb > 1 ? Math.max(120, vv.height - 12) + 'px' : '';
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', sheetFit);
  window.visualViewport.addEventListener('scroll', sheetFit);
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetEl) closeSheet(); });

// Home stays showing behind the session: a still, dimmed, slightly smaller
// copy in the band above the sheet's edge. Built from home itself, so it is
// there on a cold start into a session too.
function setBackdrop(view, motion) {
  let b = $('.backdrop');
  if (view !== 'day') { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('div');
    b.className = 'backdrop';
    b.setAttribute('aria-hidden', 'true');
    b.innerHTML = `<div class="backdrop-in"><div class="ghost-page" data-view="home">${viewHome()}</div></div>`;
    b.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    b.querySelectorAll('a, button').forEach((n) => n.setAttribute('tabindex', '-1'));
    document.body.appendChild(b);
  }
  b.classList.toggle('recede', motion === 'in');
  if (motion === 'in') setTimeout(() => b.classList.remove('recede'), 700);
}

// Pull the session down to close it, like a lift's sheet. Only from the top
// of the list (scrolled further, a pull scrolls as it always did). The sheet
// follows the finger, and home behind it comes forward by the same measure:
// larger, brighter, its corners squaring off. Let go far enough, or with a
// flick, and the sheet carries on down to home from right where it is, at
// the speed the finger left it, while home finishes arriving from where the
// pull had brought it. Let go early and both settle back. Nothing goes past
// its mark, and nothing changes in one frame.
let sessionPull = null;
(function sessionPullDown() {
  const app = $('#app');
  let y0 = null, x0 = 0, dy = 0, on = false, last = [];
  let back = null, span = 1, rest = null;
  const reset = () => { y0 = null; on = false; dy = 0; last = []; };
  // Home behind the sheet, p of the way forward: 0 is where it rests, 1 is home itself.
  const mix = (p) => ({ y: rest.y * (1 - p), s: rest.s + (1 - rest.s) * p, o: rest.o + (1 - rest.o) * p, r: rest.r * (1 - p) });
  const behind = (p, ms) => {
    if (!back || !back.isConnected || !rest) return;
    back.style.transition = ms ? ['transform', 'opacity', 'border-radius'].map((k) => `${k} ${ms}ms var(--sheet)`).join(', ') : 'none';
    if (p <= 0) { back.style.transform = ''; back.style.opacity = ''; back.style.borderRadius = ''; return; }
    const m = mix(Math.min(1, p));
    back.style.transform = `translateY(${m.y.toFixed(2)}px) scale(${m.s.toFixed(4)})`;
    back.style.opacity = m.o.toFixed(3);
    back.style.borderRadius = m.r.toFixed(1) + 'px';
  };
  app.addEventListener('touchstart', (e) => {
    if (app.getAttribute('data-view') !== 'day' || sheetEl || e.touches.length !== 1 || window.scrollY > 0) { reset(); return; }
    app.classList.remove('settling');
    app.style.transitionDuration = '';
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; dy = 0; on = false;
    last = [{ y: y0, t: e.timeStamp }];
  }, { passive: true });
  app.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const t = e.touches[0];
    const d = t.clientY - y0;
    if (!on) {
      // Up, sideways, or the page has scrolled: leave the gesture alone.
      if (d < 0 || window.scrollY > 0 || Math.abs(t.clientX - x0) > d) { if (Math.abs(d) > 6 || Math.abs(t.clientX - x0) > 6) reset(); return; }
      // At the top a pull down would only rubber-band; hold it from the start.
      if (e.cancelable) e.preventDefault();
      if (d < 8) return;
      on = true;
      y0 = t.clientY;
      app.classList.add('pulling');
      // Where home rests behind the sheet, read once, so the pull starts from exactly there.
      span = Math.max(1, window.innerHeight - app.getBoundingClientRect().top);
      back = $('.backdrop-in'); rest = null;
      if (back) {
        back.parentNode.classList.remove('recede');
        const cs = getComputedStyle(back);
        const m = new DOMMatrixReadOnly(cs.transform === 'none' ? undefined : cs.transform);
        rest = { y: m.f, s: m.a, o: parseFloat(cs.opacity), r: parseFloat(cs.borderTopLeftRadius) || 0 };
      }
    }
    if (e.cancelable) e.preventDefault();
    dy = Math.max(0, t.clientY - y0);
    app.style.transform = dy ? `translateY(${dy}px)` : '';
    behind(dy / span, 0);
    last.push({ y: t.clientY, t: e.timeStamp });
    if (last.length > 5) last.shift();
  }, { passive: false });
  const end = (e) => {
    if (y0 == null) return;
    const wasOn = on, d = dy, a = last[0], b = last[last.length - 1];
    reset();
    if (!wasOn) return;
    app.classList.remove('pulling');
    const v = a && b && b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;      // px per ms, downward
    if (e.type !== 'touchcancel' && (d > 110 || (d > 30 && v > 0.5))) {
      // Hand the drop over from here. The sheet's curve starts 2.25 times
      // faster than its average, so to leave at the finger's speed the drop
      // takes 2.25 x (distance left) / speed; a slow release gets the usual
      // time, scaled to the distance left.
      const left = Math.max(0, span - d);
      const usual = 200 + 240 * (left / span);
      const ms = Math.round(v > 0.3 ? Math.min(usual, Math.max(160, (2.25 * left) / v)) : usual);
      sessionPull = Object.assign({ d, ms }, rest ? mix(Math.min(1, d / span)) : null);
      location.hash = '#/';
      return;
    }
    // Not far enough: back up, quicker for a short pull, on the sheet's curve.
    const ms = Math.round(Math.min(340, 200 + d * 0.5));
    app.classList.add('settling');
    app.style.transitionDuration = ms + 'ms';
    app.style.transform = '';
    behind(0, ms);
    setTimeout(() => { app.classList.remove('settling'); app.style.transitionDuration = ''; if (back) back.style.transition = ''; }, ms + 40);
  };
  app.addEventListener('touchend', end);
  app.addEventListener('touchcancel', end);
})();

let motionT = null;
function render() {
  currentSlotId = null;
  paintedFor = dayPart();
  closeSheet(true);
  const hash = location.hash || '#/';
  const parts = hash.replace(/^#\//, '').split('/');
  const view = parts[0] || 'home';
  const depth = view === 'program' && parts[2] ? DEPTH.slot : (DEPTH[view] != null ? DEPTH[view] : 1);
  const motion = navMotion(lastView, view, lastDepth, depth);
  lastView = view;
  lastDepth = depth;
  const appEl = $('#app');
  const GHOST = { out: 'drop', push: 'behind', pop: 'away' };
  const ghost = motion && GHOST[motion] && appEl.innerHTML ? makeGhost(appEl, GHOST[motion]) : null;
  // A session pulled down drops on from where the finger let go, at its speed.
  const pulled = motion === 'out' ? sessionPull : null;
  sessionPull = null;
  if (ghost && pulled) { ghost.style.transform = `translateY(${pulled.d}px)`; ghost.style.animationDuration = pulled.ms + 'ms'; }
  appEl.classList.remove('pulling', 'settling');
  appEl.style.transform = '';
  appEl.style.transitionDuration = '';
  if ((parts[0] === 'day' || parts[0] === 'finish') && parts[1]) resumeDraft(parts[1]);
  if (view !== 'nohangs') nhLeave();
  let html = '';
  if (parts[0] === 'day' && parts[1]) html = viewDay(parts[1]);
  else if (parts[0] === 'finish' && parts[1]) html = viewFinish(parts[1]);
  else if (parts[0] === 'progression') html = viewProgression();
  else if (parts[0] === 'offday') html = viewOffday();
  else if (parts[0] === 'nohangs') html = viewNoHangs();
  else if (parts[0] === 'settings') html = viewSettings();
  else if (parts[0] === 'import') html = viewImport();
  else if (parts[0] === 'program' && parts[1] && parts[2]) html = viewSlotEdit(parts[1], parts[2]);
  else if (parts[0] === 'program') html = viewProgram();
  else html = viewHome();
  const app = $('#app');
  app.setAttribute('data-view', parts[0] || 'home');
  document.documentElement.setAttribute('data-view', parts[0] || 'home');
  app.innerHTML = html;
  setBackdrop(parts[0] === 'day' && parts[1] && html ? 'day' : '', motion);
  window.scrollTo(0, 0);
  const ENTER = { in: 'sheet-in', out: 'emerge', push: 'push-in', pop: 'pop-in' };
  app.classList.remove('sheet-in', 'emerge', 'push-in', 'pop-in');
  // The last move's clean-up must not cut this one short.
  clearTimeout(motionT);
  ['--em-y', '--em-s', '--em-o'].forEach((k) => app.style.removeProperty(k));
  app.style.animationDuration = '';
  updateDock();
  if (motion) {
    // After a pull, home finishes arriving from where the pull had brought it, in the same time as the drop.
    const EM = ['--em-y', '--em-s', '--em-o'];
    if (pulled && pulled.s != null) {
      app.style.setProperty('--em-y', pulled.y.toFixed(2) + 'px');
      app.style.setProperty('--em-s', pulled.s.toFixed(4));
      app.style.setProperty('--em-o', pulled.o.toFixed(3));
      app.style.animationDuration = pulled.ms + 'ms';
    }
    app.getBoundingClientRect();
    app.classList.add(ENTER[motion]);
    motionT = setTimeout(() => {
      app.classList.remove(ENTER[motion]);
      if (pulled) { EM.forEach((k) => app.style.removeProperty(k)); app.style.animationDuration = ''; }
    }, 700);
  }
}

window.addEventListener('hashchange', render);

// The same page drawn again: it stays where it was scrolled, and anything
// typed but not saved stays typed.
function redraw() {
  const y = window.scrollY;
  const typed = [...document.querySelectorAll('#app input[id], #app textarea[id]')].map((n) => [n.id, n.value]);
  render();
  for (const [id, v] of typed) { const n = document.getElementById(id); if (n) n.value = v; }
  window.scrollTo(0, y);
}

// iOS resumes the app as it was left, so home could still say yesterday.
// Coming back on a new day, or a new part of one, home and Off-days redraw.
let paintedFor = '';
const dayPart = () => startOfDay(Date.now()) + greeting();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || paintedFor === dayPart() || $('.splash')) return;
  if (!/^(home|offday)$/.test($('#app').getAttribute('data-view') || '')) return;
  const f = document.activeElement;
  if (f && f.matches('input, textarea')) return;
  redraw();
});

// The dock's edge fade shows only while it's pinned under the top.
let dockRaf = 0;
function updateDock() {
  dockRaf = 0;
  // Past the first couple of pixels the status-bar band frosts over.
  document.documentElement.classList.toggle('scrolled', window.scrollY > 2);
  const d = $('.dock');
  if (!d) return;
  const pin = parseFloat(getComputedStyle(d).top) || 0;
  d.classList.toggle('stuck', window.scrollY > 0 && d.getBoundingClientRect().top <= pin + 0.5);
}
const dockSoon = () => { if (!dockRaf) dockRaf = requestAnimationFrame(updateDock); };
window.addEventListener('scroll', dockSoon, { passive: true });
window.addEventListener('resize', dockSoon);   // the phone was turned

/* ============================== actions ============================== */

// Tap-again-to-confirm. The arming lives on the button itself, so a fresh
// copy of it (another screen, a redraw) always asks again.
function confirmTap(t, ask, cls) {
  if (t.dataset.armed) return true;
  const was = t.textContent;
  t.dataset.armed = '1';
  t.textContent = ask;
  if (cls) t.classList.add(cls);
  setTimeout(() => {
    delete t.dataset.armed;
    t.textContent = was;
    if (cls) t.classList.remove(cls);
  }, 3500);
  return false;
}

// The lift's sheet is the one editor; logging a set folds it away.
function closeDrawers() { closeSheet(); }

function currentDayId() {
  const m = (location.hash || '').match(/^#\/day\/([^/]+)/);
  return m ? m[1] : null;
}

function editedSlot() {
  const wrap = $('[data-editing-slot]');
  if (!wrap) return {};
  const dayId = wrap.getAttribute('data-editing-day');
  const slotId = wrap.getAttribute('data-editing-slot');
  const day = findDay(dayId);
  return { day, slot: findSlot(day, slotId) };
}

document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-action]');
  if (!t) return;
  const action = t.getAttribute('data-action');
  if (syncAction(action, t)) return;
  const dayId = currentDayId();

  if (action === 'rest') { restStart(t.getAttribute('data-tier'), null); return; }
  if (action === 'rest-restart') { restStart(rest.tier || 'normal', rest.label, null, rest.total); return; }
  if (action === 'rest-cancel') { restCancel(); return; }

  // off-days
  if (action === 'nh-start') { nhStart(); return; }
  if (action === 'nh-pause') { nhPause(); return; }
  if (action === 'nh-resume') { nhResume(); return; }
  if (action === 'nh-end') { nhLeave(); location.hash = '#/offday'; return; }
  if (action === 'nh-sound') {
    state.settings.nhSound = !nhSoundOn();
    save();
    if (nhSoundOn()) nhAudioInit();
    t.textContent = `Sound ${nhSoundOn() ? 'on' : 'off'}`;
    return;
  }
  if (action === 'spr-step') {
    const inp = $('#sprn');
    const n = (parseInt(inp.value, 10) || 0) + parseInt(t.getAttribute('data-d'), 10);
    inp.value = Math.max(1, Math.min(12, n));
    return;
  }
  if (action === 'spr-save') {
    const n = parseInt($('#sprn').value, 10);
    if (!(n > 0)) { toast('How many runs?'); return; }
    logOff({ kind: 'sprints', sprints: Math.min(n, 30), note: ($('#sprnote').value || '').trim() });
    toast('Sprints logged');
    $('#sprnote').value = '';
    redraw();
    return;
  }
  if (action === 'off-del') {
    const id = t.getAttribute('data-id');
    if (pendingOffDel !== id) {
      pendingOffDel = id;
      t.classList.add('armed');
      t.setAttribute('aria-label', 'Tap again to remove');
      setTimeout(() => { if (pendingOffDel === id) { pendingOffDel = null; t.classList.remove('armed'); } }, 3000);
      return;
    }
    pendingOffDel = null;
    state.offdays = offdays().filter((x) => x.id !== id);
    save();
    syncPush();
    redraw();
    return;
  }
  if (action === 'rest-ack') { restAck(); return; }

  if (action === 'sheet-close') { closeSheet(); return; }
  if (action === 'sheet-log') {
    // The sheet's button is the row's ring: same tap, same carry-forward.
    const r = $(`#app .ring[data-slot="${t.getAttribute('data-slot')}"]`);
    if (r) r.click();
    return;
  }
  if (action === 'prog-toggle') {
    const k = t.getAttribute('data-key');
    const it = progressionData().find((x) => x.ex === k);
    if (it) { openSheet(progSheetHTML(it), { label: it.slot.name, cls: 'sheet-prog' }); trendBind(sheetEl); }
    return;
  }
  if (action === 'targets-toggle') {
    state.settings.targetsOpen = !state.settings.targetsOpen;
    save();
    redraw();
    return;
  }
  if (action === 'expand') {
    const id = t.getAttribute('data-slot');
    openLiftSheet(id);
    touchSlot(id);
    return;
  }
  if (action === 'step') {
    const slotId = t.getAttribute('data-slot');
    const d = parseFloat(t.getAttribute('data-d'));
    const day = findDay(dayId);
    const slot = findSlot(day, slotId);
    if (!slot) return;
    const cur = parseFloat(effectiveWeight(dayId, slot));
    const next = (Number.isFinite(cur) ? cur : 0) + d;
    const e = activeEntry(dayId, slotId);
    e.weight = Math.max(0, next);
    save();
    const input = $(`[data-edit="${slotId}"] .chip-input`);
    if (input) input.value = e.weight;
    refreshChip(dayId, slot);
    touchSlot(slotId);
    return;
  }
  if (action === 'rstep') {
    const slotId = t.getAttribute('data-slot');
    const d = parseInt(t.getAttribute('data-d'), 10);
    const day = findDay(dayId);
    const slot = findSlot(day, slotId);
    if (!slot) return;
    const cur = parseInt(effectiveReps(dayId, slot), 10);
    const next = (Number.isFinite(cur) ? cur : 0) + d;
    const e = activeEntry(dayId, slotId);
    e.reps = Math.max(0, next);
    save();
    const input = $(`[data-edit="${slotId}"] input[data-action="reps"]`);
    if (input) input.value = e.reps;
    refreshChip(dayId, slot);
    touchSlot(slotId);
    return;
  }
  if (action === 'ring') {
    const slotId = t.getAttribute('data-slot');
    const day = findDay(dayId);
    const slot = findSlot(day, slotId);
    if (!slot) return;
    // Logging a set means the adjusting is over: fold the editor away and
    // drop the keyboard. A typed value is committed first (change fires on blur).
    if (document.activeElement && document.activeElement.matches('input, textarea')) document.activeElement.blur();
    closeDrawers();
    const e = activeEntry(dayId, slotId);
    // Done state is ephemeral by design: lives in the active session, never
    // in the log — Finish works fine if rings go untouched. Delete on clear
    // so exports don't carry done:false keys around.
    const total = setTarget(slot);
    const tapped = () => { (state.active.taps = state.active.taps || []).push(Date.now()); };
    if (total) {
      // Counting ring: each tap banks one set and starts that exercise's
      // rest; the tap that fills the ring is the old check. Tapping the
      // check clears the exercise back to untouched — one press recovers
      // accidental over-taps — and never starts a timer.
      if (e.done) {
        delete e.done;
        delete e.sets;
        delete e.repsBySet;
      } else {
        if (slot.reps) {
          // Bank this set's reps, then let the chip move on to the next set.
          const n = e.sets || 0;
          const r = parseInt(effectiveReps(dayId, slot), 10);
          const list = Array.isArray(e.repsBySet) ? e.repsBySet.slice(0, n) : [];
          while (list.length < n) list.push(null);
          list[n] = Number.isFinite(r) ? r : null;
          e.repsBySet = list;
          delete e.reps;
        }
        e.sets = Math.min((e.sets || 0) + 1, total);
        if (e.sets >= total) e.done = true;
        tapped();
        // The banked slot rides along so its group's own rest (the trio's
        // 1:00) wins even when he works out of order.
        restStart(slot.rest === 'heavy' ? 'heavy' : 'normal', restLabelFor(e.sets, total), slot);
      }
    } else if (e.done) { delete e.done; } else { e.done = true; tapped(); }
    save();
    const card = $(`[data-slotcard="${slotId}"]`);
    if (card) {
      card.classList.toggle('done', !!e.done);
      card.classList.toggle('live', !!e.sets && !e.done);
    }
    const mat = card && card.closest('.pairmat');
    if (mat) {
      const cards = [...mat.querySelectorAll('[data-slotcard]')];
      const all = cards.every((c) => c.classList.contains('done'));
      mat.classList.toggle('just', all && !mat.classList.contains('done'));
      mat.classList.toggle('done', all);
    }
    // The arc grows from where it was rather than snapping to the new set.
    const oldArc = t.querySelector('.ring-arc');
    const oldOff = oldArc ? oldArc.style.strokeDashoffset : null;
    t.outerHTML = ringHTML(slot, e, !!e.done);
    const fresh = $(`.ring[data-slot="${slotId}"]`);
    if (fresh) {
      const arc = fresh.querySelector('.ring-arc');
      if (arc && oldOff != null && !reducedMotion()) {
        const to = arc.style.strokeDashoffset;
        arc.style.transition = 'none';
        arc.style.strokeDashoffset = oldOff;
        arc.getBoundingClientRect();
        arc.style.transition = '';
        arc.style.strokeDashoffset = to;
      }
      fresh.classList.add('pop');
    }
    refreshChip(dayId, slot);
    const rin = $(`[data-edit="${slotId}"] input[data-action="reps"]`);
    if (rin) { const r = effectiveReps(dayId, slot); rin.value = r === '' || r == null ? '' : r; }
    updateTrail(dayId);
    touchSlot(slotId);
    return;
  }
  if (action === 'rung') {
    const slotId = t.getAttribute('data-slot');
    const day = findDay(dayId);
    const slot = findSlot(day, slotId);
    if (!slot) return;
    const name = t.getAttribute('data-rung');
    const e = activeEntry(dayId, slotId);
    // Tap selects today's rung; tapping the highlighted one clears it.
    e.rung = effectiveRung(dayId, slot) === name ? '' : name;
    save();
    const eff = effectiveRung(dayId, slot);
    document.querySelectorAll(`.rung[data-slot="${slotId}"]`).forEach((el) => {
      el.classList.toggle('now', eff !== '' && el.getAttribute('data-rung') === eff);
    });
    refreshChip(dayId, slot);
    touchSlot(slotId);
    return;
  }
  if (action === 'finish') { location.hash = '#/finish/' + t.getAttribute('data-day'); return; }
  if (action === 'discard') {
    if (!confirmTap(t, 'Tap again to discard', 'armed')) return;
    discardSession(t.getAttribute('data-day'));
    return;
  }
  if (action === 'finish-save') {
    finishSession(t.getAttribute('data-day'), ($('#finishnote') || {}).value || '');
    return;
  }

  if (action === 'theme') { state.settings.theme = t.getAttribute('data-v'); applyTheme(); save(); redraw(); return; }
  if (action === 'unit') { state.settings.unit = t.getAttribute('data-v'); save(); redraw(); return; }
  if (action === 'export') { exportJSON(); return; }
  if (action === 'copy-json') {
    navigator.clipboard.writeText(JSON.stringify(state, null, 1))
      .then(() => toast('Copied'))
      .catch(() => toast('Copy failed'));
    return;
  }
  if (action === 'erase') {
    if (!confirmTap(t, 'Tap again to erase')) return;
    localStorage.removeItem(STORE_KEY);
    state = defaultState();
    save();
    location.hash = '#/';
    render();
    toast('Erased');
    return;
  }
  if (action === 'import-load') {
    try {
      const parsed = JSON.parse(($('#importbox') || {}).value || '');
      if (validState(parsed)) { state = parsed; }
      else if (parsed && parsed.version === 1) {
        state = defaultState();
        state.sessions = migrateV1Sessions(parsed);
        if (parsed.settings && parsed.settings.theme) state.settings.theme = parsed.settings.theme;
      } else { toast('Not a Strength Rebuild export'); return; }
      patchProgram();
      save();
      applyTheme();
      location.hash = '#/';
      toast('Imported');
      syncPush({ force: true });
    } catch (e) { toast('Could not parse JSON'); }
    return;
  }

  if (action === 'add-slot') {
    const day = findDay(t.getAttribute('data-day'));
    if (!day) return;
    const id = 's' + uid();
    day.slots.push({ id, name: 'New exercise', target: '', track: true, rest: 'normal', cue: '' });
    save();
    location.hash = `#/program/${day.id}/${id}`;
    return;
  }
  if (action === 'edit-track' || action === 'edit-added' || action === 'edit-reps') {
    const { slot } = editedSlot();
    if (!slot) return;
    const key = action === 'edit-track' ? 'track' : action === 'edit-added' ? 'added' : 'reps';
    slot[key] = !slot[key];
    save(); redraw();
    return;
  }
  if (action === 'edit-rest') {
    const { slot } = editedSlot();
    if (!slot) return;
    slot.rest = t.getAttribute('data-v');
    save(); redraw();
    return;
  }
  if (action === 'edit-up' || action === 'edit-down') {
    const { day, slot } = editedSlot();
    if (!day || !slot) return;
    const i = day.slots.indexOf(slot);
    const j = action === 'edit-up' ? i - 1 : i + 1;
    if (j < 0 || j >= day.slots.length) return;
    day.slots.splice(i, 1);
    day.slots.splice(j, 0, slot);
    save();
    toast(action === 'edit-up' ? 'Moved up' : 'Moved down');
    return;
  }
  if (action === 'edit-delete') {
    const { day, slot } = editedSlot();
    if (!day || !slot) return;
    if (!confirmTap(t, 'Tap again to delete')) return;
    day.slots.splice(day.slots.indexOf(slot), 1);
    save();
    location.hash = '#/program';
    return;
  }
});

document.addEventListener('input', (ev) => {
  const t = ev.target.closest('[data-action]');
  if (!t) return;
  const action = t.getAttribute('data-action');
  const dayId = currentDayId();

  if (action === 'weight') {
    const slotId = t.getAttribute('data-slot');
    const e = activeEntry(dayId, slotId);
    e.weight = t.value === '' ? '' : parseFloat(t.value);
    if (!Number.isFinite(e.weight)) e.weight = '';
    const day = findDay(dayId);
    const slot = findSlot(day, slotId);
    if (slot) refreshChip(dayId, slot);
    touchSlot(slotId);
    saveSoon();
    return;
  }
  if (action === 'reps') {
    const slotId = t.getAttribute('data-slot');
    const e = activeEntry(dayId, slotId);
    e.reps = t.value === '' ? '' : parseInt(t.value, 10);
    if (!Number.isFinite(e.reps)) e.reps = '';
    const day = findDay(dayId);
    const slot = findSlot(day, slotId);
    if (slot) refreshChip(dayId, slot);
    touchSlot(slotId);
    saveSoon();
    return;
  }
  if (action === 'notetext') {
    const e = activeEntry(dayId, t.getAttribute('data-slot'));
    e.note = t.value;
    const card = $(`[data-slotcard="${t.getAttribute('data-slot')}"]`);
    if (card) card.classList.toggle('has-note', !!t.value.trim());
    touchSlot(t.getAttribute('data-slot'));
    saveSoon();
    return;
  }
  if (action === 'finishnote') {
    // Kept on the open session as it's typed, so Back (or a closed app)
    // doesn't lose it. Not counted as training activity.
    ensureActive(t.getAttribute('data-day')).note = t.value;
    const db = $('.discardbtn.off');
    if (db) db.classList.remove('off');
    saveSoon();
    return;
  }
  if (action === 'recal-date') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(t.value)) {
      state.settings.recalDate = t.value;
      saveSoon();
    }
    return;
  }
  if (action === 'rest-normal' || action === 'rest-heavy') {
    const n = parseInt(t.value, 10);
    if (Number.isFinite(n) && n >= 10 && n <= 900) {
      state.settings[action === 'rest-normal' ? 'restNormal' : 'restHeavy'] = n;
      saveSoon();
    }
    return;
  }

  const editable = { 'edit-name': 'name', 'edit-target': 'target', 'edit-cue': 'cue', 'edit-warmup': 'warmup' };
  if (editable[action]) {
    const { slot } = editedSlot();
    if (!slot) return;
    slot[editable[action]] = t.value;
    saveSoon();
    return;
  }
  if (action === 'edit-menu' || action === 'edit-rungs') {
    const { slot } = editedSlot();
    if (!slot) return;
    const key = action === 'edit-menu' ? 'menu' : 'rungs';
    const lines = t.value.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length) slot[key] = lines; else delete slot[key];
    saveSoon();
    return;
  }
  if (action === 'edit-pair') {
    const { slot } = editedSlot();
    if (!slot) return;
    const v = t.value.trim();
    if (v) slot.pair = v; else delete slot.pair;
    saveSoon();
    return;
  }
  if (action === 'edit-pairrest') {
    const { slot } = editedSlot();
    if (!slot) return;
    const v = parseInt(t.value, 10);
    if (v > 0) slot.pairRest = v; else delete slot.pairRest;
    saveSoon();
    return;
  }
});

// A rest length the app won't take (under 10 s, over 15 min, blank) goes
// back to the one in use when he leaves the field.
document.addEventListener('change', (ev) => {
  const a = ev.target.getAttribute && ev.target.getAttribute('data-action');
  if (a === 'rest-normal') ev.target.value = state.settings.restNormal;
  if (a === 'rest-heavy') ev.target.value = state.settings.restHeavy;
});

/* ============================== export ============================== */

function exportJSON() {
  const json = JSON.stringify(state, null, 1);
  const now = new Date();   // his date, not London's
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const name = `strength-rebuild-${stamp}.json`;
  const blob = new Blob([json], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: name }).then(() => {
      state.settings.lastExport = Date.now();
      save();
    }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  state.settings.lastExport = Date.now();
  save();
}

/* ============================ Drive sync ============================
   One-way backup to Tanner's Google Drive through the Gym Sync Apps Script
   (strength-rebuild/drive-sync). The whole state goes up after Finish, and
   when the app is left with program/settings changes; the script keeps
   latest.json + one copy per day and rebuilds the Google Sheet. No signal →
   it waits and goes up on the next open. The in-flight session never
   triggers a send. Config lives under its own key, so Export, Import and
   Erase never carry or wipe it. */

const SYNC_STORE = 'sr-sync';
const SYNC_APP = 'sr';
let sync = { url: '', key: '', lastOk: 0, sentHash: '', error: '', drive: 0 };
let syncBusy = false;
let syncAgain = false;

function syncLoad() {
  try {
    const raw = JSON.parse(localStorage.getItem(SYNC_STORE) || 'null');
    if (raw && typeof raw === 'object') sync = Object.assign(sync, raw);
  } catch (e) { /* unreadable → not connected */ }
}
function syncSave() { try { localStorage.setItem(SYNC_STORE, JSON.stringify(sync)); } catch (e) {} }
function syncOn() { return !!(sync.url && sync.key); }

// What's worth a send: everything but the session in progress.
function syncHash() {
  const rest = {};
  for (const k in state) if (k !== 'active' && k !== 'drafts') rest[k] = state[k];
  const s = JSON.stringify(rest);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + '.' + s.length;
}

// opts.force: Import/Restore — replace Drive's copy even if it has more.
// opts.always: send even if nothing changed (Connect, Sync now).
function syncPush(opts) {
  opts = opts || {};
  if (!syncOn()) return Promise.resolve(false);
  if (syncBusy) { syncAgain = true; return Promise.resolve(false); }
  const h = syncHash();
  if (!opts.force && !opts.always && h === sync.sentHash) return Promise.resolve(true);
  syncBusy = true;
  syncPaint('Sending…');
  const body = JSON.stringify({ app: SYNC_APP, key: sync.key, force: !!opts.force, version: APP_VERSION, state });
  return fetch(sync.url, {
    method: 'POST', body, cache: 'no-store', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // no preflight — Apps Script can't answer one
  })
    .then((r) => r.json())
    .then((res) => {
      if (res && res.ok) { sync.lastOk = Date.now(); sync.sentHash = h; sync.error = ''; sync.drive = 0; }
      else { sync.error = (res && res.error) || 'failed'; sync.drive = (res && res.drive) || 0; }
      return !!(res && res.ok);
    })
    .catch(() => { sync.error = 'offline'; return false; })
    .then((ok) => {
      syncBusy = false;
      syncSave();
      syncPaint();
      if (syncAgain) { syncAgain = false; syncPush(); }
      return ok;
    });
}

function syncRestore() {
  if (!syncOn()) return;
  syncPaint('Fetching…');
  const u = `${sync.url}?app=${encodeURIComponent(SYNC_APP)}&key=${encodeURIComponent(sync.key)}&action=latest&t=${Date.now()}`;
  fetch(u, { cache: 'no-store', redirect: 'follow' })
    .then((r) => r.json())
    .then((res) => {
      if (!res || !res.ok) {
        toast(res && res.error === 'empty' ? 'Nothing on Drive yet' : res && res.error === 'bad-key' ? 'Sync code rejected' : 'Restore failed');
        syncPaint();
        return;
      }
      if (!validState(res.state)) { toast('Drive copy unreadable'); syncPaint(); return; }
      state = res.state;
      patchProgram();
      save();
      applyTheme();
      sync.sentHash = syncHash();
      sync.lastOk = Date.now(); sync.error = ''; sync.drive = 0;
      syncSave();
      location.hash = '#/';
      render();
      toast(`Restored · ${state.sessions.length} session${state.sessions.length === 1 ? "" : "s"}`);
    })
    .catch(() => { toast('No connection'); syncPaint(); });
}

function syncConnect(code) {
  let cfg = null;
  try { cfg = JSON.parse(atob(String(code || '').replace(/\s+/g, '').replace(/^GS1\./, ''))); } catch (e) {}
  if (!cfg || !/^https:\/\//.test(cfg.u || '') || !cfg.k) { toast('That isn’t a sync code'); return; }
  if (cfg.a !== SYNC_APP) { toast('That code is for Forte'); return; }
  sync = { url: cfg.u, key: cfg.k, lastOk: 0, sentHash: '', error: '', drive: 0 };
  syncSave();
  render();
  syncPush({ always: true }).then((ok) => { if (ok) toast('Connected to Drive'); });
}

function syncDisconnect() {
  sync = { url: '', key: '', lastOk: 0, sentHash: '', error: '', drive: 0 };
  try { localStorage.removeItem(SYNC_STORE); } catch (e) {}
  render();
}

function syncAgo(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (new Date().toDateString() === d.toDateString()) return `today ${time}`;
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + ` ${time}`;
}

function syncStatus() {
  if (sync.error === 'behind') {
    return { warn: true, text: `Drive has ${sync.drive}, this phone ${state.sessions.length} sessions — Restore first` };
  }
  if (sync.error === 'bad-key') return { warn: true, text: 'Sync code rejected — reconnect' };
  const pending = sync.sentHash !== syncHash();
  if (sync.error && pending) return { warn: false, text: 'Waiting for signal — sends on next open' };
  if (!sync.lastOk) return { warn: false, text: 'Not sent yet' };
  return { warn: false, text: `Saved ${syncAgo(sync.lastOk)}${pending ? ' · changes waiting' : ''}` };
}

function syncPaint(busyText) {
  const el = $('#syncstate');
  if (!el) return;
  const s = busyText ? { warn: false, text: busyText } : syncStatus();
  el.textContent = s.text;
  el.classList.toggle('warn', !!s.warn);
}

function viewSyncGroup() {
  if (!syncOn()) {
    return `
      <div class="group-head">Drive</div>
      <div class="group">
        <div class="setrow syncrow">
          <input class="synccode" id="synccode" type="text" placeholder="Paste sync code" autocomplete="off" autocapitalize="off" spellcheck="false">
          <button class="setbtn" data-action="sync-connect">Connect</button>
        </div>
      </div>`;
  }
  const s = syncStatus();
  return `
    <div class="group-head">Drive</div>
    <div class="group">
      <div class="setrow">
        <div class="setlabel">Backup</div>
        <div class="syncstate${s.warn ? ' warn' : ''}" id="syncstate">${esc(s.text)}</div>
      </div>
      <div class="setrow">
        <div class="btnrow">
          <button class="setbtn" data-action="sync-now">Sync now</button>
          <button class="setbtn" data-action="sync-restore">Restore</button>
        </div>
        <button class="setbtn quiet" data-action="sync-off">Disconnect</button>
      </div>
    </div>`;
}

function syncAction(action, t) {
  if (action === 'sync-connect') { syncConnect(($('#synccode') || {}).value); return true; }
  if (action === 'sync-now') { syncPush({ always: true }); return true; }
  if (action === 'sync-off') {
    if (t.textContent !== 'Tap again') { t.textContent = 'Tap again'; setTimeout(() => { if (document.body.contains(t)) t.textContent = 'Disconnect'; }, 3500); return true; }
    syncDisconnect();
    return true;
  }
  if (action === 'sync-restore') {
    if (!confirmTap(t, 'Replace this phone?', 'danger')) return true;
    syncRestore();
    return true;
  }
  return false;
}

// Leaving the app sends what changed; coming back (or regaining signal)
// retries anything that didn't make it.
document.addEventListener('visibilitychange', () => { if (syncOn()) syncPush(); });
window.addEventListener('online', () => { if (syncOn()) syncPush(); });

/* ============================ update flow ============================
   Installed iOS PWAs cling to old versions: they resume without a fresh
   boot (no update check) and a single failed request used to sink the
   whole SW install. Check for an update on every resume, and when a new
   version takes control, reload into it — unless a rest is running. */

// Reload when a new worker takes over a page that already had one (an
// update, never the first install). The launch itself often triggers the
// update check before checkForUpdate runs, so this can't wait for that call.
const hadController = 'serviceWorker' in navigator && !!navigator.serviceWorker.controller;
let reloaded = false;
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    // Never pull the page out from under him: a running rest or no-hang
    // timer, the save screen, a field being typed in, or an unsaved note.
    const typing = document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    const written = [...document.querySelectorAll('#app textarea[id]')].some((n) => n.value.trim());
    if (rest.running || nh.started || /^#\/finish\//.test(location.hash) || typing || written) {
      toast('Update ready — lands on next open');
      return;
    }
    flushSave();
    location.reload();
  });
}
function checkForUpdate() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.getRegistration()
    .then((reg) => { if (reg) reg.update(); })
    .catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
window.addEventListener('load', () => setTimeout(checkForUpdate, 3000));

/* ============================== boot ============================== */

load();
syncLoad();
patchProgram();
quarantineAutoSessions();
applyTheme();
restRecall();
render();
if (syncOn()) syncPush();
// The greeting plays as its own screen once per launch, from home only.
// sessionStorage survives the self-reload into an update, not a relaunch.
let greeted = false;
try { greeted = sessionStorage.getItem('sr-greeted') === '1'; sessionStorage.setItem('sr-greeted', '1'); } catch (e) {}
if (!greeted && (location.hash || '#/') === '#/') showSplash();
