# This module handles subnet address VLAN and port requests.
import ipaddress
import json
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend import models
from backend.database import get_db
from backend.feature_schemas import LeaseCreate, PortVlanConfig, SubnetCreate, VlanCreate

router = APIRouter(prefix="/api/ipam", tags=["IP address and VLAN management"])


# Builds the API view for one subnet.
def _subnet_payload(db: Session, subnet: models.IpSubnet):
    network = ipaddress.ip_network(subnet.cidr)
    occupied = {
        lease.address for lease in db.query(models.IpAddressLease.address)
        .filter(models.IpAddressLease.subnet_id == subnet.id).all()
    }
    occupied.update(
        address for (address,) in db.query(models.Device.ip_address).all()
        if ipaddress.ip_address(address) in network
        and ipaddress.ip_address(address) not in {network.network_address, network.broadcast_address}
    )
    if subnet.gateway and ipaddress.ip_address(subnet.gateway) in network:
        occupied.add(subnet.gateway)
    allocated = len(occupied)
    usable = network.num_addresses - 2
    return {
        "id": subnet.id,
        "name": subnet.name,
        "cidr": subnet.cidr,
        "gateway": subnet.gateway,
        "vlan_id": subnet.vlan_id,
        "vlan_number": subnet.vlan.vlan_id if subnet.vlan else None,
        "vlan_name": subnet.vlan.name if subnet.vlan else None,
        "dhcp_enabled": subnet.dhcp_enabled,
        "allocated_count": allocated,
        "usable_count": usable,
        "available_count": max(usable - allocated, 0),
        "created_at": subnet.created_at,
    }


# Builds the API view for one reserved address.
def _lease_payload(lease: models.IpAddressLease):
    return {
        "id": lease.id,
        "subnet_id": lease.subnet_id,
        "address": lease.address,
        "hostname": lease.hostname,
        "mac_address": lease.mac_address,
        "device_id": lease.device_id,
        "device_name": lease.device.name if lease.device else None,
        "assignment_type": lease.assignment_type,
        "state": lease.state,
        "expires_at": lease.expires_at,
        "created_at": lease.created_at,
    }


# Builds the API view for one switch port setting and .
def _port_payload(config: models.SwitchPortConfig):
    return {
        "id": config.id,
        "device_id": config.device_id,
        "device_name": config.device.name if config.device else None,
        "interface_name": config.interface_name,
        "mode": config.mode,
        "access_vlan_id": config.access_vlan_id,
        "access_vlan_number": config.access_vlan.vlan_id if config.access_vlan else None,
        "access_vlan_name": config.access_vlan.name if config.access_vlan else None,
        "native_vlan_id": config.native_vlan_id,
        "native_vlan_number": config.native_vlan.vlan_id if config.native_vlan else None,
        "native_vlan_name": config.native_vlan.name if config.native_vlan else None,
        "allowed_vlan_ids": json.loads(config.allowed_vlans_json or "[]"),
        "updated_at": config.updated_at,
    }


# Counts subnets reservations and VLAN use in the IPAM plan.
@router.get("/summary")
def get_ipam_summary(db: Session = Depends(get_db)):
    return {
        "subnets": db.query(models.IpSubnet).count(),
        "vlans": db.query(models.Vlan).count(),
        "reserved_addresses": db.query(models.IpAddressLease).count(),
        "configured_ports": db.query(models.SwitchPortConfig).count(),
    }


# Lists the VLAN entries in the IPAM plan ..
@router.get("/vlans")
def list_vlans(db: Session = Depends(get_db)):
    return [{"id": vlan.id, "vlan_id": vlan.vlan_id, "name": vlan.name, "description": vlan.description}
            for vlan in db.query(models.Vlan).order_by(models.Vlan.vlan_id).all()]


# Saves a VLAN after checking that its number is unused.
@router.post("/vlans", status_code=status.HTTP_201_CREATED)
def create_vlan(payload: VlanCreate, db: Session = Depends(get_db)):
    if db.query(models.Vlan).filter(models.Vlan.vlan_id == payload.vlan_id).first():
        raise HTTPException(status_code=409, detail=f"VLAN {payload.vlan_id} already exists.")
    vlan = models.Vlan(vlan_id=payload.vlan_id, name=payload.name, description=payload.description)
    db.add(vlan)
    db.commit()
    db.refresh(vlan)
    return {"id": vlan.id, "vlan_id": vlan.vlan_id, "name": vlan.name, "description": vlan.description}


