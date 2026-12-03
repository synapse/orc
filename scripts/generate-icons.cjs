// Render the editable SVG using the Electron runtime already used by the app.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');

app.whenReady().then(async () => {
  const output = path.join(root, 'assets/icons');
  fs.mkdirSync(output, { recursive: true });
  // Offscreen rendering is required: a visible 1024px window is clamped by the
  // display's work area (e.g. 949px tall on a laptop), so the capture missed the
  // bottom of the SVG and the square resize squashed the artwork.
  const win = new BrowserWindow({ width: 1024, height: 1024, useContentSize: true, show: false, frame: false, transparent: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, nodeIntegration: false, contextIsolation: true, sandbox: true } });
  await win.loadFile(path.join(root, 'assets/icons/orc.svg'));
  await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const captured = await win.webContents.capturePage();
  const size = captured.getSize();
  if (size.width !== size.height) throw new Error(`Icon capture is ${size.width}x${size.height}; expected a square viewport`);
  const image = size.width === 1024 ? captured : captured.resize({ width: 1024, height: 1024 });
  fs.writeFileSync(path.join(output, 'orc.png'), image.toPNG());
  const png = image.resize({ width: 256, height: 256 }).toPNG();
  // ICO supports an embedded PNG, retaining alpha and avoiding an extra dependency.
  const ico = Buffer.alloc(22);
  ico.writeUInt16LE(0, 0); // reserved
  ico.writeUInt16LE(1, 2); // type: icon
  ico.writeUInt16LE(1, 4); // count: 1
  ico.writeUInt8(0, 6); // width: 0 means 256px
  ico.writeUInt8(0, 7); // height: 0 means 256px
  ico.writeUInt8(0, 8); // palette colors
  ico.writeUInt8(0, 9); // reserved
  ico.writeUInt16LE(1, 10); // planes
  ico.writeUInt16LE(32, 12); // bits per pixel
  ico.writeUInt32LE(png.length, 14); ico.writeUInt32LE(22, 18);
  fs.writeFileSync(path.join(output, 'orc.ico'), Buffer.concat([ico, png]));
  if (process.platform === 'darwin') {
    const iconset = path.join(output, 'orc.iconset');
    fs.mkdirSync(iconset, { recursive: true });
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) fs.writeFileSync(path.join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), image.resize({ width: size * scale, height: size * scale }).toPNG());
    }
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', path.join(output, 'orc.icns')]);
    fs.rmSync(iconset, { recursive: true });
  }
  console.log('Generated assets/icons/orc.png, orc.ico and macOS orc.icns');
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
