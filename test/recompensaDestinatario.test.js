// @ts-check
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recipientQuery } = require('../src/controllers/analysisController');

const login = (usuario) => ({ githubUsername: { equals: usuario, mode: 'insensitive' } });
const correo = (email) => ({ email: { equals: email, mode: 'insensitive' } });

test('usa la cuenta de GitHub enlazada aunque el correo del perfil sea privado', () => {
  const consulta = recipientQuery({
    commit: { author: { email: 'persona@gmail.com' } },
    author: { id: 4242, login: 'persona' },
  });
  assert.equal(consulta.email, 'persona@gmail.com');
  assert.deepEqual(consulta.or, [{ githubId: 4242 }, login('persona'), correo('persona@gmail.com')]);
});

test('sin cuenta enlazada reconoce el correo noreply de GitHub', () => {
  const consulta = recipientQuery({
    commit: { author: { email: '123+persona@users.noreply.github.com' } },
    author: null,
  });
  assert.deepEqual(consulta.or, [login('persona'), correo('123+persona@users.noreply.github.com')]);
});

test('sin cuenta enlazada ni noreply solo busca por correo', () => {
  const consulta = recipientQuery({ commit: { author: { email: 'otra@empresa.com' } } });
  assert.deepEqual(consulta.or, [correo('otra@empresa.com')]);
});

test('si el autor no trae correo usa el del committer', () => {
  const consulta = recipientQuery({ commit: { author: {}, committer: { email: 'ci@empresa.com' } } });
  assert.equal(consulta.email, 'ci@empresa.com');
});

test('un commit sin correo ni cuenta no paga a nadie', () => {
  const consulta = recipientQuery({ commit: {} });
  assert.equal(consulta.email, null);
  assert.deepEqual(consulta.or, []);
});
