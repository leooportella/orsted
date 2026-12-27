import struct


def boxes(data, base=0):
    at = 0
    while at + 8 <= len(data):
        n, kind = struct.unpack(">I4s", data[at:at + 8])
        head = 8
        if n == 1:
            if at + 16 > len(data):
                return
            n, head = struct.unpack(">Q", data[at + 8:at + 16])[0], 16
        if n < head:
            return
        yield kind.decode("latin1"), base + at, n, head
        at += n


def index(data):
    init = 0
    for kind, at, n, head in boxes(data):
        if kind == "moof":
            return None
        if kind != "sidx":
            init = at + n
            continue
        if at + n > len(data):
            return {"need": at + n}
        b = data[at + head:at + n]
        version = b[0]
        scale = struct.unpack(">I", b[8:12])[0]
        if version == 0:
            start, first = struct.unpack(">II", b[12:20])
            p = 20
        else:
            start, first = struct.unpack(">QQ", b[12:28])
            p = 28
        count = struct.unpack(">H", b[p + 2:p + 4])[0]
        p += 4
        offset, time, out = at + n + first, start, []
        for _ in range(count):
            size, length, _sap = struct.unpack(">III", b[p:p + 12])
            if size >> 31 or not scale:
                return None
            out.append((time / scale, (time + length) / scale, offset, offset + size))
            time += length
            offset += size
            p += 12
        zero = out[0][0] if out else 0
        return {"init": init, "parts": [(a - zero, b - zero, x, y) for a, b, x, y in out]} if out and init else None
    return {"need": init + 65536} if init else None


def span(ix, start, end):
    parts = [p for p in ix["parts"] if p[1] > start - 0.05 and p[0] < end + 0.05]
    if not parts:
        return None
    return {"from": parts[0][2], "to": parts[-1][3], "time": parts[0][0], "end": parts[-1][1], "bytes": parts[-1][3] - parts[0][2] + ix["init"]}
