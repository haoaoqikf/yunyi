"""Fail closed for unintended public traffic in deterministic browser fixtures."""

import ipaddress
import socket
import sys


def loopback(host):
    if host is None or host in ("", "localhost", b"localhost"):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def install():
    def guard(event, args):
        if event in ("socket.getaddrinfo", "socket.gethostbyname", "socket.gethostbyname_ex"):
            if args and not loopback(args[0]):
                raise socket.gaierror(socket.EAI_NONAME, "local test fixture only")
        elif event == "socket.connect" and len(args) > 1:
            address = args[1]
            if isinstance(address, tuple) and not loopback(address[0]):
                raise OSError("local test fixture only")

    sys.addaudithook(guard)
