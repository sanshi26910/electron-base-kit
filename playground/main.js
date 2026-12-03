const { app, BrowserWindow } = require('electron')
const { bootstrap } = require('@thirty/electron-base-kit')

const config = {
  appId: 'com.example.playground',
  productName: 'Playground',
  features: {},
}

app.whenReady().then(() => {
  bootstrap(config)

  const win = new BrowserWindow({ width: 900, height: 600 })
  win.loadFile('index.html')
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
