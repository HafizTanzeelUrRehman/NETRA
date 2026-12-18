# This service checks device reachability without blocking the API.
import asyncio
import os
import platform
import re
from typing import Tuple, Optional


def _positive_int_setting(name: str, default: int, maximum: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError:
        return default
    return value if 1 <= value <= maximum else default


def _timeout_setting() -> float:
    try:
        value = float(os.getenv("NETRA_PING_TIMEOUT_SECONDS", "1.0"))
    except ValueError:
        return 1.0
    return value if 0.1 <= value <= 30 else 1.0


# Concurrency limit to prevent socket exhaustion and excessive subprocesses
MAX_CONCURRENT_PINGS = _positive_int_setting("NETRA_PING_CONCURRENCY", 15, 256)
DEFAULT_PING_TIMEOUT_SECONDS = _timeout_setting()
_ping_semaphore = asyncio.Semaphore(MAX_CONCURRENT_PINGS)


async def execute_ping(
    ip_address: str,
    timeout_seconds: float = DEFAULT_PING_TIMEOUT_SECONDS,
    semaphore: Optional[asyncio.Semaphore] = None,
) -> Tuple[str, Optional[float], str]:
    """
    Executes an asynchronous ICMP ping subprocess safely without shell=True.
    Returns:
        (status, latency_ms, details)
        status: 'ONLINE' or 'UNREACHABLE'
        latency_ms: float latency in milliseconds or None
        details: human-readable diagnostic description
    """
    system = platform.system().lower()

    if system == "windows":
        # Windows n flag sends one echo request.
        # Windows w flag sets the timeout in milliseconds.
        timeout_ms = int(timeout_seconds * 1000)
        cmd_args = ["ping", "-n", "1", "-w", str(timeout_ms), ip_address]
    else:
        # Linux / Unix
        # Unix c flag sends one packet.
        # Unix W flag sets the timeout in seconds.
        timeout_int = max(1, int(timeout_seconds))
        cmd_args = ["ping", "-c", "1", "-W", str(timeout_int), ip_address]

    async with (semaphore or _ping_semaphore):
        try:
            process = await asyncio.create_subprocess_exec(
                *cmd_args,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )

            # Allow an extra 0.5s margin for process startup and cleanup
            try:
                stdout_data, stderr_data = await asyncio.wait_for(
                    process.communicate(),
                    timeout=timeout_seconds + 0.8
                )
            except asyncio.TimeoutError:
                try:
                    process.kill()
                    await process.wait()
                except Exception:
                    pass
                return "UNREACHABLE", None, "Ping timed out (no ICMP reply within 1.0s)"

            stdout = stdout_data.decode("utf-8", errors="replace")
            stderr = stderr_data.decode("utf-8", errors="replace")

            # Check process return code and contents
            if process.returncode == 0:
                # Parsing latency
                latency_ms = None
                # Check for "time<1ms" or "time=12ms"
                match = re.search(r"time[=<]([0-9.]+)\s*ms", stdout, re.IGNORECASE)
                if match:
                    val = match.group(1)
                    if "<" in match.group(0):
                        latency_ms = 0.5  # This value stands for a reply under one millisecond.
                    else:
                        latency_ms = float(val)
                else:
                    # Linux rtt line: rtt min/avg/max/mdev = 0.045/0.045/0.045/0.000 ms
                    rtt_match = re.search(r"=\s*[0-9.]+/([0-9.]+)/", stdout)
                    if rtt_match:
                        latency_ms = float(rtt_match.group(1))
                    else:
                        # Windows Average line: Average = 12ms
                        avg_match = re.search(r"Average\s*=\s*([0-9.]+)ms", stdout, re.IGNORECASE)
                        if avg_match:
                            latency_ms = float(avg_match.group(1))

                # Handle Windows localized or unexpected 0 return code but "Destination host unreachable"
                if "unreachable" in stdout.lower() or "timed out" in stdout.lower():
                    return "UNREACHABLE", None, "Host reported unreachable or request timed out"

                latency_str = f"{latency_ms:.2f}ms" if latency_ms is not None else "<1ms"
                return "ONLINE", latency_ms, f"Echo reply received ({latency_str})"

            else:
                # Returncode != 0
                if "timed out" in stdout.lower():
                    details = "Request timed out (ICMP echo reply not received)"
                elif "unreachable" in stdout.lower():
                    details = "Destination host unreachable"
                elif "could not find host" in stdout.lower() or "unknown host" in stderr.lower():
                    details = "Invalid or unresolvable network address"
                else:
                    details = "ICMP echo failed (host may be unreachable or dropping ICMP)"

                return "UNREACHABLE", None, details

        except Exception as exc:
            return "UNREACHABLE", None, f"Execution exception: {str(exc)}"
