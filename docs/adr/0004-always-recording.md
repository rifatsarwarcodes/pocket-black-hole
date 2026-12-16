# 4. Record always, save on request

**Decision.** The last 12 seconds are always in memory as H.264. The button saves what has already happened.

**Why.** With a hole in each hand nobody can press a button. And the best moment is known only afterwards.

**Details that were learned the hard way.** The encoder runs in `quality` mode, because on macOS the first
encoder a browser opens in `realtime` mode took 5.6 seconds to return its first picture, in every run. A
black picture is sent first, and recording starts when it comes back. Anything before a break longer than
half a second is dropped, so a clip never stands still.

**Cost.** Constant encoding, done by dedicated hardware on almost every device. Without WebCodecs there are
no clips.
