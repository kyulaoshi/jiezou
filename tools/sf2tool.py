"""Minimal SoundFont 2 reader/writer: list presets and build a subset .sf2 (keeps presets, instruments,
generators, modulators and only the samples they use). Used to cut FluidR3_GM (MIT) down to a
mobile-sized orchestra set.  usage:
  python3 sf2tool.py list  in.sf2
  python3 sf2tool.py subset in.sf2 out.sf2 "0:0,0:4,..."   (bank:program pairs)
"""
import struct, sys

def chunks(buf, off, end):
    while off + 8 <= end:
        cid = buf[off:off+4].decode('latin1'); size = struct.unpack_from('<I', buf, off+4)[0]
        yield cid, off+8, size
        off += 8 + size + (size & 1)

def read(path):
    b = open(path, 'rb').read()
    assert b[0:4] == b'RIFF' and b[8:12] == b'sfbk', 'not a SoundFont 2 file'
    out = {'info': [], 'raw': b}
    for cid, o, sz in chunks(b, 12, len(b)):
        if cid != 'LIST': continue
        kind = b[o:o+4].decode()
        for c2, o2, s2 in chunks(b, o+4, o+sz):
            if kind == 'INFO': out['info'].append((c2, b[o2:o2+s2]))
            elif kind == 'sdta':
                if c2 == 'smpl': out['smpl'] = (o2, s2)
                if c2 == 'sm24': out['sm24'] = (o2, s2)
            elif kind == 'pdta': out[c2] = b[o2:o2+s2]
    def recs(name, fmt):
        n = struct.calcsize(fmt); d = out[name]
        return [struct.unpack_from(fmt, d, i) for i in range(0, len(d), n)]
    out['phdr'] = recs('phdr', '<20sHHHIII'); out['pbag'] = recs('pbag', '<HH')
    out['pmod'] = recs('pmod', '<HHhHH'); out['pgen'] = recs('pgen', '<HH')
    out['inst'] = recs('inst', '<20sH'); out['ibag'] = recs('ibag', '<HH')
    out['imod'] = recs('imod', '<HHhHH'); out['igen'] = recs('igen', '<HH')
    out['shdr'] = recs('shdr', '<20sIIIIIBbHH')
    return out

nm = lambda s: s.split(b'\0')[0].decode('latin1')

def preset_samples(sf, pi):
    """instrument ids + sample ids used by preset index pi"""
    ph = sf['phdr']; insts = set()
    for bi in range(ph[pi][3], ph[pi+1][3]):
        for gi in range(sf['pbag'][bi][0], sf['pbag'][bi+1][0]):
            op, amt = sf['pgen'][gi]
            if op == 41: insts.add(amt)
    samples = set()
    for ii in insts:
        for bi in range(sf['inst'][ii][1], sf['inst'][ii+1][1]):
            for gi in range(sf['ibag'][bi][0], sf['ibag'][bi+1][0]):
                op, amt = sf['igen'][gi]
                if op == 53: samples.add(amt)
    # include stereo partners
    for s in list(samples):
        link, typ = sf['shdr'][s][8], sf['shdr'][s][9]
        if typ & 6 and link < len(sf['shdr']) - 1: samples.add(link)
    return insts, samples

def sample_bytes(sf, s):
    h = sf['shdr'][s]; return (h[2] - h[1]) * 2

def list_presets(sf):
    rows = []
    for pi in range(len(sf['phdr']) - 1):
        name, prog, bank = nm(sf['phdr'][pi][0]), sf['phdr'][pi][1], sf['phdr'][pi][2]
        _, smp = preset_samples(sf, pi)
        rows.append((bank, prog, name, sum(sample_bytes(sf, s) for s in smp)))
    return sorted(rows)

def resample_half(data, n, ls, le, rate):
    """Downsample ~2x. The ratio is chosen so the loop length becomes an exact integer, and the
    sample-rate field is scaled by the same ratio, so playback pitch is unchanged."""
    import numpy as np
    from scipy.signal import firwin, lfilter
    x = np.frombuffer(data, dtype='<i2').astype(np.float64)
    L = le - ls
    if 0 <= ls < le <= n and L >= 64:
        newL = max(1, round(L / 2)); ratio = newL / L
    else:
        ratio = 0.5
    h = firwin(63, 0.45 * ratio * 2 * 0.5 / 0.5 if False else 0.9 * ratio)   # cutoff relative to Nyquist
    y = np.convolve(x, h, mode='same')
    newN = int(np.floor((n - 1) * ratio)) + 1
    pos = np.arange(newN) / ratio
    out = np.interp(pos, np.arange(n), y)
    nls = int(round(ls * ratio)); nle = nls + (round(L * ratio) if L >= 64 else int(round(le * ratio)) - nls)
    nle = min(nle, newN - 1); nls = min(nls, nle)
    out = np.clip(np.round(out), -32768, 32767).astype('<i2')
    return out.tobytes(), newN, nls, nle, int(round(rate * ratio))

