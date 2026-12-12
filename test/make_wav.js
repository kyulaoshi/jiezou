// writes the synthetic test track (TEST ONLY — not shipped with the game)
const fs=require('fs'); const SR=44100, BPM=+process.argv[2]||128, P=60/BPM, T0=1.0, DUR=+process.argv[3]||40;
const x=new Float32Array(SR*DUR); let seed=1; const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const add=(t,fn,len)=>{const s=Math.round(t*SR);for(let i=0;i<len*SR&&s+i<x.length;i++)x[s+i]+=fn(i/SR);};
const kick=t=>add(t,u=>Math.sin(2*Math.PI*(50+80*Math.exp(-u*30))*u)*Math.exp(-u*12)*0.8,0.3);
const hat=t=>add(t,u=>(rnd()*2-1)*Math.exp(-u*60)*0.15,0.08);
const snare=t=>add(t,u=>((rnd()*2-1)*0.5+Math.sin(2*Math.PI*190*u)*0.5)*Math.exp(-u*18)*0.45,0.2);
const tone=(t,hz,len)=>add(t,u=>{const e=Math.min(1,u/0.005)*(u>len-0.05?Math.max(0,(len-u)/0.05):1)*Math.exp(-u*0.3);return e*0.22*(Math.sin(2*Math.PI*hz*u)+0.5*Math.sin(4*Math.PI*hz*u)+0.25*Math.sin(6*Math.PI*hz*u));},len);
const sc=[261.6,293.7,329.6,349.2,392,440,493.9,523.3,587.3,659.3];
const kEnd=Math.floor((DUR-2-T0)/P);
for(let k=0;k<kEnd;k++){const t=T0+k*P; if(t>17&&t<20.2)continue; kick(t); if(k%2)snare(t); hat(t+P/2); const bar=Math.floor(k/4);
 if(bar%4===3){ if(k%4===0) tone(t,sc[(bar*3)%10],P*3.6); continue;} const mi=(k*3+bar)%10; tone(t,sc[mi],P*0.45);
 if(bar%4===2){for(let q=1;q<4;q++)tone(t+q*P/4,sc[(mi+q)%10],P*0.2);} else tone(t+P/2,sc[(mi+2)%10],P*0.4);}
const b=Buffer.alloc(44+x.length*2); b.write('RIFF',0);b.writeUInt32LE(36+x.length*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(SR,24);b.writeUInt32LE(SR*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(x.length*2,40);
for(let i=0;i<x.length;i++)b.writeInt16LE(Math.max(-32767,Math.min(32767,Math.round(x[i]*0.7*32767))),44+i*2);
fs.writeFileSync(process.argv[4]||'/tmp/test.wav',b);
