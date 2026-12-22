"""mke2fs records whether `char` is signed on the computer that runs it, so ARM and x86 made different disks.
This sets "unsigned", which is what RISC-V has, in the superblock and in its backups (groups 1 and 3)."""
import struct, sys
def crc32c(data):  # of ext4: starts at ~0, and has no final inversion
    c = 0xFFFFFFFF
    for byte in data:
        c ^= byte
        for _ in range(8): c = c >> 1 ^ (0x82F63B78 if c & 1 else 0)
    return c
with open(sys.argv[1], 'r+b') as f:
    for at in (1024, 32768 * 4096, 3 * 32768 * 4096):
        f.seek(at); s = bytearray(f.read(1024)); assert s[56:58] == b'\x53\xef', f'no superblock at {at}'
        assert crc32c(s[:1020]) == struct.unpack_from('<I', s, 1020)[0], f'bad checksum at {at}'
        flags = struct.unpack_from('<I', s, 352)[0] & ~3 | 2
        struct.pack_into('<I', s, 352, flags); struct.pack_into('<I', s, 1020, crc32c(s[:1020])); f.seek(at); f.write(s)
