import { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import { Maximize2, RotateCcw, ZoomIn, ZoomOut, Sun, Moon, Zap, Plus, X, Download, Upload, Undo2, Redo2 } from 'lucide-react';
import { CABLE_TYPES, getDevicePortOptions } from './topologyPorts';

const NODE_GAP = 180;
const TIER_GAP = 170;
const CANVAS_MIN_WIDTH = 1080;
const EMPTY_NODES = Object.freeze([]);
const EMPTY_EDGES = Object.freeze([]);

const typeRank = (type) => {
  const normalized = String(type || '').toLowerCase();
  if (normalized.includes('router') || normalized.includes('firewall')) return 0;
  if (normalized.includes('switch')) return 1;
  if (normalized.includes('server')) return 2;
  if (normalized.includes('computer') || normalized.includes('workstation') || normalized.includes('laptop')) return 3;
  return 2;
};

const compareNodes = (a, b) => (
  String(a?.name || '').localeCompare(String(b?.name || ''), undefined, { numeric: true }) || ((a?.id || 0) - (b?.id || 0))
);

function buildLayout(nodes, edges) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return {
      positions: {},
      width: CANVAS_MIN_WIDTH,
      height: 560,
      maxTier: 0,
    };
  }

  const adjacency = new Map(nodes.map((node) => [node.id, new Set()]));
  (edges || []).forEach((edge) => {
    if (edge && adjacency.has(edge.source) && adjacency.has(edge.target)) {
      adjacency.get(edge.source).add(edge.target);
      adjacency.get(edge.target).add(edge.source);
    }
  });

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const roots = [...nodes].sort((a, b) => (
    typeRank(a?.device_type) - typeRank(b?.device_type)
    || (adjacency.get(b?.id)?.size || 0) - (adjacency.get(a?.id)?.size || 0)
    || compareNodes(a, b)
  ));
  const assigned = new Set();
  const components = [];

  roots.forEach((seed) => {
    if (!seed || assigned.has(seed.id)) return;

    const members = [];
    const pending = [seed.id];
    assigned.add(seed.id);
    while (pending.length) {
      const current = pending.shift();
      members.push(current);
      const neighbors = [...(adjacency.get(current) || [])].sort((a, b) => {
        const left = byId.get(a);
        const right = byId.get(b);
        return typeRank(left?.device_type) - typeRank(right?.device_type)
          || compareNodes(left || { id: a }, right || { id: b });
      });
      neighbors.forEach((neighbor) => {
        if (!assigned.has(neighbor)) {
          assigned.add(neighbor);
          pending.push(neighbor);
        }
      });
    }

    if (members.length === 0) return;

    const sortedMembers = [...members].sort((a, b) => {
      const left = byId.get(a);
      const right = byId.get(b);
      return typeRank(left?.device_type) - typeRank(right?.device_type)
        || (adjacency.get(b)?.size || 0) - (adjacency.get(a)?.size || 0)
        || compareNodes(left || { id: a }, right || { id: b });
    });
    const rootId = sortedMembers[0];

    const depth = new Map([[rootId, 0]]);
    const queue = [rootId];
    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index];
      if (current === undefined) continue;
      const neighbors = [...(adjacency.get(current) || [])].sort((a, b) => {
        const left = byId.get(a);
        const right = byId.get(b);
        return typeRank(left?.device_type) - typeRank(right?.device_type)
          || compareNodes(left || { id: a }, right || { id: b });
      });
      neighbors.forEach((neighbor) => {
        if (!depth.has(neighbor)) {
          depth.set(neighbor, (depth.get(current) || 0) + 1);
          queue.push(neighbor);
        }
      });
    }

    const tiers = new Map();
    members.forEach((id) => {
      const node = byId.get(id);
      const tier = Math.max(depth.get(id) || 0, typeRank(node?.device_type));
      if (!tiers.has(tier)) tiers.set(tier, []);
      tiers.get(tier).push(node || { id });
    });

    const tierLengths = [...tiers.values()].map((tierNodes) => tierNodes.length);
    const widestTier = tierLengths.length > 0 ? Math.max(...tierLengths) : 1;
    const tierKeys = [...tiers.keys()];
    const compMaxTier = tierKeys.length > 0 ? Math.max(...tierKeys) : 0;
    const width = Math.max(260, widestTier * NODE_GAP + 32);
    components.push({ tiers, width, maxTier: compMaxTier });
  });

  const positions = {};
  let offsetX = 140;
  let maxTier = 0;
  components.forEach((component) => {
    if (typeof component.maxTier === 'number' && Number.isFinite(component.maxTier)) {
      maxTier = Math.max(maxTier, component.maxTier);
    }
    component.tiers.forEach((tierNodes, tier) => {
      const rowWidth = tierNodes.length * NODE_GAP;
      const rowStart = offsetX + (component.width - rowWidth) / 2;
      tierNodes.forEach((node, index) => {
        if (node && node.id !== undefined) {
          positions[node.id] = {
            x: rowStart + NODE_GAP * index + NODE_GAP / 2,
            y: 95 + tier * TIER_GAP,
            tier,
          };
        }
      });
    });
    offsetX += component.width + 80;
  });

  const naturalWidth = offsetX + 20;
  const width = Math.max(CANVAS_MIN_WIDTH, naturalWidth);
  const centerOffset = (width - naturalWidth) / 2;
  Object.values(positions).forEach((position) => {
    if (position && typeof position.x === 'number') {
      position.x += centerOffset;
    }
  });

  const safeMaxTier = typeof maxTier === 'number' && Number.isFinite(maxTier) && maxTier >= 0 ? maxTier : 0;
  const importedExtent = nodes.reduce((extent, node) => ({
    width: typeof node.x === 'number' && Number.isFinite(node.x) ? Math.max(extent.width, node.x + 140) : extent.width,
    height: typeof node.y === 'number' && Number.isFinite(node.y) ? Math.max(extent.height, node.y + 120) : extent.height,
  }), { width: CANVAS_MIN_WIDTH, height: 560 });

  return {
    positions,
    width: Math.max(width, Math.min(importedExtent.width, 12000)),
    height: Math.max(560, 180 + safeMaxTier * TIER_GAP, Math.min(importedExtent.height, 8000)),
    maxTier: safeMaxTier,
  };
}

/* =========================================================================
   AUTHENTIC CISCO PACKET TRACER DEVICE ICONS (3D SVG)
   Matching Cisco 2901, Cisco 2960-24TT, Server-PT, PC-PT, Laptop-PT
   ========================================================================= */

function CiscoRouter2911Icon({ status }) {
  return (
    <g className="cisco-device-svg cisco-router2911-svg">
      {/* 3D Cylinder Lower Body */}
      <path
        d="M -29 -3 A 29 13.5 0 0 0 29 -3 L 29 8 A 29 13.5 0 0 1 -29 8 Z"
        fill="url(#cisco-router2911-side)"
        stroke="#062e33"
        strokeWidth="1.2"
      />
      {/* Metallic Rim Highlight */}
      <path
        d="M -27 6 A 27 11 0 0 0 27 6"
        fill="none"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="0.8"
      />
      {/* 3D Cylinder Top Ellipse */}
      <ellipse
        cx="0"
        cy="-3"
        rx="29"
        ry="13.5"
        fill="url(#cisco-router2911-top)"
        stroke="#062e33"
        strokeWidth="1.2"
      />
      {/* Inner Accent Ring */}
      <ellipse
        cx="0"
        cy="-3"
        rx="22.5"
        ry="10"
        fill="none"
        stroke="rgba(245, 158, 11, 0.45)"
        strokeWidth="1"
      />
      {/* 4 Cisco routing arrows */}
      <g stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M -18 -3 L -6 -3" />
        <path d="M -10 -6 L -6 -3 L -10 0" />
        <path d="M 18 -3 L 6 -3" />
        <path d="M 10 -6 L 6 -3 L 10 0" />
        <path d="M 0 -5 L 0 -10" />
        <path d="M -3 -7 L 0 -10 L 3 -7" />
        <path d="M 0 -1 L 0 4" />
        <path d="M -3 1 L 0 4 L 3 1" />
      </g>
      {/* 3 Gigabit Ethernet port LEDs */}
      <circle cx="-14" cy="5.5" r="1.4" fill="#f59e0b" />
      <circle cx="-8" cy="5.5" r="1.4" fill="#f59e0b" />
      <circle cx="-2" cy="5.5" r="1.4" fill="#f59e0b" />
      {/* Online/Reachability Indicator */}
      <circle
        cx="20"
        cy="5.5"
        r="2.2"
        fill={status === 'ONLINE' ? '#10b981' : status === 'UNREACHABLE' ? '#ef4444' : '#94a3b8'}
      />
    </g>
  );
}

function CiscoSwitch3560Icon({ status }) {
  return (
    <g className="cisco-device-svg cisco-switch3560-svg">
      {/* Multilayer switch cylinder side */}
      <path
        d="M -30 -3 A 30 14 0 0 0 30 -3 L 30 8 A 30 14 0 0 1 -30 8 Z"
        fill="url(#cisco-switch3560-side)"
        stroke="#0c4a56"
        strokeWidth="1.2"
      />
      <path
        d="M -28 6 A 28 11.5 0 0 0 28 6"
        fill="none"
        stroke="rgba(255,255,255,0.25)"
        strokeWidth="0.8"
      />
      {/* Multilayer switch cylinder top */}
      <ellipse
        cx="0"
        cy="-3"
        rx="30"
        ry="14"
        fill="url(#cisco-switch3560-top)"
        stroke="#0c4a56"
        strokeWidth="1.2"
      />
      {/* Cisco Layer 3 Multilayer Switch 3D Cross Arrows */}
      <g stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M -16 -8 L 16 2" />
        <path d="M 10 -1 L 16 2 L 14 -4" />
        <path d="M 16 -8 L -16 2" />
        <path d="M -10 -1 L -16 2 L -14 -4" />
        <path d="M -16 -2 L 16 -2" />
        <path d="M 10 -5 L 16 -2 L 10 1" />
        <path d="M 16 -2 L -16 -2" />
        <path d="M -10 -5 L -16 -2 L -10 1" />
      </g>
      <circle
        cx="22"
        cy="5.5"
        r="2"
        fill={status === 'ONLINE' ? '#10b981' : status === 'UNREACHABLE' ? '#ef4444' : '#94a3b8'}
      />
    </g>
  );
}

function CiscoPrinterIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-printer-svg">
      {/* Paper tray top */}
      <polygon points="-14,-22 14,-22 11,-12 -11,-12" fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="1" />
      <line x1="-8" y1="-18" x2="8" y2="-18" stroke="#94a3b8" strokeWidth="0.8" />
      <line x1="-8" y1="-15" x2="6" y2="-15" stroke="#94a3b8" strokeWidth="0.8" />
      {/* Main printer body */}
      <rect x="-24" y="-12" width="48" height="26" rx="3" fill="url(#cisco-printer-body)" stroke="#334155" strokeWidth="1.2" />
      {/* Output paper slot */}
      <rect x="-18" y="-4" width="36" height="5" rx="1" fill="#0f172a" />
      <polygon points="-12,-2 12,-2 10,7 -10,7" fill="#ffffff" stroke="#cbd5e1" strokeWidth="0.6" />
      {/* Control panel and status LED */}
      <rect x="12" y="5" width="8" height="6" rx="1" fill="#1e293b" />
      <circle cx="16" cy="8" r="1.5" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function CiscoFirewallASAIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-asa-svg">
      {/* 3D Chassis Top Face */}
      <polygon points="-26,-8 -12,-18 26,-18 12,-8" fill="#9f1239" stroke="#881337" strokeWidth="1.2" />
      {/* 3D Chassis Right Face */}
      <polygon points="12,-8 26,-18 26,4 12,14" fill="#4c0519" stroke="#881337" strokeWidth="1.2" />
      {/* 3D Chassis Front Face */}
      <rect x="-26" y="-8" width="38" height="22" rx="2" fill="url(#cisco-asa-wall)" stroke="#881337" strokeWidth="1.2" />
      {/* Firewall Brick Pattern */}
      <line x1="-24" y1="-1" x2="10" y2="-1" stroke="#f43f5e" strokeWidth="0.8" />
      <line x1="-24" y1="6" x2="10" y2="6" stroke="#f43f5e" strokeWidth="0.8" />
      <line x1="-14" y1="-8" x2="-14" y2="-1" stroke="#f43f5e" strokeWidth="0.8" />
      <line x1="-2" y1="-8" x2="-2" y2="-1" stroke="#f43f5e" strokeWidth="0.8" />
      <line x1="-20" y1="-1" x2="-20" y2="6" stroke="#f43f5e" strokeWidth="0.8" />
      <line x1="-8" y1="-1" x2="-8" y2="6" stroke="#f43f5e" strokeWidth="0.8" />
      <line x1="4" y1="-1" x2="4" y2="6" stroke="#f43f5e" strokeWidth="0.8" />
      {/* Firewall lock/shield */}
      <circle cx="-7" cy="0" r="4.5" fill="#facc15" stroke="#ca8a04" strokeWidth="0.8" />
      <path d="M -9 -1 L -5 -1 L -5 -4 A 2 2 0 0 0 -9 -4 Z" fill="none" stroke="#ca8a04" strokeWidth="0.8" />
      <circle cx="8" cy="10" r="1.6" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function CiscoWirelessWRTIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-wrt-svg">
      {/* Dual external antennas */}
      <line x1="-16" y1="-8" x2="-22" y2="-26" stroke="#334155" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="16" y1="-8" x2="22" y2="-26" stroke="#334155" strokeWidth="2.5" strokeLinecap="round" />
      {/* WRT300N chassis top */}
      <polygon points="-24,-6 -14,-14 24,-14 14,-6" fill="url(#cisco-wrt-blue)" stroke="#0369a1" strokeWidth="1" />
      {/* WRT300N front panel */}
      <rect x="-24" y="-6" width="38" height="18" rx="2" fill="#0f172a" stroke="#334155" strokeWidth="1.2" />
      <rect x="-20" y="-3" width="28" height="12" rx="1" fill="#0284c7" stroke="#0369a1" strokeWidth="0.8" />
      {/* Wi-Fi wave arcs */}
      <path d="M -10 1 Q -6 -3 -2 1" stroke="#ffffff" strokeWidth="1" fill="none" />
      <path d="M -12 -2 Q -6 -7 0 -2" stroke="#ffffff" strokeWidth="1" fill="none" />
      {/* Activity LEDs */}
      <circle cx="2" cy="3" r="1" fill="#10b981" />
      <circle cx="5" cy="3" r="1" fill="#10b981" />
      <circle cx="10" cy="9" r="1.5" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function CiscoRouterIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-router-svg">
      {/* 3D Cylinder Lower Body */}
      <path
        d="M -28 -3 A 28 13 0 0 0 28 -3 L 28 8 A 28 13 0 0 1 -28 8 Z"
        fill="url(#cisco-router-side)"
        stroke="#0c525c"
        strokeWidth="1.2"
      />
      {/* Cylinder Rim Highlight */}
      <path
        d="M -26 6 A 26 11 0 0 0 26 6"
        fill="none"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="0.8"
      />
      {/* 3D Cylinder Top Ellipse */}
      <ellipse
        cx="0"
        cy="-3"
        rx="28"
        ry="13"
        fill="url(#cisco-router-top)"
        stroke="#0c525c"
        strokeWidth="1.2"
      />
      {/* Inner Concentric Bevel Ring */}
      <ellipse
        cx="0"
        cy="-3"
        rx="21.5"
        ry="9.5"
        fill="none"
        stroke="rgba(255,255,255,0.25)"
        strokeWidth="0.8"
      />
      {/* Authentic Cisco 4-way Arrows */}
      <g stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M -18 -3 L -6 -3" />
        <path d="M -10 -6 L -6 -3 L -10 0" />
        <path d="M 18 -3 L 6 -3" />
        <path d="M 10 -6 L 6 -3 L 10 0" />
        <path d="M 0 -5 L 0 -10" />
        <path d="M -3 -7 L 0 -10 L 3 -7" />
        <path d="M 0 -1 L 0 4" />
        <path d="M -3 1 L 0 4 L 3 1" />
      </g>
      {/* Cisco Router Status Activity LED */}
      <circle
        cx="20"
        cy="6"
        r="2"
        fill={status === 'ONLINE' ? '#10b981' : status === 'UNREACHABLE' ? '#ef4444' : '#94a3b8'}
      />
    </g>
  );
}

function CiscoSwitchIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-switch-svg">
      {/* 3D Isometric Switch Top Face */}
      <polygon
        points="-34,-3 -18,-15 34,-15 18,-3"
        fill="url(#cisco-switch-top)"
        stroke="#0c4a56"
        strokeWidth="1.2"
      />
      {/* Cisco Switch Opposing Arrows */}
      <g stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M -12 -10 L 2 -10" />
        <path d="M -2 -12 L 2 -10 L -2 -8" />
        <path d="M 14 -9 L 0 -9" />
        <path d="M 4 -11 L 0 -9 L 4 -7" />
      </g>
      {/* 3D Isometric Switch Right Depth Face */}
      <polygon
        points="18,-3 34,-15 34,-2 18,10"
        fill="#0b3842"
        stroke="#0c4a56"
        strokeWidth="1.2"
      />
      {/* 3D Switch Front Panel */}
      <rect
        x="-34"
        y="-3"
        width="52"
        height="13"
        rx="1.2"
        fill="url(#cisco-switch-front)"
        stroke="#0c4a56"
        strokeWidth="1.2"
      />
      {/* 8 Port Pairs with Status LEDs */}
      {Array.from({ length: 8 }, (_, i) => {
        const px = -29 + i * 5;
        return (
          <g key={i}>
            <rect x={px} y="-1" width="3.2" height="3.2" rx="0.5" fill="#061a20" stroke="#165666" strokeWidth="0.4" />
            <rect x={px} y="4.2" width="3.2" height="3.2" rx="0.5" fill="#061a20" stroke="#165666" strokeWidth="0.4" />
            <circle cx={px + 1.6} cy="-2" r="0.6" fill={status === 'ONLINE' ? '#10b981' : '#64748b'} />
          </g>
        );
      })}
      {/* Console RJ-45 Port */}
      <rect x="13" y="0" width="3.5" height="7" rx="0.6" fill="#061a20" stroke="#38bdf8" strokeWidth="0.5" />
    </g>
  );
}

function CiscoServerIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-server-svg">
      {/* 3D Isometric Server Top Face */}
      <polygon
        points="-16,-22 -6,-28 22,-28 12,-22"
        fill="#78909c"
        stroke="#455a64"
        strokeWidth="1"
      />
      {/* 3D Isometric Server Right Face */}
      <polygon
        points="12,-22 22,-28 22,14 12,20"
        fill="#37474f"
        stroke="#455a64"
        strokeWidth="1"
      />
      {/* Server Front Panel */}
      <rect
        x="-16"
        y="-22"
        width="28"
        height="42"
        rx="2"
        fill="url(#cisco-server-front)"
        stroke="#455a64"
        strokeWidth="1.2"
      />
      {/* Optical Drive Slot */}
      <rect x="-12" y="-18" width="20" height="5" rx="1" fill="#1c2833" stroke="#546e7a" strokeWidth="0.6" />
      <rect x="3" y="-16.5" width="3" height="2" fill="#78909c" />
      {/* 3 Hot-Swap Drive Bays */}
      {[-9, -1, 7].map((y, idx) => (
        <g key={idx}>
          <rect x="-12" y={y} width="20" height="6" rx="1" fill="#1e293b" stroke="#475569" strokeWidth="0.6" />
          <circle cx="-8" cy={y + 3} r="1" fill={status === 'ONLINE' ? '#10b981' : '#64748b'} />
          <line x1="-4" y1={y + 3} x2="5" y2={y + 3} stroke="#334155" strokeWidth="0.8" />
        </g>
      ))}
      {/* Power Button & Server Status LEDs */}
      <circle cx="-6" cy="16" r="2" fill="#0f172a" stroke="#64748b" strokeWidth="0.6" />
      <circle cx="-6" cy="16" r="1" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
      <line x1="0" y1="15" x2="6" y2="15" stroke="#475569" strokeWidth="0.8" />
      <line x1="0" y1="17" x2="6" y2="17" stroke="#475569" strokeWidth="0.8" />
    </g>
  );
}

function CiscoComputerIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-computer-svg">
      {/* Pedestal Stand Base */}
      <polygon
        points="-14,14 14,14 11,18 -11,18"
        fill="#475569"
        stroke="#334155"
        strokeWidth="1"
      />
      {/* Stand Neck */}
      <rect x="-3.5" y="8" width="7" height="7" fill="#64748b" stroke="#334155" strokeWidth="0.8" />
      {/* Monitor Outer Bezel */}
      <rect
        x="-24"
        y="-20"
        width="48"
        height="30"
        rx="2.5"
        fill="url(#cisco-pc-bezel)"
        stroke="#475569"
        strokeWidth="1.2"
      />
      {/* Glowing Desktop Screen */}
      <rect
        x="-20"
        y="-17"
        width="40"
        height="22"
        rx="1.5"
        fill="url(#cisco-screen-bg)"
        stroke="#0369a1"
        strokeWidth="0.8"
      />
      {/* Desktop Windows GUI Graphics */}
      <rect x="-17" y="-14" width="14" height="9" rx="0.8" fill="rgba(14, 165, 233, 0.25)" stroke="#38bdf8" strokeWidth="0.5" />
      <line x1="-15" y1="-10" x2="-6" y2="-10" stroke="#38bdf8" strokeWidth="0.7" />
      <line x1="-15" y1="-8" x2="-9" y2="-8" stroke="#38bdf8" strokeWidth="0.7" />
      {/* Screen Glare Diagonal */}
      <path
        d="M -19 -16 L -10 -16 L -16 -4 L -19 -4 Z"
        fill="rgba(255,255,255,0.15)"
      />
      {/* Power LED Indicator */}
      <circle
        cx="19"
        cy="7"
        r="1.3"
        fill={status === 'ONLINE' ? '#10b981' : status === 'UNREACHABLE' ? '#ef4444' : '#64748b'}
      />
    </g>
  );
}

function CiscoLaptopIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-laptop-svg">
      {/* Clamshell Angled Lid Bezel */}
      <polygon
        points="-23,-22 -19,-3 19,-3 23,-22"
        fill="url(#cisco-laptop-lid)"
        stroke="#0284c7"
        strokeWidth="1.2"
      />
      {/* Screen Display Face */}
      <polygon
        points="-20,-20 -17,-5 17,-5 20,-20"
        fill="url(#cisco-screen-bg)"
        stroke="#38bdf8"
        strokeWidth="0.7"
      />
      {/* Screen UI Artwork */}
      <polygon
        points="-16,-17 -14,-7 2,-7 0,-17"
        fill="rgba(56, 189, 248, 0.22)"
        stroke="#38bdf8"
        strokeWidth="0.5"
      />
      {/* Lower Keyboard Base in Isometric Perspective */}
      <polygon
        points="-20,-3 -27,11 27,11 20,-3"
        fill="url(#cisco-laptop-base)"
        stroke="#475569"
        strokeWidth="1.2"
      />
      {/* Keyboard Key Rows */}
      <line x1="-17" y1="0" x2="17" y2="0" stroke="rgba(255,255,255,0.22)" strokeWidth="0.8" />
      <line x1="-19" y1="3.5" x2="19" y2="3.5" stroke="rgba(255,255,255,0.22)" strokeWidth="0.8" />
      <line x1="-21" y1="7" x2="21" y2="7" stroke="rgba(255,255,255,0.22)" strokeWidth="0.8" />
      {/* Trackpad */}
      <rect x="-6" y="8" width="12" height="2.5" rx="0.5" fill="#1e293b" stroke="#64748b" strokeWidth="0.5" />
      <circle cx="21" cy="-2" r="1.3" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function CiscoCloudIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-cloud-svg">
      <path
        d="M -18 10 C -26 10 -30 4 -28 -2 C -30 -8 -24 -14 -16 -14 C -12 -20 -2 -22 6 -18 C 14 -22 24 -16 24 -8 C 30 -6 32 2 28 8 C 28 10 22 10 18 10 Z"
        fill="url(#cisco-cloud-gradient)"
        stroke="#0284c7"
        strokeWidth="1.4"
      />
      <polygon points="-4,-6 3,-6 -1,0 4,0 -5,8 -2,2 -7,2" fill="#facc15" stroke="#eab308" strokeWidth="0.6" />
      <circle cx="16" cy="4" r="1.6" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function CiscoHubIcon() {
  return (
    <g className="cisco-device-svg cisco-hub-svg">
      <polygon points="-26,-4 -14,-14 26,-14 14,-4" fill="#64748b" stroke="#475569" strokeWidth="1" />
      <rect x="-26" y="-4" width="40" height="15" rx="1.5" fill="#334155" stroke="#475569" strokeWidth="1.2" />
      <line x1="-14" y1="3" x2="14" y2="3" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" />
      <path d="M -10 0 L -14 3 L -10 6" fill="none" stroke="#38bdf8" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M 10 0 L 14 3 L 10 6" fill="none" stroke="#38bdf8" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="-18" cy="8" r="1.3" fill="#10b981" />
      <circle cx="-14" cy="8" r="1.3" fill="#10b981" />
    </g>
  );
}

function CiscoPhoneIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-phone-svg">
      <polygon points="-16,-16 16,-16 19,12 -19,12" fill="#334155" stroke="#1e293b" strokeWidth="1.2" />
      <rect x="-13" y="-12" width="26" height="12" rx="1" fill="#0284c7" stroke="#0369a1" strokeWidth="0.8" />
      <line x1="-10" y1="-7" x2="4" y2="-7" stroke="#e0f2fe" strokeWidth="0.8" />
      <line x1="-10" y1="-4" x2="-2" y2="-4" stroke="#e0f2fe" strokeWidth="0.8" />
      {[-1, 4, 9].map((y, row) => (
        <g key={row}>
          <circle cx="-4" cy={y} r="1" fill="#94a3b8" />
          <circle cx="0" cy={y} r="1" fill="#94a3b8" />
          <circle cx="4" cy={y} r="1" fill="#94a3b8" />
        </g>
      ))}
      <rect x="-22" y="-18" width="6" height="30" rx="3" fill="#1e293b" stroke="#0f172a" strokeWidth="1" />
      <circle cx="12" cy="8" r="1.5" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function CiscoMobileIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-mobile-svg">
      <rect x="-10" y="-20" width="20" height="36" rx="3" fill="#1e293b" stroke="#334155" strokeWidth="1.2" />
      <rect x="-8" y="-16" width="16" height="28" rx="1" fill="#0284c7" />
      <circle cx="0" cy="14" r="1" fill="#94a3b8" />
      <circle cx="6" cy="-18" r="0.8" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function CiscoModemIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-modem-svg">
      <rect x="-18" y="-10" width="36" height="22" rx="2" fill="#334155" stroke="#475569" strokeWidth="1.2" />
      <rect x="-15" y="-7" width="30" height="7" rx="1" fill="#0f172a" />
      <circle cx="-10" cy="-3.5" r="1" fill="#10b981" />
      <circle cx="-6" cy="-3.5" r="1" fill="#10b981" />
      <circle cx="-2" cy="-3.5" r="1" fill="#10b981" />
      <circle cx="2" cy="-3.5" r="1" fill="#f59e0b" />
      <line x1="-15" y1="5" x2="15" y2="5" stroke="#1e293b" strokeWidth="1" />
      <circle cx="12" cy="7" r="1.3" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function CiscoGenericIcon({ status }) {
  return (
    <g className="cisco-device-svg cisco-generic-svg">
      <rect x="-24" y="-14" width="48" height="26" rx="3" fill="#334155" stroke="#475569" strokeWidth="1.2" />
      <circle cx="0" cy="-2" r="3" fill="#38bdf8" />
      <path d="M -8 -8 Q 0 -14 8 -8" stroke="#38bdf8" strokeWidth="1.4" fill="none" />
      <path d="M -14 -4 Q 0 -18 14 -4" stroke="#38bdf8" strokeWidth="1.4" fill="none" />
      <circle cx="16" cy="6" r="1.5" fill={status === 'ONLINE' ? '#10b981' : '#ef4444'} />
    </g>
  );
}

function getModelLabel(node) {
  const name = String(node?.name || '').toLowerCase();
  const desc = `${node?.description || ''} ${node?.model || ''}`.toLowerCase();
  const type = String(node?.device_type || '').toLowerCase();

  if (node?.model) return String(node.model).replace(/_/g, ' ');

  if (name.includes('cloud') || desc.includes('cloud') || type.includes('cloud')) return 'Cloud-PT';
  if (name.includes('modem') || desc.includes('modem')) return 'DSL Modem';
  if (name.includes('phone') || desc.includes('phone') || type.includes('phone')) return '7960 IP Phone';
  if (name.includes('tablet') || desc.includes('tablet')) return 'Tablet-PT';
  if (name.includes('tv') || desc.includes('tv')) return 'TV-PT';
  if (name.includes('smartphone') || name.includes('mobile') || desc.includes('smartphone') || desc.includes('mobile')) return 'Smartphone';
  if (name.includes('hub') || desc.includes('hub')) return 'Hub-PT';
  if (name.includes('bridge') || desc.includes('bridge')) return 'Bridge-PT';
  if (name.includes('4321') || desc.includes('4321')) return '4321';
  if (name.includes('2811') || desc.includes('2811')) return '2811';
  if (name.includes('3650') || desc.includes('3650')) return '3650-24PS';
  if (name.includes('2950') || desc.includes('2950')) return '2950-24';
  if (name.includes('asa') || desc.includes('asa') || type.includes('firewall')) return 'ASA 5505';
  if (name.includes('wrt') || desc.includes('wrt') || type.includes('wireless') || desc.includes('wireless')) return 'WRT300N';
  if (name.includes('printer') || desc.includes('printer') || type.includes('printer')) return 'Printer-PT';
  if (name.includes('3560') || desc.includes('3560') || desc.includes('layer 3') || desc.includes('l3')) return '3560-24PS';
  if (name.includes('2911') || desc.includes('2911')) return '2911';
  if (name.includes('1941') || desc.includes('1941')) return '1941';
  if (name.includes('2901') || desc.includes('2901') || type.includes('router')) return '2901';
  if (type.includes('switch')) return '2960-24TT';
  if (type.includes('server')) return 'Server-PT';
  if (type.includes('laptop')) return 'Laptop-PT';
  if (type.includes('computer') || type.includes('pc')) return 'PC-PT';
  return 'Device-PT';
}

function getAvailablePortsForNode(node, edges) {
  const used = new Set();
  (edges || []).forEach((edge) => {
    if (String(edge.source) === String(node?.id) && edge.local_interface) used.add(String(edge.local_interface).toLowerCase());
    if (String(edge.target) === String(node?.id) && edge.remote_interface) used.add(String(edge.remote_interface).toLowerCase());
  });
  return getDevicePortOptions(node).filter((port) => !used.has(String(port).toLowerCase()));
}

function DeviceArtwork({ node, status }) {
  const name = String(node?.name || '').toLowerCase();
  const desc = `${node?.description || ''} ${node?.model || ''}`.toLowerCase();
  const type = String(node?.device_type || '').toLowerCase();

  if (name.includes('cloud') || desc.includes('cloud') || type.includes('cloud')) {
    return <CiscoCloudIcon status={status} />;
  }
  if (name.includes('hub') || desc.includes('hub')) {
    return <CiscoHubIcon />;
  }
  if (name.includes('modem') || desc.includes('modem')) {
    return <CiscoModemIcon status={status} />;
  }
  if (name.includes('phone') || desc.includes('phone') || type.includes('phone')) {
    return <CiscoPhoneIcon status={status} />;
  }
  if (name.includes('tablet') || name.includes('tv') || name.includes('smartphone') || name.includes('mobile') || desc.includes('tablet') || desc.includes('tv') || desc.includes('smartphone') || desc.includes('mobile')) {
    return <CiscoMobileIcon status={status} />;
  }
  if (name.includes('asa') || desc.includes('asa') || type.includes('firewall')) {
    return <CiscoFirewallASAIcon status={status} />;
  }
  if (name.includes('wrt') || desc.includes('wrt') || desc.includes('wireless') || desc.includes('accesspoint') || desc.includes('gateway') || type.includes('wireless') || name.includes('ap-') || name.includes('gateway')) {
    return <CiscoWirelessWRTIcon status={status} />;
  }
  if (name.includes('printer') || desc.includes('printer') || type.includes('printer')) {
    return <CiscoPrinterIcon status={status} />;
  }
  if (name.includes('3560') || desc.includes('3560') || name.includes('3650') || desc.includes('3650') || desc.includes('layer 3') || desc.includes('l3')) {
    return <CiscoSwitch3560Icon status={status} />;
  }
  if (name.includes('2911') || desc.includes('2911')) {
    return <CiscoRouter2911Icon status={status} />;
  }
  if (type.includes('router') || name.includes('4321') || name.includes('2811')) {
    return <CiscoRouterIcon status={status} />;
  }
  if (type.includes('switch') || name.includes('bridge') || name.includes('2950')) {
    return <CiscoSwitchIcon status={status} />;
  }
  if (type.includes('server')) {
    return <CiscoServerIcon status={status} />;
  }
  if (type.includes('laptop') || desc.includes('laptop')) {
    return <CiscoLaptopIcon status={status} />;
  }
  if (type.includes('computer') || type.includes('workstation') || type.includes('pc')) {
    return <CiscoComputerIcon status={status} />;
  }
  return <CiscoGenericIcon status={status} />;
}

/* =========================================================================
   CISCO PACKET TRACER NETWORK NODE (WITH DRAG & WIRE ANCHORS)
   ========================================================================= */

function NetworkNode({
  node,
  position,
  selected,
  highlighted,
  isWireSource,
  isWireTargetCandidate,
  isDragging,
  onPointerDown,
  onClick,
}) {
  const status = node.pkt_simulated ? 'UNKNOWN' : (node.status || 'UNKNOWN');
  const label = String(node.name || `Device ${node.id}`);
  const shortLabel = label.length > 20 ? `${label.slice(0, 18)}…` : label;
  const modelLabel = getModelLabel(node);

  return (
    <g
      className={`cisco-node ${selected ? 'is-selected' : ''} ${highlighted ? 'in-algo-path' : ''} ${isDragging ? 'is-dragging' : ''} ${isWireSource ? 'is-wire-source' : ''} ${isWireTargetCandidate ? 'is-wire-target' : ''}`}
      transform={`translate(${position.x}, ${position.y})`}
      role="button"
      tabIndex="0"
      aria-label={`${label}, ${modelLabel}, ${status}`}
      onPointerDown={(e) => onPointerDown?.(e, node)}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(node);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick?.(node);
        }
      }}
    >
      {/* Selection / Focus Hitbox */}
      <rect
        className="cisco-node-frame"
        x="-50"
        y="-56"
        width="100"
        height="124"
        rx="8"
        fill="none"
        stroke="transparent"
      />

      {/* Wire Connection Glowing Pulse Rings */}
      {isWireSource && (
        <circle
          cx="0"
          cy="0"
          r="38"
          className="cisco-wire-source-ring"
        />
      )}
      {isWireTargetCandidate && (
        <circle
          cx="0"
          cy="0"
          r="38"
          className="cisco-wire-target-ring"
        />
      )}

      {/* Cisco Model Label (Top) - e.g. 2901, 2960-24TT */}
      <text
        className="cisco-label-model"
        textAnchor="middle"
        y="-42"
      >
        {modelLabel}
      </text>

      {/* Realistic 3D Cisco Equipment Icon */}
      <DeviceArtwork node={node} status={status} />

      {/* Device Name Label (Bottom) - e.g. Router0, Switch0, PC0 */}
      <text
        className="cisco-label-name"
        textAnchor="middle"
        y="44"
        title={label}
      >
        {shortLabel}
      </text>

      {/* Device IP Address Label (Bottom) - e.g. 192.168.1.1 */}
      {node.ip_address && (
        <text
          className="cisco-label-ip"
          textAnchor="middle"
          y="61"
        >
          {node.ip_address}
        </text>
      )}
      {!node.ip_address && node.ip_assignment === 'DHCP' && (
        <text className="cisco-label-ip" textAnchor="middle" y="61">DHCP</text>
      )}
    </g>
  );
}

