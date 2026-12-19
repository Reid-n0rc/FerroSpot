// A TCP pass-through between the browser and FerroSpot that a test can cut and
// restore, to see how the dashboard behaves when the Pi drops off the network
// (Wi-Fi gone, Pi rebooting) and comes back. Runs inside the test process, so
// the test needs no access to the container.
import net from 'node:net'

export interface CuttableProxy {
  /** Port on 127.0.0.1 the browser connects to. */
  port: number
  /** Drop every open connection and refuse new ones. */
  cut(): void
  /** Accept and forward connections again. */
  restore(): void
  /** Connections forwarded so far. */
  readonly connections: number
  close(): Promise<void>
}

export async function startProxy(target: { host: string; port: number }): Promise<CuttableProxy> {
  const open = new Set<net.Socket>()
  let up = true
  let connections = 0

  const server = net.createServer((client) => {
    if (!up) {
      client.destroy()
      return
    }
    connections++
    const upstream = net.connect(target.port, target.host)
    open.add(client)
    open.add(upstream)
    const drop = () => {
      client.destroy()
      upstream.destroy()
      open.delete(client)
      open.delete(upstream)
    }
    client.on('error', drop).on('close', drop)
    upstream.on('error', drop).on('close', drop)
    client.pipe(upstream)
    upstream.pipe(client)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = (server.address() as net.AddressInfo).port

  const cut = () => {
    up = false
    for (const s of open) s.destroy()
    open.clear()
  }

  return {
    port,
    cut,
    restore() {
      up = true
    },
    get connections() {
      return connections
    },
    close() {
      cut()
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
