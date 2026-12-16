// The only bridge between the page and Electron: a few safe, explicit functions.
import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("isola", {
  getConfig: () => ipcRenderer.invoke("isola:config"),
  pickFile: () => ipcRenderer.invoke("isola:pick-file"),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  pickFolder: (start: string) => ipcRenderer.invoke("isola:pick-folder", String(start)),
  showPath: (target: string) => ipcRenderer.invoke("isola:show-path", String(target)),
  savePdf: (html: string, folder: string, name: string) =>
    ipcRenderer.invoke("isola:save-pdf", String(html), String(folder), String(name)),
  checkFolder: (dir: string) => ipcRenderer.invoke("isola:check-folder", String(dir)),
  applyFolders: (folders: unknown, action: "move" | "use") =>
    ipcRenderer.invoke("isola:apply-folders", folders, action),
  onFoldersProgress: (cb: (p: { phase: string; done: number; total: number }) => void) => {
    const listener = (_e: unknown, p: { phase: string; done: number; total: number }) => cb(p);
    ipcRenderer.on("isola:folders-progress", listener);
    return () => {
      ipcRenderer.removeListener("isola:folders-progress", listener);
    };
  },
  openAuthorPage: () => ipcRenderer.invoke("isola:open-author"),
  log: (msg: string) => ipcRenderer.send("isola:log", String(msg).slice(0, 2000)),
});
