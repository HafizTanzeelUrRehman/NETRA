# This service calculates interface rates from device counters.
from datetime import datetime
from typing import Optional, Tuple


# Counter limits help detect a 32 bit or 64 bit wrap.
MAX_COUNTER_32 = 4294967296        # 2^32
MAX_COUNTER_64 = 18446744073709551616  # 2^64
HALF_COUNTER_32 = 2147483648       # 2^31


def calculate_bandwidth(
    last_octets: Optional[int],
    current_octets: Optional[int],
    last_time: Optional[datetime],
    current_time: Optional[datetime],
    is_64bit: bool = False
) -> float:
    """
    Calculates interface bandwidth in bits per second (bps) from octet counters.

    Handles:
    - Counter roll-over / wrap-around (32-bit or 64-bit unsigned integer wrap).
    - Device reboots / counter resets (detects negative jump when last value was small).
    - Missing previous baselines or sub-second timestamps.
    - Zero elapsed time (returns 0.0 to prevent division by zero).
    """
    if (
        last_octets is None
        or current_octets is None
        or last_time is None
        or current_time is None
    ):
        return 0.0

    delta_seconds = (current_time - last_time).total_seconds()
    if delta_seconds <= 0.0:
        return 0.0

    delta_octets = current_octets - last_octets

    if delta_octets < 0:
        # Counter wrapped or device rebooted
        if not is_64bit and last_octets > HALF_COUNTER_32:
            # A large previous value usually means the counter wrapped.
            delta_octets = (MAX_COUNTER_32 - last_octets) + current_octets
        elif is_64bit and last_octets > (MAX_COUNTER_64 // 2):
            # A large previous value usually means the wider counter wrapped.
            delta_octets = (MAX_COUNTER_64 - last_octets) + current_octets
        else:
            # Device likely rebooted or counters cleared by admin
            # Reset baseline safely without reporting an anomaly
            return 0.0

    # Convert delta octets (bytes) to bits per second
    bps = (delta_octets * 8.0) / delta_seconds
    return max(0.0, float(bps))


def format_bandwidth(bps: float) -> Tuple[float, str]:
    """Formats bps into human-friendly (value, unit) e.g. (12.5, 'Mbps')."""
    if bps >= 1_000_000_000:
        return round(bps / 1_000_000_000, 2), "Gbps"
    elif bps >= 1_000_000:
        return round(bps / 1_000_000, 2), "Mbps"
    elif bps >= 1_000:
        return round(bps / 1_000, 2), "Kbps"
    return round(bps, 2), "bps"
