// Instalación idempotente de tablas y datos de demostración.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
import { configuracionBD, conectarBD } from '../src/repositorio.js';
import { hashSecreto } from '../src/identidad.js';
import { guardarParticipante, guardarRecorrido } from '../src/catalogos.js';

// crea tablas, migra y carga datos de demo (se puede correr varias veces)
export async function inicializar({ password = process.env.DEMO_PASSWORD } = {}) {
  const secreto = await hashSecreto(password);
  const conexion = await mysql.createConnection({ ...configuracionBD(), multipleStatements: true });
  try {
    // corre schema.sql y seed.sql
    for (const archivo of ['schema', 'seed']) {
      await conexion.query(await readFile(new URL(`../database/${archivo}.sql`, import.meta.url), 'utf8'));
    }
    // migración para bases creadas antes de agregar Lamport
    const [columnas] = await conexion.query(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='acciones'");
    if (!columnas.some(c => c.COLUMN_NAME === 'lamport')) {
      await conexion.query(`ALTER TABLE acciones ADD COLUMN lamport BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER mensaje,
        ADD COLUMN nodo VARCHAR(48) NULL AFTER lamport, ADD INDEX (nodo, lamport)`);
    }
  } finally { await conexion.end(); }

  const bd = conectarBD();
  try {
    await bd.escribir(async repo => {
      if (!await repo.uno("SELECT id FROM usuarios WHERE id='demo-admin'")) {
        await repo.sql("INSERT INTO usuarios VALUES ('demo-admin','ADMIN','Administración','admin@demo.invalid',?,'México','ACTIVA')", [secreto]);
      }
      const perfil = { pais: 'México', region: 'mx', idioma: 'Español', estadoCuenta: 'ACTIVA', subtitulos: true,
        modelo3D: 'Explorador/a', color: 'Verde selva' };
      // cuentas de demostración
      const cuentas = [
        ['demo-guia', { nombre: 'Guía Itzel', correo: 'guia@demo.invalid', alias: 'GuiaItzel', rol: 'guia', color: 'Ocre',
          certificacion: 'DEMO-YUC-001', maxGrupo: 20, idiomas: ['Español'],
          especialidades: ['ZN-PEL', 'ZN-CAS', 'ZN-GUE', 'ZN-MIL', 'ZN-CEN', 'ZN-CAR'] }],
        ['demo-visitante', { nombre: 'Julia López', correo: 'visitante@demo.invalid', alias: 'Julia_Quetzal', rol: 'visitante',
          pais: 'España', region: 'eu' }],
        ['demo-investigador', { nombre: 'Aiko Sato', correo: 'investigador@demo.invalid', alias: 'Aiko_Arqueo', rol: 'investigador',
          pais: 'Japón', region: 'ap', color: 'Jade' }]
      ];
      for (const [id, cuenta] of cuentas) {
        if (!await repo.uno('SELECT id FROM usuarios WHERE id=?', [id])) await guardarParticipante(repo, id, { ...perfil, ...cuenta }, secreto);
      }
      const manana = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      // recorridos de ejemplo para mañana
      const agenda = [
        ['gran-plaza', 'La Gran Plaza y El Castillo', 'demo-guia', ['ZN-PEL', 'ZN-CAS', 'ZN-GUE', 'ZN-MIL', 'ZN-CEN']],
        ['juego-pelota', 'Juego de Pelota y plaza', null, ['ZN-PEL', 'ZN-CAS']],
        ['observatorio', 'Observatorio El Caracol', 'demo-guia', ['ZN-CAS', 'ZN-CAR']]
      ];
      for (const [id, nombre, guia, zonas] of agenda) {
        if (!await repo.uno('SELECT id FROM recorridos WHERE id=?', [id])) {
          await guardarRecorrido(repo, id, {
            nombre, guia, zonas, tipo: guia ? 'GRUPAL' : 'INDIVIDUAL', idioma: 'Español',
            fechaHora: manana + ' 19:00:00', duracionMin: 60, cupo: guia ? 20 : 1
          });
        }
      }
    });
  } finally { await bd.cerrar(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await inicializar();
    console.log('Esquema y datos iniciales preparados.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
