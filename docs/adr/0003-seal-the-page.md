# 3. The page cuts its own connection

**Decision.** Before the camera opens, the page adds a security policy to itself that refuses all
connections, tests that it works, and keeps the camera off if it does not.

**Why.** "Your video stays on your device" is easy to write and hard to check, and the hand-tracking library
sends usage figures to Google by default. A rule enforced by the browser also covers code we did not write.

**Cost.** Everything must be loaded before. The camera waits for about 10 MB of compressed downloads, which
start while people play with the start page. After sealing, the tracker's worker has to be started from
memory. Development mode skips the seal, so only the built page proves anything; the tests use that one.
