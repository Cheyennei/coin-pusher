import asyncio
import unittest
from unittest.mock import patch

from aiohttp.test_utils import AioHTTPTestCase

from server.hall import GRACE, HALL, create_app


class SharedHallTest(AioHTTPTestCase):
    async def get_application(self):
        return create_app()

    async def receive(self, ws, kind):
        async with asyncio.timeout(4):
            while True:
                msg = await ws.receive_json()
                if msg['type'] == kind:
                    return msg

    async def join(self, token=None, instance=None):
        ws = await self.client.ws_connect('/ws')
        await ws.send_json(dict(type='join', token=token, instance=instance))
        return ws, await self.receive(ws, 'welcome')

    async def test_guests_share_seats_and_reconnect(self):
        a, first = await self.join()
        b, second = await self.join(first['token'])
        self.assertNotEqual(first['self']['id'], second['self']['id'])
        self.assertEqual(len(second['players']), 2)
        self.assertNotIn('token', second['players'][0])

        # Walk both guests into the middle seat's interaction radius.
        await asyncio.sleep(.48)
        for ws, guest in [(a, first), (b, second)]:
            await ws.send_json(dict(type='move', x=guest['self']['x'] + 180, z=1160, yaw=.3))
        shared = await self.receive(b, 'hall')
        while not all(p['z'] == 1160 for p in shared['players']):
            shared = await self.receive(b, 'hall')

        await asyncio.gather(a.send_json(dict(type='sit', seat=1)), b.send_json(dict(type='sit', seat=1)))
        seats = await asyncio.gather(self.receive(a, 'seat'), self.receive(b, 'seat'))
        self.assertCountEqual([s['seat'] for s in seats], [1, None])
        owner, other, data = (a, b, first) if seats[0]['seat'] == 1 else (b, a, second)
        await owner.close()
        owner, resumed = await self.join(data['token'])
        self.assertEqual(resumed['self']['id'], data['self']['id'])
        self.assertEqual(resumed['self']['seat'], 1)
        await owner.send_json(dict(type='stand'))
        self.assertIsNone((await self.receive(owner, 'seat'))['seat'])
        await other.send_json(dict(type='sit', seat=1))
        self.assertEqual((await self.receive(other, 'seat'))['seat'], 1)
        await owner.close()
        await other.close()

    async def test_reconnect_before_old_transport_closes(self):
        first, a = await self.join(instance='tab-one')
        second, b = await self.join(a['token'], 'tab-one')
        self.assertEqual(a['self']['id'], b['self']['id'])
        self.assertEqual(len(b['players']), 1)
        await first.close()
        self.assertIsNotNone(self.app[HALL].guests[a['token']].socket)
        await second.close()

    async def test_reservation_expires_and_distant_seats_are_denied(self):
        ws, data = await self.join()
        await ws.send_json(dict(type='sit', seat=2))
        self.assertIsNone((await self.receive(ws, 'seat'))['seat'])
        guest = self.app[HALL].guests[data['token']]
        guest.seat = 2
        await ws.close()
        for _ in range(20):
            if guest.socket is None:
                break
            await asyncio.sleep(.01)
        expiry = guest.expires
        with patch('server.hall.time', wraps=__import__('time')) as clock:
            clock.monotonic.return_value = expiry - GRACE + 1
            self.app[HALL].expire()
            self.assertIn(data['token'], self.app[HALL].guests)
            clock.monotonic.return_value = expiry + .01
            self.app[HALL].expire()
            self.assertNotIn(data['token'], self.app[HALL].guests)
        fresh, welcome = await self.join(data['token'])
        self.assertIsNone(welcome['self']['seat'])
        self.assertNotEqual(data['self']['id'], welcome['self']['id'])
        await fresh.close()
