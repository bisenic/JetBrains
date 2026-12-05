import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { lanAddress } from './lan';

function ipv4(address: string, internal = false): NetworkInterfaceInfo {
  return { address, family: 'IPv4', internal, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null };
}

describe('lanAddress', () => {
  it('prefers the real Wi-Fi adapter over VPN and virtual adapters', () => {
    const address = lanAddress(
      {},
      {
        'Radmin VPN': [ipv4('26.66.110.61')],
        'vEthernet (WSL (Hyper-V firewall))': [ipv4('172.20.224.1')],
        'Wi-Fi': [ipv4('192.168.15.69')],
        'Loopback Pseudo-Interface 1': [ipv4('127.0.0.1', true)],
      },
    );
    expect(address).toBe('192.168.15.69');
  });

  it("prefers the laptop's own hotspot over the venue Wi-Fi, whatever the order", () => {
    const wifi = { 'Wi-Fi': [ipv4('192.168.15.69')] };
    const hotspot = { 'Local Area Connection* 10': [ipv4('192.168.137.1')] };
    expect(lanAddress({}, { ...wifi, ...hotspot })).toBe('192.168.137.1');
    expect(lanAddress({}, { ...hotspot, ...wifi })).toBe('192.168.137.1');
  });

  it('skips link-local addresses when a routable one exists', () => {
    expect(lanAddress({}, { Ethernet: [ipv4('169.254.10.2')], en0: [ipv4('10.0.0.7')] })).toBe('10.0.0.7');
  });

  it('SB_HOST overrides the guess, and no network falls back to localhost', () => {
    expect(lanAddress({ SB_HOST: '10.1.2.3' }, {})).toBe('10.1.2.3');
    expect(lanAddress({}, {})).toBe('127.0.0.1');
  });
});
