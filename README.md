# Bayyays

Bayyays is a browser-based game project.

## Project links

- [GitHub repository](https://github.com/rlchisholm-lab/Bayyays)
- [Terms of Service](TERMS.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [License](LICENSE)

## Development

Run the local preview with Node.js 18 or newer:

```sh
node dev-server.js
```

The preview serves the checked-in page and proxies `/releases/` requests to
`https://bayday.io`, where the game runtime and 3D world data are hosted. The
game's backend remains the production Bayday service. Use this Node server for
the main launcher; `python3 -m http.server` cannot proxy its release assets.
The local 3D playtest can also be served by a static HTTP server.

## Local 3D asset preview

Install the JavaScript dependency once with `npm install`, start the local
server with `node dev-server.js`, then open `/scene-preview.html`. The preview
streams the city first, then loads an animated character; the rigged human and
additional animations load only when selected. It shows combined download
progress and an estimated time remaining, and cycles through the supplied
4× upscaled loading artwork every five seconds with a crossfade. The playtest
includes keyboard, touch, and gamepad controls, indexed city collisions, a
drivable test car, checkpoint objectives, and non-graphic pulse-target practice.
The artwork derivatives are Lanczos-resampled and sharpened, not AI-restored;
the supplied originals are 597–738 pixels wide, so higher-resolution originals
are needed to recover detail that is absent from those files.

Drag to orbit, scroll to zoom, and right-drag to pan. Move with WASD or the
arrow keys, use Shift to run, or use the on-screen joystick on touch devices.
Gamepads use the left stick to move, right stick to look, and the south/A button
to run. Scene geometry is batched and render resolution is reduced
automatically if frame times stay high.

Asset credits and license links are shown in the preview. The included city
scene and rigged human are CC BY 4.0 assets; the City People Commons animation
pack is credited to Denys Almaral and is also CC BY 4.0.

## Contributing

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md) when participating in
the project.
