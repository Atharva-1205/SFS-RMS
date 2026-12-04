import os from 'node:os';

export interface LanEndpoint {
  interfaceName: string;
  ip: string;
  url: string;
}

export function getLanEndpoints(port: number): LanEndpoint[] {
  const interfaces = os.networkInterfaces();
  const endpoints: LanEndpoint[] = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        endpoints.push({
          interfaceName: name,
          ip: addr.address,
          url: `http://${addr.address}:${port}`,
        });
      }
    }
  }

  return endpoints;
}

