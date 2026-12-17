# Privacy

The promise is that the camera picture never leaves the device. Anyone can write that, so the page is
built to make it hold even if our code, or code we use, has a mistake.

## What happens

1. Everything the camera mode needs is downloaded while you play with the start page.
2. When you press **Use my camera**, the page first adds a content security policy to itself that
   refuses every connection, including to its own server. A policy can be added by a page but never
   removed or loosened again, not even by that page.
3. The page then tries to reach its own server. If that still works, the camera stays off.
4. Only then is the camera opened. The hand tracker is started after the policy, from memory, and
   inherits it.

To make the page able to connect again you have to reload it, and that closes the camera.

## Why this is needed

The hand-tracking library, MediaPipe Tasks, reports usage figures to Google every minute by default and
leaves it to whoever uses it to tell you. Sealed in, it cannot.

## What the seal covers

Blocked and tested in a real browser: fetch, WebSocket, beacons, pings, event streams, images, fonts,
scripts, styles, frames and prefetching. WebRTC ignores such policies, so the page removes it by hand.

What it cannot cover:

- A page cannot forbid itself to go to another address, and an address can carry data. This page never
  does that, and you would see it happen.
- The browser itself may check whether the page's offline copy is still current. That request is for a
  fixed file and carries nothing.
- Loading the page is an ordinary visit. The public site is on GitHub Pages, so GitHub sees the address
  you connect from, as with any website. That is before the camera opens and contains no picture.
- Browser extensions and the operating system are outside any page's control.

## What is kept

The last 12 seconds of the view are kept in memory as compressed video, so you can save a moment after
it happened. They are gone when the page closes. Saving or sharing a clip is always your own action. The
page uses no cookies, no accounts and no analytics.
