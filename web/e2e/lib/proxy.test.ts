// @vitest-environment node
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { startProxy, type CuttableProxy } from './proxy.ts'

/** An echo server standing in for FerroSpot. */
async function echoServer(): Promise<net.Server> {
  const server = net.createServer((s) => s.pipe(s))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return server
}

/** Connect, send `msg` and resolve with the reply, or reject if the connection drops. */
function roundTrip(port: number, msg: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(msg))
    s.once('data', (d) => {
      resolve(d.toString())
      s.destroy()
    })
    s.once('error', reject)
    s.once('close', () => reject(new Error('closed')))
  })
}

describe('startProxy', () => {
  let echo: net.Server
  let proxy: CuttableProxy

  afterEach(async () => {
    await proxy.close()
    await new Promise((r) => echo.close(r))
  })

  async function setup() {
    echo = await echoServer()
    const { port } = echo.address() as net.AddressInfo
    proxy = await startProxy({ host: '127.0.0.1', port })
  }

  it('forwards both ways', async () => {
    await setup()
    expect(await roundTrip(proxy.port, 'cq')).toBe('cq')
    expect(proxy.connections).toBe(1)
  })

  it('refuses connections while cut and forwards again once restored', async () => {
    await setup()
    proxy.cut()
    await expect(roundTrip(proxy.port, 'cq')).rejects.toThrow()
    proxy.restore()
    expect(await roundTrip(proxy.port, 'de')).toBe('de')
  })

  it('drops connections that are open when cut', async () => {
    await setup()
    const closed = new Promise<void>((resolve) => {
      const s = net.connect(proxy.port, '127.0.0.1', () => {
        s.once('data', () => proxy.cut())
        s.write('73')
      })
      s.on('error', () => {})
      s.once('close', () => resolve())
    })
    await expect(closed).resolves.toBeUndefined()
  })

  it('drops the client when the target is down', async () => {
    echo = await echoServer()
    const { port } = echo.address() as net.AddressInfo
    await new Promise((r) => echo.close(r))
    echo = await echoServer() // a different port; the old one now refuses
    proxy = await startProxy({ host: '127.0.0.1', port })
    await expect(roundTrip(proxy.port, 'cq')).rejects.toThrow()
  })
})
