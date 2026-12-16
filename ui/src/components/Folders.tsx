import { CircleAlert, FolderOpen, HardDrive, LoaderCircle, Settings } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  appConfig,
  bridge,
  type FolderCheck,
  type FolderKey,
  type Folders,
  type FoldersProgress,
} from "../lib/api";
import {
  changedKeys,
  FOLDER_INFO,
  FOLDER_ORDER,
  formatBytes,
  libraryChoice,
  spaceWarning,
} from "../lib/folders";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { Logo, Wordmark } from "./Brand";
import { FOLDER_KEY as EXPORT_FOLDER_KEY } from "./ExportDialog";
import { Modal } from "./LibraryDialogs";
import { ExtensionSettings } from "@estensioni/impostazioni";
import { ModelsSection, useModelSetup } from "./Models";

/** Checks every folder whenever the choice changes (free space, songs already there). */
function useChecks(folders: Folders | null): Partial<Record<FolderKey, FolderCheck>> {
  const [checks, setChecks] = useState<Partial<Record<FolderKey, FolderCheck>>>({});
  useEffect(() => {
    if (!folders) return;
    let alive = true;
    void Promise.all(FOLDER_ORDER.map((k) => bridge()!.checkFolder(folders[k]))).then((res) => {
      if (alive) setChecks(Object.fromEntries(FOLDER_ORDER.map((k, i) => [k, res[i]])));
    });
    return () => {
      alive = false;
    };
  }, [folders]);
  return checks;
}

