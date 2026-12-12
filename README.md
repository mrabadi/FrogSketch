# FrogSketch

FrogSketch is a local drawing editor for the OfficeZoo suite. Create diagrams in Professional or Sketch style and save editable drawings as `.rbbt`.

## Install on Ubuntu 22.04 or later

Install the amd64 package from the directory containing the download.

```sh
sudo apt install ./frogsketch_0.6.3_amd64.deb
```

Launch **FrogSketch** from the applications menu or open an `.rbbt` file from the file manager.

For a per-user or portable install, extract `frogsketch-0.6.3-linux-x64.tar.gz`. Run `./frogsketch` from the extracted directory. Run `./install-user.sh` there to add a desktop launcher and file association for your account.

## Work with drawings

- Drawing tools and selected objects show their controls on the left. Stroke and Background have independent palettes, shades, and hex entry. In the current drawing, each color choice carries to the next compatible tool, and other styles are remembered by tool. Select multiple objects for alignment and distribution.
- Double-click a shape or the line of an arrow to add or edit its label. Use **Q** to keep the selected drawing tool active. Click successive points to make a connector and press **Enter** to finish. Click a line's starting point again to close a fillable outline.
- New canvases start in **Professional**, with Helvetica, clean strokes, and elbow connectors. **Sketch** uses Excalifont, rough strokes, and rounded connectors. Both modes offer named font sizes and the same color families.
- Hover near a shape with the Arrow tool to see anchor points. Connect near a point to snap to it, or attach elsewhere on the outline.
- Select an elbow arrow and drag a segment midpoint to add or move its bends. Double-click an edited midpoint to release it and let the arrow reroute around its attachments. Drag an endpoint to change its attachment. Elbows follow connected shapes as they move, extending edited segments along the same track. Drag an endpoint, segment, or connected shape close to alignment to snap the elbow straight.
- **Convert** previews either style for the selection or entire drawing. The conversion keeps arrowhead placement, fill presence, geometry, and bindings. Undo restores the original styling.
- **Copy Image** or **Ctrl+Shift+C** copies the selection or full drawing as PNG. **Export** offers PNG, SVG, and PDF with a preview, padding, and transparent or canvas-colored backgrounds.
- **Open** accepts `.rbbt`, editable `.excalidraw` or legacy scene JSON, and supported PNG or SVG files with embedded editable drawings. **Save As** offers `.rbbt` and editable Excalidraw interchange.

## Codex

Open **Codex** and connect with your existing Codex sign-in through the local `codex app-server`. Codex can inspect the drawing’s selection, palette, current tool styles, and connector attachments. It uses the current tool colors by default and can attach arrows by referencing their source and destination shapes. Review the draft on the canvas, then accept or discard it. An accepted proposal is one Undo step. Saving uses the app’s File menu.

## Develop and verify

Use Node.js 22.12 or newer and npm on Linux. Install `xvfb` and `xauth` to run the Electron suite. It reuses one FrogSketch window on a virtual display and gives each case a fresh drawing profile.

```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run build
npm run test:e2e
npm run package:linux
```

Find the Linux packages in `release/`. The installed smoke test uses an isolated X11 display, GTK, Playwright, and the portable per-user installer.

```sh
node scripts/desktop-smoke.mjs
```

The frog emblem was made with built-in ImageGen. The final edit used the preferred frog as its source and called for upright leaf-shaped pupils inside the original irises, green cheek facets, and a slightly higher chin. The mouth extends across the face, and the background is transparent.
