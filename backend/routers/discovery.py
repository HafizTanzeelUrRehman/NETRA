"""User-triggered, bounded subnet reachability discovery."""
# This module checks a subnet for reachable devices.

import asyncio
import ipaddress
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, field_validator
from sqlalchemy.orm import Session

from backend import models
from backend.database import get_db
from backend.services.auth_service import User, require_admin
from backend.services.ping import execute_ping

router = APIRouter(prefix="/api/discovery", tags=["discovery"])
MAX_HOSTS = 1022


# Checks the subnet range supplied for a discovery scan.
class SubnetScanRequest(BaseModel):
    cidr: str

    # Yahan subnet value ko save karne se pehle check karte hain.
    @field_validator("cidr")
    @classmethod
    def validate_cidr(cls, value: str) -> str:
        try:
            network = ipaddress.ip_network(value.strip(), strict=True)
        except ValueError as exc:
            raise ValueError("Enter a valid IPv4 network, for example 192.168.1.0/24.") from exc
        if network.version != 4 or not network.is_private or network.is_loopback or network.is_link_local:
            raise ValueError("Subnet discovery is limited to private IPv4 networks.")
        if network.num_addresses - 2 > MAX_HOSTS:
            raise ValueError("Choose a subnet with 1,022 or fewer usable addresses (usually /22 or smaller). ")
        if network.prefixlen > 30:
            raise ValueError("Choose a subnet with at least two usable host addresses.")
        return str(network)


@router.post("/subnets/scan")
async def scan_private_subnet(
    payload: SubnetScanRequest,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    """Ping candidate hosts only after an explicit scan request; never auto-register them."""
    network = ipaddress.ip_network(payload.cidr)
    addresses = [str(address) for address in network.hosts()]
    registered = {}
    for offset in range(0, len(addresses), 400):
        batch = addresses[offset:offset + 400]
        registered.update({
            ip: (name, kind)
            for ip, name, kind in db.query(models.Device.ip_address, models.Device.name, models.Device.device_type)
            .filter(models.Device.ip_address.in_(batch))
            .all()
        })
    semaphore = asyncio.Semaphore(48)

    # Pings the address and returns details for a reachable device.
    async def check(address: str) -> dict[str, Any] | None:
        status, latency, _details = await execute_ping(address, timeout_seconds=0.45, semaphore=semaphore)
        if status != "ONLINE":
            return None
        existing = registered.get(address)
        return {
            "ip_address": address,
            "latency_ms": latency,
            "registered": bool(existing),
            "name": existing[0] if existing else f"Host-{address.rsplit('.', 1)[-1]}",
            "device_type": existing[1] if existing else "Computer",
        }

    results = await asyncio.gather(*(check(address) for address in addresses), return_exceptions=True)
    hosts = [item for item in results if isinstance(item, dict)]
    return {
        "cidr": str(network),
        "scanned": len(addresses),
        "reachable": len(hosts),
        "hosts": sorted(hosts, key=lambda item: ipaddress.IPv4Address(item["ip_address"])),
    }
