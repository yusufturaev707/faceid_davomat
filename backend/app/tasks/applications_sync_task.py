"""Celery task: to'lovni qaytarish arizalarini biriktirish (`services/applications_sync.py`).

Faqat admin «Arizalarni biriktirish» tugmasi orqali ishga tushadi
(`POST /test-sessions/{id}/applications-sync`) — talabgorlar yuklangandan
keyin. Talabgorlarni yuklash jarayoni bu task'ni chaqirmaydi va arizalarga
aloqasi yo'q. Bir sessiya uchun bir vaqtda bitta oqim (Redis lock).
"""

import logging
import uuid

from app.celery_app import celery_app
from app.db.session import SessionLocal
from app.services.applications_sync import (
    LOCK_TTL,
    ApplicationsSyncError,
    acquire_lock,
    mark_sync_failed,
    release_lock,
    sync_session_applications,
)

logger = logging.getLogger("faceid.tasks.applications_sync")


@celery_app.task(
    bind=True,
    max_retries=0,
    name="tasks.sync_applications",
    queue="storage",
    time_limit=LOCK_TTL,
    soft_time_limit=LOCK_TTL - 120,
)
def sync_applications_task(self, session_id: int, triggered_by: str | None = None) -> dict:
    token = str(uuid.uuid4())
    if not acquire_lock(session_id, token):
        logger.warning("Session #%d: arizalar allaqachon biriktirilmoqda — o'tkazildi", session_id)
        return {"status": "skipped"}

    db = SessionLocal()
    try:
        state = sync_session_applications(db, session_id, triggered_by=triggered_by)
        return {"status": state["status"], "totals": state["totals"]}
    except ApplicationsSyncError as e:
        mark_sync_failed(session_id, e.message)
        return {"status": "error", "message": e.message}
    except Exception as e:  # noqa: BLE001
        logger.exception("Session #%d: arizalarni biriktirishda kutilmagan xatolik", session_id)
        mark_sync_failed(session_id, f"Kutilmagan xatolik: {e}")
        return {"status": "error", "message": str(e)}
    finally:
        db.close()
        release_lock(session_id, token)
