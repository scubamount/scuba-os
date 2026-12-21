const Op = struct { f: *const fn (*const Op, i32) callconv(cc) void, rd: u8, a: u8, b: u8, k: u8, imm: i32 };
const cc = .auto;
var x: [32]u64 = @splat(0);
var mem: [4096]u8 align(8) = @splat(0);
var prog: [16]Op = undefined;
inline fn next(o: *const Op, b: i32) void {
    const n: *const Op = @ptrFromInt(@intFromPtr(o) + @sizeOf(Op));
    return @call(.always_tail, n.f, .{ n, b });
}
inline fn imm(o: *const Op) u64 { return @bitCast(@as(i64, o.imm)); }
inline fn m(o: *const Op) *u64 { return @ptrCast(@alignCast(&mem[@as(u32, @truncate(x[o.a] +% imm(o))) & 4088])); }
fn addi(o: *const Op, b: i32) void { x[o.rd] = x[o.a] +% imm(o); return next(o, b); }
fn add(o: *const Op, b: i32) void { x[o.rd] = x[o.a] +% x[o.b]; return next(o, b); }
fn xor(o: *const Op, b: i32) void { x[o.rd] = x[o.a] ^ x[o.b]; return next(o, b); }
fn slli(o: *const Op, b: i32) void { x[o.rd] = x[o.a] << @intCast(o.imm); return next(o, b); }
fn srli(o: *const Op, b: i32) void { x[o.rd] = x[o.a] >> @intCast(o.imm); return next(o, b); }
fn ld(o: *const Op, b: i32) void { x[o.rd] = m(o).*; return next(o, b); }
fn sd(o: *const Op, b: i32) void { m(o).* = x[o.b]; return next(o, b); }
fn tgt(o: *const Op) *const Op { return @ptrFromInt(@as(usize, @bitCast(@as(isize, @bitCast(@intFromPtr(o))) + @as(isize, o.imm) * @sizeOf(Op)))); }
fn bne(o: *const Op, b: i32) void {
    if (x[o.a] != x[o.b]) { const t = tgt(o); return @call(.always_tail, t.f, .{ t, b - 1 }); }
    return next(o, b);
}
fn halt(_: *const Op, _: i32) void {}
const T = [_]*const fn (*const Op, i32) callconv(cc) void{ addi, add, xor, slli, srli, ld, sd, bne, halt };
export fn put(i: i32, k: i32, rd: i32, a: i32, b: i32, im: i32) void {
    prog[@intCast(i)] = .{ .f = T[@intCast(k)], .rd = @intCast(rd), .a = @intCast(a), .b = @intCast(b), .k = @intCast(k), .imm = im };
}
export fn run_tail(n: i32) f64 { @memset(&x, 0); x[5] = @intCast(n); prog[0].f(&prog[0], n); return @floatFromInt(x[12] >> 12); }
export fn run_switch(n: i32) f64 {
    @memset(&x, 0); x[5] = @intCast(n);
    var o: *const Op = &prog[0];
    while (true) {
        switch (o.k) {
            0 => x[o.rd] = x[o.a] +% imm(o), 1 => x[o.rd] = x[o.a] +% x[o.b], 2 => x[o.rd] = x[o.a] ^ x[o.b],
            3 => x[o.rd] = x[o.a] << @intCast(o.imm), 4 => x[o.rd] = x[o.a] >> @intCast(o.imm),
            5 => x[o.rd] = m(o).*, 6 => m(o).* = x[o.b],
            7 => if (x[o.a] != x[o.b]) { o = tgt(o); continue; },
            else => return @floatFromInt(x[12] >> 12),
        }
        o = @ptrFromInt(@intFromPtr(o) + @sizeOf(Op));
    }
}
