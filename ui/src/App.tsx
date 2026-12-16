import { CircleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Editor } from "./components/Editor";
import { ExportDialog, ExportJobs } from "./components/ExportDialog";
import { FolderSetup } from "./components/Folders";
import { Home } from "./components/Home";
import { LibraryDialogs } from "./components/LibraryDialogs";
import { ModelSetup, offerModels } from "./components/Models";
import { Palco, useFullscreen } from "./components/Palco";
import { Logo, Wordmark } from "./components/Brand";
import { TermsScreen } from "./components/Terms";
import { TitleBar } from "./components/TitleBar";
import { Transport } from "./components/Transport";
import { appConfig, connect } from "./lib/api";
import { mustAcceptTerms, TERMS_KEY } from "./lib/terms";
import { useLibrary } from "./store/library";
import { usePlayer } from "./store/player";

function Splash({ error }: { error: string | null }) {
  return (
    <div className="aurora drag grid h-full place-items-center">
      <div className="flex flex-col items-center gap-6 text-center">
        <div className="animate-[float-slow_4s_ease-in-out_infinite]">
          <Logo className="h-[220px] w-[220px]" />
        </div>
        <Wordmark className="text-3xl text-fog-100" />
        {error ? (
          <div className="no-drag max-w-md rounded-2xl bg-coral/10 px-5 py-4 text-[13px] text-coral ring-1 ring-coral/30">
            <div className="mb-1 font-semibold">Il motore di elaborazione non è partito</div>
            <div className="text-fog-300">{error}</div>
          </div>
        ) : (
          <div className="text-[13px] tracking-wide text-fog-500">
            Avvio del motore di elaborazione…
          </div>
        )}
      </div>
    </div>
  );
}

function Toasts() {
  const { toasts, dismiss } = usePlayer();
  return (
    <div className="pointer-events-none fixed right-6 bottom-[108px] z-50 flex w-[360px] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`glass fade-up pointer-events-auto flex items-start gap-3 rounded-2xl px-4 py-3 text-[13px] shadow-[0_12px_30px_rgba(0,0,0,0.4)] ring-1 ${
            t.kind === "errore" ? "text-coral ring-coral/30" : "text-fog-100 ring-white/10"
          }`}
        >
          {t.kind === "errore" && <CircleAlert size={16} className="mt-0.5 shrink-0" />}
          <span className="flex-1">{t.text}</span>
          <button
            type="button"
            onClick={() => dismiss(t.id)}
            className="text-fog-500 hover:text-fog-100"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<"avvio" | "condizioni" | "cartelle" | "ok" | "errore">(
    "avvio",
  );
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const view = usePlayer((s) => s.view);
  const hasSong = usePlayer((s) => !!s.song);
  const playlistMode = usePlayer((s) => s.playlistMode);
  const [fullscreen] = useFullscreen();

  useEffect(() => {
    let stop: (() => void) | undefined;
    connect()
      .then(({ needsSetup }) => {
        // packaged app: the terms of use come before anything else (folders, models)
        if (mustAcceptTerms(appConfig()?.mode, localStorage.getItem(TERMS_KEY))) {
          setState("condizioni");
          return;
        }
        if (needsSetup) {
          setState("cartelle");
          return;
        }
        setState("ok");
        stop = useLibrary.getState().start();
        void offerModels(); // first start of the packaged app: download the AI models
      })
      .catch((e: Error) => {
        setError(e.message);
        setState("errore");
      });
    return () => stop?.();
  }, [attempt]);

  const retry = () => {
    setState("avvio");
    setAttempt((n) => n + 1);
  };
  if (state === "condizioni") return <TermsScreen onAccept={retry} />;
  if (state === "cartelle") return <FolderSetup onDone={retry} />;
  if (state !== "ok") return <Splash error={error} />;

  return (
    <div className="aurora flex h-full flex-col">
      {!(fullscreen && view === "palco") && <TitleBar />}
      {view === "home" ? <Home /> : view === "palco" ? <Palco /> : <Editor />}
      {hasSong && !playlistMode && <Transport />}
      <LibraryDialogs />
      <ExportDialog />
      <ExportJobs />
      <ModelSetup />
      <Toasts />
    </div>
  );
}
