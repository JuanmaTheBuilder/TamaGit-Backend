// @ts-check
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  scoreCommit,
  coinRewardFromAnalysis,
  tierFromScore,
  applyBranchRule,
} = require('../src/lib/commitAnalysis');

function commit(message, { files = [], additions = 0, deletions = 0, parents = 1 } = {}) {
  return {
    commit: { message },
    parents: Array.from({ length: parents }, (_, i) => ({ sha: `p${i}` })),
    files: files.map((filename) => ({ filename })),
    stats: { additions, deletions },
  };
}

test('un commit convencional con tests saca el puntaje más alto', () => {
  const analysis = scoreCommit(
    commit('feat: alertas de hambre por niveles', {
      files: ['src/lib/petStats.js', 'test/petStats.test.js'],
      additions: 80,
      deletions: 5,
    })
  );
  assert.equal(analysis.score, 91);
  assert.equal(analysis.isWip, false);
  assert.deepEqual(analysis.findings, []);
});

test('un mensaje WIP baja el puntaje y no da monedas', () => {
  const analysis = scoreCommit(commit('wip', { files: ['src/index.js'], additions: 200 }));
  assert.ok(analysis.score < 50);
  assert.equal(analysis.isWip, true);
  assert.equal(coinRewardFromAnalysis(analysis), 0);
});

test('un commit de merge no da monedas', () => {
  const analysis = scoreCommit(
    commit('Merge branch equipables into hunger', { files: ['src/index.js'], additions: 300, parents: 2 })
  );
  assert.equal(analysis.isMerge, true);
  assert.equal(coinRewardFromAnalysis(analysis), 0);
});

test('las monedas dependen de las líneas añadidas y del puntaje', () => {
  assert.equal(coinRewardFromAnalysis({ additions: 100, score: 100 }), 10);
  assert.equal(coinRewardFromAnalysis({ additions: 100, score: 50 }), 5);
  assert.equal(coinRewardFromAnalysis({ additions: 9, score: 100 }), 0);
});

test('un commit enorme no pasa del máximo de monedas', () => {
  assert.equal(coinRewardFromAnalysis({ additions: 100000, score: 100 }), 50);
});

test('el tamaño del plato sale del puntaje', () => {
  assert.equal(tierFromScore(40), 'small');
  assert.equal(tierFromScore(60), 'medium');
  assert.equal(tierFromScore(90), 'large');
});

test('fuera de la rama de vida un commit malo no resta felicidad ni salud', () => {
  const delta = { happiness: -5, hunger: 2, health: -1 };
  assert.deepEqual(applyBranchRule(delta, false), { happiness: 0, hunger: 2, health: 0 });
  assert.deepEqual(applyBranchRule(delta, true), delta);
});
