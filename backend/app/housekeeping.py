"""Things to do every hour while mtgDB stays open."""

import logging
import threading
from collections.abc import Callable

from . import backup, catalog, db, prices

log = logging.getLogger("uvicorn.error")
EVERY = 3600


def _tidy() -> None:
    catalog.update_if_stale()
    backup.save_if_changed()
    conn = db.connect()
    try:
        with conn:
            prices.record(conn)  # Cards added since the last price update.
    finally:
        conn.close()


def start() -> Callable[[], None]:
    """Returns the function that ends it."""
    closing = threading.Event()

    def loop() -> None:
        while not closing.wait(EVERY):
            try:
                _tidy()
            except Exception:  # Try again in an hour.
                log.exception("Housekeeping failed")

    worker = threading.Thread(target=loop, daemon=True)
    worker.start()

    def stop() -> None:
        closing.set()
        worker.join(timeout=30)

    return stop
