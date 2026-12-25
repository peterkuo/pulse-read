# PulseRead

Open [PulseRead](https://peterkuo.github.io/pulse-read/) — browse all tools in the [Web App Directory](https://peterkuo.github.io/webApps/).

A 100% local, zero-upload optical instrument for phones, tablets, and desktops:

1. **Repair Digits (0.2s)**: Aligns 10 frames of a tiny `120×60px` ROI using 1D projection normalized cross-correlation (ZNCC), then fuses them with **Temporal Max** (bright 7-segment LEDs) or **Temporal Min** (dark LCD displays) to reconstruct PWM-flickering numbers without fragile OCR guessing.
2. **Pulse Scope (4s)**: Place 1–3 dual-ring (`32×32px`) probes over blinking machine fault LEDs. Uses `requestVideoFrameCallback` (with `requestAnimationFrame` fallback) and outer-ring ambient subtraction to cancel fluorescent flicker and plot clean ON/OFF square waves, frequency, duty cycle, and burst blink codes (e.g., 3-flash alarm bursts).
3. **Diagnostic PNG Cards (~30–80KB)**: Replaces bulky 30MB troubleshooting videos with a crisp, compact PNG card and copyable text summary ready for LINE or messaging apps.

## Demo Simulator & Privacy

No camera or running on desktop/HTTP? PulseRead immediately launches an **interactive optical simulator** that renders real PWM-sliced 7-segment digits with hand-shake drift and ambient-flickering fault LEDs, feeding them through the exact same `PulseDSP` pixel pipeline.

All camera frames, waveforms, notes, and generated PNG cards stay **100% on your device**. Nothing is uploaded, no video files are recorded, and no external APIs or CDNs are loaded.

## Page views

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/pulse-read/` with a fixed title and a random cache buster. It excludes URL parameters, fragments, camera pixels, notes, and actions. Local previews, offline launches, and downloaded files skip counting.

## Updates and offline use

Browser tabs (and launches from the public directory) check for a new release automatically when opened or reloaded. An installed Home Screen app keeps an isolated copy — use **? → Check for updates and install** inside the installed app to upgrade it. Both modes work offline using their last complete copy.

Press **Ctrl+S** / **⌘S** or open **? → Download offline HTML** to save a standalone fixed-version `offline.html` file. It never auto-updates even when online; download again after updating the site.

- **iPhone / iPad**: Open in Safari → Share → Add to Home Screen → Add.
- **Android**: Open in Chrome → menu `⋮` → Install or Add to Home screen.

## Languages

Includes 18 locales with full English, Traditional Chinese (`zh-TW`), and Simplified Chinese (`zh-CN`) copy, plus clean English fallback for secondary technical labels in other locales. Automatic mode follows the browser's primary language (`navigator.languages[0]`) and falls back to English if unsupported.

## Version history

Open **?** and expand **Version history** while online to open or download older releases in isolated tabs.

## Limitations

- Rear camera access requires HTTPS (or `localhost`) and user permission. HTTP LAN previews and headless browsers automatically fall back to the Demo simulator.
- Very fast LED blinking (> 8 Hz) approaches typical 30 fps camera Nyquist limits; PulseRead warns when a signal is near the limit.
- iOS Safari does not expose reliable torch or manual exposure lock in WebRTC, so PulseRead focuses on deterministic multi-frame fusion and dual-ring ambient subtraction rather than hardware hacks.

## Development

Requires Node.js 22.15+ or 24+ and Git.

```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

Fill all 18 localized names in `tools/directory-names.json` before publishing with `node tools/publish.mjs` on clean `main`.

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md)
