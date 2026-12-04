# Strength Rebuild

Personal gym companion for a three-day full-body strength program (Day C Monday · Day A Wednesday · Day B Saturday). Static PWA — no build step, no backend.

v2 model: anchors + task menus, one-press rest. No per-set logging.

- **Rest**: two big buttons showing just their times (normal / heavy tier, durations in Settings); the filled one is the tier the lift you last touched asks for, the other is an outline. Press when you rack the weight; the timers cross-fade into the running clock and back. End of rest is silent: a vibration where the phone allows it, and *Rest done* clapping in on the dock. (The baked-WAV chime of v2.0–2.4 is in git history; it took the audio session away from whatever was playing.)
- **Log**: tracked slots capture one working weight, prefilled from the last session by movement-name slug — a session with nothing changed is zero taps. Tap a lift and its sheet rises from the bottom: the cue in full, warm-up and options, weight and reps on big keys, the note, and a button that does what the ring does (*Log set 2 of 4*). A finished lift's sheet shows what was banked and *Clear these sets*. Menu slots (jumps, transitional squats, hangs) list their task variations and take a note instead.
- **Finish**: records every tracked lift at its chip weight plus any notes. A session left open past 12 h auto-saves on next launch — adjusted weights are never lost.
- **Program**: edited in-app (Settings → Program): name, target, cue, warm-up line, task menu, tracked/added-load flags, rest tier, reorder.
- **Home**: the date over a quiet greeting, then *Up next* as the one floating card — today's or the next scheduled day (or the open session), its focus name over its day letter — with the hillside oak standing on a hill line that runs the width of the card, and Start under it. Then this week as seven dots (filled = trained, sky ring = still planned, today's letter dark), then the other days, off-days and Progression as rows on one panel (a count when lifts are ready). Fits one iPhone screen. At launch the greeting plays once as its own screen (about 1.3 s): the oak draws itself, then walks to its hill while home settles in; tap to skip, off under reduced motion.
- **Look** (v4): Dusk (dark) and Overcast (light) with one sky accent. Blocks of rows sit on flat panels (no shadow; a hairline edge in Dusk), and one thing per screen floats on a soft, deep shadow: *Up next* on Home. Sheets float too. Words are the system font in five sizes and two weights with one grey for second lines; Barlow Condensed for numbers. A session is a sheet over home: it rises to just under the status bar and home stays showing behind it, smaller and dimmed; it drops away the moment you leave. A pair or trio is its own panel under one small tag. Only the lift (or pair) you are on shows its cue, so a whole day reads on one screen.
- **Finishing**: completing an exercise is one phrase of about 0.8 s — the arc closes, the ring fills, the check writes itself, the row dims and its cue folds away as the next lift's cue opens. A pair or trio header turns to *done*, the trail ripples and Finish turns solid when the last ring fills, and the save screen draws the oak.
- **Progression**: home → the Progression row. *Next session* comes first (logged at the top of the rep range — the load to put on, large), then the targets board (seven thin columns; tap to open into rows), then *climbing* and *holding* (3+ sessions without a change), everything computed from the log alone. A row is built like a session row: name over a grey line, the trend on the right. Tap one and a sheet opens with three things: the number (it follows a finger on the chart), one line on what it means, and a chart with time running true along the bottom (months marked, a dot per session, the load as a stair and, under it on the same dates, the lowest set's reps against the rep range). Every session is one tap away under *All sessions*. Rung slots open their ladder. (The export-and-recalibrate prompts are gone as of v4; `settings.recalDate` stays in saved data, unused.)
- **Off-days** (v3.5): home has one more row — *No-hangs*, or *Wind sprints* on Fridays — opening the Off-days page. No-hangs run on a guided timer (5 s lead-in, then 10 s pull / 50 s rest ×10, ending on the tenth pull; sound only where iOS can mix it with music, via `audioSession` ambient). Sprints log a run count and a note, and Day B shows that note for the next few days. Both live in `state.offdays`, apart from sessions: they never count toward *of 3*, Progression, or Finish, and show in the week as a small inner dot.
- **Data**: lives in `localStorage` (`sr-state-v2`) on the device; export / copy / import as JSON from Settings.
- **Drive**: Settings → Drive backs everything up to Google Drive after each Finish (and when the app is left with program changes), through the Gym Sync Apps Script in [`drive-sync/`](drive-sync/README.md), which also keeps the *Gym Log* Google Sheet. Restore from Drive on a new phone. Its config lives under `sr-sync`, apart from the exported state. v1 per-set history migrates automatically — each old entry collapses to its top working weight with the raw sets preserved underneath.

## Develop

```
python3 -m http.server 8080
```

Open `http://localhost:8080`. The program seed lives in `seed.js` (first run only — after that the program is edited in-app and lives in storage).

## Options under review (Dec 2026)

Two CSS-only switches are left on the v4 branch (a class `opt-<name>` on `<html>`, or `?opt=name,name` in the address): `bare` takes the panels and the Up next card away, `pairbar` brings back the sky bar beside a pair. They exist for the review page and for trying on a phone. Before shipping they come out, along with the `?opt=` reader in index.html. (Six earlier options were closed on Dec 4 and removed: cues only in the sheet, dock at the bottom, Rest done as a pop, one weight, no greeting screen, session full-screen.)

## Ship

Push to `main`; GitHub Pages serves the root. Bump `CACHE` in `sw.js` and `APP_VERSION` in `app.js` when shipping changes so installed clients pick up the new version.