/* =========================================================================
   CISCO PACKET TRACER CONNECTION CABLE & LINK LIGHTS
   ========================================================================= */

function CiscoLinkCable({ edge, sourcePos, targetPos, isHighlighted, isSelected, onSelect, onDelete }) {
  if (
    !sourcePos ||
    !targetPos ||
    typeof sourcePos.x !== 'number' ||
    !Number.isFinite(sourcePos.x) ||
    typeof sourcePos.y !== 'number' ||
    !Number.isFinite(sourcePos.y) ||
    typeof targetPos.x !== 'number' ||
    !Number.isFinite(targetPos.x) ||
    typeof targetPos.y !== 'number' ||
    !Number.isFinite(targetPos.y)
  ) {
    return null;
  }

  const dx = targetPos.x - sourcePos.x;
  const dy = targetPos.y - sourcePos.y;
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist) || dist <= 0.001) return null;

  const ux = dx / dist;
  const uy = dy / dist;

  const startOffset = 22;
  const endOffset = 22;
  const startX = sourcePos.x + ux * startOffset;
  const startY = sourcePos.y + uy * startOffset;
  const endX = targetPos.x - ux * endOffset;
  const endY = targetPos.y - uy * endOffset;

  const lightOffset = 20;
  const srcLight = { x: startX + ux * lightOffset, y: startY + uy * lightOffset };
  const tgtLight = { x: endX - ux * lightOffset, y: endY - uy * lightOffset };

  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

  const edgeType = String(edge?.discovery_source || 'MANUAL').toLowerCase();
  const localIfStr = String(edge?.local_interface || '').toLowerCase();
  const remoteIfStr = String(edge?.remote_interface || '').toLowerCase();
  const cableType = String(edge?.cable_type || 'AUTO').toUpperCase();
  const cableKey = cableType.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const isSerial = cableType.startsWith('SERIAL') || localIfStr.startsWith('serial') || remoteIfStr.startsWith('serial');
  const isConsole = cableType === 'CONSOLE' || localIfStr.includes('con') || remoteIfStr.includes('con');

  const isSourceOnline = edge?.status !== 'UNREACHABLE';
  const isTargetSwitch = String(edge?.target_name || '').toLowerCase().includes('switch');
  const showOrangeSTP = isTargetSwitch && Number.isFinite(Number(edge?.id)) && (Number(edge?.id) % 2 === 1);
  const midpoint = { x: (startX + endX) / 2, y: (startY + endY) / 2 };

  return (
    <g
      className={`cisco-cable ${isHighlighted ? 'is-highlighted' : ''} ${isSelected ? 'is-selected' : ''} ${edgeType}`}
      role="button"
      tabIndex="0"
      aria-label={`Cable from ${edge.source_name || 'device'} to ${edge.target_name || 'device'}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onSelect?.(edge);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect?.(edge);
        }
      }}
    >
      <line
        x1={startX}
        y1={startY}
        x2={endX}
        y2={endY}
        className="cisco-cable-hit-area"
      />
      <line
        x1={startX}
        y1={startY}
        x2={endX}
        y2={endY}
        className="cisco-cable-halo"
      />

      <line
        x1={startX}
        y1={startY}
        x2={endX}
        y2={endY}
        className={`cisco-cable-wire cable-${cableKey} ${isSerial ? 'serial-wire' : isConsole ? 'console-wire' : 'copper-wire'}`}
      />

      {/* CISCO LINK LIGHT 1: Source Port (Green Triangle pointing to Device A) */}
      <polygon
        points="-4.5,-4 4.5,0 -4.5,4"
        className={`cisco-link-light ${isSourceOnline ? 'light-green' : 'light-red'}`}
        transform={`translate(${srcLight.x}, ${srcLight.y}) rotate(${angleDeg + 180})`}
      />

      {/* CISCO LINK LIGHT 2: Target Port (Green Triangle or Orange Dot) */}
      {showOrangeSTP ? (
        <circle
          cx={tgtLight.x}
          cy={tgtLight.y}
          r="4.2"
          className="cisco-link-light light-orange"
        />
      ) : (
        <polygon
          points="-4.5,-4 4.5,0 -4.5,4"
          className={`cisco-link-light ${isSourceOnline ? 'light-green' : 'light-red'}`}
          transform={`translate(${tgtLight.x}, ${tgtLight.y}) rotate(${angleDeg})`}
        />
      )}

      {/* Interface Labels (e.g. Gig0/1, Fa0/24) */}
      {edge.local_interface && (
        <text
          x={srcLight.x + (uy * 11)}
          y={srcLight.y - (ux * 11) + 3}
          className="cisco-interface-label"
          textAnchor="middle"
        >
          {edge.local_interface}
        </text>
      )}

      {edge.remote_interface && (
        <text
          x={tgtLight.x + (uy * 11)}
          y={tgtLight.y - (ux * 11) + 3}
          className="cisco-interface-label"
          textAnchor="middle"
        >
          {edge.remote_interface}
        </text>
      )}

      {isSelected && (
        <g
          className="cisco-cable-delete"
          transform={`translate(${midpoint.x} ${midpoint.y})`}
          role="button"
          tabIndex="0"
          aria-label="Delete cable"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onDelete?.(edge);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              onDelete?.(edge);
            }
          }}
        >
          <rect x="-43" y="-14" width="86" height="28" rx="7" />
          <text textAnchor="middle" dominantBaseline="central">Delete cable</text>
        </g>
      )}

      <title>
        {`${edge.source_name || 'Device'} (${edge.local_interface || 'port'}) ↔ ${edge.target_name || 'Device'} (${edge.remote_interface || 'port'}) · ${cableType.replace(/_/g, ' ')}`}
      </title>
    </g>
  );
}

/* =========================================================================
   CISCO PACKET TRACER DEVICE CATALOG & DOCK ARTWORK
   ========================================================================= */

const CISCO_CATALOG = [
  // Routers
  {
    id: 'r2901',
    category: 'routers',
    name: '2901 Router',
    type: 'Router',
    prefix: 'Router',
    model: '2901',
    tag: '2901',
    sub: 'ISR G2 Router',
    icon: 'router',
  },
  {
    id: 'r2911',
    category: 'routers',
    name: '2911 Router',
    type: 'Router',
    prefix: 'Router',
    model: '2911',
    tag: '2911',
    sub: '3-GE Modular ISR',
    icon: 'router2911',
  },
  {
    id: 'r1941',
    category: 'routers',
    name: '1941 Router',
    type: 'Router',
    prefix: 'Router',
    model: '1941',
    tag: '1941',
    sub: 'Integrated ISR',
    icon: 'router',
  },
  {
    id: 'r4321',
    category: 'routers',
    name: '4321 ISR',
    type: 'Router',
    prefix: 'Router',
    model: '4321',
    tag: '4321',
    sub: 'Next-Gen ISR Router',
    icon: 'router',
  },
  {
    id: 'r2811',
    category: 'routers',
    name: '2811 Router',
    type: 'Router',
    prefix: 'Router',
    model: '2811',
    tag: '2811',
    sub: 'Voice & Data Router',
    icon: 'router2911',
  },
  {
    id: 'r-pt',
    category: 'routers',
    name: 'Router-PT',
    type: 'Router',
    prefix: 'Router',
    model: 'Router-PT',
    tag: 'Router-PT',
    sub: 'Generic PT Router',
    icon: 'router',
  },
  // Switches & Hubs
  {
    id: 'sw2960',
    category: 'switches',
    name: '2960 Switch',
    type: 'Switch',
    prefix: 'Switch',
    model: '2960-24TT',
    tag: '2960',
    sub: 'Layer 2 Switch',
    icon: 'switch',
  },
  {
    id: 'sw3560',
    category: 'switches',
    name: '3560 Switch',
    type: 'Switch',
    prefix: 'L3Switch',
    model: '3560-24PS',
    tag: '3560-L3',
    sub: 'Multilayer L3 Switch',
    icon: 'switch3560',
  },
  {
    id: 'sw3650',
    category: 'switches',
    name: '3650 Switch',
    type: 'Switch',
    prefix: 'L3Switch',
    model: '3650-24PS',
    tag: '3650-L3',
    sub: 'Gigabit Multilayer',
    icon: 'switch3560',
  },
  {
    id: 'sw2950',
    category: 'switches',
    name: '2950-24',
    type: 'Switch',
    prefix: 'Switch',
    model: '2950-24',
    tag: '2950',
    sub: 'Fast Ethernet Switch',
    icon: 'switch',
  },
  {
    id: 'sw-pt',
    category: 'switches',
    name: 'Switch-PT',
    type: 'Switch',
    prefix: 'Switch',
    model: 'Switch-PT',
    tag: 'Switch-PT',
    sub: 'Generic PT Switch',
    icon: 'switch',
  },
  {
    id: 'hub-pt',
    category: 'switches',
    name: 'Hub-PT',
    type: 'Switch',
    prefix: 'Hub',
    model: 'Hub-PT',
    tag: 'Hub-PT',
    sub: 'Multiport Repeater Hub',
    icon: 'hub',
  },
  {
    id: 'bridge-pt',
    category: 'switches',
    name: 'Bridge-PT',
    type: 'Switch',
    prefix: 'Bridge',
    model: 'Bridge-PT',
    tag: 'Bridge-PT',
    sub: '2-Port Layer 2 Bridge',
    icon: 'switch',
  },
  // Endpoints
  {
    id: 'pc-pt',
    category: 'endpoints',
    name: 'PC-PT',
    type: 'Computer',
    prefix: 'PC',
    model: 'PC-PT',
    tag: 'PC-PT',
    sub: 'Workstation Desktop',
    icon: 'pc',
  },
  {
    id: 'laptop-pt',
    category: 'endpoints',
    name: 'Laptop-PT',
    type: 'Computer',
    prefix: 'Laptop',
    model: 'Laptop-PT',
    tag: 'Laptop-PT',
    sub: 'Mobile Laptop',
    icon: 'laptop',
  },
  {
    id: 'server-pt',
    category: 'endpoints',
    name: 'Server-PT',
    type: 'Server',
    prefix: 'Server',
    model: 'Server-PT',
    tag: 'Server-PT',
    sub: 'Server',
    icon: 'server',
  },
  {
    id: 'printer-pt',
    category: 'endpoints',
    name: 'Printer-PT',
    type: 'Computer',
    prefix: 'Printer',
    model: 'Printer-PT',
    tag: 'Printer-PT',
    sub: 'Network Laser',
    icon: 'printer',
  },
  {
    id: 'phone-pt',
    category: 'endpoints',
    name: '7960 IP Phone',
    type: 'Computer',
    prefix: 'Phone',
    model: '7960',
    tag: '7960-IP',
    sub: 'Cisco VoIP Phone',
    icon: 'phone',
  },
  {
    id: 'phone-mobile',
    category: 'endpoints',
    name: 'Smartphone',
    type: 'Computer',
    prefix: 'Mobile',
    model: 'Smartphone',
    tag: 'Phone',
    sub: 'Wireless Handheld',
    icon: 'mobile',
  },
  {
    id: 'tablet-pt',
    category: 'endpoints',
    name: 'Tablet-PT',
    type: 'Computer',
    prefix: 'Tablet',
    model: 'Tablet-PT',
    tag: 'Tablet',
    sub: 'Wireless Tablet PC',
    icon: 'mobile',
  },
  {
    id: 'tv-pt',
    category: 'endpoints',
    name: 'TV-PT',
    type: 'Computer',
    prefix: 'TV',
    model: 'TV-PT',
    tag: 'TV-PT',
    sub: 'Smart Display',
    icon: 'pc',
  },
  // Security & Wireless
  {
    id: 'asa-5505',
    category: 'security',
    name: 'ASA 5505',
    type: 'Firewall',
    prefix: 'ASA',
    model: 'ASA-5505',
    tag: 'ASA 5505',
    sub: 'Security Appliance',
    icon: 'asa',
  },
  {
    id: 'asa-5506',
    category: 'security',
    name: 'ASA 5506-X',
    type: 'Firewall',
    prefix: 'ASA',
    model: 'ASA-5506-X',
    tag: '5506-X',
    sub: 'Next-Gen FirePOWER ASA',
    icon: 'asa',
  },
  {
    id: 'wrt300n',
    category: 'security',
    name: 'WRT300N',
    type: 'Router',
    prefix: 'WirelessRouter',
    model: 'WRT300N',
    tag: 'WRT300N',
    sub: 'Wireless Router',
    icon: 'wrt',
  },
  {
    id: 'ap-pt',
    category: 'security',
    name: 'AccessPoint-PT',
    type: 'Router',
    prefix: 'AP',
    model: 'AP-PT',
    tag: 'AP-PT',
    sub: '802.11 Access Point',
    icon: 'wrt',
  },
  {
    id: 'home-gw',
    category: 'security',
    name: 'HomeGateway',
    type: 'Router',
    prefix: 'HomeGW',
    model: 'HomeGateway',
    tag: 'HomeGW',
    sub: 'Residential Gateway',
    icon: 'wrt',
  },
  // WAN & Cloud
  {
    id: 'cloud-pt',
    category: 'wan',
    name: 'Cloud-PT',
    type: 'Router',
    prefix: 'Cloud',
    model: 'Cloud-PT',
    tag: 'Cloud-PT',
    sub: 'WAN Internet Cloud',
    icon: 'cloud',
  },
  {
    id: 'modem-dsl',
    category: 'wan',
    name: 'DSL Modem',
    type: 'Router',
    prefix: 'Modem',
    model: 'DSL-Modem',
    tag: 'DSL',
    sub: 'Broadband DSL Transceiver',
    icon: 'modem',
  },
  {
    id: 'modem-cable',
    category: 'wan',
    name: 'Cable Modem',
    type: 'Router',
    prefix: 'CableModem',
    model: 'Cable-Modem',
    tag: 'Cable',
    sub: 'DOCSIS Coaxial Modem',
    icon: 'modem',
  },
];

function DockItemIcon({ icon }) {
  switch (icon) {
    case 'router':
      return (
        <svg viewBox="-32 -18 64 36" width="34" height="20">
          <ellipse cx="0" cy="-2" rx="24" ry="11" fill="#1b8591" stroke="#0c525c" strokeWidth="1" />
          <path d="M -24 -2 A 24 11 0 0 0 24 -2 L 24 6 A 24 11 0 0 1 -24 6 Z" fill="#0d525c" stroke="#08383f" strokeWidth="1" />
          <path d="M -14 -2 L -4 -2 M 14 -2 L 4 -2" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'router2911':
      return (
        <svg viewBox="-32 -18 64 36" width="34" height="20">
          <ellipse cx="0" cy="-2" rx="24" ry="11" fill="#156e79" stroke="#08474f" strokeWidth="1" />
          <path d="M -24 -2 A 24 11 0 0 0 24 -2 L 24 6 A 24 11 0 0 1 -24 6 Z" fill="#093d44" stroke="#042226" strokeWidth="1" />
          <path d="M -14 -2 L -4 -2 M 14 -2 L 4 -2" stroke="#f59e0b" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'switch':
      return (
        <svg viewBox="-32 -18 64 36" width="34" height="20">
          <polygon points="-26,-2 -14,-10 26,-10 14,-2" fill="#1f7d8f" stroke="#0c4a56" strokeWidth="1" />
          <polygon points="14,-2 26,-10 26,0 14,8" fill="#0a3942" />
          <rect x="-26" y="-2" width="40" height="10" rx="1" fill="#104f5b" stroke="#0c4a56" strokeWidth="1" />
          <path d="M -10 -6 L 0 -6 M 10 -6 L 0 -6" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'switch3560':
      return (
        <svg viewBox="-32 -18 64 36" width="34" height="20">
          <ellipse cx="0" cy="-2" rx="24" ry="11" fill="#0284c7" stroke="#0369a1" strokeWidth="1" />
          <path d="M -24 -2 A 24 11 0 0 0 24 -2 L 24 6 A 24 11 0 0 1 -24 6 Z" fill="#075985" stroke="#0c4a6e" strokeWidth="1" />
          <path d="M -10 -6 L 10 2 M 10 -6 L -10 2" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'hub':
      return (
        <svg viewBox="-32 -18 64 36" width="34" height="20">
          <polygon points="-24,-2 -12,-8 24,-8 12,-2" fill="#64748b" stroke="#475569" strokeWidth="1" />
          <rect x="-24" y="-2" width="36" height="11" rx="1" fill="#334155" stroke="#475569" strokeWidth="1" />
          <path d="M -8 3 L 8 3" stroke="#38bdf8" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'pc':
      return (
        <svg viewBox="-24 -18 48 36" width="26" height="20">
          <rect x="-18" y="-14" width="36" height="22" rx="2" fill="#475569" stroke="#334155" strokeWidth="1" />
          <rect x="-15" y="-12" width="30" height="16" rx="1" fill="#0284c7" />
          <rect x="-3" y="8" width="6" height="5" fill="#64748b" />
          <polygon points="-10,13 10,13 8,16 -8,16" fill="#334155" />
        </svg>
      );
    case 'laptop':
      return (
        <svg viewBox="-24 -18 48 36" width="26" height="20">
          <polygon points="-18,-14 -15,-1 15,-1 18,-14" fill="#0284c7" stroke="#0369a1" strokeWidth="1" />
          <polygon points="-16,-1 -21,10 21,10 16,-1" fill="#475569" stroke="#334155" strokeWidth="1" />
        </svg>
      );
    case 'server':
      return (
        <svg viewBox="-20 -22 40 44" width="22" height="22">
          <rect x="-12" y="-18" width="24" height="34" rx="2" fill="#37474f" stroke="#455a64" strokeWidth="1" />
          <rect x="-9" y="-15" width="18" height="4" rx="1" fill="#1e293b" />
          <rect x="-9" y="-8" width="18" height="5" rx="1" fill="#1e293b" />
          <rect x="-9" y="-1" width="18" height="5" rx="1" fill="#1e293b" />
          <circle cx="-5" cy="10" r="1.5" fill="#10b981" />
        </svg>
      );
    case 'printer':
      return (
        <svg viewBox="-24 -18 48 36" width="26" height="20">
          <polygon points="-10,-14 10,-14 8,-6 -8,-6" fill="#e2e8f0" />
          <rect x="-18" y="-6" width="36" height="18" rx="2" fill="#64748b" stroke="#334155" strokeWidth="1" />
          <rect x="-14" y="0" width="28" height="3" fill="#0f172a" />
          <circle cx="12" cy="7" r="1.2" fill="#10b981" />
        </svg>
      );
    case 'phone':
      return (
        <svg viewBox="-22 -18 44 36" width="24" height="20">
          <polygon points="-14,-14 14,-14 17,10 -17,10" fill="#334155" stroke="#1e293b" strokeWidth="1" />
          <rect x="-11" y="-10" width="22" height="10" rx="1" fill="#0284c7" />
          <rect x="-18" y="-15" width="5" height="25" rx="2" fill="#1e293b" />
        </svg>
      );
    case 'mobile':
      return (
        <svg viewBox="-18 -20 36 40" width="20" height="22">
          <rect x="-10" y="-18" width="20" height="36" rx="3" fill="#1e293b" stroke="#334155" strokeWidth="1.2" />
          <rect x="-8" y="-15" width="16" height="28" rx="1" fill="#0284c7" />
        </svg>
      );
    case 'asa':
      return (
        <svg viewBox="-26 -18 52 36" width="28" height="20">
          <rect x="-18" y="-10" width="36" height="20" rx="2" fill="#9f1239" stroke="#881337" strokeWidth="1" />
          <line x1="-16" y1="-3" x2="16" y2="-3" stroke="#f43f5e" strokeWidth="0.8" />
          <line x1="-16" y1="3" x2="16" y2="3" stroke="#f43f5e" strokeWidth="0.8" />
          <circle cx="0" cy="0" r="3.5" fill="#facc15" />
        </svg>
      );
    case 'wrt':
      return (
        <svg viewBox="-26 -22 52 40" width="28" height="22">
          <line x1="-10" y1="-4" x2="-14" y2="-18" stroke="#334155" strokeWidth="2" strokeLinecap="round" />
          <line x1="10" y1="-4" x2="14" y2="-18" stroke="#334155" strokeWidth="2" strokeLinecap="round" />
          <rect x="-16" y="-4" width="32" height="16" rx="2" fill="#0f172a" stroke="#334155" strokeWidth="1" />
          <rect x="-13" y="-2" width="22" height="10" rx="1" fill="#0284c7" />
        </svg>
      );
    case 'cloud':
      return (
        <svg viewBox="-30 -18 60 36" width="32" height="20">
          <path
            d="M -16 8 C -24 8 -27 2 -25 -3 C -27 -8 -22 -13 -14 -13 C -10 -18 -1 -19 5 -16 C 12 -19 21 -14 21 -7 C 26 -5 27 2 24 7 C 24 8 19 8 16 8 Z"
            fill="#0284c7"
            stroke="#0369a1"
            strokeWidth="1.2"
          />
        </svg>
      );
    case 'modem':
      return (
        <svg viewBox="-24 -18 48 36" width="26" height="20">
          <rect x="-16" y="-8" width="32" height="18" rx="2" fill="#334155" stroke="#475569" strokeWidth="1.2" />
          <rect x="-13" y="-5" width="26" height="5" rx="1" fill="#0f172a" />
          <circle cx="-8" cy="-2.5" r="1" fill="#10b981" />
          <circle cx="-4" cy="-2.5" r="1" fill="#10b981" />
          <circle cx="0" cy="-2.5" r="1" fill="#f59e0b" />
        </svg>
      );
    default:
      return null;
  }
}

/* =========================================================================
   MAIN TOPOLOGY CANVAS COMPONENT WITH DRAG & DROP & CLICK-TO-WIRE
   ========================================================================= */

export const CIRCUIT_POSITIONS_STORAGE_KEY = 'netra_circuit_node_positions_v1';

function TopologyCanvas({
  data,
  selectedNode,
  onSelectNode,
  algoResults,
  activeAlgo,
  onAddDevice,
  onConnectDevices,
  onDisconnectDevices,
  onRemoveDevice,
  onImportPkt,
  onSavePkt,
  canExportPkt = true,
  wireStartNodeId,
  onWireStartHandled,
  onNodePositionChange,
  onResetPositions,
  fullWidth = false,
}) {
  const svgRef = useRef(null);
  const pktFileInputRef = useRef(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState(null); // canvas background panning
  const [draggingNode, setDraggingNode] = useState(null); // node being dragged
  const [nodePositions, setNodePositions] = useState({}); // custom positions stay in this session only
  const [wireMode, setWireMode] = useState(false); // interactive wire connection mode
  const [wireSource, setWireSource] = useState(null); // first node clicked in wire mode
  const [wireCursor, setWireCursor] = useState(null); // mouse position for live rubber-band wire
  const [pendingCable, setPendingCable] = useState(null);
  const [cableType, setCableType] = useState('AUTO');
  const [sourcePort, setSourcePort] = useState('');
  const [targetPort, setTargetPort] = useState('');
  const [cableError, setCableError] = useState('');
  const [isCableSaving, setIsCableSaving] = useState(false);
  const [selectedCableId, setSelectedCableId] = useState(null);
  const [isCiscoWhiteTheme, setIsCiscoWhiteTheme] = useState(true);
  const [isDragOverCanvas, setIsDragOverCanvas] = useState(false); // visual drop zone highlight
  const [activeStamp, setActiveStamp] = useState(null); // { id, type, prefix, model, name, tag, isContinuous }
  const [selectedCategory, setSelectedCategory] = useState('all'); // category filter
  const [isPktActionBusy, setIsPktActionBusy] = useState(false);
  const [isHistoryBusy, setIsHistoryBusy] = useState(false);
  const historyRef = useRef({ undo: [], redo: [] });
  const [historyVersion, setHistoryVersion] = useState(0);
  const dragDidHappen = useRef(false); // prevent click after drag
  const dragCounter = useRef(0); // counter to prevent dragleave flicker across SVG elements

  const updateNodePosition = useCallback((id, name, pos) => {
    if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') return;
    setNodePositions((prev) => {
      const next = { ...prev };
      if (id !== undefined && id !== null) {
        next[id] = pos;
        next[String(id)] = pos;
      }
      if (name) {
        next[name] = pos;
      }
      return next;
    });
  }, []);

  const recordHistory = useCallback((action) => {
    historyRef.current.undo.push(action);
    historyRef.current.redo = [];
    setHistoryVersion((version) => version + 1);
  }, []);

  const nodes = data?.nodes || EMPTY_NODES;
  const edges = data?.edges || EMPTY_EDGES;
  useEffect(() => {
    if (wireStartNodeId === null || wireStartNodeId === undefined) return;
    const source = nodes.find((node) => String(node.id) === String(wireStartNodeId));
    if (source) {
      setWireMode(true);
      setWireSource(source);
      setWireCursor(null);
      setPendingCable(null);
      setCableError('');
      setActiveStamp(null);
      setSelectedCableId(null);
    }
    onWireStartHandled?.();
  }, [nodes, onWireStartHandled, wireStartNodeId]);
  const filteredCatalog = useMemo(() => {
    if (selectedCategory === 'all') return CISCO_CATALOG;
    return CISCO_CATALOG.filter((item) => item.category === selectedCategory);
  }, [selectedCategory]);
  const layout = useMemo(() => {
    try {
      return buildLayout(nodes, edges);
    } catch (err) {
      console.error('buildLayout error:', err);
      return { positions: {}, width: CANVAS_MIN_WIDTH, height: 560, maxTier: 0 };
    }
  }, [nodes, edges]);

  const canvasWidth = typeof layout?.width === 'number' && Number.isFinite(layout.width) && layout.width > 0
    ? layout.width
    : CANVAS_MIN_WIDTH;
  const canvasHeight = typeof layout?.height === 'number' && Number.isFinite(layout.height) && layout.height > 0
    ? layout.height
    : 560;

  // Combine algorithmic hierarchical layout with node-level drop coords and user-dragged overrides
  const effectivePositions = useMemo(() => {
    const merged = { ...(layout?.positions || {}) };
    // Node-level x/y from drop position (survives tempId → saved.id swap)
    nodes.forEach((node) => {
      if (
        node.x !== undefined && node.y !== undefined &&
        Number.isFinite(node.x) && Number.isFinite(node.y)
      ) {
        merged[node.id] = { x: node.x, y: node.y };
      }
    });
    // Persistent user positions (highest priority, keyed by exact ID, string ID, or permanent Name)
    nodes.forEach((node) => {
      const pos =
        nodePositions[node.id] ??
        nodePositions[String(node.id)] ??
        (node.name ? nodePositions[node.name] : null);

      if (
        pos &&
        typeof pos.x === 'number' && Number.isFinite(pos.x) &&
        typeof pos.y === 'number' && Number.isFinite(pos.y)
      ) {
        merged[node.id] = { x: pos.x, y: pos.y };
      }
    });
    return merged;
  }, [layout?.positions, nodes, nodePositions]);

  const pendingSourcePorts = pendingCable ? getAvailablePortsForNode(pendingCable.source, edges) : [];
  const pendingTargetPorts = pendingCable ? getAvailablePortsForNode(pendingCable.target, edges) : [];

  const submitPendingCable = async (event) => {
    event.preventDefault();
    if (!pendingCable || !sourcePort || !targetPort) {
      setCableError('Choose an available port on both devices.');
      return;
    }
    setIsCableSaving(true);
    setCableError('');
    const config = { cable_type: cableType, local_interface: sourcePort, remote_interface: targetPort };
    try {
      const edge = await onConnectDevices?.(pendingCable.source.id, pendingCable.target.id, config);
      if (!edge) {
        setCableError('The cable was not added. Check the selected ports and try again.');
        return;
      }
      recordHistory({
        kind: 'cable',
        edge,
        sourceId: pendingCable.source.id,
        targetId: pendingCable.target.id,
        config,
      });
      setPendingCable(null);
      setCableError('');
    } finally {
      setIsCableSaving(false);
    }
  };

  const handleUndo = async () => {
    const action = historyRef.current.undo.pop();
    if (!action) return;
    setIsHistoryBusy(true);
    try {
      if (action.kind === 'cable') {
        const removed = await onDisconnectDevices?.(action.edge);
        if (removed === false) {
          historyRef.current.undo.push(action);
          return;
        }
      } else if (action.kind === 'disconnect') {
        const restored = await onConnectDevices?.(action.sourceId, action.targetId, action.config);
        if (!restored) {
          historyRef.current.undo.push(action);
          return;
        }
        action.edge = restored;
        const priorAdd = [...historyRef.current.undo].reverse().find((item) => (
          item.kind === 'cable'
          && ((String(item.sourceId) === String(action.sourceId) && String(item.targetId) === String(action.targetId))
            || (String(item.sourceId) === String(action.targetId) && String(item.targetId) === String(action.sourceId)))
        ));
        if (priorAdd) priorAdd.edge = restored;
      } else if (action.kind === 'move') {
        updateNodePosition(action.id, action.name, action.from);
        onNodePositionChange?.(action.id, action.name, action.from);
      } else if (action.kind === 'add-node') {
        const removed = await onRemoveDevice?.(action.node);
        if (removed === false) {
          historyRef.current.undo.push(action);
          return;
        }
      }
      historyRef.current.redo.push(action);
    } catch (err) {
      historyRef.current.undo.push(action);
      console.error('Canvas undo failed:', err);
    } finally {
      setIsHistoryBusy(false);
      setHistoryVersion((version) => version + 1);
    }
  };

  const handleRedo = async () => {
    const action = historyRef.current.redo.pop();
    if (!action) return;
    setIsHistoryBusy(true);
    try {
      if (action.kind === 'cable') {
        const edge = await onConnectDevices?.(action.sourceId, action.targetId, action.config);
        if (!edge) {
          historyRef.current.redo.push(action);
          return;
        }
        action.edge = edge;
        const laterDelete = [...historyRef.current.redo].reverse().find((item) => (
          item.kind === 'disconnect'
          && ((String(item.sourceId) === String(action.sourceId) && String(item.targetId) === String(action.targetId))
            || (String(item.sourceId) === String(action.targetId) && String(item.targetId) === String(action.sourceId)))
        ));
        if (laterDelete) laterDelete.edge = edge;
      } else if (action.kind === 'disconnect') {
        const removed = await onDisconnectDevices?.(action.edge);
        if (removed === false) {
          historyRef.current.redo.push(action);
          return;
        }
      } else if (action.kind === 'move') {
        updateNodePosition(action.id, action.name, action.to);
        onNodePositionChange?.(action.id, action.name, action.to);
      } else if (action.kind === 'add-node') {
        const node = await onAddDevice?.(action.deviceType, action.prefix, action.position, action.model);
        if (!node) {
          historyRef.current.redo.push(action);
          return;
        }
        action.node = node;
      }
      historyRef.current.undo.push(action);
    } catch (err) {
      historyRef.current.redo.push(action);
      console.error('Canvas redo failed:', err);
    } finally {
      setIsHistoryBusy(false);
      setHistoryVersion((version) => version + 1);
    }
  };

  const canUndo = historyVersion >= 0 && historyRef.current.undo.length > 0;
  const canRedo = historyVersion >= 0 && historyRef.current.redo.length > 0;

  const highlightedNodeIds = useMemo(() => {
    if (activeAlgo === 'shortest_path' && algoResults?.path) return new Set(algoResults.path);
    if ((activeAlgo === 'bfs' || activeAlgo === 'dfs') && algoResults?.visited_nodes) return new Set(algoResults.visited_nodes);
    return new Set();
  }, [activeAlgo, algoResults]);

  const highlightedEdgeKeys = useMemo(() => {
    const keys = new Set();
    const pathEdges = activeAlgo === 'shortest_path'
      ? (algoResults?.path || []).slice(1).map((id, index) => [algoResults.path[index], id])
      : ((activeAlgo === 'bfs' || activeAlgo === 'dfs') ? algoResults?.traversal_edges || [] : []);
    pathEdges.forEach(([source, target]) => {
      keys.add(`${source}-${target}`);
      keys.add(`${target}-${source}`);
    });
    return keys;
  }, [activeAlgo, algoResults]);

  // Convert browser client coordinates to SVG canvas viewBox coordinates
  const canvasPoint = useCallback((clientX, clientY) => {
    try {
      const svg = svgRef.current;
      if (!svg) return { x: clientX, y: clientY };
      const matrix = svg.getScreenCTM?.();
      if (matrix) {
        const point = svg.createSVGPoint();
        point.x = clientX;
        point.y = clientY;
        const transformed = point.matrixTransform(matrix.inverse());
        if (Number.isFinite(transformed.x) && Number.isFinite(transformed.y)) {
          return { x: transformed.x, y: transformed.y };
        }
      }
      const rect = svg.getBoundingClientRect();
      const scaleX = (canvasWidth || 1080) / (rect.width || 1);
      const scaleY = (canvasHeight || 560) / (rect.height || 1);
      return {
        x: (clientX - rect.left) * scaleX,
        y: (clientY - rect.top) * scaleY,
      };
    } catch {
      return { x: clientX, y: clientY };
    }
  }, [canvasWidth, canvasHeight]);

  const zoomAt = (nextZoom, clientX, clientY) => {
    const boundedZoom = Math.max(0.4, Math.min(2.6, nextZoom));
    if (clientX === undefined || clientY === undefined) {
      setZoom(boundedZoom);
      return;
    }
    const { x: pointX, y: pointY } = canvasPoint(clientX, clientY);
    const contentX = (pointX - pan.x) / zoom;
    const contentY = (pointY - pan.y) / zoom;
    setPan({ x: pointX - contentX * boundedZoom, y: pointY - contentY * boundedZoom });
    setZoom(boundedZoom);
  };

  // Gentle, smooth scroll-wheel zoom (tuned sensitivity)
  const handleWheel = (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const zoomFactor = Math.exp(-event.deltaY * 0.001);
    const clampedFactor = Math.min(Math.max(zoomFactor, 0.95), 1.05);
    zoomAt(zoom * clampedFactor, event.clientX, event.clientY);
  };

  // Canvas background pointer down (Panning OR Cisco Stamp Placement)
  const handleCanvasPointerDown = (event) => {
    if (event.button !== 0) return;
    setSelectedCableId(null);
    if (event.target.closest?.('.cisco-node')) return;

    // CISCO PACKET TRACER STAMP / MULTI-ADD PLACEMENT MODE
    if (activeStamp) {
      const pt = canvasPoint(event.clientX, event.clientY);
      const contentX = Math.round((pt.x - pan.x) / zoom);
      const contentY = Math.round((pt.y - pan.y) / zoom);

      Promise.resolve(onAddDevice?.(activeStamp.type, activeStamp.prefix, { x: contentX, y: contentY }, activeStamp.model))
        .then((created) => {
          if (created) {
            const position = { x: contentX, y: contentY };
            updateNodePosition(created.id, created.name, position);
            onSelectNode?.(created);
            recordHistory({
              kind: 'add-node', node: created, deviceType: activeStamp.type,
              prefix: activeStamp.prefix, model: activeStamp.model, position,
            });
          }
        })
        .catch((error) => console.error('Device placement failed:', error));

      if (!activeStamp.isContinuous) {
        // Disarm after single placement if not continuous
        setActiveStamp(null);
      }
      return;
    }

    const startCanvasPoint = canvasPoint(event.clientX, event.clientY);
    const startPanX = pan.x;
    const startPanY = pan.y;

    setDrag(true);

    const onPointerMove = (e) => {
      const pointerPoint = canvasPoint(e.clientX, e.clientY);
      const dx = pointerPoint.x - startCanvasPoint.x;
      const dy = pointerPoint.y - startCanvasPoint.y;
      setPan({
        x: Math.round(startPanX + dx),
        y: Math.round(startPanY + dy),
      });
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      setDrag(false);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  // Device Node pointer down (Smooth dragging with window listeners)
  const handleNodePointerDown = (event, node) => {
    if (wireMode) {
      // In wire mode, clicks connect devices; do not drag
      return;
    }
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelectedCableId(null);

    const startCanvasPoint = canvasPoint(event.clientX, event.clientY);
    const initialPos = effectivePositions[node.id] || { x: 200, y: 200 };
    let hasMoved = false;
    let finalPosition = initialPos;

    setDraggingNode(node);

    const onPointerMove = (e) => {
      const pointerPoint = canvasPoint(e.clientX, e.clientY);
      const dx = (pointerPoint.x - startCanvasPoint.x) / zoom;
      const dy = (pointerPoint.y - startCanvasPoint.y) / zoom;
      if (Math.hypot(pointerPoint.x - startCanvasPoint.x, pointerPoint.y - startCanvasPoint.y) > 3) {
        hasMoved = true;
      }
      const newX = Math.round(initialPos.x + dx);
      const newY = Math.round(initialPos.y + dy);

      if (Number.isFinite(newX) && Number.isFinite(newY)) {
        finalPosition = { x: newX, y: newY };
        updateNodePosition(node.id, node.name, finalPosition);
      }
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      setDraggingNode(null);

      if (!hasMoved) {
        // Was a simple click on the device: Select it into inspector!
        onSelectNode?.(node);
      } else {
        const startingPosition = { x: initialPos.x, y: initialPos.y };
        if (startingPosition.x !== finalPosition.x || startingPosition.y !== finalPosition.y) {
          onNodePositionChange?.(node.id, node.name, finalPosition);
          recordHistory({ kind: 'move', id: node.id, name: node.name, from: startingPosition, to: finalPosition });
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  // SVG Pointer Move (Tracks wire cursor in Wire Mode)
  const handleSvgPointerMove = (event) => {
    if (wireMode && wireSource) {
      const pt = canvasPoint(event.clientX, event.clientY);
      setWireCursor({
        x: Math.round((pt.x - pan.x) / zoom),
        y: Math.round((pt.y - pan.y) / zoom),
      });
    }
  };

  // Node Click: handles Wire Mode connections
  const handleNodeClick = (node) => {
    if (wireMode) {
      if (!wireSource) {
        // First device clicked: set as wire source
        setWireSource(node);
      } else {
        // Second device clicked: connect devices
        if (wireSource.id === node.id) {
          return;
        }
        setWireMode(false);
        setPendingCable({ source: wireSource, target: node });
        setCableType('AUTO');
        setSourcePort(getAvailablePortsForNode(wireSource, edges)[0] || '');
        setTargetPort(getAvailablePortsForNode(node, edges)[0] || '');
        setCableError('');
        setWireSource(null);
        setWireCursor(null);
      }
    }
  };

  // Cancel Wire Mode & Stamp Mode on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setWireMode(false);
        setWireSource(null);
        setWireCursor(null);
        setActiveStamp(null);
        setPendingCable(null);
        setCableError('');
        setSelectedCableId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const resetLayout = () => {
    try {
      localStorage.removeItem(CIRCUIT_POSITIONS_STORAGE_KEY);
    } catch {}
    setNodePositions({});
    onResetPositions?.();
    resetView();
  };

  const handlePktImport = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIsPktActionBusy(true);
    try {
      await onImportPkt?.(file);
    } finally {
      setIsPktActionBusy(false);
      event.target.value = '';
    }
  };

  const handlePktSave = async () => {
    setIsPktActionBusy(true);
    try {
      await onSavePkt?.({
        ...(data || {}),
        nodes: nodes.map((node) => ({ ...node, ...(effectivePositions[node.id] || {}) })),
        edges,
        total_nodes: nodes.length,
        total_edges: edges.length,
        sourceXml: data?.sourceXml || null,
      });
    } finally {
      setIsPktActionBusy(false);
    }
  };

  // Handle Drag-and-Drop from Equipment Dock onto Canvas
  const handleCanvasDragEnter = (e) => {
    e.preventDefault();
    dragCounter.current += 1;
    setIsDragOverCanvas(true);
  };

  const handleCanvasDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOverCanvas) {
      setIsDragOverCanvas(true);
    }
  };

  const handleCanvasDragLeave = (e) => {
    e.preventDefault();
    dragCounter.current -= 1;
    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setIsDragOverCanvas(false);
    }
  };

  const handleCanvasDrop = async (e) => {
    e.preventDefault();
    dragCounter.current = 0;
    setIsDragOverCanvas(false);
    const type = e.dataTransfer.getData('device_type');
    const prefix = e.dataTransfer.getData('device_prefix');
    const model = e.dataTransfer.getData('device_model') || '';
    if (!type) return; // Not a device drag
    const pt = canvasPoint(e.clientX, e.clientY);
    const contentX = Math.round((pt.x - pan.x) / zoom);
    const contentY = Math.round((pt.y - pan.y) / zoom);

    const position = { x: contentX, y: contentY };
    const created = await onAddDevice?.(type, prefix, position, model);
    if (created) {
      updateNodePosition(created.id, created.name, position);
      onSelectNode?.(created);
      recordHistory({ kind: 'add-node', node: created, deviceType: type, prefix, model, position });
    }
  };

  // Cisco Packet Tracer Stamp Selection (Click or Ctrl+Click for Continuous Placement)
  const handleDockItemSelect = (e, item) => {
    if (dragDidHappen.current) {
      dragDidHappen.current = false;
      return;
    }
    // If Ctrl/Meta key is held OR multi-add toggle is ON: Continuous Placement Mode
    const isContinuous = Boolean(e?.ctrlKey || e?.metaKey);

    if (activeStamp && activeStamp.id === item.id) {
      // Toggle off if clicked again
      setActiveStamp(null);
      return;
    }

    setActiveStamp({
      id: item.id,
      type: item.type,
      prefix: item.prefix,
      model: item.model,
      name: item.name,
      tag: item.tag,
      isContinuous,
    });

    if (wireMode) {
      setWireMode(false);
      setWireSource(null);
      setWireCursor(null);
    }
  };

  return (
    <div className={`topology-visualization ${fullWidth ? 'is-circuit-designer-full' : ''} ${isCiscoWhiteTheme ? 'cisco-theme-pt' : 'cisco-theme-noc'} ${wireMode ? 'is-wire-mode' : ''}`}>
      <div
        className={`topology-stage ${isDragOverCanvas ? 'drag-over-active' : ''}`}
        onDragEnter={handleCanvasDragEnter}
        onDragOver={handleCanvasDragOver}
        onDragLeave={handleCanvasDragLeave}
        onDrop={handleCanvasDrop}
      >
        {/* Visual drop indicator overlay when dragging a device over canvas */}
        {isDragOverCanvas && (
          <div className="cisco-drop-indicator">
            <Plus size={20} className="pulse-icon" />
            <span>Drop device here to place on topology</span>
          </div>
        )}

        {/* Wire Mode Interactive Banner */}
        {wireMode && (
          <div className="cisco-wire-mode-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Zap size={16} className="spinner-sm" color="#f59e0b" />
              <span>
                {!wireSource
                  ? 'Cable Tool Active: Click the FIRST device to attach wire'
                  : `Cable attached to ${wireSource.name}: Now click the TARGET device to complete connection`}
              </span>
            </div>
            <button
              type="button"
              className="cisco-wire-cancel-btn"
              onClick={() => {
                setWireMode(false);
                setWireSource(null);
                setWireCursor(null);
              }}
            >
              Cancel (Esc)
            </button>
          </div>
        )}

        {/* Cisco Packet Tracer Stamp Mode Banner */}
        {activeStamp && (
          <div className="cisco-stamp-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Plus size={16} color="#38bdf8" />
              <span>
                {activeStamp.isContinuous
                  ? `Stamp Mode (Continuous): Click anywhere on canvas to place "${activeStamp.name}". (Press Esc to finish)`
                  : `Stamp Mode: Click canvas to place "${activeStamp.name}". (Hold Ctrl while clicking palette to place multiple)`}
              </span>
            </div>
            <button
              type="button"
              className="cisco-wire-cancel-btn"
              onClick={() => setActiveStamp(null)}
            >
              Done (Esc)
            </button>
          </div>
        )}

        {/* View controls stay pinned while the topology workspace scrolls. */}
        <div className="canvas-toolbar" aria-label="Topology view controls">
          <button
            className="canvas-btn"
            onClick={() => setIsCiscoWhiteTheme(!isCiscoWhiteTheme)}
            title={isCiscoWhiteTheme ? "Switch to Dark NOC Canvas" : "Switch to Cisco PT White Canvas"}
            aria-label="Toggle Canvas Theme"
          >
            {isCiscoWhiteTheme ? <Moon size={15} /> : <Sun size={15} />}
          </button>
          <div className="canvas-toolbar-divider" />
          <button className="canvas-btn" onClick={handleUndo} disabled={!canUndo || isHistoryBusy} title="Undo" aria-label="Undo">
            <Undo2 size={15} />
          </button>
          <button className="canvas-btn" onClick={handleRedo} disabled={!canRedo || isHistoryBusy} title="Redo" aria-label="Redo">
            <Redo2 size={15} />
          </button>
          <div className="canvas-toolbar-divider" />
          <button className="canvas-btn" onClick={() => zoomAt(zoom * 1.12)} title="Zoom in" aria-label="Zoom in">
            <ZoomIn size={16} />
          </button>
          <span className="canvas-zoom-level">{Math.round(zoom * 100)}%</span>
          <button className="canvas-btn" onClick={() => zoomAt(zoom / 1.12)} title="Zoom out" aria-label="Zoom out">
            <ZoomOut size={16} />
          </button>
          <button className="canvas-btn" onClick={resetLayout} title="Reset layout to hierarchy" aria-label="Reset layout">
            <RotateCcw size={15} />
          </button>
          <button className="canvas-btn" onClick={resetView} title="Fit topology" aria-label="Fit topology">
            <Maximize2 size={15} />
          </button>
        </div>

        {pendingCable && (
          <div className="cable-config-overlay" onMouseDown={(event) => event.stopPropagation()}>
            <form className="cable-config-card" onSubmit={submitPendingCable} role="dialog" aria-modal="true" aria-labelledby="cable-config-title">
              <div className="cable-config-heading">
                <div>
                  <span className="cable-config-eyebrow">CONNECT DEVICES</span>
                  <h2 id="cable-config-title">Cable setup</h2>
                </div>
                <button type="button" className="canvas-btn" onClick={() => setPendingCable(null)} aria-label="Close cable setup">
                  <X size={16} />
                </button>
              </div>
              <p className="cable-config-endpoints">
                {pendingCable.source.name} <span>↔</span> {pendingCable.target.name}
              </p>
              <label className="cable-config-field">
                <span>Cable type</span>
                <select className="form-select" value={cableType} onChange={(event) => setCableType(event.target.value)}>
                  {CABLE_TYPES.map((cable) => <option key={cable.value} value={cable.value}>{cable.label}</option>)}
                </select>
              </label>
              <div className="cable-config-port-grid">
                <label className="cable-config-field">
                  <span>{pendingCable.source.name} port</span>
                  <select className="form-select" value={sourcePort} onChange={(event) => setSourcePort(event.target.value)} required>
                    {pendingSourcePorts.map((port) => <option key={port} value={port}>{port}</option>)}
                  </select>
                </label>
                <label className="cable-config-field">
                  <span>{pendingCable.target.name} port</span>
                  <select className="form-select" value={targetPort} onChange={(event) => setTargetPort(event.target.value)} required>
                    {pendingTargetPorts.map((port) => <option key={port} value={port}>{port}</option>)}
                  </select>
                </label>
              </div>
              {(pendingSourcePorts.length === 0 || pendingTargetPorts.length === 0) && (
                <p className="cable-config-error">No free compatible ports are available on one of these devices.</p>
              )}
              {cableError && <p className="cable-config-error">{cableError}</p>}
              <div className="cable-config-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setPendingCable(null)} disabled={isCableSaving}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={isCableSaving || !sourcePort || !targetPort}>
                  {isCableSaving ? 'Connecting…' : 'Connect cable'}
                </button>
              </div>
            </form>
          </div>
        )}

          <svg
            ref={svgRef}
            className={`topology-svg ${drag ? 'is-panning' : ''} ${draggingNode ? 'is-dragging-node' : ''} ${wireMode ? 'wire-crosshair' : ''} ${activeStamp ? 'stamp-crosshair' : ''}`}
            style={{ width: `max(100%, ${canvasWidth}px)`, height: `max(100%, ${canvasHeight}px)` }}
            viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
            preserveAspectRatio="xMidYMid meet"
            aria-label="Cisco Packet Tracer Network Topology"
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleSvgPointerMove}
            onWheel={handleWheel}
          >
            <defs>
              <filter id="cisco-device-shadow" x="-30%" y="-30%" width="160%" height="180%">
                <feDropShadow dx="0" dy="4" stdDeviation="3" floodColor="#0f172a" floodOpacity="0.25" />
              </filter>
              <linearGradient id="cisco-router-top" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1e8a96" />
                <stop offset="100%" stopColor="#0d616c" />
              </linearGradient>
              <linearGradient id="cisco-router-side" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0e5660" />
                <stop offset="100%" stopColor="#08383f" />
              </linearGradient>

              <linearGradient id="cisco-router2911-top" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#156e79" />
                <stop offset="100%" stopColor="#08474f" />
              </linearGradient>
              <linearGradient id="cisco-router2911-side" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0a3940" />
                <stop offset="100%" stopColor="#042226" />
              </linearGradient>

              <linearGradient id="cisco-switch-top" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#25889b" />
                <stop offset="100%" stopColor="#155f6e" />
              </linearGradient>
              <linearGradient id="cisco-switch-front" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#11505c" />
                <stop offset="100%" stopColor="#09313a" />
              </linearGradient>

              <linearGradient id="cisco-switch3560-top" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0284c7" />
                <stop offset="100%" stopColor="#0369a1" />
              </linearGradient>
              <linearGradient id="cisco-switch3560-side" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#075985" />
                <stop offset="100%" stopColor="#0c4a6e" />
              </linearGradient>

              <linearGradient id="cisco-server-front" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#546e7a" />
                <stop offset="100%" stopColor="#37474f" />
              </linearGradient>

              <linearGradient id="cisco-printer-body" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#94a3b8" />
                <stop offset="100%" stopColor="#475569" />
              </linearGradient>

              <linearGradient id="cisco-asa-wall" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#be123c" />
                <stop offset="100%" stopColor="#881337" />
              </linearGradient>

              <linearGradient id="cisco-wrt-blue" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0284c7" />
                <stop offset="100%" stopColor="#075985" />
              </linearGradient>

              <linearGradient id="cisco-cloud-gradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="100%" stopColor="#0284c7" />
              </linearGradient>

              <linearGradient id="cisco-pc-bezel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#64748b" />
                <stop offset="100%" stopColor="#475569" />
              </linearGradient>
              <linearGradient id="cisco-screen-bg" x1="0" y1="0" x2="0.4" y2="1">
                <stop offset="0%" stopColor="#0284c7" />
                <stop offset="60%" stopColor="#0369a1" />
                <stop offset="100%" stopColor="#075985" />
              </linearGradient>

              <linearGradient id="cisco-laptop-lid" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0284c7" />
                <stop offset="100%" stopColor="#0369a1" />
              </linearGradient>
              <linearGradient id="cisco-laptop-base" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#64748b" />
                <stop offset="100%" stopColor="#334155" />
              </linearGradient>

              <pattern id="cisco-grid-light" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="12" cy="12" r="0.7" fill="#cbd5e1" />
              </pattern>
              <pattern id="cisco-grid-dark" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="12" cy="12" r="0.7" fill="#1e293b" />
              </pattern>
            </defs>

            <rect
              x="0"
              y="0"
              width={canvasWidth}
              height={canvasHeight}
              fill={isCiscoWhiteTheme ? 'url(#cisco-grid-light)' : 'url(#cisco-grid-dark)'}
            />

            <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
              {/* Connections (Cisco Copper, Serial, Console Cables with Link Lights) */}
              {edges.map((edge) => {
                const source = effectivePositions[edge.source];
                const target = effectivePositions[edge.target];
                if (!source || !target) return null;
                const isHighlighted = highlightedEdgeKeys.has(`${edge.source}-${edge.target}`);
                return (
                  <CiscoLinkCable
                    key={`edge-${edge.id}`}
                    edge={edge}
                    sourcePos={source}
                    targetPos={target}
                    isHighlighted={isHighlighted}
                    isSelected={selectedCableId !== null && String(selectedCableId) === String(edge.id)}
                    onSelect={(selectedEdge) => setSelectedCableId(selectedEdge.id)}
                    onDelete={async (selectedEdge) => {
                      const removed = await onDisconnectDevices?.(selectedEdge);
                      if (removed === false) return;
                      const config = {
                        cable_type: selectedEdge.cable_type || 'AUTO',
                        local_interface: selectedEdge.local_interface || '',
                        remote_interface: selectedEdge.remote_interface || '',
                      };
                      recordHistory({
                        kind: 'disconnect',
                        edge: selectedEdge,
                        sourceId: selectedEdge.source,
                        targetId: selectedEdge.target,
                        config,
                      });
                      setSelectedCableId(null);
                    }}
                  />
                );
              })}

              {/* Live Rubber-Band Wire Preview in Wire Mode */}
              {wireMode && wireSource && wireCursor && effectivePositions[wireSource.id] && (
                <g className="cisco-live-wire" pointerEvents="none">
                  <line
                    x1={effectivePositions[wireSource.id].x}
                    y1={effectivePositions[wireSource.id].y}
                    x2={wireCursor.x}
                    y2={wireCursor.y}
                    stroke="#f59e0b"
                    strokeWidth="2.8"
                    strokeDasharray="6 4"
                  />
                  <circle cx={effectivePositions[wireSource.id].x} cy={effectivePositions[wireSource.id].y} r="6" fill="#f59e0b" />
                  <circle cx={wireCursor.x} cy={wireCursor.y} r="6" fill="#38bdf8" stroke="#ffffff" strokeWidth="2" />
                </g>
              )}

              {/* Devices (Cisco 2901, 2960, Server-PT, PC-PT, Laptop-PT) */}
              {nodes.map((node) => {
                const position = effectivePositions[node.id];
                if (!position) return null;
                return (
                  <NetworkNode
                    key={`node-${node.id}`}
                    node={node}
                    position={position}
                    selected={selectedNode?.id === node.id}
                    highlighted={highlightedNodeIds.has(node.id)}
                    isWireSource={wireSource?.id === node.id}
                    isWireTargetCandidate={wireMode && Boolean(wireSource) && wireSource.id !== node.id}
                    isDragging={draggingNode?.id === node.id}
                    onPointerDown={handleNodePointerDown}
                    onClick={handleNodeClick}
                  />
                );
              })}
            </g>
          </svg>

      </div>

      {/* CISCO PACKET TRACER BOTTOM EQUIPMENT DOCK (DEVICE PALETTE) */}
      <div className="cisco-equipment-dock" aria-label="Cisco Packet Tracer Device Palette">
        <div className="cisco-dock-header">
          <div className="cisco-dock-categories">
            <span className="cisco-dock-title">DEVICES</span>
            <div className="cisco-cat-tabs" aria-label="Filter devices">
              {[
                { id: 'all', label: 'All' },
                { id: 'routers', label: 'Routers' },
                { id: 'switches', label: 'Switches' },
                { id: 'endpoints', label: 'End devices' },
                { id: 'security', label: 'Security & wireless' },
                { id: 'wan', label: 'WAN & cloud' },
                { id: 'cables', label: 'Cables' },
              ].map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`cisco-cat-tab ${selectedCategory === cat.id ? 'is-active' : ''}`}
                  onClick={() => setSelectedCategory(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>
          <div className="canvas-file-actions" aria-label="Topology file actions">
            {canExportPkt && <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handlePktSave}
                disabled={isPktActionBusy}
                title="Save this canvas as a Cisco Packet Tracer file"
              >
                <Download size={13} />
                <span>{isPktActionBusy ? 'Working…' : 'Save .pkt'}</span>
            </button>}
            <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => pktFileInputRef.current?.click()}
                disabled={isPktActionBusy}
                title="Open a Cisco Packet Tracer file"
              >
                <Upload size={13} />
                <span>Open .pkt</span>
            </button>
            <input
                ref={pktFileInputRef}
                type="file"
                accept=".pkt,application/octet-stream"
                onChange={handlePktImport}
                hidden
            />
          </div>
        </div>

        <div className="cisco-dock-items">
          {/* Catalog Device Items */}
          {filteredCatalog.map((item) => {
            const isArmed = activeStamp?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`cisco-dock-btn ${isArmed ? 'is-active-stamp' : ''}`}
                draggable="true"
                onDragStart={(e) => {
                  dragDidHappen.current = true;
                  e.dataTransfer.setData('device_type', item.type);
                  e.dataTransfer.setData('device_prefix', item.prefix);
                  e.dataTransfer.setData('device_model', item.model);
                  e.dataTransfer.setData('text/plain', item.name);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onDragEnd={() => {
                  setTimeout(() => { dragDidHappen.current = false; }, 150);
                }}
                onClick={(e) => handleDockItemSelect(e, item)}
                title={`Drag onto canvas, or click to place. Hold Ctrl+Click to place continuously.`}
              >
                <div className="cisco-dock-icon">
                  <DockItemIcon icon={item.icon} />
                </div>
                <span className="cisco-dock-tag">{item.tag}</span>
                <span className="cisco-dock-name">{item.name}</span>
              </button>
            );
          })}
          {selectedCategory === 'cables' && (
            <button
              type="button"
              className={`cisco-dock-btn cisco-cable-btn ${wireMode ? 'is-wire-active' : ''}`}
              onClick={() => {
                setWireMode((active) => !active);
                setWireSource(null);
                setWireCursor(null);
                setActiveStamp(null);
              }}
              title={wireMode ? 'Cancel cable tool (Esc)' : 'Connect two devices, then choose cable type and ports'}
              aria-label={wireMode ? 'Cancel cable tool' : 'Connect devices with cable'}
            >
              <div className="cisco-dock-icon">
                <Zap size={18} color="#f59e0b" />
              </div>
              <span className="cisco-dock-tag cable-tag">CABLE</span>
              <span className="cisco-dock-name">Connect Cable</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default TopologyCanvas;
