// Identidad persistente, hash scrypt y sesión HTTP basada en cookie opaca.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { exigir, texto } from './modelos.js';

// scrypt asíncrono para no bloquear el event loop
const derivar = promisify(scrypt);
const nombreCookie = 'chichen_sid';
const ttl = 8 * 60 * 60 * 1000;
// en la base se guarda el sha256 del token, no el token
const hashToken = valor => createHash('sha256').update(valor).digest('hex');

// contraseña -> sal:hash
export async function hashSecreto(password) {
  exigir(typeof password === 'string' && password.length >= 10 && password.length <= 128,
    'La contraseña debe tener entre 10 y 128 caracteres.');
  const sal = randomBytes(16).toString('hex');
  return sal + ':' + (await derivar(password, sal, 64)).toString('hex');
}

// compara en tiempo constante
export async function verificarSecreto(password, secreto) {
  if (typeof password !== 'string' || password.length > 128) return false;
  const [sal, clave] = secreto?.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
  const candidata = await derivar(password, sal, 64);
  return Boolean(secreto) && timingSafeEqual(candidata, Buffer.from(clave, 'hex'));
}

// saca el token de la cookie
export function tokenDe(cabecera = '') {
  const token = cabecera.split(';').map(p => p.trim()).find(p => p.startsWith(nombreCookie + '='))?.split('=')[1];
  return /^[a-f0-9]{64}$/.test(token ?? '') ? hashToken(token) : null;
}

// usuario dueño de un token vigente
export async function identidad(repo, token) {
  if (!token) return null;
  return repo.uno(`SELECT u.id,u.nombre,u.tipo FROM accesos a JOIN usuarios u ON u.id=a.usuario
    WHERE a.id=? AND a.vence>UTC_TIMESTAMP() AND u.estadoCuenta='ACTIVA'`, [token]);
}

// valida correo y contraseña
export async function autenticar(repo, { correo, password }) {
  const usuario = await repo.uno('SELECT id,secreto,estadoCuenta FROM usuarios WHERE correo=?',
    [texto(correo, 'Correo', 254).toLowerCase()]);
  exigir(await verificarSecreto(password, usuario?.secreto) && usuario.estadoCuenta === 'ACTIVA',
    'Correo o contraseña incorrectos, o cuenta suspendida.', 401);
  return usuario;
}

// crea un token nuevo de 8 horas
export async function crearAcceso(repo, usuario) {
  const token = randomBytes(32).toString('hex');
  await repo.sql('DELETE FROM accesos WHERE vence <= UTC_TIMESTAMP()');
  await repo.sql('INSERT INTO accesos VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 8 HOUR))',
    [hashToken(token), usuario]);
  return token;
}

// cookie HttpOnly y SameSite strict
function opcionesCookie() {
  return { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === '1', path: '/' };
}

// manda la cookie al navegador
export function guardarCookie(res, token) { res.cookie(nombreCookie, token, { ...opcionesCookie(), maxAge: ttl }); }
// borra la cookie
export function limpiarCookie(res) { res.clearCookie(nombreCookie, opcionesCookie()); }