function FolderRow({
  k,
  value,
  check,
  editable,
  onChange,
}: {
  k: FolderKey;
  value: string;
  check: FolderCheck | undefined;
  editable: boolean;
  onChange(v: string): void;
}) {
  const info = FOLDER_INFO[k];
  const warning = check && !check.ok ? check.error : spaceWarning(k, check);
  const pick = async () => {
    const chosen = await bridge()?.pickFolder(value);
    if (chosen) onChange(chosen);
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid={`cartella-${k}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[13px] font-semibold text-fog-100">{info.label}</span>
        {check?.ok && check.freeBytes !== null && (
          <span className="flex items-center gap-1 text-[11px] text-fog-500">
            <HardDrive size={11} />
            {formatBytes(check.freeBytes)} liberi
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <div
          data-testid={`cartella-${k}-percorso`}
          title={value}
          className="min-w-0 flex-1 truncate rounded-lg bg-sea-900/70 px-3 py-2 font-mono text-[12px] text-fog-300 ring-1 ring-white/8"
        >
          {value}
        </div>
        {editable && (
          <button
            type="button"
            onClick={() => void pick()}
            data-testid={`cartella-${k}-cambia`}
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[12px] font-medium text-fog-300 ring-1 ring-white/10 hover:bg-white/6 hover:text-fog-100"
          >
            <FolderOpen size={13} />
            Cambia…
          </button>
        )}
      </div>
      <div className="text-[11.5px] text-fog-500">{info.hint}</div>
      {k === "library" && check?.ok && check.songs > 0 && (
        <div className="text-[11.5px] text-lagoon" data-testid="cartella-library-brani">
          Qui c'è già una libreria con {check.songs} {check.songs === 1 ? "brano" : "brani"}: verrà
          aperta.
        </div>
      )}
      {warning && (
        <div className="flex items-center gap-1.5 text-[11.5px] text-sun">
          <CircleAlert size={12} className="shrink-0" />
          {warning}
        </div>
      )}
    </div>
  );
}

function Progress({ p }: { p: FoldersProgress | null }) {
  const pct = p ? Math.round((p.done / Math.max(1, p.total)) * 100) : 0;
  const what = p?.phase === "modelli" ? "i modelli" : "i brani";
  return (
    <div className="flex flex-col gap-2" data-testid="cartelle-avanzamento">
      <div className="flex items-center gap-2 text-[13px] text-fog-300">
        <LoaderCircle size={14} className="animate-spin text-lagoon" />
        {p ? `Sposto ${what}: ${pct}%` : "Applico le cartelle e riavvio il motore…"}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/8">
        <div className="h-full bg-lagoon transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <div className="text-[11.5px] text-fog-500">Non chiudere l'app.</div>
    </div>
  );
}

/** Applies the folders through Electron, following the progress of a move. */
function useApply() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<FoldersProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const apply = useCallback(async (folders: Folders, action: "move" | "use") => {
    setBusy(true);
    setError(null);
    setProgress(null);
    const off = bridge()!.onFoldersProgress(setProgress);
    try {
      const res = await bridge()!.applyFolders(folders, action);
      if (!res.ok) setError(res.error);
      return res.ok;
    } finally {
      off();
      setBusy(false);
    }
  }, []);
  return { apply, busy, progress, error };
}

// ------------------------------------------------------------------ first start
/** Installed version, first start: choose the folders before anything else. */
export function FolderSetup({ onDone }: { onDone(): void }) {
  const cfg = appConfig();
  const [folders, setFolders] = useState<Folders | null>(cfg?.defaults ?? cfg?.folders ?? null);
  const checks = useChecks(folders);
  const { apply, busy, progress, error } = useApply();
  if (!folders) return null;
  const blocked = FOLDER_ORDER.some((k) => checks[k] && !checks[k]!.ok);

  return (
    <div className="aurora drag grid h-full place-items-center overflow-y-auto py-10">
      <div
        data-testid="primo-avvio"
        className="no-drag fade-up flex w-[640px] flex-col gap-5 rounded-3xl bg-sea-850/95 p-8 shadow-[0_20px_60px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
      >
        <div className="flex items-center gap-4">
          <Logo className="h-[64px] w-[64px]" />
          <div>
            <div className="text-[13px] text-fog-400">Benvenuto in</div>
            <Wordmark className="text-[24px] text-fog-100" />
          </div>
        </div>
        <p className="text-[13.5px] leading-relaxed text-fog-300">
          Prima di iniziare, scegli dove tenere i brani e i file dell'app. Le cartelle proposte
          vanno bene per la maggior parte dei casi; potrai cambiarle in seguito da{" "}
          <b className="text-fog-100">Impostazioni → Cartelle</b>. Subito dopo, Isola Aux scaricherà
          i modelli AI (una volta sola).
        </p>
        <div className="flex flex-col gap-4">
          {FOLDER_ORDER.map((k) => (
            <FolderRow
              key={k}
              k={k}
              value={folders[k]}
              check={checks[k]}
              editable={!busy}
              onChange={(v) => setFolders({ ...folders, [k]: v })}
            />
          ))}
        </div>
        {busy && <Progress p={progress} />}
        {error && (
          <div className="rounded-xl bg-coral/10 px-4 py-3 text-[12.5px] text-coral ring-1 ring-coral/30">
            {error}
          </div>
        )}
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="primo-avvio-inizia"
            disabled={busy || blocked}
            onClick={() => void apply(folders, "use").then((ok) => ok && onDone())}
            className="rounded-xl bg-lagoon/90 px-6 py-2.5 text-[13.5px] font-semibold text-sea-900 transition-all hover:bg-lagoon disabled:opacity-40"
          >
            Inizia
          </button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ settings
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Impostazioni"
        aria-label="Impostazioni"
        data-testid="impostazioni-apri"
        className="no-drag grid h-8 w-8 place-items-center self-center rounded-lg text-fog-400 hover:bg-white/6 hover:text-fog-100"
      >
        <Settings size={16} />
      </button>
      {open && <SettingsDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** Impostazioni -> Cartelle. Editable only in the installed version. */
export function SettingsDialog({ onClose }: { onClose(): void }) {
  const cfg = appConfig();
  const current = cfg?.folders ?? null;
  const editable = cfg?.mode === "installed";
  const [folders, setFolders] = useState<Folders | null>(current);
  const [action, setAction] = useState<"move" | "use">("move");
  const checks = useChecks(folders);
  const songsNow = useLibrary((s) => s.songs.length);
  const running = useLibrary((s) =>
    s.jobs.some((j) => j.state === "in_coda" || j.state === "in_corso"),
  );
  const { apply, busy, progress, error } = useApply();
  if (!current || !folders) return null;

  const changed = changedKeys(current, folders);
  const choice = libraryChoice(current, folders, songsNow, checks.library);
  const blocked = FOLDER_ORDER.some((k) => checks[k] && !checks[k]!.ok);

  const confirm = async () => {
    const libraryAction = choice === "move-or-use" ? action : "use";
    // stop the music and close the song: the library may be moving under it
    usePlayer.getState().closeSong();
    if (await apply(folders, libraryAction)) {
      if (changed.includes("exports")) localStorage.removeItem(EXPORT_FOLDER_KEY);
      window.location.reload();
    }
  };

  return (
    <Modal
      title="Impostazioni"
      label="impostazioni"
      onClose={busy ? () => undefined : onClose}
      width={620}
    >
      <div className="text-[12px] font-semibold tracking-wide text-fog-400 uppercase">Cartelle</div>
      {!editable && (
        <p className="text-[12.5px] text-fog-400" data-testid="cartelle-fisse">
          {cfg?.mode === "portable"
            ? "Versione portable: tutto resta nella cartella del programma, così si sposta insieme (per esempio su una chiavetta USB)."
            : "Versione di sviluppo: le cartelle vengono da scripts\\env.ps1."}
        </p>
      )}
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
        {FOLDER_ORDER.map((k) => (
          <FolderRow
            key={k}
            k={k}
            value={folders[k]}
            check={checks[k]}
            editable={editable && !busy}
            onChange={(v) => setFolders({ ...folders, [k]: v })}
          />
        ))}
      </div>

      {choice === "move-or-use" && !busy && (
        <div
          className="flex flex-col gap-2 rounded-xl bg-white/4 p-4 text-[13px] ring-1 ring-white/6"
          data-testid="scelta-libreria"
        >
          <div className="font-semibold text-fog-100">
            {songsNow === 1
              ? "Cosa faccio con il brano della libreria attuale?"
              : `Cosa faccio con i ${songsNow} brani della libreria attuale?`}
          </div>
          {(
            [
              [
                "move",
                "Spostali nella nuova cartella",
                "Brani, analisi e playlist vengono spostati.",
              ],
              [
                "use",
                "Usa la nuova cartella come libreria nuova",
                "I brani attuali restano dove sono: per riaverli, torna alla cartella di prima.",
              ],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className="flex cursor-pointer items-start gap-2.5">
              <input
                type="radio"
                name="azione-libreria"
                data-testid={`libreria-${value}`}
                checked={action === value}
                onChange={() => setAction(value)}
                className="mt-1 accent-lagoon"
              />
              <span>
                <span className="text-fog-100">{label}</span>
                <span className="block text-[11.5px] text-fog-500">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      )}

      {editable && changed.length > 0 && !busy && running && (
        <div className="text-[12.5px] text-sun">
          Ci sono elaborazioni in corso: aspetta che finiscano (o annullale) per cambiare le
          cartelle.
        </div>
      )}
      {busy && <Progress p={progress} />}
      {error && (
        <div className="rounded-xl bg-coral/10 px-4 py-3 text-[12.5px] text-coral ring-1 ring-coral/30">
          {error}
        </div>
      )}
      {!busy && (
        <div className="border-t border-white/6 pt-4">
          <ModelsSection
            onDownload={() => {
              onClose();
              useModelSetup.getState().show();
            }}
          />
          <ExtensionSettings />
        </div>
      )}
      {editable && (
        <div className="mt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-xl px-4 py-2 text-[13px] font-medium text-fog-300 hover:bg-white/6 hover:text-fog-100 disabled:opacity-40"
          >
            Annulla
          </button>
          <button
            type="button"
            data-testid="cartelle-applica"
            disabled={busy || blocked || running || changed.length === 0}
            onClick={() => void confirm()}
            className="rounded-xl bg-lagoon/90 px-4 py-2 text-[13px] font-semibold text-sea-900 transition-all hover:bg-lagoon disabled:opacity-40"
          >
            Applica
          </button>
        </div>
      )}
    </Modal>
  );
}
