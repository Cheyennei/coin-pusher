"""Run the shared arcade hall and local game page: python server/hall.py."""
import argparse
import asyncio
import json
import math
import os
from pathlib import Path
import secrets
import time

from aiohttp import WSMsgType, web

ROOT = Path(__file__).resolve().parents[1]
SEAT_X = (-1000, 0, 1000)
SEAT_Z = 710
GRACE = 15
CAPACITY = 48


class Guest:
    def __init__(self, number):
        self.token = secrets.token_urlsafe(32)
        self.id = number
        self.x = -545 + (number - 1) % 4 * 340
        self.z = 1690 + ((number - 1) // 4 % 3) * 290
        self.yaw = 0
        self.seat = None
        self.socket = None
        self.instance = None
        self.expires = 0
        self.last_move = time.monotonic()
        self.travel_budget = 180

    def public(self):
        return dict(id=self.id, x=self.x, z=self.z, yaw=self.yaw,
                    seat=self.seat, online=self.socket is not None)


class Hall:
    def __init__(self):
        self.guests = {}
        self.sequence = 0
        self.dirty = False

    def expire(self):
        now = time.monotonic()
        for token, guest in list(self.guests.items()):
            if guest.socket is None and guest.expires <= now:
                del self.guests[token]
                self.dirty = True

    def join(self, token, socket, instance):
        self.expire()
        guest = self.guests.get(token) if isinstance(token, str) else None
        # Duplicating an active tab makes a second visitor, with a separate seat.
        duplicate_tab = guest and guest.socket is not None and (not instance or instance != guest.instance)
        if guest is None or duplicate_tab:
            if len(self.guests) >= CAPACITY:
                return None
            self.sequence += 1
            guest = Guest(self.sequence)
            self.guests[guest.token] = guest
        guest.instance = instance
        guest.socket = socket
        guest.last_move = time.monotonic()
        self.dirty = True
        return guest

    def snapshot(self):
        return [g.public() for g in self.guests.values() if g.socket or g.seat is not None]

    def action(self, g, msg):
        kind = msg.get('type')
        if kind == 'move' and g.seat is None:
            values = [msg.get(k) for k in ('x', 'z', 'yaw')]
            if not all(type(v) in (int, float) and abs(v) < 100000 for v in values):
                return
            x, z, yaw = values
            now = time.monotonic()
            g.travel_budget = min(660, g.travel_budget + (now - g.last_move) * 1350)
            g.last_move = now
            distance = math.hypot(x - g.x, z - g.z)
            if distance > g.travel_budget or abs(x) > 3290 or not -890 <= z <= 4930:
                return dict(type='correct', x=g.x, z=g.z)
            g.travel_budget -= distance
            g.x, g.z, g.yaw = x, z, yaw
            self.dirty = True
        if kind == 'sit':
            index = msg.get('seat')
            if type(index) is not int or index not in range(len(SEAT_X)):
                return
            available = all(other.seat != index for other in self.guests.values())
            near = math.hypot(g.x - SEAT_X[index], g.z - SEAT_Z) < 620 and g.z > SEAT_Z - 190
            if g.seat is None and near and available:
                g.seat, g.x, g.z, g.yaw = index, SEAT_X[index], SEAT_Z, 0
                self.dirty = True
            return dict(type='seat', seat=g.seat)
        if kind == 'stand' and g.seat is not None:
            g.seat, g.z, g.yaw = None, SEAT_Z + 240, math.pi
            g.travel_budget = 180
            self.dirty = True
            return dict(type='seat', seat=None)


async def socket_handler(request):
    origin = request.headers.get('Origin')
    allowed = {'https://cheyennei.github.io', f'http://{request.host}', f'https://{request.host}'}
    allowed.update(os.environ.get('HALL_ORIGINS', '').split(','))
    if origin and origin not in allowed:
        raise web.HTTPForbidden()
    ws = web.WebSocketResponse(max_msg_size=2048, heartbeat=8)
    await ws.prepare(request)
    hall = request.app[HALL]
    guest = None
    try:
        hello = await ws.receive_json(timeout=5)
        if not isinstance(hello, dict) or hello.get('type') != 'join':
            await ws.close(code=1008)
            return ws
        token = hello.get('token')
        instance = hello.get('instance')
        if not isinstance(instance, str) or len(instance) > 80:
            instance = None
        previous = hall.guests.get(token) if isinstance(token, str) else None
        previous_ws = previous.socket if previous else None
        guest = hall.join(token, ws, instance)
        if guest is None:
            await ws.close(code=1013, message=b'Hall full')
            return ws
        if guest is previous and previous_ws is not None:
            # A reconnect can arrive before heartbeat detects the abandoned socket.
            await previous_ws.close(code=1001)
        await ws.send_json(dict(type='welcome', token=guest.token, self=guest.public(), players=hall.snapshot()))
        start, count = time.monotonic(), 0
        async for frame in ws:
            if guest.socket is not ws or frame.type != WSMsgType.TEXT:
                break
            if time.monotonic() - start >= 1:
                start, count = time.monotonic(), 0
            count += 1
            if count > 60:
                await ws.close(code=1008)
                break
            msg = json.loads(frame.data)
            if isinstance(msg, dict):
                reply = hall.action(guest, msg)
                if reply:
                    await ws.send_json(reply)
    except (ValueError, TypeError, TimeoutError, ConnectionError):
        pass
    finally:
        if guest and guest.socket is ws:
            guest.socket = None
            guest.expires = time.monotonic() + GRACE
            hall.dirty = True
        await ws.close()
    return ws


async def broadcast_context(app):
    hall = app[HALL]
    async def send(ws, payload):
        try:
            await asyncio.wait_for(ws.send_str(payload), 0.5)
        except (ConnectionError, TimeoutError):
            await ws.close()
    async def run():
        while True:
            await asyncio.sleep(.1)
            hall.expire()
            if hall.dirty:
                hall.dirty = False
                payload = json.dumps(dict(type='hall', players=hall.snapshot()), separators=(',', ':'))
                await asyncio.gather(*(send(g.socket, payload) for g in hall.guests.values() if g.socket is not None))
    task = asyncio.create_task(run())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


HALL = web.AppKey('hall', Hall)


@web.middleware
async def cache_headers(request, handler):
    response = await handler(request)
    if request.path.startswith(('/assets/', '/vendor/', '/js/')) or request.path == '/style.css':
        response.headers.setdefault('Cache-Control', 'public, max-age=604800')
    elif request.path in ('/', '/index.html'):
        response.headers.setdefault('Cache-Control', 'no-cache')
    return response


def create_app():
    app = web.Application(middlewares=[cache_headers])
    app[HALL] = Hall()
    app.cleanup_ctx.append(broadcast_context)
    app.router.add_get('/ws', socket_handler)
    async def page(request):
        return web.FileResponse(ROOT / (request.path.strip('/') or 'index.html'))
    for path in ('/', '/index.html', '/style.css'):
        app.router.add_get(path, page)
    for folder in ('assets', 'vendor', 'js'):
        app.router.add_static('/' + folder, ROOT / folder)
    return app


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8766)
    args = parser.parse_args()
    web.run_app(create_app(), host=args.host, port=args.port)
