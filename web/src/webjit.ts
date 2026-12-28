interface Writer {
  memory: WebAssembly.Memory;
  __wasm_call_ctors(): void;
  blood_alloc(size: number, align: number): number;
  write_block(out: number, ops: number, count: number, state: number, tables: number): number;
}

/** Blood keeps its own scratch memory. Only the modules it writes import the machine's shared memory. */
export function blockCompiler(module: WebAssembly.Module, memory: WebAssembly.Memory) {
  let table: WebAssembly.Table | undefined, base = 0, writer: Writer | undefined, out = 0, ops = 0, refused = false;
  return {
    start(exports: WebAssembly.Exports, visits: number) {
      if (table || typeof exports.sc_web_jit !== 'function') return;
      table = exports.__indirect_function_table as WebAssembly.Table;
      base = table.length;
      exports.sc_web_jit(visits);
    },
    compile(ptr: number, count: number, index: number, state: number, tables: number) {
      if (refused || index >= 4096) return 0;
      try {
        if (!writer) {
          const [bytes] = WebAssembly.Module.customSections(module, 'scuba.writer');
          if (!bytes) { refused = true; return 0; }
          writer = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Writer;
          writer.__wasm_call_ctors();
          out = writer.blood_alloc(16384 + 16, 16); ops = writer.blood_alloc(128 * 24, 16);
          if (!out || !ops) { refused = true; return 0; }
        }
        new Uint8Array(writer.memory.buffer, ops, count * 24).set(new Uint8Array(memory.buffer, ptr, count * 24));
        const size = writer.write_block(out, ops, count, state, tables);
        if (!size) return 0;
        const code = new WebAssembly.Module(new Uint8Array(writer.memory.buffer, out, size));
        const block = new WebAssembly.Instance(code, { env: { memory } });
        // A decoder reset retires every old header and reuses its slot numbers from zero.
        const slot = base + index;
        if (slot === table!.length) table!.grow(64);
        table!.set(slot, block.exports.run);
        return slot;
      } catch (e) {
        // WebKit reports a page that forbids compilation as an EvalError, the others as a CompileError.
        if (!(e instanceof EvalError || e instanceof WebAssembly.CompileError || e instanceof WebAssembly.LinkError || e instanceof WebAssembly.RuntimeError || e instanceof RangeError)) throw e;
        refused = true;
        return 0;
      }
    },
  };
}
