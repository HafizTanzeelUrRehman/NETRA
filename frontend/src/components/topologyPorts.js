export const CABLE_TYPES = [
  { value: 'AUTO', label: 'Automatic' },
  { value: 'COPPER_STRAIGHT_THROUGH', label: 'Copper straight-through' },
  { value: 'COPPER_CROSSOVER', label: 'Copper crossover' },
  { value: 'FIBER', label: 'Fiber' },
  { value: 'SERIAL_DCE', label: 'Serial DCE' },
  { value: 'SERIAL_DTE', label: 'Serial DTE' },
  { value: 'COAXIAL', label: 'Coaxial' },
  { value: 'PHONE', label: 'Phone' },
  { value: 'CONSOLE', label: 'Console' },
];

export function getDevicePortOptions(device) {
  const declared = Array.isArray(device?.ports)
    ? device.ports.map((port) => typeof port === 'string' ? port : port?.name).filter(Boolean)
    : [];
  if (declared.length) return [...new Set(declared)];

  const model = `${device?.model || ''} ${device?.description || ''} ${device?.name || ''}`.toLowerCase();
  const type = String(device?.device_type || '').toLowerCase();

  if (type.includes('switch') || /2960|2950|3560|3650/.test(model)) {
    const portCount = /3650/.test(model) ? 48 : 24;
    const fastEthernet = Array.from({ length: portCount }, (_, index) => `FastEthernet0/${index + 1}`);
    return [...fastEthernet, 'GigabitEthernet0/1', 'GigabitEthernet0/2'];
  }
  if (type.includes('router') || type.includes('firewall') || /router|isr|asa/.test(model)) {
    if (/4321/.test(model)) return ['GigabitEthernet0/0/0', 'GigabitEthernet0/0/1', 'Serial0/1/0', 'Serial0/1/1'];
    if (/2811|1841/.test(model)) return ['FastEthernet0/0', 'FastEthernet0/1', 'Serial0/0/0', 'Serial0/0/1'];
    if (/asa/.test(model)) return Array.from({ length: 8 }, (_, index) => `Ethernet0/${index}`);
    return ['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2', 'Serial0/0/0', 'Serial0/0/1'];
  }
  if (type.includes('computer') || type.includes('laptop') || /pc-|laptop|printer|tablet|smartphone/.test(model)) {
    return ['FastEthernet0', 'Wireless0'];
  }
  if (type.includes('server') || /server/.test(model)) {
    return ['FastEthernet0', 'GigabitEthernet0/0'];
  }
  if (/modem|cloud|gateway|accesspoint|wrt/.test(model)) {
    return ['Ethernet0', 'Ethernet1', 'FastEthernet0', 'GigabitEthernet0/0', 'Wireless0'];
  }
  return ['GigabitEthernet0/0', 'GigabitEthernet0/1', 'FastEthernet0/1', 'FastEthernet0/2'];
}
