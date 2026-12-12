const A=require('../src/analysis.js'),fs=require('fs');
const names=['내 눈을 보고 말해 (STAGE)','熱愛105°C的你','朋友 (2019 春晚)','座位 (天赐的声音6 LIVE)'];
(async()=>{for(let i=1;i<=4;i++){const b=fs.readFileSync(`/tmp/songs/s${i}.f32`);const x=new Float32Array(b.buffer,b.byteOffset,b.length/4);
const t=Date.now();const an=await A.analyze([x],44100);
console.log(`\n#${i} ${names[i-1]}  dur=${an.duration.toFixed(1)}s  analysis=${Date.now()-t}ms  BPM=${an.bpm.toFixed(2)} conf=${an.bpmConfidence.toFixed(2)}  music ${an.musicStart.toFixed(2)}-${an.musicEnd.toFixed(2)}  onsets=${an.onsets.length} long=${an.onsets.filter(o=>o.sustain>=0.5).length} silences=${an.silences.length}`);
console.log('  sections:',an.sections.map(s=>`${s.start.toFixed(0)}-${s.end.toFixed(0)}:${s.level[0]}`).join(' '));
for(const d of ['easy','normal','hard']){const c=A.generateChart(an,d,4,{seed:1});const v=A.verifyChart(an,c);const k={tap:0,hold:0,stream:0,chord:0};c.notes.forEach(n=>{k[n.type]++;if(n.chord)k.chord++;});
console.log(`  ${d.padEnd(6)} ${String(c.notes.length).padStart(4)} notes ${v.nps.toFixed(2)}/s  ±20ms ${(v.within20*100).toFixed(0)}%  med ${v.medianErrMs.toFixed(1)}ms  beat↔onset ${(v.beatOnsetMatch*100).toFixed(0)}%  silenceNotes ${v.notesInSilence}`,JSON.stringify(k));}
// beat-interval stability
const bs=an.beats.filter(b=>b>an.musicStart&&b<an.musicEnd);const d=[];for(let k=1;k<bs.length;k++)d.push(bs[k]-bs[k-1]);d.sort((a,b)=>a-b);
console.log(`  beat interval p10/p50/p90 ${d[Math.floor(d.length*.1)].toFixed(3)}/${d[d.length>>1].toFixed(3)}/${d[Math.floor(d.length*.9)].toFixed(3)}  first notes:`,A.generateChart(an,'normal',4).notes.slice(0,5).map(n=>n.t.toFixed(2)).join(','));
fs.writeFileSync(`/tmp/songs/an${i}.json`,JSON.stringify({bpm:an.bpm,beats:an.beats,onsets:an.onsets.map(o=>[o.t,o.s]),ms:an.musicStart,me:an.musicEnd,sections:an.sections,energy:Array.from(an.energy)}));
}})();
