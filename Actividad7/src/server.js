// Entrada HTTP de la aplicación, con verificación de la conexión a MySQL al arrancar.
import { crearAplicacion } from './app.js';

// arma la app (express + socket.io + mysql)
const app = crearAplicacion();
try {
  // primero se revisa que MySQL conteste
  await app.bd.repo.revision();
  // abre el puerto HTTP
  app.http.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => {
    const { address, port } = app.http.address();
    console.log(`Chichén Itzá disponible en http://${address}:${port}`);
  });
  // si el puerto falla se cierra todo
  app.http.on('error', async error => {
    console.error(error.message);
    await app.cerrar();
    process.exitCode = 1;
  });
  // cierre limpio con Ctrl+C
  for (const tipo of ['SIGINT', 'SIGTERM']) process.once(tipo, () => app.cerrar());
} catch (error) {
  console.error('MySQL:', error.message);
  await app.cerrar();
  process.exitCode = 1;
}
