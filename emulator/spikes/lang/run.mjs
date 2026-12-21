import fs from 'node:fs'; import zlib from 'node:zlib';
const P=[[0,6,6,0,1],[2,7,7,6,0],[3,8,7,0,3],[4,9,7,0,5],[1,7,8,9,0],[6,0,10,7,0],[5,11,10,0,0],[1,12,12,11,0],[0,5,5,0,-1],[7,0,5,0,-9],[8,0,0,0,0]];
const N=4e6; for(const f of process.argv.slice(2)){ let b; try{b=fs.readFileSync(f)}catch{console.log(f,'NOT BUILT');continue}
 const e=(await WebAssembly.instantiate(b,{})).instance.exports; P.forEach((p,i)=>e.put(i,...p)); const o=[f.padEnd(16),`raw=${b.length}`,`br=${zlib.brotliCompressSync(b).length}`];
 for(const k of ['run_tail','run_switch']){e[k](N);e[k](N);let best=1e9,r;for(let i=0;i<5;i++){const t=performance.now();r=e[k](N);best=Math.min(best,performance.now()-t)}o.push(`${k}=${(N*10/best/1e3).toFixed(0)}MIPS chk=${r}`)}console.log(o.join('  '))}
