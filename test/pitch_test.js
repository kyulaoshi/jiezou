// Checks that hit-sound pitch == melody note actually sounding (synthetic track with known notes)
const A=require('../src/analysis.js'),fs=require('fs');
const src=fs.readFileSync(__dirname+'/../src/game.js','utf8');
const pitchAt=new Function('return '+src.slice(src.indexOf('function pitchAt'),src.indexOf('function assignPitches')))();
const SR=44100,BPM=128,P=60/BPM,T0=1;const sc=[261.6,293.7,329.6,349.2,392,440,493.9,523.3,587.3,659.3];
const b=fs.readFileSync('/tmp/t128.wav');const n=(b.length-44)/2;const x=new Float32Array(n);for(let i=0;i<n;i++)x[i]=b.readInt16LE(44+i*2)/32768;
const truth=[];const kEnd=Math.floor((40-2-T0)/P);
for(let k=0;k<kEnd;k++){const t=T0+k*P;if(t>17&&t<20.2)continue;const bar=Math.floor(k/4);if(bar%4===3){if(k%4===0)truth.push([t,sc[(bar*3)%10]]);continue;}const mi=(k*3+bar)%10;truth.push([t,sc[mi]]);if(bar%4===2){for(let q=1;q<4;q++)truth.push([t+q*P/4,sc[(mi+q)%10]]);}else truth.push([t+P/2,sc[(mi+2)%10]]);}
const midiOf=f=>{let m=Math.round(69+12*Math.log2(f/440));while(m<57)m+=12;while(m>84)m-=12;return m;};
(async()=>{const an=await A.analyze([x],SR);let ok=0,okPc=0;const bad=[];
for(const [t,f] of truth){const m=pitchAt(an,t),e=midiOf(f);if(m===e)ok++;if(m!=null&&(m-e)%12===0)okPc++;else bad.push(t.toFixed(2)+':'+m+'/'+e);}
console.log(`exact ${ok}/${truth.length} (${(ok/truth.length*100).toFixed(1)}%)  same note-name ${okPc}/${truth.length} (${(okPc/truth.length*100).toFixed(1)}%)`);console.log('misses',bad.slice(0,12).join(' '));})();
