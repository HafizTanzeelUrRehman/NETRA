"""On-demand DNS, TCP reachability, and route diagnostics."""

import asyncio
import ipaddress
import re
import socket
import sys
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from backend.services.auth_service import User, require_admin

router = APIRouter(prefix="/api/diagnostics", tags=["network diagnostics"])
_HOST_LABEL = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")


def _normalize_host(value: str) -> str:
    host = value.strip().rstrip(".")
    if not host or len(host) > 253 or any(ch.isspace() for ch in host):
        raise ValueError("Enter a valid IP address or hostname.")
    try:
        return str(ipaddress.ip_address(host))
    except ValueError:
        try:
            ascii_host = host.encode("idna").decode("ascii")
        except UnicodeError as exc:
            raise ValueError("Enter a valid IP address or hostname.") from exc
        if not all(_HOST_LABEL.fullmatch(label) for label in ascii_host.split(".")):
            raise ValueError("Enter a valid IP address or hostname.")
        return ascii_host


class HostRequest(BaseModel):
    host: str = Field(min_length=1, max_length=253)

    @field_validator("host")
    @classmethod
    def validate_host(cls, value: str) -> str:
        return _normalize_host(value)

# Requests the port
class PortRequest(HostRequest):
    port: int = Field(ge=1, le=65535)


@router.post("/dns")
async def lookup_dns(payload: HostRequest, _admin: User = Depends(require_admin)) -> dict[str, Any]:
    """Resolve a hostname or look up the PTR name for an IP address."""
    try:
        ipaddress.ip_address(payload.host)
    except ValueError:
        try:
            records = await asyncio.wait_for(
                asyncio.to_thread(socket.getaddrinfo, payload.host, None, 0, socket.SOCK_STREAM),
                timeout=5,
            )
            addresses = sorted({record[4][0] for record in records})
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="DNS lookup timed out.") from None
        except socket.gaierror as exc:
            raise HTTPException(status_code=502, detail=f"DNS lookup failed: {exc.strerror or exc}") from exc
        return {"host": payload.host, "kind": "forward", "addresses": addresses}

    try:
        result = await asyncio.wait_for(asyncio.to_thread(socket.gethostbyaddr, payload.host), timeout=5)
        hostname = result[0]
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Reverse DNS lookup timed out.") from None
    except (socket.herror, socket.gaierror):
        hostname = None
    return {"host": payload.host, "kind": "reverse", "hostname": hostname}


@router.post("/tcp")
async def check_tcp_port(payload: PortRequest, _admin: User = Depends(require_admin)) -> dict[str, Any]:
    """Try one bounded TCP connection from the NETRA computer to a target."""
    started = asyncio.get_running_loop().time()
    try:
        _reader, writer = await asyncio.wait_for(asyncio.open_connection(payload.host, payload.port), timeout=3)
        writer.close()
        try:
            await writer.wait_closed()
        except OSError:
            pass
        return {
            "host": payload.host,
            "port": payload.port,
            "open": True,
            "latency_ms": round((asyncio.get_running_loop().time() - started) * 1000, 2),
            "message": "TCP connection succeeded.",
        }
    except asyncio.TimeoutError:
        message = "Connection timed out."
    except OSError as exc:
        message = exc.strerror or str(exc)
    return {
        "host": payload.host,
        "port": payload.port,
        "open": False,
        "latency_ms": round((asyncio.get_running_loop().time() - started) * 1000, 2),
        "message": message,
    }


@router.post("/trace")
async def trace_route(payload: HostRequest, _admin: User = Depends(require_admin)) -> dict[str, Any]:
    """Run a short, non-interactive route trace using the host OS utility."""
    if sys.platform == "win32":
        command = ["tracert.exe", "-d", "-h", "12", "-w", "700", payload.host]
    else:
        command = ["traceroute", "-n", "-m", "12", "-w", "1", payload.host]
    try:
        process = await asyncio.create_subprocess_exec(
            *command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=501, detail="Route trace utility is unavailable on this computer.") from None
    try:
        output, _ = await asyncio.wait_for(process.communicate(), timeout=18)
    except asyncio.TimeoutError:
        process.kill()
        await process.wait()
        raise HTTPException(status_code=504, detail="Route trace exceeded its 18-second time limit.") from None
    lines = [line.strip() for line in output.decode(errors="replace").splitlines() if line.strip()]
    return {
        "host": payload.host,
        "completed": process.returncode == 0,
        "hops": lines[:16],
        "message": "Route trace finished." if process.returncode == 0 else "Route trace finished with network errors.",
    }
