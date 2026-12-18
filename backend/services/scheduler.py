# This service runs the regular monitoring and backup jobs.
import asyncio
import logging
import os
from backend.database import SessionLocal
from backend import models, crud
from backend.services.ping import execute_ping

logger = logging.getLogger("netra.scheduler")


def _monitoring_interval() -> int:
    try:
        value = int(os.getenv("NETRA_PING_INTERVAL_SECONDS", "30"))
    except ValueError:
        return 30
    return value if 1 <= value <= 3600 else 30


# Runs recurring device checks and backup jobs.
class MonitoringScheduler:
    # Sets the check interval and stores the background task handles.
    def __init__(self, interval_seconds: int = 30):
        self.interval_seconds = interval_seconds
        self._task: asyncio.Task = None
        self._backup_task: asyncio.Task = None
        self._running = False

    async def _ping_and_record(self, device_id: int, ip_address: str):
        """Pings a single device and records the result to SQLite."""
        status, latency_ms, details = await execute_ping(ip_address)

        # Database session for writing the result
        db = SessionLocal()
        try:
            crud.add_monitoring_log(
                db=db,
                device_id=device_id,
                status=status,
                latency_ms=latency_ms,
                details=details
            )
        except Exception as e:
            logger.error(f"Failed to record ping for device {device_id} ({ip_address}): {e}")
        finally:
            db.close()

    async def _run_monitoring_cycle(self):
        """Fetches all monitored devices and checks them concurrently."""
        db = SessionLocal()
        devices_to_check = []
        try:
            # Query only devices where monitoring is enabled
            devices = (
                db.query(models.Device)
                .filter(models.Device.monitoring_enabled.is_(True))
                .all()
            )
            devices_to_check = [(d.id, d.ip_address) for d in devices]
        except Exception as e:
            logger.error(f"Error querying devices for monitoring: {e}")
        finally:
            db.close()

        if not devices_to_check:
            from backend.services.alert_delivery import dispatch_pending_alert_deliveries
            await dispatch_pending_alert_deliveries()
            return

        # Execute concurrent ping tasks for all eligible devices
        tasks = [
            self._ping_and_record(dev_id, ip)
            for dev_id, ip in devices_to_check
        ]
        await asyncio.gather(*tasks, return_exceptions=True)

        # Run fault and anomaly evaluation to update alerts
        db_eval = SessionLocal()
        try:
            from backend.services.fault_service import evaluate_all_network_faults
            evaluate_all_network_faults(db_eval, auto_generate_alerts=True)
        except Exception as e:
            logger.debug(f"Fault evaluation cycle error: {e}")
        finally:
            db_eval.close()

        from backend.services.alert_delivery import dispatch_pending_alert_deliveries
        await dispatch_pending_alert_deliveries()

    async def _backup_loop(self):
        """Run potentially slow SSH reads independently from ICMP polling."""
        while self._running:
            try:
                from backend.services.ssh_config_backup import run_due_ssh_backups
                await run_due_ssh_backups()
            except Exception:
                logger.exception("Unexpected scheduled SSH backup cycle error")
            try:
                await asyncio.sleep(60)
            except asyncio.CancelledError:
                break

    # Repeats the monitoring cycle until the service shuts down.
    async def _loop(self):
        logger.info(f"NETRA ICMP Monitoring Scheduler started (interval={self.interval_seconds}s).")
        while self._running:
            try:
                await self._run_monitoring_cycle()
            except Exception as e:
                logger.error(f"Unexpected error in monitoring cycle: {e}")

            # Wait for next interval or early exit
            try:
                await asyncio.sleep(self.interval_seconds)
            except asyncio.CancelledError:
                break
        logger.info("NETRA ICMP Monitoring Scheduler stopped.")

    # Starts the monitoring and backup jobs in the running event loop.
    def start(self):
        if self._running:
            return
        self._running = True
        self._task = asyncio.create_task(self._loop())
        self._backup_task = asyncio.create_task(self._backup_loop())

    # Cancels active jobs and clears their saved task handles.
    async def stop(self):
        if not self._running:
            return
        self._running = False
        for task in (self._task, self._backup_task):
            if task:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
        self._task = None
        self._backup_task = None


# Global scheduler instance
scheduler = MonitoringScheduler(interval_seconds=_monitoring_interval())
