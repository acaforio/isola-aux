"""Progress reporting and cancellation shared by every pipeline step."""

from __future__ import annotations

import threading
from collections.abc import Callable


class Cancelled(Exception):
    """Raised inside a step when the user cancels the job."""


class Progress:
    """Maps a step's local 0..1 progress into a global 0..1 range.

    ``callback(fraction, step_name)`` is called on every update.
    """

    def __init__(
        self,
        callback: Callable[[float, str], None] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> None:
        self._callback = callback or (lambda _f, _s: None)
        self.cancel_event = cancel_event or threading.Event()
        self._start = 0.0
        self._span = 1.0
        self._step = ""
        self.value = 0.0

    def step(self, name: str, start: float, end: float) -> Progress:
        self._step, self._start, self._span = name, start, end - start
        self.update(0.0)
        return self

    def update(self, local: float) -> None:
        self.check()
        local = min(max(local, 0.0), 1.0)
        self.value = self._start + self._span * local
        self._callback(self.value, self._step)

    def note(self, label: str) -> None:
        """Shows ``label`` as the step name without moving the bar (e.g. a model download)."""
        self.check()
        self._callback(self.value, label)

    def child(self, start: float, end: float) -> Progress:
        """A Progress for a sub-task mapped onto ``start..end`` of this one's step;
        labels it shows with ``note`` are passed up."""

        def forward(value: float, label: str) -> None:
            self.update(start + (end - start) * value)
            if label:
                self.note(label)

        return Progress(forward, self.cancel_event)

    def check(self) -> None:
        if self.cancel_event.is_set():
            raise Cancelled()
