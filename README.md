# Strength Rebuild

Personal gym companion for a three-day full-body strength program (Day C Monday · Day A Wednesday · Day B Saturday). Static PWA — no build step, no backend.

v2 model: anchors + task menus, one-press rest. No per-set logging.

- **Rest**: two big buttons showing just their times (normal / heavy tier, durations in Settings). Press when you rack the weight; the timers cross-fade into the running clock and back. The chime is baked into a WAV — [silence][bell] played as media — so it rings with the screen off, like Still Water. Foreground Web Audio fallback if media is refused.
- **Log**: tracked slots capture one working weight, prefilled from the last session by movement-name slug — a session with nothing changed is zero taps. Menu slots (jumps, transitional squats, hangs) list their task variations and take a note instead.
- **Finish**: records every tracked lift at its chip weight plus any notes. A session left open past 12 h auto-saves on next launch — adjusted weights are never lost.
- **Program**: edited in-app (Settings → Program): name, target, cue, warm-up line, task menu, tracked/added-load flags, rest tier, reorder.
- **Home**: the date and a greeting, then *Up next* — today's or the next scheduled day (or the open session) as one card, its focus name over its day letter, with the hillside oak standing beside Start. Under it, this week as seven dots (filled = trained, sky ring = still planned, today's letter in a capsule), then the other days and Progression as rows (a pill when lifts are ready, a line when recalibration is due). Fits one iPhone screen. At launch the greeting plays once as its own screen (about 1.3 s): the oak draws itself, the words glide into place; tap to skip, off under reduced motion.
- **Look**: Dusk (dark) and Overcast (light) with one sky accent — system font for words, Barlow Condensed for numbers. A session is a sheet over home: it rises in with a soft edge while home dims behind it, and drops away the moment you leave.
- **Finishing**: completing an exercise is one phrase — the arc closes, a soft fill blooms, the check writes itself, a halo widens, then the row dims. A lift under way keeps a soft highlight; logging a set folds away an open weight/reps editor. The editor opens and closes by height, so the rows below glide. A pair or trio header turns to *done*, the trail ripples and Finish turns solid when the last ring fills, and the save screen draws the oak.
- **Progression**: home → the Progression strip. The targets board sits at the top of the page. Everything you train sorted by motion, computed from the log alone: *next session* (logged at the top of the rep range — a load goes up), *climbing*, *holding* (3+ sessions without a change). Tap a row for the trend line, pace, and verdict; rung slots open into their ladder. The targets board answers "where am I"; the sections below it answer "what's moving".
- **Off-days** (v3.5): home has one more row — *No-hangs*, or *Wind sprints* on Fridays — opening the Off-days page. No-hangs run on a guided timer (5 s lead-in, then 10 s pull / 50 s rest ×10, ending on the tenth pull; sound only where iOS can mix it with music, via `audioSession` ambient). Sprints log a run count and a note, and Day B shows that note for the next few days. Both live in `state.offdays`, apart from sessions: they never count toward *of 3*, Progression, or Finish, and show in the week as a small inner dot.
- **Data**: lives in `localStorage` (`sr-state-v2`) on the device; export / copy / import as JSON from Settings.
- **Drive**: Settings → Drive backs everything up to Google Drive after each Finish (and when the app is left with program changes), through the Gym Sync Apps Script in [`drive-sync/`](drive-sync/README.md), which also keeps the *Gym Log* Google Sheet. Restore from Drive on a new phone. Its config lives under `sr-sync`, apart from the exported state. v1 per-set history migrates automatically — each old entry collapses to its top working weight with the raw sets preserved underneath.

## Develop

```
python3 -m http.server 8080
```

Open `http://localhost:8080`. The program seed lives in `seed.js` (first run only — after that the program is edited in-app and lives in storage).

## Shared with Forte

`shared.css` holds how things move and feel: the curves, a few lengths of time,
the corners and the pressed sizes. Names only, no colour. **The same bytes live
in both repos.** Change it in one app, copy it to the other in the same sitting,
and run the counter in both:

    python3 tools/count.py --other ../forte

The counter prints how many curves, times and corners `styles.css` still types
by hand and fails if a count has gone up, or if the two `shared.css` files
differ. A new curve, time or corner should be a name in `shared.css`, not a
number typed into `styles.css`. Colour, ornaments (the hillside oak), the day
names and words are Strength Rebuild's own and stay in `styles.css` and `app.js`.

When an engine change ships to one app, port it to the other in the same
sitting, or write down here why not.

### Motion rules

From the two Marvin tap studies (Nov 2026). Read before touching motion.

1. Nothing changes in one frame. The quickest change is a short fade.
2. Big things (sheets, pages, folds) never go past their mark.
3. Small things may go past their mark when they arrive. Nothing does when it leaves.
4. Drawers open and close by height, so the rows below travel instead of jumping.
5. Leaving answers the tap at once and eases out. No slow starts.
6. Every press answers, and every press has something behind it.
7. Transform and opacity only, plus height for folds. Everything stops under Reduce Motion.

## Ship

Push to `main`; GitHub Pages serves the root. Bump `CACHE` in `sw.js` and `APP_VERSION` in `app.js` when shipping changes so installed clients pick up the new version.
