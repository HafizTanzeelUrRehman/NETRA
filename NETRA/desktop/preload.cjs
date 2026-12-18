const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('netraDesktop', {
  apiBaseUrl: process.argv.find((argument) => argument.startsWith('--netra-api-base-url='))?.slice('--netra-api-base-url='.length) || '',
});