# Removes a VLAN when no switch port refers to it .
@router.delete("/vlans/{vlan_id}")
def delete_vlan(vlan_id: int, db: Session = Depends(get_db)):
    vlan = db.query(models.Vlan).filter(models.Vlan.id == vlan_id).first()
    if not vlan:
        raise HTTPException(status_code=404, detail="VLAN not found.")
    used_by_access_port = db.query(models.SwitchPortConfig.id).filter(models.SwitchPortConfig.access_vlan_id == vlan_id).first()
    used_by_native_port = db.query(models.SwitchPortConfig.id).filter(models.SwitchPortConfig.native_vlan_id == vlan_id).first()
    used_by_allowed_list = any(
        vlan.id in json.loads(config.allowed_vlans_json or "[]")
        for config in db.query(models.SwitchPortConfig).all()
    )
    if vlan.subnets or used_by_access_port or used_by_native_port or used_by_allowed_list:
        raise HTTPException(status_code=409, detail="VLAN is in use by a subnet or switch port profile.")
    db.delete(vlan)
    db.commit()
    return {"id": vlan_id, "deleted": True}


# Lists the saved subnet ranges
@router.get("/subnets")
def list_subnets(db: Session = Depends(get_db)):
    return [_subnet_payload(db, subnet) for subnet in db.query(models.IpSubnet).order_by(models.IpSubnet.name).all()]


# Saves a subnet after checking overlap and gateway values.
@router.post("/subnets", status_code=status.HTTP_201_CREATED)
def create_subnet(payload: SubnetCreate, db: Session = Depends(get_db)):
    network = ipaddress.ip_network(payload.cidr)
    if db.query(models.IpSubnet).filter(models.IpSubnet.cidr == payload.cidr).first():
        raise HTTPException(status_code=409, detail="This subnet is already registered.")
    for existing in db.query(models.IpSubnet).all():
        if network.overlaps(ipaddress.ip_network(existing.cidr)):
            raise HTTPException(status_code=409, detail=f"Subnet overlaps with existing subnet {existing.cidr}.")
    if payload.gateway:
        gateway = ipaddress.ip_address(payload.gateway)
        if gateway not in network or gateway in {network.network_address, network.broadcast_address}:
            raise HTTPException(status_code=400, detail="Gateway must be a usable address inside the subnet.")
    if payload.vlan_id is not None and not db.query(models.Vlan).filter(models.Vlan.id == payload.vlan_id).first():
        raise HTTPException(status_code=404, detail="Selected VLAN not found.")
    subnet = models.IpSubnet(
        name=payload.name,
        cidr=str(network),
        gateway=payload.gateway,
        vlan_id=payload.vlan_id,
        dhcp_enabled=payload.dhcp_enabled,
    )
    db.add(subnet)
    db.commit()
    db.refresh(subnet)
    return _subnet_payload(db, subnet)


# Removes a subnet with its address reservations.
@router.delete("/subnets/{subnet_id}")
def delete_subnet(subnet_id: int, db: Session = Depends(get_db)):
    subnet = db.query(models.IpSubnet).filter(models.IpSubnet.id == subnet_id).first()
    if not subnet:
        raise HTTPException(status_code=404, detail="Subnet not found.")
    db.delete(subnet)
    db.commit()
    return {"id": subnet_id, "deleted": True}


# Shows address use inside one subnet.
@router.get("/subnets/{subnet_id}/addresses")
def list_subnet_addresses(subnet_id: int, db: Session = Depends(get_db)):
    subnet = db.query(models.IpSubnet).filter(models.IpSubnet.id == subnet_id).first()
    if not subnet:
        raise HTTPException(status_code=404, detail="Subnet not found.")
    leases = db.query(models.IpAddressLease).filter(models.IpAddressLease.subnet_id == subnet_id).order_by(models.IpAddressLease.address).all()
    return [_lease_payload(lease) for lease in leases]


# Finds the next free address inside this subnet.
def _next_available_address(db: Session, subnet: models.IpSubnet) -> str:
    network = ipaddress.ip_network(subnet.cidr)
    used = {lease.address for lease in db.query(models.IpAddressLease.address).filter(models.IpAddressLease.subnet_id == subnet.id).all()}
    used.update(device.ip_address for device in db.query(models.Device.ip_address).all())
    if subnet.gateway:
        used.add(subnet.gateway)
    first = int(network.network_address) + 1
    last = int(network.broadcast_address) if network.prefixlen >= 31 else int(network.broadcast_address) - 1
    for candidate_int in range(first, last + 1):
        candidate = str(ipaddress.ip_address(candidate_int))
        if candidate not in used:
            return candidate
    raise HTTPException(status_code=409, detail="No available addresses remain in this subnet.")


