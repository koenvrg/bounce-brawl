#!/usr/bin/env python3
"""Bounce Brawl LAN server.

Serves the game files over HTTP and relays WebSocket messages between the
host (the PC that runs the match) and the players on other computers.
Standard library only - no installs needed.

Usage:  python server.py [port] [--no-browser]
"""
import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import socket
import struct
import sys
import webbrowser
from urllib.parse import unquote, urlparse

ROOT = os.path.realpath(os.path.dirname(os.path.abspath(__file__)))
ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
PORT = int(ARGS[0]) if ARGS else 8080
OPEN_BROWSER = '--no-browser' not in sys.argv
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
MAX_MSG = 1 << 20
TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json',
}


def lan_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))  # no packet is sent; just picks the LAN interface
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            ips.add(ip)
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith('127.') and not ip.startswith('169.254.'))


def ws_frame(opcode, payload):
    n = len(payload)
    if n < 126:
        header = struct.pack('!BB', 0x80 | opcode, n)
    elif n < 65536:
        header = struct.pack('!BBH', 0x80 | opcode, 126, n)
    else:
        header = struct.pack('!BBQ', 0x80 | opcode, 127, n)
    return header + payload


async def ws_read(reader):
    b1, b2 = await reader.readexactly(2)
    opcode = b1 & 0x0F
    fin = bool(b1 & 0x80)
    length = b2 & 0x7F
    if length == 126:
        length = struct.unpack('!H', await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack('!Q', await reader.readexactly(8))[0]
    if length > MAX_MSG:
        raise ValueError('message too large')
    mask = await reader.readexactly(4) if b2 & 0x80 else None
    data = await reader.readexactly(length)
    if mask and length:
        m = (mask * (length // 4 + 1))[:length]
        data = (int.from_bytes(data, 'big') ^ int.from_bytes(m, 'big')).to_bytes(length, 'big')
    return fin, opcode, data


class Peer:
    def __init__(self, writer):
        self.writer = writer
        self.queue = asyncio.Queue(maxsize=120)
        self.closed = False
        self.id = None
        self.role = None
        self.name = ''
        self.task = asyncio.create_task(self.pump())

    def enqueue(self, data, opcode=1):
        if self.closed:
            return
        if isinstance(data, str):
            data = data.encode('utf-8')
        try:
            self.queue.put_nowait((opcode, data))
        except asyncio.QueueFull:
            pass  # slow client: drop (state snapshots are sent 30x per second anyway)

    def send(self, obj):
        self.enqueue(json.dumps(obj, separators=(',', ':')))

    def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self.queue.put_nowait((None, None))
        except asyncio.QueueFull:
            self.task.cancel()

    async def pump(self):
        try:
            while True:
                opcode, data = await self.queue.get()
                if opcode is None:
                    self.writer.write(ws_frame(0x8, b''))
                    await self.writer.drain()
                    break
                self.writer.write(ws_frame(opcode, data))
                await self.writer.drain()
        except Exception:
            pass
        finally:
            self.closed = True
            try:
                self.writer.close()
            except Exception:
                pass


class Relay:
    def __init__(self):
        self.host = None
        self.players = {}
        self.next_id = 1

    def on_message(self, peer, msg):
        t = msg.get('t')
        if peer.role is None:
            if t != 'hello':
                return
            role = msg.get('role')
            if role == 'host':
                if self.host and not self.host.closed:
                    peer.send({'t': 'error', 'msg': 'Someone is already hosting a game on this server.'})
                    peer.close()
                    return
                peer.role, peer.id = 'host', 0
                self.host = peer
                peer.send({'t': 'welcome', 'id': 0, 'role': 'host'})
                for p in self.players.values():
                    peer.send({'t': 'peer-join', 'id': p.id, 'name': p.name})
                print('  Host connected.')
            elif role == 'player':
                if not self.host or self.host.closed:
                    peer.send({'t': 'error', 'msg': 'Nobody is hosting yet. The host must click "Host LAN game" first.'})
                    peer.close()
                    return
                peer.role, peer.id = 'player', self.next_id
                self.next_id += 1
                peer.name = str(msg.get('name') or '')[:12]
                self.players[peer.id] = peer
                peer.send({'t': 'welcome', 'id': peer.id, 'role': 'player'})
                self.host.send({'t': 'peer-join', 'id': peer.id, 'name': peer.name})
                print(f'  Player joined: {peer.name or "Guest"} (id {peer.id})')
            return

        if peer.role == 'host':
            if t != 'send':
                return
            data = json.dumps(msg.get('m'), separators=(',', ':'))
            to = msg.get('to')
            if to == 'all':
                for p in list(self.players.values()):
                    p.enqueue(data)
            else:
                p = self.players.get(to)
                if p:
                    p.enqueue(data)
        elif self.host and not self.host.closed:
            self.host.send({'t': 'peer', 'id': peer.id, 'm': msg})

    def on_close(self, peer):
        if peer.role == 'host' and self.host is peer:
            self.host = None
            print('  Host disconnected.')
            for p in list(self.players.values()):
                p.send({'t': 'host-left'})
                p.close()
            self.players.clear()
        elif peer.role == 'player' and self.players.get(peer.id) is peer:
            del self.players[peer.id]
            print(f'  Player left: {peer.name or "Guest"} (id {peer.id})')
            if self.host and not self.host.closed:
                self.host.send({'t': 'peer-leave', 'id': peer.id})


RELAY = Relay()


async def ws_session(reader, writer, headers):
    key = headers.get('sec-websocket-key', '')
    accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
    writer.write((
        'HTTP/1.1 101 Switching Protocols\r\n'
        'Upgrade: websocket\r\nConnection: Upgrade\r\n'
        f'Sec-WebSocket-Accept: {accept}\r\n\r\n').encode())
    await writer.drain()
    peer = Peer(writer)
    parts = []
    try:
        while not peer.closed:
            fin, opcode, data = await ws_read(reader)
            if opcode == 0x8:
                break
            if opcode == 0x9:
                peer.enqueue(data, 0xA)
                continue
            if opcode in (0x1, 0x0):
                parts.append(data)
                if not fin:
                    continue
                raw = b''.join(parts)
                parts = []
                try:
                    msg = json.loads(raw.decode('utf-8'))
                except ValueError:
                    continue
                if isinstance(msg, dict):
                    RELAY.on_message(peer, msg)
    except (asyncio.IncompleteReadError, ConnectionError, ValueError, OSError):
        pass
    finally:
        RELAY.on_close(peer)
        peer.close()


async def respond(writer, status, body=b'', ctype='text/plain; charset=utf-8', head_only=False):
    writer.write((
        f'HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n'
        'Cache-Control: no-cache\r\nConnection: close\r\n\r\n').encode())
    if not head_only:
        writer.write(body)
    await writer.drain()


async def handle(reader, writer):
    is_ws = False
    try:
        head = await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), 15)
        lines = head.decode('latin-1').split('\r\n')
        method, target, _ = lines[0].split(' ', 2)
        headers = {}
        for line in lines[1:]:
            if ':' in line:
                k, v = line.split(':', 1)
                headers[k.strip().lower()] = v.strip()
        path = unquote(urlparse(target).path)

        if path == '/ws' and headers.get('upgrade', '').lower() == 'websocket':
            is_ws = True  # the peer's send pump closes the socket after flushing
            await ws_session(reader, writer, headers)
            return
        if method not in ('GET', 'HEAD'):
            await respond(writer, '405 Method Not Allowed', b'Method not allowed')
            return
        head_only = method == 'HEAD'
        if path == '/info':
            body = json.dumps({'urls': [f'http://{ip}:{PORT}' for ip in lan_ips()], 'port': PORT}).encode()
            await respond(writer, '200 OK', body, 'application/json', head_only)
            return
        if path.endswith('/'):
            path += 'index.html'
        rel = path.lstrip('/')
        full = os.path.realpath(os.path.join(ROOT, rel))
        hidden = any(part.startswith('.') for part in rel.split('/'))
        if hidden or not os.path.normcase(full).startswith(os.path.normcase(ROOT + os.sep)) or not os.path.isfile(full):
            await respond(writer, '404 Not Found', b'Not found', head_only=head_only)
            return
        ext = os.path.splitext(full)[1].lower()
        ctype = TYPES.get(ext) or mimetypes.guess_type(full)[0] or 'application/octet-stream'
        with open(full, 'rb') as f:
            body = f.read()
        await respond(writer, '200 OK', body, ctype, head_only)
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, ConnectionError, ValueError, OSError):
        pass
    finally:
        if not is_ws:
            try:
                writer.close()
            except Exception:
                pass


async def main():
    try:
        server = await asyncio.start_server(handle, '0.0.0.0', PORT)
    except OSError as e:
        print(f'Could not start on port {PORT}: {e}')
        print(f'Try another port:  python server.py {PORT + 1}')
        return
    print()
    print('  ============================================')
    print('   BOUNCE BRAWL - LAN server running')
    print('  ============================================')
    print(f'   On this PC:      http://localhost:{PORT}')
    ips = lan_ips()
    for ip in ips:
        print(f'   Friends open:    http://{ip}:{PORT}')
    if not ips:
        print('   (No LAN address found - are you connected to a network?)')
    print()
    print('   1. On this PC click "Host LAN game".')
    print('   2. Friends open the address above and click "Join LAN game".')
    print('   If Windows asks about the firewall, allow access on Private networks.')
    print('   Press Ctrl+C to stop the server.')
    print()
    if OPEN_BROWSER:
        try:
            webbrowser.open(f'http://localhost:{PORT}')
        except Exception:
            pass
    async with server:
        await server.serve_forever()


if __name__ == '__main__':
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print('Server stopped.')
