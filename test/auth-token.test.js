import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {
    TOKEN_TTL_SECONDS, needsRenewal, readCookie, signAccessToken, tokenCookieOptions, tokenSecret, verifyAccessToken
} from '../src/guarderia/auth-token.js';

const SECRET = 'secreto-de-prueba-para-jwt';
const NOW = Date.UTC(2026, 11, 4, 15, 0, 0);
const user = { id: 7, rol: 'responsable', email: 'qa@example.test' };

test('el JWT lleva sólo el id y el rol, firmado con HS256, y se verifica', () => {
    const token = signAccessToken(user, SECRET, { now: NOW });
    const [header, payload] = token.split('.').slice(0, 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()));
    assert.equal(header.alg, 'HS256');
    assert.equal(payload.sub, '7');
    assert.equal(payload.rol, 'responsable');
    assert.equal(payload.iss, 'rayuela');
    assert.equal(payload.exp - payload.iat, TOKEN_TTL_SECONDS);
    assert.equal(payload.email, undefined, 'El token no debe llevar datos personales');
    assert.deepEqual(verifyAccessToken(token, SECRET, { now: NOW + 1000 }), { id: 7, rol: 'responsable', exp: payload.exp });
});

test('un JWT alterado, vencido, de otra llave o sin firma no sirve', () => {
    const token = signAccessToken(user, SECRET, { now: NOW });
    const [header, , signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ rol: 'administrador', sub: '7', iss: 'rayuela', exp: 9999999999 })).toString('base64url');
    assert.equal(verifyAccessToken(`${header}.${forged}.${signature}`, SECRET, { now: NOW }), null, 'rol cambiado a mano');
    assert.equal(verifyAccessToken(token, SECRET, { now: NOW + (TOKEN_TTL_SECONDS + 1) * 1000 }), null, 'vencido');
    assert.equal(verifyAccessToken(token, 'otra-llave', { now: NOW }), null, 'otra llave');
    const unsigned = jwt.sign({ rol: 'administrador' }, null, { algorithm: 'none', subject: '7', issuer: 'rayuela' });
    assert.equal(verifyAccessToken(unsigned, SECRET, { now: NOW }), null, 'alg none');
    const otherIssuer = jwt.sign({ rol: 'administrador' }, SECRET, { algorithm: 'HS256', subject: '7', issuer: 'otro', expiresIn: 60 });
    assert.equal(verifyAccessToken(otherIssuer, SECRET), null, 'otro emisor');
    const badSubject = jwt.sign({ rol: 'administrador' }, SECRET, { algorithm: 'HS256', subject: 'abc', issuer: 'rayuela', expiresIn: 60 });
    assert.equal(verifyAccessToken(badSubject, SECRET), null, 'sujeto que no es un id');
    for (const value of [undefined, '', 'basura', 42]) assert.equal(verifyAccessToken(value, SECRET), null);
});

test('el JWT se renueva en su segunda media hora', () => {
    const payload = verifyAccessToken(signAccessToken(user, SECRET, { now: NOW }), SECRET, { now: NOW });
    assert.equal(needsRenewal(payload, { now: NOW + 29 * 60 * 1000 }), false);
    assert.equal(needsRenewal(payload, { now: NOW + 31 * 60 * 1000 }), true);
});

test('la llave sale de JWT_SECRET o, sin ella, se deriva de SESSION_SECRET sin reutilizarla', () => {
    assert.equal(tokenSecret({ JWT_SECRET: 'jwt', SESSION_SECRET: 'sesion' }), 'jwt');
    const derived = tokenSecret({ SESSION_SECRET: 'sesion' });
    assert.notEqual(derived, 'sesion');
    assert.equal(derived, tokenSecret({ SESSION_SECRET: 'sesion' }));
    assert.match(tokenSecret({}), /^[a-f0-9]{64}$/);
});

test('la cookie del token es httpOnly y se lee del encabezado Cookie', () => {
    assert.deepEqual(tokenCookieOptions({ production: true }), { httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: TOKEN_TTL_SECONDS * 1000 });
    assert.equal(tokenCookieOptions({ production: false }).secure, false);
    const header = 'mysql_node_session=s%3Aabc; rayuela_token=aaa.bbb.ccc; otra=1';
    assert.equal(readCookie(header, 'rayuela_token'), 'aaa.bbb.ccc');
    assert.equal(readCookie(header, 'mysql_node_session'), 's:abc');
    assert.equal(readCookie(header, 'falta'), null);
    assert.equal(readCookie(undefined, 'rayuela_token'), null);
    assert.equal(readCookie('rayuela_token=%E0%A4%A', 'rayuela_token'), null);
});