def subset(sf, wanted, out_path, info_name, half=False):
    b = sf['raw']; ph = sf['phdr']
    keep_p = [pi for pi in range(len(ph) - 1) if (ph[pi][2], ph[pi][1]) in wanted]
    keep_i, keep_s = set(), set()
    for pi in keep_p:
        i, s = preset_samples(sf, pi); keep_i |= i; keep_s |= s
    keep_i = sorted(keep_i); keep_s = sorted(keep_s)
    imap = {o: n for n, o in enumerate(keep_i)}; smap = {o: n for n, o in enumerate(keep_s)}
    # samples: copy data + 46 zero points padding each
    so, ssz = sf['smpl']; smpl = bytearray(); shdr = []
    for s in keep_s:
        name, start, end, ls, le, rate, pitch, corr, link, typ = sf['shdr'][s]
        data = b[so + start*2: so + end*2]
        n0, lsr, ler = end - start, ls - start, le - start
        if half and rate >= 30000 and n0 > 64:
            data, n0, lsr, ler, rate = resample_half(data, n0, lsr, ler, rate)
        ns = len(smpl) // 2
        smpl += data + b'\0' * 92
        shdr.append((name, ns, ns + n0, ns + lsr, ns + ler, rate, pitch, corr, smap.get(link, 0), typ))
    shdr.append((b'EOS'.ljust(20, b'\0'), 0, 0, 0, 0, 0, 0, 0, 0, 0))
    # instruments
    inst, ibag, igen, imod = [], [], [], []
    for ii in keep_i:
        inst.append((sf['inst'][ii][0], len(ibag)))
        for bi in range(sf['inst'][ii][1], sf['inst'][ii+1][1]):
            ibag.append((len(igen), len(imod)))
            for gi in range(sf['ibag'][bi][0], sf['ibag'][bi+1][0]):
                op, amt = sf['igen'][gi]
                igen.append((op, smap[amt] if op == 53 else amt))
            for mi in range(sf['ibag'][bi][1], sf['ibag'][bi+1][1]): imod.append(sf['imod'][mi])
    inst.append((b'EOI'.ljust(20, b'\0'), len(ibag))); ibag.append((len(igen), len(imod)))
    igen.append((0, 0)); imod.append((0, 0, 0, 0, 0))
    # presets
    phdr, pbag, pgen, pmod = [], [], [], []
    for pi in keep_p:
        name, prog, bank, _, lib, genre, morph = ph[pi]
        phdr.append((name, prog, bank, len(pbag), lib, genre, morph))
        for bi in range(ph[pi][3], ph[pi+1][3]):
            pbag.append((len(pgen), len(pmod)))
            for gi in range(sf['pbag'][bi][0], sf['pbag'][bi+1][0]):
                op, amt = sf['pgen'][gi]
                pgen.append((op, imap[amt] if op == 41 else amt))
            for mi in range(sf['pbag'][bi][1], sf['pbag'][bi+1][1]): pmod.append(sf['pmod'][mi])
    phdr.append((b'EOP'.ljust(20, b'\0'), 0, 0, len(pbag), 0, 0, 0)); pbag.append((len(pgen), len(pmod)))
    pgen.append((0, 0)); pmod.append((0, 0, 0, 0, 0))
    pk = lambda fmt, rows: b''.join(struct.pack(fmt, *r) for r in rows)
    def ck(cid, data):
        if cid[0] in 'I' and cid not in ('INFO',) and len(data) & 1: data = data + b'\0'   # INFO strings must have even size
        return cid.encode() + struct.pack('<I', len(data)) + data + (b'\0' if len(data) & 1 else b'')
    def lst(kind, body): return ck('LIST', kind.encode() + body)
    info = b''
    for cid, data in sf['info']:
        if cid == 'INAM': data = info_name.encode() + b'\0'
        if cid == 'ICMT': data = (nm(data) + ' | Subset of FluidR3_GM (MIT) made for NOVA BEAT.').encode() + b'\0'
        info += ck(cid, data)
    pdta = (ck('phdr', pk('<20sHHHIII', phdr)) + ck('pbag', pk('<HH', pbag)) + ck('pmod', pk('<HHhHH', pmod)) +
            ck('pgen', pk('<HH', pgen)) + ck('inst', pk('<20sH', inst)) + ck('ibag', pk('<HH', ibag)) +
            ck('imod', pk('<HHhHH', imod)) + ck('igen', pk('<HH', igen)) + ck('shdr', pk('<20sIIIIIBbHH', shdr)))
    body = b'sfbk' + lst('INFO', info) + lst('sdta', ck('smpl', bytes(smpl))) + lst('pdta', pdta)
    open(out_path, 'wb').write(b'RIFF' + struct.pack('<I', len(body)) + body)
    return len(keep_p), len(keep_i), len(keep_s)

if __name__ == '__main__':
    cmd, src = sys.argv[1], sys.argv[2]
    sf = read(src)
    if cmd == 'list':
        for bank, prog, name, size in list_presets(sf): print(f'{bank:3d}:{prog:3d}  {size/1e6:6.2f} MB  {name}')
    elif cmd == 'subset':
        want = {tuple(int(v) for v in p.split(':')) for p in sys.argv[4].split(',')}
        print(subset(sf, want, sys.argv[3], sys.argv[5] if len(sys.argv) > 5 else 'NOVA BEAT Orchestra', half=('--half' in sys.argv)))
