# Saycut, the offline copy

A video editor that installs on a phone or computer and works without a connection. Everything stays on the device.

Put these files on any HTTPS web host, such as GitHub Pages:

1. Create a new repository on GitHub and upload everything in this folder.
2. Open Settings, then Pages. Choose "Deploy from a branch", then `main` and `/ (root)`, and save.
3. Open the address it gives you in Safari, tap Share, then Add to Home Screen.

## Reel edits

The **Reel** button holds fast montage tools: a beat montage, frame-exact transitions, speed ramps, light flicker, match cuts, graphics over a cut, fast text, dark looks, a subject tracker, a shoot planner, and a tool that studies another video's rhythm. They all run on the device.

When you change any file, raise `VERSION` in `sw.js` so installed copies update.

This copy has every editing tool and the speech tools. Typed requests to Claude work only in the version inside Claude.

`speech-0.bin` and `speech-1.bin` are close to 24 MB each. GitHub's website accepts files up to 25 MB.
