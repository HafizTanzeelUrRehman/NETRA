# This service reads system interface and neighbor data from devices.
import os
import asyncio
import logging
from typing import Dict, List, Optional, Tuple, Any
from datetime import datetime

from pysnmp.hlapi.asyncio import (
    SnmpEngine,
    CommunityData,
    UsmUserData,
    UdpTransportTarget,
    ContextData,
    ObjectType,
    ObjectIdentity,
    get_cmd,
    walk_cmd,
    usmHMACMD5AuthProtocol,
    usmHMACSHAAuthProtocol,
    usmDESPrivProtocol,
    usmAesCfb128Protocol,
)

logger = logging.getLogger("netra.snmp")

# Concurrency semaphore for SNMP polling
MAX_CONCURRENT_SNMP = 10
_snmp_semaphore = asyncio.Semaphore(MAX_CONCURRENT_SNMP)

# Standard MIB OIDs
OID_SYS_DESCR = "1.3.6.1.2.1.1.1.0"
OID_SYS_OBJECT_ID = "1.3.6.1.2.1.1.2.0"
OID_SYS_UPTIME = "1.3.6.1.2.1.1.3.0"
OID_SYS_NAME = "1.3.6.1.2.1.1.5.0"
OID_SYS_LOCATION = "1.3.6.1.2.1.1.6.0"

# Interfaces MIB (ifTable and ifXTable)
OID_IF_TABLE = "1.3.6.1.2.1.2.2.1"
OID_IF_DESCR = "1.3.6.1.2.1.2.2.1.2"
OID_IF_TYPE = "1.3.6.1.2.1.2.2.1.3"
OID_IF_SPEED = "1.3.6.1.2.1.2.2.1.5"
OID_IF_ADMIN_STATUS = "1.3.6.1.2.1.2.2.1.7"
OID_IF_OPER_STATUS = "1.3.6.1.2.1.2.2.1.8"
OID_IF_IN_OCTETS = "1.3.6.1.2.1.2.2.1.10"
OID_IF_OUT_OCTETS = "1.3.6.1.2.1.2.2.1.16"

OID_IF_NAME = "1.3.6.1.2.1.31.1.1.1.1"
OID_IF_HC_IN_OCTETS = "1.3.6.1.2.1.31.1.1.1.6"
OID_IF_HC_OUT_OCTETS = "1.3.6.1.2.1.31.1.1.1.10"
OID_IF_HIGH_SPEED = "1.3.6.1.2.1.31.1.1.1.15"

# CPU Utilization OIDs
OID_HR_PROCESSOR_LOAD = "1.3.6.1.2.1.25.3.3.1.2"  # Host Resources MIB (table)
OID_CISCO_CPU_5MIN = "1.3.6.1.4.1.9.9.109.1.1.1.1.8.1"  # Cisco CPU average from the last five minutes.
OID_UCD_CPU_IDLE = "1.3.6.1.4.1.2021.11.11.0"  # UCD CPU idle value can be subtracted from 100 to get load.

# Memory Utilization OIDs
OID_HR_STORAGE_TABLE = "1.3.6.1.2.1.25.2.3.1"
OID_HR_STORAGE_TYPE = "1.3.6.1.2.1.25.2.3.1.2"
OID_HR_STORAGE_UNITS = "1.3.6.1.2.1.25.2.3.1.4"
OID_HR_STORAGE_SIZE = "1.3.6.1.2.1.25.2.3.1.5"
OID_HR_STORAGE_USED = "1.3.6.1.2.1.25.2.3.1.6"
OID_HR_STORAGE_DESCR = "1.3.6.1.2.1.25.2.3.1.3"
OID_HR_STORAGE_RAM_TYPE = "1.3.6.1.2.1.25.2.1.2"

OID_UCD_MEM_TOTAL = "1.3.6.1.4.1.2021.4.5.0"
OID_UCD_MEM_AVAIL = "1.3.6.1.4.1.2021.4.6.0"

# LLDP MIB
OID_LLDP_REM_TABLE = "1.0.8802.1.1.2.1.4.1.1"
OID_LLDP_REM_CHASSIS_ID = "1.0.8802.1.1.2.1.4.1.1.5"
OID_LLDP_REM_PORT_ID = "1.0.8802.1.1.2.1.4.1.1.7"
OID_LLDP_REM_PORT_DESC = "1.0.8802.1.1.2.1.4.1.1.8"
OID_LLDP_REM_SYS_NAME = "1.0.8802.1.1.2.1.4.1.1.9"

