import { BlockList, isIP } from "node:net";

// Which addresses HQ's server may connect to when it reads a link someone
// pasted. Only addresses on the public internet: never HQ's own machine, the
// host's private network or the cloud's metadata service, so a pasted link
// can't be used to reach anything inside.

const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, including the cloud metadata service
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.31.196.0", 24], // AS112
  ["192.52.193.0", 24], // AMT
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["192.175.48.0", 24], // AS112
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and broadcast
];

// IPv6 is allowed only in global unicast (2000::/3), less the parts of it
// that aren't ordinary hosts or that carry an IPv4 address inside (6to4,
// Teredo), which could point back at a private one. Everything outside it is
// refused (an IPv4-mapped address written with its dotted IPv4 address is
// checked as that address): loopback, unspecified, NAT64, unique local (fc00::/7,
// where the cloud metadata service's IPv6 address is), link-local, multicast.
const BLOCKED_V6: [string, number][] = [
  ["2001::", 23], // protocol assignments, including Teredo
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4
  ["2620:4f:8000::", 48], // AS112
  ["3fff::", 20], // documentation
];

const blocked = new BlockList();
for (const [network, prefix] of BLOCKED_V4) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of BLOCKED_V6) {
  blocked.addSubnet(network, prefix, "ipv6");
}
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

/** Whether `ip` is an address on the public internet HQ may connect to. */
export function isPublicAddress(ip: string): boolean {
  // A zone ("fe80::1%eth0") or brackets never make an address public.
  const bare = ip.replace(/^\[|\]$/g, "");
  if (bare.includes("%")) return false;
  // An IPv4-mapped address ("::ffff:8.8.8.8") is its IPv4 address.
  const address = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare)?.[1] ?? bare;
  switch (isIP(address)) {
    case 4:
      return !blocked.check(address, "ipv4");
    case 6:
      return globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
    default:
      return false;
  }
}