# Reserves a free address for a device or owner.
@router.post("/subnets/{subnet_id}/addresses", status_code=status.HTTP_201_CREATED)
def reserve_address(subnet_id: int, payload: LeaseCreate, db: Session = Depends(get_db)):
    subnet = db.query(models.IpSubnet).filter(models.IpSubnet.id == subnet_id).first()
    if not subnet:
        raise HTTPException(status_code=404, detail="Subnet not found.")
    selected_device = None
    if payload.device_id is not None:
        selected_device = db.query(models.Device).filter(models.Device.id == payload.device_id).first()
        if not selected_device:
            raise HTTPException(status_code=404, detail="Selected device not found.")
    address = payload.address or (selected_device.ip_address if selected_device else None) or _next_available_address(db, subnet)
    if selected_device and selected_device.ip_address != address:
        raise HTTPException(status_code=400, detail="A linked device reservation must use that device's current IP address.")
    network = ipaddress.ip_network(subnet.cidr)
    ip = ipaddress.ip_address(address)
    if ip not in network or ip in {network.network_address, network.broadcast_address}:
        raise HTTPException(status_code=400, detail="Address must be a usable host inside the selected subnet.")
    if subnet.gateway == address:
        raise HTTPException(status_code=409, detail="The subnet gateway address cannot be reserved for a host.")
    if db.query(models.IpAddressLease).filter(models.IpAddressLease.address == address).first():
        raise HTTPException(status_code=409, detail=f"Address {address} is already reserved.")
    device_conflict = db.query(models.Device).filter(models.Device.ip_address == address).first()
    if device_conflict and (not selected_device or device_conflict.id != selected_device.id):
        raise HTTPException(status_code=409, detail=f"Address {address} is already assigned to device {device_conflict.name}.")
    lease = models.IpAddressLease(
        subnet_id=subnet_id,
        address=address,
        hostname=payload.hostname,
        mac_address=payload.mac_address,
        device_id=payload.device_id,
        assignment_type=payload.assignment_type,
        state=payload.state,
        expires_at=payload.expires_at,
    )
    db.add(lease)
    db.commit()
    db.refresh(lease)
    return _lease_payload(lease)


# Releases one reserved address for use
@router.delete("/addresses/{lease_id}")
def delete_address_reservation(lease_id: int, db: Session = Depends(get_db)):
    lease = db.query(models.IpAddressLease).filter(models.IpAddressLease.id == lease_id).first()
    if not lease:
        raise HTTPException(status_code=404, detail="Address reservation not found.")
    db.delete(lease)
    db.commit()
    return {"id": lease_id, "deleted": True}


# Lists the planned VLAN settings for switch ports.
@router.get("/ports")
def list_port_configs(db: Session = Depends(get_db)):
    return [_port_payload(config) for config in db.query(models.SwitchPortConfig).order_by(models.SwitchPortConfig.device_id, models.SwitchPortConfig.interface_name).all()]


# Saves access or trunk VLAN settings for a switch port.
@router.put("/ports")
def save_port_config(payload: PortVlanConfig, db: Session = Depends(get_db)):
    device = db.query(models.Device).filter(models.Device.id == payload.device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Device not found.")
    if "switch" not in device.device_type.lower():
        raise HTTPException(status_code=400, detail="VLAN port profiles can only be assigned to registered switches.")
    vlan_ids = {vlan.id for vlan in db.query(models.Vlan).filter(models.Vlan.id.in_([
        vlan_id for vlan_id in [payload.access_vlan_id, payload.native_vlan_id, *payload.allowed_vlan_ids] if vlan_id is not None
    ])).all()}
    requested_ids = {vlan_id for vlan_id in [payload.access_vlan_id, payload.native_vlan_id, *payload.allowed_vlan_ids] if vlan_id is not None}
    if requested_ids - vlan_ids:
        raise HTTPException(status_code=404, detail="One or more selected VLANs do not exist.")
    if payload.mode == "ACCESS" and payload.access_vlan_id is None:
        raise HTTPException(status_code=400, detail="Choose an access VLAN for an ACCESS port.")
    if payload.mode == "TRUNK" and not payload.allowed_vlan_ids:
        raise HTTPException(status_code=400, detail="Choose at least one allowed VLAN for a TRUNK port.")
    config = db.query(models.SwitchPortConfig).filter(
        models.SwitchPortConfig.device_id == payload.device_id,
        models.SwitchPortConfig.interface_name == payload.interface_name,
    ).first()
    if not config:
        config = models.SwitchPortConfig(device_id=payload.device_id, interface_name=payload.interface_name)
        db.add(config)
    config.mode = payload.mode
    config.access_vlan_id = payload.access_vlan_id if payload.mode == "ACCESS" else None
    config.native_vlan_id = payload.native_vlan_id if payload.mode == "TRUNK" else None
    config.allowed_vlans_json = json.dumps(sorted(set(payload.allowed_vlan_ids)))
    config.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(config)
    return _port_payload(config)


# Removes one switch port VLAN plan.
@router.delete("/ports/{config_id}")
def delete_port_config(config_id: int, db: Session = Depends(get_db)):
    config = db.query(models.SwitchPortConfig).filter(models.SwitchPortConfig.id == config_id).first()
    if not config:
        raise HTTPException(status_code=404, detail="Switch port configuration not found.")
    db.delete(config)
    db.commit()
    return {"id": config_id, "deleted": True}
