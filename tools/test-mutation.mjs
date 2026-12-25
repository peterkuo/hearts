// Gate 4: Targeted P0/P1 Mutation Testing (12 mutants, 100% KILLED required)
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const MUTANTS = [
  { id: 'M01', file: 'hearts-core.js', name: 'Reverse trick winner comparison (< instead of >)', from: 'if (rv > bestRank)', to: 'if (rv < bestRank)' },
  { id: 'M02', file: 'hearts-core.js', name: 'Wrong Queen of Spades penalty (12 instead of 13)', from: 'hasQueen[s] ? 13 * expQ', to: 'hasQueen[s] ? 12 * expQ' },
  { id: 'M03', file: 'hearts-core.js', name: 'Break Shoot the Moon threshold (12 instead of 13)', from: 'heartsCount[s] === 13 && hasQueen[s]', to: 'heartsCount[s] === 12 && hasQueen[s]' },
  { id: 'M04', file: 'hearts-core.js', name: 'Break Omnibus ♦J bonus (-9 instead of -10)', from: "const jackBonus = r.jackRule === 'omnibus' ? -10 : 0;", to: "const jackBonus = r.jackRule === 'omnibus' ? -9 : 0;" },
  { id: 'M05', file: 'hearts-core.js', name: 'Break Gong Zhu Pig score (-90 instead of -100)', from: 'pigSum = (s === grandSlamSeat ? 100 : -100) * expQ;', to: 'pigSum = (s === grandSlamSeat ? 100 : -90) * expQ;' },
  { id: 'M06', file: 'hearts-core.js', name: 'Break Gong Zhu lone ♣10 bonus (40 instead of 50)', from: 'if (!hasOtherScored) sc = 50 *', to: 'if (!hasOtherScored) sc = 40 *' },
  { id: 'M07', file: 'hearts-core.js', name: 'Disable ♣2 opening lead rule', from: "if (trickNumber === 0 && firstLead === 'club2' && hand.includes(CARD_CLUB2))", to: "if (false && trickNumber === 0 && firstLead === 'club2' && hand.includes(CARD_CLUB2))" },
  { id: 'M08', file: 'hearts-core.js', name: 'Leak hands in createVisibleState', from: 'myHand,', to: 'myHand, hands: state.hands,' },
  { id: 'M09', file: 'hearts-core.js', name: 'Break SHA-256 pass commit verification', from: "return sha256Hex('HRT|' + roundId + '|' + seat + '|' + salt + '|' + canonicalPass(cards)) === expectedHash;", to: 'return true;' },
  { id: 'M10', file: 'hearts-core.js', name: 'Break Gong Zhu exposed multiplier (3 instead of 4)', from: 'const expH = r.gongZhuExpose && hasExp(CARD_HEART_A) ? 2 : 1;\n      const expT = r.gongZhuExpose && hasExp(CARD_CLUB10) ? 4 : 2;', to: 'const expH = r.gongZhuExpose && hasExp(CARD_HEART_A) ? 2 : 1;\n      const expT = r.gongZhuExpose && hasExp(CARD_CLUB10) ? 3 : 2;' },
  { id: 'M11', file: 'hearts-core.js', name: 'Invert Gong Zhu full-hearts reversal (-200 instead of +200)', from: 'if (heartsCount[s] === 13) heartSum = 200;', to: 'if (heartsCount[s] === 13) heartSum = -200;' },
  { id: 'M12', file: 'hearts-core.js', name: 'Reverse left pass target direction (seat+3 instead of seat+1)', from: "if (direction === 'left') return (seat + 1) % 4;", to: "if (direction === 'left') return (seat + 3) % 4;" }
];

const work = mkdtempSync(join(tmpdir(), 'hrt-mut-'));
let killed = 0;
try {
  for (const m of MUTANTS) {
    const dir = join(work, m.id);
    cpSync('.', dir, { recursive: true, filter: p => !p.includes('.git') && !p.includes('node_modules') });
    const f = join(dir, m.file);
    const src = readFileSync(f, 'utf8');
    assert.ok(src.includes(m.from), `Mutant anchor missing for ${m.id}`);
    writeFileSync(f, src.replace(m.from, m.to));

    let failed = false;
    try {
      execFileSync(process.execPath, [join(dir, 'tools/test-differential.mjs')], { cwd: dir, stdio: 'pipe', timeout: 20000 });
      execFileSync(process.execPath, [join(dir, 'tools/test-properties.mjs')], { cwd: dir, stdio: 'pipe', timeout: 20000 });
      execFileSync(process.execPath, [join(dir, 'tools/test-crypto-p2p.mjs')], { cwd: dir, stdio: 'pipe', timeout: 20000 });
    } catch {
      failed = true;
    }
    if (failed) {
      killed++;
      console.log(`KILLED ${m.id}: ${m.name}`);
    } else {
      console.log(`SURVIVED ${m.id}: ${m.name}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

assert.equal(killed, MUTANTS.length, `Only ${killed}/${MUTANTS.length} mutants killed!`);
console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (100%)`);
