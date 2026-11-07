const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('node:path');

app.setName('Frame');
if (process.env.FRAME_USER_DATA_DIR) app.setPath('userData', process.env.FRAME_USER_DATA_DIR);
let localServer;
let mainWindow;
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.whenReady().then(async () => {
    const { startServer } = await import('../server/index.mjs');
    const directory = process.env.FRAME_LIBRARY_DIR || path.join(app.getPath('userData'), 'library');
    localServer = await startServer({ directory, port: 0 });
    const origin = `http://127.0.0.1:${localServer.port}`;
    ipcMain.handle('frame:open-library', () => shell.openPath(directory));
    const createWindow = () => {
      mainWindow = new BrowserWindow({
        width: 1480, height: 980, minWidth: 1040, minHeight: 720,
        title: 'Frame — 生成ノート', titleBarStyle: 'hiddenInset',
        trafficLightPosition: { x: 21, y: 20 }, backgroundColor: '#f7f7f2', show: false,
        webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//.test(url) && !url.startsWith(origin)) shell.openExternal(url);
        return { action: 'deny' };
      });
      mainWindow.webContents.on('will-navigate', (event, url) => {
        if (new URL(url).origin !== origin) event.preventDefault();
      });
      mainWindow.loadURL(origin);
      mainWindow.once('ready-to-show', () => mainWindow.show());
    };
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Frame', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { type: 'separator' }, { role: 'quit' }] },
      { label: '編集', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: '表示', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
      { role: 'windowMenu' },
    ]));
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  }).catch(error => { console.error(error); dialog.showErrorBox('Frameを開けません', error.message); app.quit(); });
  app.on('window-all-closed', () => app.quit());
  let quitting = false;
  app.on('before-quit', event => {
    if (localServer && !quitting) {
      event.preventDefault(); quitting = true;
      localServer.close().finally(() => app.quit());
    }
  });
}
