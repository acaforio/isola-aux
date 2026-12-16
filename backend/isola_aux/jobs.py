"""Background job queue. One worker thread: separation is CPU-bound, so jobs run in series.

Job kinds: "importa" (whole chain for a new source), "analisi" (beats, chords or lyrics
of a song already in the library), "rigenera" (a song started again from its original),
"esporta" (files rendered from one song or a playlist; ``output`` is where they went),
"modelli" (every missing AI model downloaded, ``models.ensure_all``).
Job states: in_coda -> in_corso -> completato | errore | annullato
"""

from __future__ import annotations

import logging
import queue
import threading
import time
import traceback
import uuid
from collections.abc import Callable
from dataclasses import asdict, dataclass, field

from .paths import Paths
from .progress import Cancelled, Progress

log = logging.getLogger(__name__)

# A runner returns the song id, or a dict with "song_id" and/or "output" (a path to show)
Runner = Callable[[str, Paths, Progress, Callable[[str], None]], str | dict]


@dataclass
class Job:
    id: str
    source: str
    kind: str = "importa"
    state: str = "in_coda"
    step: str = ""
    progress: float = 0.0
    song_id: str | None = None
    error: str | None = None
    output: str | None = None
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None

    def public(self) -> dict:
        d = asdict(self)
        d["progress"] = round(self.progress, 4)
        return d


class JobManager:
    def __init__(self, paths: Paths, runner: Runner) -> None:
        self.paths = paths
        self.runner = runner
        self.jobs: dict[str, Job] = {}
        self._cancel: dict[str, threading.Event] = {}
        self._runners: dict[str, Runner] = {}
        self._queue: queue.Queue[str | None] = queue.Queue()
        self._lock = threading.Lock()
        self._changed = threading.Condition(self._lock)
        self._version = 0
        self._thread = threading.Thread(target=self._worker, name="isola-jobs", daemon=True)
        self._thread.start()

    # ---- public API -------------------------------------------------------
    def submit(
        self,
        source: str,
        runner: Runner | None = None,
        kind: str = "importa",
        song_id: str | None = None,
    ) -> Job:
        """Queue a job. ``runner`` overrides the default one (e.g. analysis only)."""
        job = Job(id=uuid.uuid4().hex[:10], source=source, kind=kind, song_id=song_id)
        with self._lock:
            self.jobs[job.id] = job
            self._cancel[job.id] = threading.Event()
            if runner:
                self._runners[job.id] = runner
            self._notify()
        self._queue.put(job.id)
        return job

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            job = self.jobs.get(job_id)
            if not job or job.state not in ("in_coda", "in_corso"):
                return False
            self._cancel[job_id].set()
            if job.state == "in_coda":
                job.state, job.finished = "annullato", time.time()
                self._notify()
        return True

    def active(self, kind: str, song_id: str) -> Job | None:
        """A queued or running job of this kind for this song, if any."""
        with self._lock:
            for j in self.jobs.values():
                if j.kind == kind and j.song_id == song_id and j.state in ("in_coda", "in_corso"):
                    return j
        return None

    def cancel_song(self, song_id: str, timeout: float = 30.0) -> bool:
        """Cancel every queued or running job of a song and wait until none is running.
        Returns False if one is still running after ``timeout`` seconds."""
        with self._lock:
            ids = [
                j.id
                for j in self.jobs.values()
                if j.song_id == song_id and j.state in ("in_coda", "in_corso")
            ]
        for job_id in ids:
            self.cancel(job_id)
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self._lock:
                if not any(self.jobs[i].state == "in_corso" for i in ids):
                    return True
            time.sleep(0.05)
        return False

    def busy(self, song_id: str) -> Job | None:
        """Any queued or running job of this song."""
        with self._lock:
            for j in self.jobs.values():
                if j.song_id == song_id and j.state in ("in_coda", "in_corso"):
                    return j
        return None

    def get(self, job_id: str) -> Job | None:
        return self.jobs.get(job_id)

    def list(self) -> list[dict]:
        with self._lock:
            return [j.public() for j in sorted(self.jobs.values(), key=lambda j: j.created)]

    def wait_change(self, last_version: int, timeout: float = 15.0) -> int:
        """Block until something changes (for SSE). Returns the new version."""
        with self._changed:
            self._changed.wait_for(lambda: self._version != last_version, timeout=timeout)
            return self._version

    def wait_idle(self, timeout: float = 600.0) -> None:
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self._lock:
                if all(j.state not in ("in_coda", "in_corso") for j in self.jobs.values()):
                    return
            time.sleep(0.05)
        raise TimeoutError("job non terminati")

    def shutdown(self) -> None:
        for ev in self._cancel.values():
            ev.set()
        self._queue.put(None)
        self._thread.join(timeout=10)

    # ---- internals --------------------------------------------------------
    def _notify(self) -> None:  # caller holds the lock
        self._version += 1
        self._changed.notify_all()

    def _update(self, job: Job, **changes) -> None:
        with self._lock:
            for k, v in changes.items():
                setattr(job, k, v)
            self._notify()

    def _worker(self) -> None:
        while True:
            job_id = self._queue.get()
            if job_id is None:
                return
            job = self.jobs[job_id]
            cancel = self._cancel[job_id]
            if job.state == "annullato":
                continue
            self._update(job, state="in_corso", started=time.time())

            last = [0.0]

            def on_progress(value: float, step: str, job=job, last=last) -> None:
                # throttle notifications to ~2% steps or step changes
                if step != job.step or value - last[0] >= 0.02 or value >= 1.0:
                    last[0] = value
                    self._update(job, progress=value, step=step)

            progress = Progress(on_progress, cancel)
            runner = self._runners.pop(job_id, self.runner)
            try:
                result = runner(
                    job.source,
                    self.paths,
                    progress,
                    lambda sid, job=job: self._update(job, song_id=sid),
                )
                done = result if isinstance(result, dict) else {"song_id": result}
                self._update(
                    job,
                    state="completato",
                    song_id=done.get("song_id", job.song_id),
                    output=done.get("output"),
                    progress=1.0,
                    finished=time.time(),
                )
            except Cancelled:
                self._update(job, state="annullato", finished=time.time())
                log.info("job %s annullato", job.id)
            except Exception as exc:  # report every failure to the UI
                log.error("job %s fallito: %s\n%s", job.id, exc, traceback.format_exc())
                self._update(job, state="errore", error=str(exc), finished=time.time())