# CDP MIB
OID_CDP_CACHE_TABLE = "1.3.6.1.4.1.9.9.23.1.2.1.1"
OID_CDP_CACHE_ADDRESS = "1.3.6.1.4.1.9.9.23.1.2.1.1.4"
OID_CDP_CACHE_DEVICE_ID = "1.3.6.1.4.1.9.9.23.1.2.1.1.6"
OID_CDP_CACHE_DEVICE_PORT = "1.3.6.1.4.1.9.9.23.1.2.1.1.7"


# Returns the configured default SNMP community.
def get_default_snmp_community() -> str:
    return os.environ.get("NETRA_SNMP_COMMUNITY", "public")


# Returns the configured default SNMP timeout.
def get_default_snmp_timeout() -> float:
    try:
        return float(os.environ.get("NETRA_SNMP_TIMEOUT", "2.0"))
    except ValueError:
        return 2.0


# Returns the configured default SNMP retry count.
def get_default_snmp_retries() -> int:
    try:
        return int(os.environ.get("NETRA_SNMP_RETRIES", "1"))
    except ValueError:
        return 1


class SnmpPoller:
    """Handles asynchronous SNMPv2c and SNMPv3 polling for network devices."""

    # Creates the semaphore that limits concurrent SNMP requests.
    def __init__(self):
        self.engine = SnmpEngine()

    # Builds v2c or v3 credentials from the device settings.
    def _build_auth_data(self, device) -> Any:
        version = getattr(device, "snmp_version", "v2c").lower()

        if version == "v3":
            user = getattr(device, "snmp_v3_user", None) or os.environ.get("NETRA_SNMPV3_USER", "netra_admin")
            auth_key = getattr(device, "snmp_v3_auth_key", None) or os.environ.get("NETRA_SNMPV3_AUTH_KEY")
            priv_key = getattr(device, "snmp_v3_priv_key", None) or os.environ.get("NETRA_SNMPV3_PRIV_KEY")
            auth_proto = getattr(device, "snmp_v3_auth_proto", "SHA").upper()
            priv_proto = getattr(device, "snmp_v3_priv_proto", "AES").upper()

            auth_protocol = usmHMACSHAAuthProtocol if auth_proto == "SHA" else usmHMACMD5AuthProtocol
            priv_protocol = usmAesCfb128Protocol if priv_proto == "AES" else usmDESPrivProtocol

            if auth_key and priv_key:
                return UsmUserData(
                    user,
                    authKey=auth_key,
                    privKey=priv_key,
                    authProtocol=auth_protocol,
                    privProtocol=priv_protocol
                )
            elif auth_key:
                return UsmUserData(user, authKey=auth_key, authProtocol=auth_protocol)
            else:
                return UsmUserData(user)
        else:
            # SNMPv2c
            community = getattr(device, "snmp_community", None) or get_default_snmp_community()
            return CommunityData(community, mpModel=1)

    async def get_scalar_oids(
        self,
        ip_address: str,
        port: int,
        auth_data: Any,
        oids: List[str],
        timeout: float = 2.0,
        retries: int = 1
    ) -> Tuple[Optional[Dict[str, Any]], str, Optional[str]]:
        """
        Retrieves multiple scalar OIDs in a single SNMP GET.
        Returns (results_dict, status, error_message).
        """
        async with _snmp_semaphore:
            try:
                transport = await UdpTransportTarget.create((ip_address, port), timeout=timeout, retries=retries)
                var_binds = [ObjectType(ObjectIdentity(oid)) for oid in oids]

                error_indication, error_status, error_index, var_binds_res = await get_cmd(
                    self.engine,
                    auth_data,
                    transport,
                    ContextData(),
                    *var_binds
                )

                if error_indication:
                    err_str = str(error_indication)
                    status = "TIMEOUT" if "timeout" in err_str.lower() else "ERROR"
                    if "authorization" in err_str.lower() or "authentication" in err_str.lower():
                        status = "AUTH_ERROR"
                    return None, status, err_str

                if error_status:
                    return None, "ERROR", f"{error_status.prettyPrint()} at {error_index}"

                results = {}
                for oid_obj, val_obj in var_binds_res:
                    oid_str = str(oid_obj)
                    # Check for NoSuchObject or NoSuchInstance
                    val_str = str(val_obj)
                    if "No Such" in val_str:
                        results[oid_str] = None
                    else:
                        results[oid_str] = val_obj

                return results, "SUCCESS", None

            except Exception as e:
                return None, "ERROR", str(e)

    async def walk_subtree(
        self,
        ip_address: str,
        port: int,
        auth_data: Any,
        root_oid: str,
        timeout: float = 2.5,
        retries: int = 1
    ) -> Tuple[Dict[str, Any], str, Optional[str]]:
        """
        Walks an SNMP table subtree.
        Returns (oid_value_dict, status, error_message).
        """
        results = {}
        async with _snmp_semaphore:
            try:
                transport = await UdpTransportTarget.create((ip_address, port), timeout=timeout, retries=retries)

                async for error_indication, error_status, error_index, var_binds in walk_cmd(
                    self.engine,
                    auth_data,
                    transport,
                    ContextData(),
                    ObjectType(ObjectIdentity(root_oid)),
                    lexicographicMode=False
                ):
                    if error_indication:
                        return results, "TIMEOUT" if "timeout" in str(error_indication).lower() else "ERROR", str(error_indication)
                    if error_status:
                        return results, "ERROR", f"{error_status.prettyPrint()}"

                    for oid_obj, val_obj in var_binds:
                        val_str = str(val_obj)
                        if "No Such" not in val_str:
                            results[str(oid_obj)] = val_obj

                return results, "SUCCESS", None
            except Exception as e:
                return results, "ERROR", str(e)

    async def collect_metrics(self, device) -> Dict[str, Any]:
        """
        Performs a full SNMP poll for system details, interfaces, CPU, and memory.
        Returns a normalized dictionary.
        """
        port = getattr(device, "snmp_port", 161) or 161
        timeout = get_default_snmp_timeout()
        retries = get_default_snmp_retries()
        auth_data = self._build_auth_data(device)

        result: Dict[str, Any] = {
            "device_id": device.id,
            "system_name": None,
            "system_description": None,
            "uptime_seconds": None,
            "cpu_percent": None,
            "memory_percent": None,
            "memory_used_bytes": None,
            "memory_total_bytes": None,
            "is_cpu_supported": False,
            "is_memory_supported": False,
            "interfaces": [],
            "status": "SUCCESS",
            "error_message": None,
            "collected_at": datetime.utcnow()
        }

        # 1. Fetch System Scalars
        scalar_oids = [
            OID_SYS_DESCR,
            OID_SYS_UPTIME,
            OID_SYS_NAME,
            OID_SYS_LOCATION,
            OID_CISCO_CPU_5MIN,
            OID_UCD_CPU_IDLE,
            OID_UCD_MEM_TOTAL,
            OID_UCD_MEM_AVAIL
        ]

        scalars, status, err = await self.get_scalar_oids(
            device.ip_address,
            port,
            auth_data,
            scalar_oids,
            timeout=timeout,
            retries=retries
        )

        if not scalars:
            result["status"] = status
            result["error_message"] = err or "SNMP communication failed."
            return result

        # System info parsing
        if scalars.get(OID_SYS_NAME):
            result["system_name"] = str(scalars[OID_SYS_NAME])
        if scalars.get(OID_SYS_DESCR):
            result["system_description"] = str(scalars[OID_SYS_DESCR])
        if scalars.get(OID_SYS_UPTIME) is not None:
            # sysUpTime is in TimeTicks (hundredths of a second)
            try:
                ticks = int(scalars[OID_SYS_UPTIME])
                result["uptime_seconds"] = ticks // 100
            except (ValueError, TypeError):
                result["uptime_seconds"] = None

        # 2. Read CPU values from Cisco or UCD counters.
        if scalars.get(OID_CISCO_CPU_5MIN) is not None:
            try:
                result["cpu_percent"] = float(scalars[OID_CISCO_CPU_5MIN])
                result["is_cpu_supported"] = True
            except (ValueError, TypeError):
                pass
        elif scalars.get(OID_UCD_CPU_IDLE) is not None:
            try:
                idle = float(scalars[OID_UCD_CPU_IDLE])
                result["cpu_percent"] = max(0.0, min(100.0, 100.0 - idle))
                result["is_cpu_supported"] = True
            except (ValueError, TypeError):
                pass

        # 3. Read memory values from UCD counters.
        if (
            scalars.get(OID_UCD_MEM_TOTAL) is not None
            and scalars.get(OID_UCD_MEM_AVAIL) is not None
        ):
            try:
                total_kb = float(scalars[OID_UCD_MEM_TOTAL])
                avail_kb = float(scalars[OID_UCD_MEM_AVAIL])
                if total_kb > 0:
                    used_kb = total_kb - avail_kb
                    result["memory_total_bytes"] = int(total_kb * 1024)
                    result["memory_used_bytes"] = int(used_kb * 1024)
                    result["memory_percent"] = round((used_kb / total_kb) * 100.0, 2)
                    result["is_memory_supported"] = True
            except (ValueError, TypeError):
                pass

        # 4. Host Resources MIB CPU Walk if not yet found
        if not result["is_cpu_supported"]:
            hr_cpu, _, _ = await self.walk_subtree(
                device.ip_address,
                port,
                auth_data,
                OID_HR_PROCESSOR_LOAD,
                timeout=timeout,
                retries=retries
            )
            if hr_cpu:
                load_vals = []
                for val in hr_cpu.values():
                    try:
                        load_vals.append(float(val))
                    except (ValueError, TypeError):
                        pass
                if load_vals:
                    result["cpu_percent"] = round(sum(load_vals) / len(load_vals), 2)
                    result["is_cpu_supported"] = True

        # 5. Host Resources MIB Storage (RAM) Walk if memory not yet found
        if not result["is_memory_supported"]:
            hr_storage, _, _ = await self.walk_subtree(
                device.ip_address,
                port,
                auth_data,
                OID_HR_STORAGE_TABLE,
                timeout=timeout,
                retries=retries
            )
            if hr_storage:
                # Group by storage index: hrStorageIndex is the last digit in OID
                indices = set()
                for oid_k in hr_storage.keys():
                    parts = oid_k.split(".")
                    if parts:
                        indices.add(parts[-1])

                for idx in indices:
                    st_type_oid = f"{OID_HR_STORAGE_TYPE}.{idx}"
                    st_units_oid = f"{OID_HR_STORAGE_UNITS}.{idx}"
                    st_size_oid = f"{OID_HR_STORAGE_SIZE}.{idx}"
                    st_used_oid = f"{OID_HR_STORAGE_USED}.{idx}"

                    st_type = str(hr_storage.get(st_type_oid, ""))
                    # Check if type matches hrStorageRam or similar
                    if "hrStorageRam" in st_type or "1.3.6.1.2.1.25.2.1.2" in st_type or (not result["is_memory_supported"] and "Physical memory" in str(hr_storage.get(f"{OID_HR_STORAGE_DESCR}.{idx}", ""))):
                        try:
                            units = int(hr_storage.get(st_units_oid, 1024))
                            size = int(hr_storage.get(st_size_oid, 0))
                            used = int(hr_storage.get(st_used_oid, 0))
                            if size > 0:
                                total_b = size * units
                                used_b = used * units
                                result["memory_total_bytes"] = total_b
                                result["memory_used_bytes"] = used_b
                                result["memory_percent"] = round((used_b / total_b) * 100.0, 2)
                                result["is_memory_supported"] = True
                                break
                        except (ValueError, TypeError):
                            pass

        # 6. Walk Network Interfaces (ifTable and ifXTable)
        if_data, _, _ = await self.walk_subtree(
            device.ip_address,
            port,
            auth_data,
            "1.3.6.1.2.1.2.2.1",
            timeout=timeout + 1.0,
            retries=retries
        )

        if_indices = set()
        for oid_k in if_data.keys():
            parts = oid_k.split(".")
            if parts:
                try:
                    if_indices.add(int(parts[-1]))
                except ValueError:
                    pass

        interfaces = []
        for idx in sorted(if_indices):
            descr = str(if_data.get(f"{OID_IF_DESCR}.{idx}", f"if{idx}"))
            admin_num = int(if_data.get(f"{OID_IF_ADMIN_STATUS}.{idx}", 1))
            oper_num = int(if_data.get(f"{OID_IF_OPER_STATUS}.{idx}", 4))
            speed = int(if_data.get(f"{OID_IF_SPEED}.{idx}", 0))
            in_octets = int(if_data.get(f"{OID_IF_IN_OCTETS}.{idx}", 0))
            out_octets = int(if_data.get(f"{OID_IF_OUT_OCTETS}.{idx}", 0))

            admin_status = "UP" if admin_num == 1 else "DOWN"
            oper_status = "UP" if oper_num == 1 else "DOWN" if oper_num == 2 else "UNKNOWN"

            interfaces.append({
                "if_index": idx,
                "name": descr,
                "description": descr,
                "if_type": str(if_data.get(f"{OID_IF_TYPE}.{idx}", "ethernetCsmacd")),
                "speed_bps": speed,
                "admin_status": admin_status,
                "oper_status": oper_status,
                "in_octets": in_octets,
                "out_octets": out_octets,
            })

        result["interfaces"] = interfaces
        return result

    async def discover_topology_neighbors(self, device) -> List[Dict[str, Any]]:
        """
        Discovers neighbor devices via SNMP LLDP (lldpRemTable) and CDP (cdpCacheTable).
        Returns list of discovered neighbor dictionaries:
        [{ remote_name, remote_ip, remote_port, local_port, protocol }]
        """
        port = getattr(device, "snmp_port", 161) or 161
        timeout = get_default_snmp_timeout()
        retries = get_default_snmp_retries()
        auth_data = self._build_auth_data(device)

        neighbors: List[Dict[str, Any]] = []

        # 1. Walk LLDP Table (802.1AB)
        lldp_data, _, _ = await self.walk_subtree(
            device.ip_address,
            port,
            auth_data,
            OID_LLDP_REM_TABLE,
            timeout=timeout,
            retries=retries
        )

        if lldp_data:
            # Group entries by remote index
            # OID pattern: 1.0.8802.1.1.2.1.4.1.1.<field>.<timeMark>.<localPortNum>.<remIndex>
            for oid_k, val in lldp_data.items():
                if OID_LLDP_REM_SYS_NAME in oid_k:
                    rem_sys_name = str(val).strip()
                    if rem_sys_name:
                        # Extract suffix to find port id and port desc
                        suffix = oid_k.replace(f"{OID_LLDP_REM_SYS_NAME}.", "")
                        port_id = str(lldp_data.get(f"{OID_LLDP_REM_PORT_ID}.{suffix}", "unknown"))
                        port_desc = str(lldp_data.get(f"{OID_LLDP_REM_PORT_DESC}.{suffix}", port_id))

                        neighbors.append({
                            "remote_name": rem_sys_name,
                            "remote_port": port_desc,
                            "remote_ip": None,
                            "protocol": "LLDP"
                        })

        # 2. Walk CDP Table (Cisco Discovery Protocol)
        cdp_data, _, _ = await self.walk_subtree(
            device.ip_address,
            port,
            auth_data,
            OID_CDP_CACHE_TABLE,
            timeout=timeout,
            retries=retries
        )

        if cdp_data:
            # OID pattern: 1.3.6.1.4.1.9.9.23.1.2.1.1.<field>.<ifIndex>.<deviceIndex>
            for oid_k, val in cdp_data.items():
                if OID_CDP_CACHE_DEVICE_ID in oid_k:
                    rem_device_id = str(val).strip()
                    if rem_device_id:
                        suffix = oid_k.replace(f"{OID_CDP_CACHE_DEVICE_ID}.", "")
                        rem_port = str(cdp_data.get(f"{OID_CDP_CACHE_DEVICE_PORT}.{suffix}", "unknown"))
                        rem_addr_raw = cdp_data.get(f"{OID_CDP_CACHE_ADDRESS}.{suffix}")
                        rem_ip = None
                        if rem_addr_raw:
                            try:
                                # Often 4 octets binary
                                b_val = bytes(rem_addr_raw)
                                if len(b_val) == 4:
                                    rem_ip = ".".join(str(b) for b in b_val)
                            except Exception:
                                pass

                        neighbors.append({
                            "remote_name": rem_device_id,
                            "remote_port": rem_port,
                            "remote_ip": rem_ip,
                            "protocol": "CDP"
                        })

        return neighbors


# Global singleton poller
snmp_poller = SnmpPoller()
