// Render the master PNG (assets/icons/orc.png) into the square icon and the
// platform icon files using the Electron runtime already used by the app.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');

app.whenReady().then(async () => {
  const output = path.join(root, 'assets/icons');
  const master = path.join(output, 'orc.png');
  const png = fs.readFileSync(master);
  if (png.subarray(1, 4).toString() !== 'PNG') throw new Error(`${master} is not a PNG`);
  fs.mkdirSync(output, { recursive: true });
  // The master art is not exactly square, so center it on a transparent square
  // canvas instead of stretching it. Offscreen rendering is required: a visible
  // 1024px window is clamped by the display's work area (e.g. 949px tall on a
  // laptop), so the capture missed part of the artwork.
  const win = new BrowserWindow({ width: 1024, height: 1024, useContentSize: true, show: false, frame: false, transparent: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, nodeIntegration: false, contextIsolation: true, sandbox: true } });
  const html = `<style>html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden}body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100%}</style><img src="data:image/png;base64,${png.toString('base64')}">`;
  await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
  await win.webContents.executeJavaScript('document.querySelector("img").decode().then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))');
  const image = await win.webContents.capturePage();
  const size = image.getSize();
  if (size.width !== size.height) throw new Error(`Icon capture is ${size.width}x${size.height}; expected a square viewport`);
  fs.writeFileSync(path.join(output, 'orc-1024.png'), image.toPNG());
  const icoPng = image.resize({ width: 256, height: 256 }).toPNG();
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
  ico.writeUInt32LE(icoPng.length, 14); ico.writeUInt32LE(22, 18);
  fs.writeFileSync(path.join(output, 'orc.ico'), Buffer.concat([ico, icoPng]));
  if (process.platform === 'darwin') {
    const iconset = path.join(output, 'orc.iconset');
    fs.mkdirSync(iconset, { recursive: true });
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) fs.writeFileSync(path.join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), image.resize({ width: size * scale, height: size * scale }).toPNG());
    }
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', path.join(output, 'orc.icns')]);
    fs.rmSync(iconset, { recursive: true });
  }
  console.log('Generated assets/icons/orc-1024.png, orc.ico and macOS orc.icns from assets/icons/orc.png');
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
